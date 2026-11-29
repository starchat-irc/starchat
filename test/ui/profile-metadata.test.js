/**
 * Pronouns and name colour (IRCv3 metadata keys "pronouns" and "color").
 */
import { beforeEach, test } from 'vitest';
import assert from 'node:assert/strict';
import { createTestChat, installBrowserStubs } from './chat-harness.js';
import { commands } from '../../src/core/commands.js';
import { nickHue } from '../../src/core/formatting.js';
import { uiMixin } from '../../src/ui/mixins/ui.js';
import {
    colorOfHue,
    hueOfColor,
    nearestSwatchHue,
    normalizeColor,
    normalizePronouns,
} from '../../src/ui/mixins/profile-metadata.js';
import { NICK_COLOR_HUES } from '../../src/ui/mixins/preferences.js';

beforeEach(() => {
    installBrowserStubs();
});

/** A registered chat with metadata support that sits in #chan. */
function joinedChat(state = {}) {
    const harness = createTestChat({ state: { supportsMetadata: true, ...state } });
    harness.receive(':irc.test 001 me :Welcome');
    harness.receive(':me!u@h JOIN #chan');
    harness.chat.switchChannel('#chan');
    harness.sent.length = 0;
    return harness;
}

function hueOf(chat, nick) {
    return uiMixin().nickHueOf.call(chat, nick);
}

test('pronouns are one line, kept as written and at most 40 characters', () => {
    assert.equal(normalizePronouns('  she/her (妳/她)\n '), 'she/her (妳/她)');
    assert.equal(normalizePronouns('x'.repeat(50)).length, 40);
    assert.equal(normalizePronouns(null), '');
});

test('colours are normalized to #rrggbb, anything else is no colour', () => {
    assert.equal(normalizeColor('#0A00FF'), '#0a00ff');
    assert.equal(normalizeColor('800040'), '#800040');
    assert.equal(normalizeColor('#f0a'), '#ff00aa');
    assert.equal(normalizeColor('red'), '');
    assert.equal(normalizeColor('#12345'), '');
    assert.equal(normalizeColor(undefined), '');
});

test('the hue of a colour is kept, greys have none', () => {
    assert.equal(hueOfColor('#ff0000'), 0);
    assert.equal(hueOfColor('#00ff00'), 120);
    assert.equal(hueOfColor('#0000ff'), 240);
    assert.equal(hueOfColor('#800040'), 330);
    assert.equal(hueOfColor('#808080'), null);
    assert.equal(hueOfColor('#fefeff'), null);
    assert.equal(hueOfColor('nope'), null);
});

test('a published swatch colour comes back as the same swatch', () => {
    for (const hue of NICK_COLOR_HUES) {
        const color = colorOfHue(hue);
        assert.match(color, /^#[0-9a-f]{6}$/);
        assert.equal(nearestSwatchHue(hueOfColor(color), NICK_COLOR_HUES), hue);
    }
    assert.equal(nearestSwatchHue(null, NICK_COLOR_HUES), null);
    // 80 is 15 degrees from the nearest swatch: close enough only for a select
    assert.equal(nearestSwatchHue(80, NICK_COLOR_HUES), null);
    assert.equal(nearestSwatchHue(80, NICK_COLOR_HUES, 180), 95);
});

test('pronouns and colour of another user are stored and removed', () => {
    const { chat, receive } = joinedChat();
    receive(':irc.test 761 me bob pronouns * :they/them');
    receive(':irc.test 761 me bob color * :#0a00ff');

    assert.equal(chat.pronouns('Bob'), 'they/them');
    assert.equal(chat.metadataNickHue('bob'), hueOfColor('#0a00ff'));

    receive(':irc.test 766 me bob pronouns :Key not set');
    receive(':irc.test 761 me bob color * :blue');
    assert.equal(chat.pronouns('bob'), '');
    assert.equal(chat.metadataNickHue('bob'), null);
});

test('metadata-2 METADATA lines update pronouns and colour too', () => {
    const { chat, receive } = joinedChat();
    receive(':irc.test METADATA bob pronouns * :he/him');
    receive(':irc.test METADATA bob color * :#800040');

    assert.equal(chat.pronouns('bob'), 'he/him');
    assert.equal(chat.metadataNickHue('bob'), 330);
});

test('pronouns and colour move with a nick change', () => {
    const { chat, receive } = joinedChat();
    receive(':bob!u@h JOIN #chan');
    receive(':irc.test 761 me bob pronouns * :they/them');
    receive(':irc.test 761 me bob color * :#800040');
    receive(':bob!u@h NICK robert');

    assert.equal(chat.pronouns('robert'), 'they/them');
    assert.equal(chat.metadataNickHue('robert'), 330);
    assert.equal(chat.pronouns('bob'), '');
    assert.equal(chat.metadataNickHue('bob'), null);
});

test('the viewer\'s colour wins over the published one, which wins over the hash', () => {
    const { chat, receive } = joinedChat();
    assert.equal(hueOf(chat, 'bob'), nickHue('bob'));

    receive(':irc.test 761 me bob color * :#800040');
    assert.equal(hueOf(chat, 'bob'), 330);

    chat.setNickColor('bob', 140);
    assert.equal(hueOf(chat, 'bob'), 140);
});

test('a nick has a chosen colour when the viewer picked one or the user published one', () => {
    const { chat, receive } = joinedChat();
    assert.equal(chat.hasChosenNickColor('bob'), false);

    receive(':irc.test 761 me bob color * :#800040');
    assert.equal(chat.hasChosenNickColor('bob'), true);

    chat.setNickColor('carol', 140);
    assert.equal(chat.hasChosenNickColor('carol'), true);

    receive(':irc.test 766 me bob color :Key not set');
    assert.equal(chat.hasChosenNickColor('bob'), false);
});

test('after connecting both keys are subscribed and the own values are asked for in one line', () => {
    const { sent, receive } = createTestChat({ state: { supportsMetadata: true } });
    receive(':irc.test 001 me :Welcome');

    assert.ok(sent.includes('METADATA * SUB playing status display-name pronouns color'));
    assert.ok(sent.includes('METADATA me GET display-name pronouns color'));
});

test('values on the server win over the stored ones', () => {
    const { chat, sent, receive } = createTestChat({ state: { supportsMetadata: true } });
    chat.setOwnPronouns('she/her');
    chat.setOwnColor('#ff0000');
    receive(':irc.test 001 me :Welcome');
    receive(':irc.test 761 me me pronouns * :they/them');
    receive(':irc.test 761 me me color * :#0000ff');

    assert.equal(chat.ownPronouns, 'they/them');
    assert.equal(chat.ownColor, '#0000ff');
    assert.equal(chat.pronouns('me'), 'they/them');
    assert.ok(!sent.some(line => line.startsWith('METADATA * SET')));
});

test('without values on the server the stored ones are published', () => {
    const { chat, sent, receive } = createTestChat({ state: { supportsMetadata: true } });
    chat.setOwnPronouns('she/her');
    chat.setOwnColor('#ff0000');
    receive(':irc.test 001 me :Welcome');
    receive(':irc.test 766 me me pronouns :Key not set');
    receive(':irc.test 766 me me color :Key not set');

    assert.ok(sent.includes('METADATA * SET pronouns :she/her'));
    assert.ok(sent.includes('METADATA * SET color :#ff0000'));
    assert.equal(chat.ownPronouns, 'she/her');
    assert.equal(chat.ownColor, '#ff0000');
});

test('a removal on the server later on also removes the own value here', () => {
    const { chat, receive } = createTestChat({ state: { supportsMetadata: true } });
    chat.setOwnPronouns('she/her');
    receive(':irc.test 001 me :Welcome');
    receive(':irc.test 761 me me pronouns * :she/her');
    receive(':irc.test 766 me me pronouns :Key not set');

    assert.equal(chat.ownPronouns, '');
});

test('the stored values belong to the connection', () => {
    const { chat } = createTestChat({ state: { supportsMetadata: true } });
    chat.setOwnPronouns('they/them');
    chat.setOwnColor('#800040');
    chat.switchPreferenceScope('other');
    assert.equal(chat.ownPronouns, '');
    assert.equal(chat.ownColor, '');
});

test('/pronouns sets the pronouns, without text they are removed', () => {
    const { chat, sent } = joinedChat();
    commands.pronouns(['they/them'], chat);

    assert.equal(chat.ownPronouns, 'they/them');
    assert.equal(chat.pronouns('me'), 'they/them');
    assert.ok(sent.includes('METADATA * SET pronouns :they/them'));

    commands.pronouns([], chat);
    assert.equal(chat.ownPronouns, '');
    assert.equal(sent.at(-1), 'METADATA * SET pronouns');
});

test('/color sets a colour, rejects anything else and removes it without one', () => {
    const { chat, sent } = joinedChat();
    commands.color(['#800040'], chat);
    assert.equal(chat.ownColor, '#800040');
    assert.equal(chat.metadataNickHue('me'), 330);
    assert.ok(sent.includes('METADATA * SET color :#800040'));

    sent.length = 0;
    commands.color(['purple'], chat);
    assert.equal(chat.ownColor, '#800040');
    assert.equal(sent.length, 0);

    commands.color([], chat);
    assert.equal(chat.ownColor, '');
    assert.equal(sent.at(-1), 'METADATA * SET color');
});

test('/pronouns and /color do nothing on a server without metadata', () => {
    const { chat, sent } = joinedChat({ supportsMetadata: false });
    commands.pronouns(['they/them'], chat);
    commands.color(['#800040'], chat);

    assert.equal(chat.ownPronouns, '');
    assert.equal(chat.ownColor, '');
    assert.ok(!sent.some(line => line.startsWith('METADATA')));
});

test('swatches on the own card publish the colour and drop an own local colour', () => {
    const { chat, sent } = joinedChat();
    chat.setNickColor('me', 25);
    assert.equal(chat.cardNickColorHue('me'), null);

    chat.pickCardNickColor('me', 215);
    assert.equal(chat.customNickHue('me'), null);
    assert.equal(chat.cardNickColorHue('me'), 215);
    assert.equal(hueOf(chat, 'me'), chat.metadataNickHue('me'));
    assert.ok(sent.includes(`METADATA * SET color :${colorOfHue(215)}`));

    chat.pickCardNickColor('me', null);
    assert.equal(chat.ownColor, '');
    assert.equal(sent.at(-1), 'METADATA * SET color');
});

test('swatches on another card stay a local choice', () => {
    const { chat, sent } = joinedChat();
    chat.pickCardNickColor('bob', 140);

    assert.equal(chat.customNickHue('bob'), 140);
    assert.equal(chat.cardNickColorHue('bob'), 140);
    assert.ok(!sent.some(line => line.startsWith('METADATA')));
});

test('without metadata the own card keeps the local colour', () => {
    const { chat, sent } = joinedChat({ supportsMetadata: false });
    chat.pickCardNickColor('me', 140);

    assert.equal(chat.customNickHue('me'), 140);
    assert.equal(chat.ownColor, '');
    assert.ok(!sent.some(line => line.startsWith('METADATA')));
});

test('the pronouns field in the own profile card saves and publishes', () => {
    const { chat, sent } = joinedChat();
    chat.pronounsDraft = '  she/they ';
    chat.savePronounsDraft();

    assert.equal(chat.ownPronouns, 'she/they');
    assert.equal(chat.pronounsDraft, 'she/they');
    assert.ok(sent.includes('METADATA * SET pronouns :she/they'));
});
