/**
 * Rate-limited METADATA SET of own keys: sent again after the delay the server names,
 * both for FAIL METADATA RATE_LIMITED (current spec, Ergo) and numeric 775 (older servers).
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

/** A registered chat with metadata support; server window lines are recorded. */
function registeredChat() {
    const harness = createTestChat({ state: { supportsMetadata: true } });
    harness.receive(':irc.test 001 me :Welcome');
    harness.sent.length = 0;
    const serverLines = [];
    const addToServerWindow = harness.chat.addToServerWindow.bind(harness.chat);
    harness.chat.addToServerWindow = (text, options) => {
        serverLines.push(text);
        addToServerWindow(text, options);
    };
    return { ...harness, serverLines };
}

test('a SET refused with FAIL RATE_LIMITED is sent again after the delay, quietly', () => {
    const { chat, sent, receive, serverLines } = registeredChat();
    chat.changeOwnPronouns('they/them');
    receive(':irc.test FAIL METADATA RATE_LIMITED me pronouns 30 :Please wait at least 29.5s and try again');
    sent.length = 0;

    vi.advanceTimersByTime(29000);
    assert.equal(sent.length, 0);

    vi.advanceTimersByTime(1000);
    assert.deepEqual(sent, ['METADATA * SET pronouns :they/them']);
    assert.equal(serverLines.length, 0);
});

test('the retry sends the value current then, not the refused one', () => {
    const { chat, sent, receive } = registeredChat();
    chat.changeOwnColor('#800040');
    receive(':irc.test FAIL METADATA RATE_LIMITED me color 10 :Please wait');
    chat.setOwnColor('#0000ff');
    sent.length = 0;

    vi.advanceTimersByTime(10000);
    assert.deepEqual(sent, ['METADATA * SET color :#0000ff']);
});

test('a refused removal is retried as a removal', () => {
    const { chat, sent, receive } = registeredChat();
    chat.changeOwnDisplayName('');
    receive(':irc.test FAIL METADATA RATE_LIMITED me display-name 5 :Please wait');
    sent.length = 0;

    vi.advanceTimersByTime(5000);
    assert.deepEqual(sent, ['METADATA * SET display-name']);
});

test('without a retry time the default delay of 10 seconds is used', () => {
    const { chat, sent, receive } = registeredChat();
    chat.changeOwnPronouns('she/her');
    receive(':irc.test FAIL METADATA RATE_LIMITED me pronouns :Please wait');
    sent.length = 0;

    vi.advanceTimersByTime(9999);
    assert.equal(sent.length, 0);
    vi.advanceTimersByTime(1);
    assert.deepEqual(sent, ['METADATA * SET pronouns :she/her']);
});

test('several refused keys are all retried', () => {
    const { chat, sent, receive } = registeredChat();
    chat.changeOwnPronouns('they/them');
    chat.changeOwnColor('#800040');
    receive(':irc.test FAIL METADATA RATE_LIMITED me pronouns 20 :Please wait');
    receive(':irc.test FAIL METADATA RATE_LIMITED me color 20 :Please wait');
    sent.length = 0;

    vi.advanceTimersByTime(20000);
    assert.deepEqual(sent.sort(), ['METADATA * SET color :#800040', 'METADATA * SET pronouns :they/them']);
});

test('a key is given up after three refused retries', () => {
    const { chat, sent, receive } = registeredChat();
    chat.changeOwnPronouns('they/them');
    sent.length = 0;
    for (let i = 0; i < 4; i++) {
        receive(':irc.test FAIL METADATA RATE_LIMITED me pronouns 1 :Please wait');
        vi.advanceTimersByTime(1000);
    }
    assert.equal(sent.length, 3);
});

test('a reconnect drops pending retries', () => {
    const { chat, sent, receive } = registeredChat();
    chat.changeOwnPronouns('they/them');
    receive(':irc.test FAIL METADATA RATE_LIMITED me pronouns 30 :Please wait');
    receive(':irc.test 001 me :Welcome');
    sent.length = 0;

    vi.advanceTimersByTime(30000);
    assert.ok(!sent.includes('METADATA * SET pronouns :they/them'));
});

test('keys that are not published from here are not retried and stay visible', () => {
    const { sent, receive, serverLines } = registeredChat();
    receive(':irc.test FAIL METADATA RATE_LIMITED me homepage 5 :Please wait');
    receive(':irc.test FAIL METADATA RATE_LIMITED bob pronouns 5 :Please wait');
    sent.length = 0;

    vi.advanceTimersByTime(5000);
    assert.equal(sent.length, 0);
    assert.equal(serverLines.length, 2);
});

test('numeric 775 still retries an own SET', () => {
    const { chat, sent, receive } = registeredChat();
    chat.changeOwnPronouns('they/them');
    receive(':irc.test 775 me 15 * SET pronouns :they/them');
    sent.length = 0;

    vi.advanceTimersByTime(15000);
    assert.deepEqual(sent, ['METADATA * SET pronouns :they/them']);
});
