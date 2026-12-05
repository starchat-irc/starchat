/**
 * Logins the chat hands to the apps, so the next start logs in without the dialog.
 */
import { beforeEach, test } from 'vitest';
import assert from 'node:assert/strict';
import { createPlainStore } from '../../src/core/store.js';
import { createConnection } from '../../src/core/connection.js';
import { createTranslator } from '../../src/i18n/index.js';
import { createChatComponent } from '../../src/ui/component.js';
import { createChannelManagementState } from '../../src/ui/mixins/channel-management.js';
import { installBrowserStubs } from './chat-harness.js';

beforeEach(() => {
    installBrowserStubs();
});

function chatIn(shell) {
    const host = [];
    const chat = createChatComponent({
        connection: createConnection({ server: { id: 'net', name: 'Net', websocket: 'wss://irc.example.org' } }),
        t: createTranslator({ locale: 'en' }),
        stores: {
            messages: createPlainStore(),
            users: createPlainStore(),
            channelTopics: createPlainStore(),
            channelManagement: createPlainStore(createChannelManagementState()),
        },
    });
    chat.shell = shell;
    chat.notifyHost = (type, data) => host.push({ type, ...data });
    // Only the login is tested here, not the connection
    chat.connect = async () => {};
    return { chat, host };
}

test('mobile app: a SASL login from the dialog is handed over once the server let us in', async () => {
    const { chat, host } = chatIn('mobile');
    chat.loginUsername = 'kenobi';
    chat.loginPassword = 'hunter2';
    await chat.login();
    assert.deepEqual(host, [], 'nothing before the server accepted it');

    chat.saveShellSaslLogin();
    assert.deepEqual(host, [{ type: 'save-credentials', saslAccount: 'kenobi', saslPassword: 'hunter2' }]);
    chat.saveShellSaslLogin();
    assert.equal(host.length, 1, 'only once, not on every reconnect');
});

test('guests, token logins and the browser hand over no password', async () => {
    const guest = chatIn('mobile');
    guest.chat.loginUsername = 'kenobi';
    await guest.chat.guestLogin();
    guest.chat.saveShellSaslLogin();
    assert.deepEqual(guest.host, []);

    const token = chatIn('mobile');
    token.chat.loginUsername = 'kenobi';
    token.chat.loginPassword = 'hunter2';
    await token.chat.login();
    token.chat._apiLogin = { token: 'jwt' };
    token.chat.saveShellLogin();
    token.chat.saveShellSaslLogin();
    assert.deepEqual(token.host, [{ type: 'save-credentials', token: 'jwt', remember: false }], 'the token, never the password');

    const apiOnly = chatIn('mobile');
    apiOnly.chat.loginUsername = 'kenobi';
    apiOnly.chat.loginPassword = 'hunter2';
    await apiOnly.chat.login();
    apiOnly.chat._apiLogin = { token: 'api', apiOnly: true };
    apiOnly.chat.saveShellLogin();
    apiOnly.chat.saveShellSaslLogin();
    assert.deepEqual(apiOnly.host, [{ type: 'save-credentials', saslAccount: 'kenobi', saslPassword: 'hunter2' }],
        'api-login: the token cannot log in on IRC, so the app keeps the password');

    const web = chatIn(null);
    web.chat.loginUsername = 'kenobi';
    web.chat.loginPassword = 'hunter2';
    await web.chat.login();
    web.chat._apiLogin = { token: 'jwt' };
    web.chat.saveShellLogin();
    web.chat.saveShellSaslLogin();
    assert.deepEqual(web.host, []);
});

test('desktop app: a rejected stored login stays connected as guest and says why', () => {
    const { chat, host } = chatIn('desktop');
    chat.isAuthenticated = true;
    let closed = false;
    chat.socket = { close: () => { closed = true; } };
    chat.onSaslFailure('904', 'SASL authentication failed');

    assert.equal(chat.isAuthenticated, true);
    assert.equal(closed, false);
    assert.equal(chat.saslRejected, true);
    assert.deepEqual(host, [{ type: 'sasl-failure', reason: '904 SASL authentication failed' }]);
    const lines = chat.stores.messages.get().Server.content.map(line => line.text);
    assert.deepEqual(lines, ['The account login failed. You are connected as a guest.', '904 SASL authentication failed']);
});

/** A connection whose token login (POST login) refuses the password. */
function refusingConnection(mode = 'bearer') {
    return {
        tokenLogin: () => mode,
        setToken: () => {},
        loginRejection: '',
        async login() {
            this.loginRejection = 'HTTP 401 Invalid credentials';
            return null;
        },
    };
}

test('desktop app: a stored login refused by the token login goes on as guest', async () => {
    const { chat, host } = chatIn('desktop');
    chat._saslPassword = 'stored';
    await chat.prepareToken(refusingConnection());

    assert.equal(chat._saslPassword, '', 'the refused password is not sent over SASL again');
    assert.deepEqual(host, [{ type: 'sasl-failure', reason: 'HTTP 401 Invalid credentials' }]);
    const lines = chat.stores.messages.get().Server.content.map(line => line.text);
    assert.deepEqual(lines, ['The account login failed. You are connected as a guest.', 'HTTP 401 Invalid credentials']);
});

test('a password typed into the form and refused by the token login shows the answer', async () => {
    const { chat } = chatIn('desktop');
    chat.loginUsername = 'kenobi';
    chat.loginPassword = 'wrong';
    await chat.login();
    await assert.rejects(chat.prepareToken(refusingConnection()), (error) => {
        assert.equal(error.message, 'login_sasl_failed');
        assert.equal(error.detail, 'HTTP 401 Invalid credentials');
        return true;
    });
});

test('continue as guest connects without the password and shows the server window', () => {
    const { chat } = chatIn('desktop');
    chat.nickname = 'kenobi';
    chat.loginPassword = 'wrong';
    chat.loginError = 'Login failed';
    let guest = 0;
    let serverWindow = 0;
    chat.guestLogin = () => { guest++; };
    chat.openServerWindow = () => { serverWindow++; };
    chat.continueAsGuest();
    assert.equal(guest, 1);
    assert.equal(serverWindow, 1);
    assert.equal(chat.loginPassword, '');
    assert.equal(chat.loginError, '');
    assert.equal(chat.loginUsername, 'kenobi');

    chat.isAuthenticated = true;
    chat.continueAsGuest();
    assert.equal(guest, 1, 'already connected as guest: only the server window');
    assert.equal(serverWindow, 2);
});

test('a password typed into the login form brings the form back with the server reply', async () => {
    const { chat, host } = chatIn('desktop');
    chat.loginUsername = 'kenobi';
    chat.loginPassword = 'wrong';
    await chat.login();
    chat.isAuthenticated = true;
    chat.socket = { close: () => {} };
    chat.onSaslFailure('904', 'SASL authentication failed');

    assert.equal(chat.isAuthenticated, false);
    assert.equal(chat.loginError, 'Login failed: account or password is wrong. (904 SASL authentication failed)');
    assert.ok(!host.some(message => message.type === 'sasl-failure'));
});

test('in the browser a rejected login brings the form back', () => {
    const { chat } = chatIn(null);
    chat.isAuthenticated = true;
    chat.socket = { close: () => {} };
    chat.onSaslFailure('904', '');
    assert.equal(chat.isAuthenticated, false);
    assert.equal(chat.loginError, 'Login failed: account or password is wrong. (904)');
});
