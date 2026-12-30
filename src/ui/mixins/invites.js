/**
 * Invites Mixin
 * INVITE lines of the server. An invitation for us becomes a bar above the chat with a
 * button to join. With invite-notify the server also reports invitations of others to
 * channels we are in, those are a status line in the channel.
 */
import { eventText } from './irc-handler.js';

/** Older invitations make room, so nobody can fill the screen with them. */
const MAX_OPEN_INVITES = 3;

const lower = value => String(value ?? '').toLowerCase();

export function invitesMixin() {
    return {
        /** Open invitations, the newest last: { channel, nick } */
        channelInvites: [],

        handleInvite(msg) {
            // Old invitations from the history are over
            if (this.activeBatches.has(msg.tags.batch)) return;
            const [target, channel] = msg.params;
            if (!target || !channel || !msg.nick || this.isIgnored(msg.nick)) return;

            if (lower(target) !== lower(this.nickname)) {
                this.addSystemLine(lower(channel), eventText(this.t, 'invite', { nick: msg.nick, target }), { tags: msg.tags });
                return;
            }
            if (this._joinedChannels.has(lower(channel))) return;

            this.dismissInvite(channel);
            this.channelInvites = [...this.channelInvites, { channel, nick: msg.nick }].slice(-MAX_OPEN_INVITES);
            this.addToServerWindow(this.t('invite_received', { nick: msg.nick, channel }), { kind: 'notice' });
        },

        acceptInvite(channel) {
            this.dismissInvite(channel);
            this.joinChannel(channel);
        },

        dismissInvite(channel) {
            this.channelInvites = this.channelInvites.filter(invite => lower(invite.channel) !== lower(channel));
        },
    };
}
