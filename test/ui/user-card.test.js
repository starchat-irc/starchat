/**
 * Real name in the profile card.
 */
import { beforeEach, test } from 'vitest';
import assert from 'node:assert/strict';
import { createTestChat, installBrowserStubs } from './chat-harness.js';
import { emptyProfileCard, userCardMixin } from '../../src/ui/mixins/user-card.js';

beforeEach(() => {
    installBrowserStubs();
});

function chatWithCard(nick) {
    const { profileCardRealname, consumeProfileWhois } = userCardMixin();
    return createTestChat({
        state: {
            selectedUser: nick,
            profileCard: emptyProfileCard(nick),
            _profileWhoisPending: new Set([nick.toLowerCase()]),
            profileCardRealname,
            consumeProfileWhois,
        },
    });
}

test('the card shows the real name from WHOIS and follows SETNAME', () => {
    const { chat, receive } = chatWithCard('bob');
    assert.equal(chat.profileCardRealname(), '');
    receive(':irc.test 311 me bob u h * :Bob Real');
    assert.equal(chat.profileCardRealname(), 'Bob Real');
    receive(':bob!u@h SETNAME :Bob Test');
    assert.equal(chat.profileCardRealname(), 'Bob Test');
});

test('a real name that only repeats the nick is left out', () => {
    const { chat, receive } = chatWithCard('bob');
    receive(':irc.test 311 me bob u h * :Bob');
    assert.equal(chat.profileCardRealname(), '');
});
