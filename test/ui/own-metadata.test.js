/**
 * Own metadata after connecting: one GET for all own keys, then a SET only where the
 * local value differs from the server's (Ergo rate-limits every SET, also no-op ones).
 */
import { afterEach, beforeEach, test, vi } from 'vitest';
import assert from 'node:assert/strict';
import { createTestChat, installBrowserStubs } from './chat-harness.js';

beforeEach(() => {
    installBrowserStubs();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
    vi.useRealTimers();
});

/** A chat with metadata whose now-playing state is published like in the apps. */
function playerChat(state = {}) {
    return createTestChat({
        state: {
            supportsMetadata: true,
            publishesNowPlaying: true,
            syncOwnPlaying() {
                this.setOwnMetadata('playing', this._ownPlaying);
            },
            ...state,
        },
    });
}

const sets = sent => sent.filter(line => line.startsWith('METADATA * SET'));

test('all own keys are asked for in one GET, nothing is set before the answer', () => {
    const { sent, receive } = playerChat({ _ownPlaying: 'Song' });
    receive(':irc.test 001 me :Welcome');

    assert.ok(sent.includes('METADATA me GET display-name pronouns color playing'));
    assert.deepEqual(sets(sent), []);
});

test('values the server already has are not set again', () => {
    const { chat, sent, receive } = playerChat({ _ownPlaying: 'Song' });
    chat.setOwnDisplayName('Captain');
    chat.setOwnPronouns('they/them');
    chat.setOwnColor('#800040');
    receive(':irc.test 001 me :Welcome');
    receive(':irc.test 761 me me display-name * :Captain');
    receive(':irc.test 761 me me pronouns * :they/them');
    receive(':irc.test 761 me me color * :#800040');
    receive(':irc.test 761 me me playing * :Song');

    assert.deepEqual(sets(sent), []);
});

test('a local value the server lacks is set, a stale one on the server is removed', () => {
    const { sent, receive } = playerChat({ _ownPlaying: 'Song' });
    receive(':irc.test 001 me :Welcome');
    receive(':irc.test 766 me me playing :Key not set');
    assert.deepEqual(sets(sent), ['METADATA * SET playing :Song']);

    const other = playerChat();
    other.receive(':irc.test 001 me :Welcome');
    other.receive(':irc.test 761 me me playing * :Old song');
    assert.deepEqual(sets(other.sent), ['METADATA * SET playing']);
});

test('a key that is empty on both sides is not removed again', () => {
    const { sent, receive } = playerChat();
    receive(':irc.test 001 me :Welcome');
    receive(':irc.test 766 me me playing :Key not set');
    receive(':irc.test 766 me me display-name :Key not set');

    assert.deepEqual(sets(sent), []);
});

test('without an answer the keys are set after 10 seconds as before', () => {
    const { sent, receive } = playerChat({ _ownPlaying: 'Song' });
    receive(':irc.test 001 me :Welcome');

    vi.advanceTimersByTime(9999);
    assert.deepEqual(sets(sent), []);
    vi.advanceTimersByTime(1);
    assert.deepEqual(sets(sent), ['METADATA * SET playing :Song']);
});

test('changes by the user are sent right away, also before the answer', () => {
    const { chat, sent, receive } = playerChat();
    receive(':irc.test 001 me :Welcome');
    chat.changeOwnPronouns('she/her');

    assert.deepEqual(sets(sent), ['METADATA * SET pronouns :she/her']);
});

test('the same value is not sent twice while it is on its way or after the echo', () => {
    const { chat, sent, receive } = playerChat();
    receive(':irc.test 001 me :Welcome');
    receive(':irc.test 766 me me pronouns :Key not set');
    chat.changeOwnPronouns('she/her');
    chat.changeOwnPronouns('she/her');
    assert.equal(sets(sent).length, 1);

    receive(':irc.test 761 me me pronouns * :she/her');
    chat.changeOwnPronouns('she/her');
    assert.equal(sets(sent).length, 1);

    chat.changeOwnPronouns('they/them');
    assert.equal(sets(sent).length, 2);
});

test('a value changed by another session counts as the server\'s', () => {
    const { chat, sent, receive } = playerChat({ _ownPlaying: 'Song' });
    receive(':irc.test 001 me :Welcome');
    receive(':irc.test 761 me me playing * :Song');
    receive(':irc.test 761 me me playing * :Other song');
    sent.length = 0;

    chat._ownPlaying = 'Other song';
    chat.syncOwnPlaying();
    assert.deepEqual(sets(sent), []);
});

test('a rate-limited value is sent again even though it was on its way', () => {
    const { chat, sent, receive } = playerChat();
    receive(':irc.test 001 me :Welcome');
    receive(':irc.test 766 me me pronouns :Key not set');
    chat.changeOwnPronouns('she/her');
    receive(':irc.test FAIL METADATA RATE_LIMITED me pronouns 5 :Please wait');
    sent.length = 0;

    vi.advanceTimersByTime(5000);
    assert.deepEqual(sets(sent), ['METADATA * SET pronouns :she/her']);
});

test('a reconnect asks again and forgets what was known', () => {
    const { chat, sent, receive } = playerChat({ _ownPlaying: 'Song' });
    receive(':irc.test 001 me :Welcome');
    receive(':irc.test 761 me me playing * :Song');
    receive(':irc.test 001 me :Welcome');
    receive(':irc.test 766 me me playing :Key not set');

    assert.equal(sent.filter(line => line === 'METADATA me GET display-name pronouns color playing').length, 2);
    assert.deepEqual(sets(sent), ['METADATA * SET playing :Song']);
    assert.equal(chat._ownMetadataPending.size, 3);
});
