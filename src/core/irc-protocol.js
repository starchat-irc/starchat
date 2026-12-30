/**
 * Connection setup on top of a line based transport: CAP negotiation, SASL,
 * registration and PING. WebSocket and native TCP share this handler.
 */

/** Wait for CAP replies before registering without capabilities. */
const CAP_NEGOTIATION_TIMEOUT_MS = 5000;
/** A login waits longer: slow mobile networks and server side lookups must not end in a guest registration. */
const SASL_NEGOTIATION_TIMEOUT_MS = 20000;
/** SASL payloads are sent in chunks of this size; a payload filling the last chunk exactly is ended with "+". */
export const SASL_CHUNK_SIZE = 400;

/** Capabilities of a CAP line that is split at spaces. A "*" before the list announces more lines. */
function capList(parts) {
    return parts.slice(parts[4] === '*' ? 5 : 4).join(' ').replace(/^:/, '').split(' ').filter(Boolean);
}

const readValue = (value) => (typeof value === 'function' ? value() : value);

/**
 * @typedef {Object} SaslMechanism
 * @property {string} mechanism Name sent with AUTHENTICATE.
 * @property {() => string} payload Unencoded payload, read when the server asks for it.
 */

/**
 * SASL PLAIN with account name and password.
 *
 * @param {string|(() => string)} username
 * @param {string|(() => string)} password
 * @return {SaslMechanism}
 */
export function saslPlain(username, password) {
    return {
        mechanism: 'PLAIN',
        payload: () => {
            const user = readValue(username);
            return `${user}\0${user}\0${readValue(password)}`;
        },
    };
}

/**
 * SASL IRCV3BEARER (draft/bearer) with a token. Account and token may be
 * functions so a token refreshed after the connect is used.
 *
 * @param {string|(() => string)} account
 * @param {string|(() => string)} token
 * @param {string} [type] Token type, e.g. "jwt" or "oauth2".
 * @return {SaslMechanism}
 */
export function saslBearer(account, token, type = 'jwt') {
    return {
        mechanism: 'IRCV3BEARER',
        payload: () => `${readValue(account)}\0${type}\0${readValue(token)}`,
    };
}

/**
 * Base64 of the UTF-8 bytes, as SASL requires. btoa() alone throws on characters
 * outside Latin-1 and encodes umlauts as single bytes.
 *
 * @param {string} text
 * @return {string}
 */
export function encodeSaslPayload(text) {
    let binary = '';
    for (const byte of new TextEncoder().encode(text)) {
        binary += String.fromCharCode(byte);
    }
    return btoa(binary);
}

/**
 * Advance the reconnect counter on ctx, publish the 'reconnecting' state and
 * return the backoff delay in ms (3s, 6s, 12s, ... capped at 30s).
 */
export function nextReconnectDelay(ctx) {
    const attempt = (ctx._reconnectAttempt || 0) + 1;
    ctx._reconnectAttempt = attempt;
    const delay = Math.min(3000 * Math.pow(2, attempt - 1), 30000);
    ctx.setConnectionState?.('reconnecting', attempt, delay);
    return delay;
}

/**
 * @param {Object} options
 * @param {string} options.nickname
 * @param {SaslMechanism|null} [options.sasl] Log in with SASL; without it the client registers as a guest.
 * @param {Object} options.ctx Receives the negotiated capabilities (supportsChathistory, metadataVersion, ...)
 *   and optional callbacks: setConnectionState, onCapabilities({ offered, enabled }), onSaslFailure(numeric, reason),
 *   onCapabilitiesAdded(names) for capabilities the server enabled after the registration (cap-notify).
 *   ctx.saslRejected skips the login (set after a rejected one).
 * @param {(line: string) => void} options.sendLine
 * @param {() => void} options.closeTransport
 * @param {(event: { data: string }) => void} options.onMessage Lines after the registration.
 */
export function createProtocolHandler({
    nickname,
    sasl = null,
    ctx,
    sendLine,
    closeTransport,
    onMessage,
}) {
    let capNegotiationComplete = false;
    let registrationSent = false;
    let capRequested = false;
    let capTimeout = null;
    const offeredCaps = new Set();
    const enabledCaps = new Set();
    const capValues = {};
    // After a rejected login the reconnects of this session register as guest (see onSaslFailure)
    const wantsSasl = !!sasl && !ctx.saslRejected;

    function clearCapTimeout() {
        if (capTimeout) {
            clearTimeout(capTimeout);
            capTimeout = null;
        }
    }

    /**
     * A server that stays silent during CAP/SASL. Without a login the client simply
     * registers without capabilities. With a login, ending the negotiation would register
     * the user unauthenticated (the account nick is reserved then, 433 leads to "Nick_"),
     * so the connection is dropped instead and the normal reconnect tries again.
     */
    function startCapTimeout() {
        clearCapTimeout();
        capTimeout = setTimeout(() => {
            if (capNegotiationComplete) return;
            if (wantsSasl) {
                console.warn('CAP/SASL negotiation timeout, reconnecting instead of registering without login');
                capTimeout = null;
                closeTransport();
                return;
            }
            console.warn('CAP negotiation timeout, proceeding without capabilities');
            finishCapNegotiation();
        }, wantsSasl ? SASL_NEGOTIATION_TIMEOUT_MS : CAP_NEGOTIATION_TIMEOUT_MS);
    }

    function finishCapNegotiation() {
        if (capNegotiationComplete) return;
        clearCapTimeout();
        sendLine('CAP END');
        capNegotiationComplete = true;
    }

    /** Remember offered capabilities ("name" or "name=value") and return their names. */
    function noteOfferedCaps(tokens) {
        return tokens.map((token) => {
            const eqIndex = token.indexOf('=');
            const name = eqIndex === -1 ? token : token.slice(0, eqIndex);
            offeredCaps.add(name);
            if (eqIndex !== -1) {
                capValues[name] = token.slice(eqIndex + 1);
            }
            return name;
        });
    }

    /** Capabilities to request: offered by the server, used by us and not enabled yet. */
    function wantedCaps() {
        // Several names for the same thing: the first one offered, unless one is enabled already
        const oneOf = (...names) => (names.some((name) => enabledCaps.has(name))
            ? null
            : names.find((name) => offeredCaps.has(name)));

        return [
            'batch',
            'away-notify',
            'message-tags',
            // Account of the sender on every message, so a nick alone is never trusted
            'account-tag',
            // Account and real name of others already in their JOIN
            'extended-join',
            // Others logging in or out while they are in a channel with us
            'account-notify',
            // All prefixes of a user (@+nick), so a voice is not lost when the op is taken away
            'multi-prefix',
            // away-notify and the like also for friends (MONITOR) without a common channel
            'extended-monitor',
            // Invitations of others to our channels
            'invite-notify',
            // Changed real names
            'setname',
            // Without it a changed host looks like a quit and a join. Hosts are not shown, so
            // the CHGHOST line itself needs no handling.
            'chghost',
            'server-time',
            // Own messages come back with their msgid (needed to react to, reply to or delete them)
            'echo-message',
            'draft/message-redaction',
            oneOf('chathistory', 'draft/chathistory'),
            // History replays JOIN/PART/QUIT/... as real events instead of service text
            'draft/event-playback',
            // metadata-3 (e.g. Ergo >= 2.19) when offered, otherwise metadata-2 (older Ergo, other servers)
            oneOf('draft/metadata-3', 'draft/metadata-2'),
            'draft/multiline',
            // Read position shared by all sessions of the account
            'draft/read-marker',
            // Push for DMs and mentions while no client is connected (older Ergo: soju.im/webpush)
            oneOf('draft/webpush', 'soju.im/webpush'),
            wantsSasl ? 'sasl' : null,
        ].filter((cap) => cap && offeredCaps.has(cap) && !enabledCaps.has(cap));
    }

    /** Take over the capabilities of an ACK. A leading "-" means the capability is off now. */
    function applyAck(tokens) {
        for (const token of tokens) {
            const name = token.split('=')[0];
            if (name.startsWith('-')) enabledCaps.delete(name.slice(1));
            else enabledCaps.add(name);
        }
        publishCaps();
    }

    /** Write the enabled capabilities to ctx. */
    function publishCaps() {
        ctx.supportsChathistory = enabledCaps.has('chathistory') || enabledCaps.has('draft/chathistory');
        ctx.metadataVersion = enabledCaps.has('draft/metadata-3') ? 3 : (enabledCaps.has('draft/metadata-2') ? 2 : 0);
        ctx.supportsMetadata = ctx.metadataVersion > 0;
        ctx.supportsMessageTags = enabledCaps.has('message-tags');
        ctx.supportsEchoMessage = enabledCaps.has('echo-message');
        ctx.supportsRedaction = enabledCaps.has('draft/message-redaction');
        ctx.supportsReadMarker = enabledCaps.has('draft/read-marker');
        ctx.supportsWebpush = enabledCaps.has('draft/webpush') || enabledCaps.has('soju.im/webpush');

        ctx.supportsMultiline = enabledCaps.has('draft/multiline');
        if (ctx.supportsMultiline) {
            const multilineParams = Object.fromEntries(
                (capValues['draft/multiline'] || '').split(',').filter(Boolean).map((pair) => pair.split('='))
            );
            ctx.multilineMaxBytes = parseInt(multilineParams['max-bytes'], 10) || 4096;
            ctx.multilineMaxLines = parseInt(multilineParams['max-lines'], 10) || 0;
        }

        ctx.onCapabilities?.({ offered: [...offeredCaps].sort(), enabled: [...enabledCaps].sort() });
    }

    /**
     * Capabilities that come and go while connected (cap-notify, part of CAP LS 302).
     *
     * @param {string} subcommand NEW, DEL or ACK
     * @param {string[]} tokens
     */
    function onCapChange(subcommand, tokens) {
        if (subcommand === 'NEW') {
            const added = new Set(noteOfferedCaps(tokens));
            // During the negotiation the request is still to come or already on its way.
            // The login only happens while connecting, so no "sasl" afterwards.
            if (!capNegotiationComplete) return;
            const request = wantedCaps().filter((cap) => added.has(cap) && cap !== 'sasl');
            if (request.length > 0) sendLine(`CAP REQ :${request.join(' ')}`);
            else publishCaps();
        } else if (subcommand === 'DEL') {
            for (const name of tokens) {
                offeredCaps.delete(name);
                enabledCaps.delete(name);
                delete capValues[name];
            }
            publishCaps();
        } else if (subcommand === 'ACK') {
            const before = new Set(enabledCaps);
            applyAck(tokens);
            const added = [...enabledCaps].filter((name) => !before.has(name));
            if (added.length > 0) ctx.onCapabilitiesAdded?.(added);
        }
    }

    function registerUser() {
        if (registrationSent) return;
        sendLine(`NICK ${nickname}`);
        sendLine(`USER ${nickname} 0 * :${nickname}`);
        registrationSent = true;
    }

    function onOpen() {
        ctx._reconnectAttempt = 0;
        ctx.setConnectionState?.('connecting');
        sendLine('CAP LS 302');
        registerUser();
        startCapTimeout();
    }

    function sendSaslPayload() {
        const auth = encodeSaslPayload(sasl.payload());
        for (let i = 0; i < auth.length; i += SASL_CHUNK_SIZE) {
            sendLine(`AUTHENTICATE ${auth.substring(i, i + SASL_CHUNK_SIZE)}`);
        }
        // Otherwise the server waits for more data and the login runs into the timeout
        if (auth.length % SASL_CHUNK_SIZE === 0) {
            sendLine('AUTHENTICATE +');
        }
    }

    function onLine(line) {
        const messageWithoutTags = line.startsWith('@') ? line.substring(line.indexOf(' ') + 1).trim() : line;
        const parts = messageWithoutTags.split(' ');

        if (!capNegotiationComplete && parts[1] === '421' && parts.length >= 4 && parts[3]?.toUpperCase() === 'CAP') {
            finishCapNegotiation();
            return;
        }

        // :<server> CAP <nick> <subcommand> [*] :<capabilities>
        if (messageWithoutTags.startsWith(':') && parts[1] === 'CAP') {
            const isChange = parts[3] === 'NEW' || parts[3] === 'DEL';
            if (isChange || (capNegotiationComplete && parts[3] === 'ACK')) onCapChange(parts[3], capList(parts));
            if (isChange && !capNegotiationComplete) return;
        }

        if (!capNegotiationComplete && messageWithoutTags.startsWith(':') && messageWithoutTags.includes(' CAP ')) {
            clearCapTimeout();
            if (parts[3] === 'LS' && !capRequested) {
                const isMultiline = parts[4] === '*';
                noteOfferedCaps(capList(parts));

                if (!isMultiline) {
                    const requestedCaps = wantedCaps();
                    if (requestedCaps.length > 0) {
                        sendLine(`CAP REQ :${requestedCaps.join(' ')}`);
                        capRequested = true;
                        startCapTimeout();
                    } else {
                        finishCapNegotiation();
                    }
                }
                return;
            }

            if (parts[3] === 'ACK') {
                applyAck(capList(parts));

                if (wantsSasl && enabledCaps.has('sasl')) {
                    sendLine(`AUTHENTICATE ${sasl.mechanism}`);
                    startCapTimeout();
                } else {
                    finishCapNegotiation();
                }
                return;
            }

            if (parts[3] === 'NAK') {
                finishCapNegotiation();
                return;
            }
        }

        if (wantsSasl && (messageWithoutTags === 'AUTHENTICATE :+' || messageWithoutTags === 'AUTHENTICATE +' || messageWithoutTags.includes(' AUTHENTICATE +'))) {
            sendSaslPayload();
            return;
        }

        if (wantsSasl && messageWithoutTags.startsWith(':') && ['902', '903', '904', '905'].includes(parts[1])) {
            if (parts[1] !== '903') {
                // The server's own words, e.g. "SASL authentication failed" or "Account is suspended"
                const textStart = messageWithoutTags.indexOf(' :', 1);
                const reason = textStart === -1 ? '' : messageWithoutTags.slice(textStart + 2).trim();
                console.warn(`SASL authentication failed (${parts[1]}${reason ? `: ${reason}` : ''})`);
                ctx.onSaslFailure?.(parts[1], reason);
            }
            finishCapNegotiation();
            return;
        }

        if (messageWithoutTags.startsWith('PING')) {
            const pingValue = messageWithoutTags.split(':')[1];
            sendLine(`PONG :${pingValue}`);
            return;
        }

        // A server without CAP support registers right after NICK/USER
        if (!capNegotiationComplete && parts[1] === '001') {
            clearCapTimeout();
            capNegotiationComplete = true;
        }

        if (!capNegotiationComplete) return;
        onMessage({ data: line });
    }

    function cleanup() {
        clearCapTimeout();
    }

    return { onOpen, onLine, cleanup };
}
