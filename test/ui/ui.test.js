/**
 * Parts of the UI mixins that work without a DOM.
 */
import { beforeEach, test } from 'vitest';
import assert from 'node:assert/strict';
import { installBrowserStubs } from './chat-harness.js';
import { isTrustedAvatarUrl, notificationTag, uiMixin } from '../../src/ui/mixins/ui.js';
import { completionMixin } from '../../src/ui/mixins/completion.js';
import {
    NOTIFICATION_SOUNDS,
    defaultNotificationSound,
    normalizeNotificationSound,
    playsOwnSound,
    registerNotificationSound,
} from '../../src/ui/notification-sound.js';

beforeEach(() => {
    installBrowserStubs();
});

function uiChat(state = {}) {
    const hostMessages = [];
    const chat = Object.assign({}, uiMixin(), {
        features: [],
        connection: { apiBaseUrl: 'https://chat.example.org/api' },
        avatarUrls: {},
        unreadMessages: {},
        mentionsByChannel: {},
        hasFeature(name) {
            return this.features.includes(name);
        },
        notifyHost: (type, data = {}) => hostMessages.push({ type, ...data }),
    }, state);
    return { chat, hostMessages };
}

test('avatars are only trusted from the https API origin of the connection', () => {
    const api = 'https://chat.example.org/api';
    assert.equal(isTrustedAvatarUrl('https://chat.example.org/storage/avatars/a.png', api), true);
    assert.equal(isTrustedAvatarUrl('https://tracker.example.com/a.png', api), false);
    assert.equal(isTrustedAvatarUrl('http://chat.example.org/a.png', 'http://chat.example.org/api'), false);
    assert.equal(isTrustedAvatarUrl('https://chat.example.org/a.png', null), false);
    assert.equal(isTrustedAvatarUrl('not a url', api), false);
});

test('avatars need the profiles feature of the server', () => {
    const { chat } = uiChat();
    chat.setUserAvatar('Bob', 'https://chat.example.org/storage/avatars/bob.png');
    assert.equal(chat.avatarUrl('bob'), '');

    chat.features = ['profiles'];
    chat.setUserAvatar('Bob', 'https://chat.example.org/storage/avatars/bob.png');
    assert.equal(chat.avatarUrl('bob'), 'https://chat.example.org/storage/avatars/bob.png');
    chat.renameUserAvatar('Bob', 'Robert');
    assert.equal(chat.avatarUrl('bob'), '');
    assert.equal(chat.avatarUrl('robert'), 'https://chat.example.org/storage/avatars/bob.png');
});

test('the host gets the unread count without muted channels', () => {
    const { chat, hostMessages } = uiChat({
        unreadMessages: { '#a': 3, '#quiet': 5, '#muted': 9, bob: 1 },
        mentionsByChannel: { '#quiet': 1 },
        channelNotifyLevel: (target) => ({ '#quiet': 'mentions', '#muted': 'mute' }[target] || 'all'),
    });
    chat.emitUnreadState();
    assert.deepEqual(hostMessages, [{ type: 'unread-state-update', totalUnread: 5 }]);
});

test('resetting mentions tells the host', () => {
    const { chat, hostMessages } = uiChat({ hasMentions: true, mentionCount: 4 });
    chat.resetMentions();
    assert.equal(chat.mentionCount, 0);
    assert.deepEqual(hostMessages, [{ type: 'mention-update', hasMentions: false, mentionCount: 0 }]);
});

test('notification tags are per target, case-insensitive', () => {
    assert.equal(notificationTag('#Chan'), 'starchat:#chan');
});

test('message kinds', () => {
    const { chat } = uiChat();
    assert.equal(chat.messageKind({ isJoinPart: true }), 'joinpart');
    assert.equal(chat.messageKind({ user: 'Server' }), 'system');
    assert.equal(chat.messageKind({ user: 'bob', isAction: true }), 'action');
    assert.equal(chat.messageKind({ user: 'bob' }), 'text');
});

test('an edition can add its own sound as the default', () => {
    assert.equal(defaultNotificationSound(), 'chime');
    assert.equal(normalizeNotificationSound('unknown'), 'chime');
    assert.equal(playsOwnSound('system'), false);

    registerNotificationSound('/sounds/highlight.wav');
    assert.equal(NOTIFICATION_SOUNDS[0], 'app');
    assert.equal(defaultNotificationSound(), 'app');
    assert.equal(normalizeNotificationSound('unknown'), 'app');
    assert.equal(playsOwnSound('app'), true);
});

test('tab completion offers the registered commands', () => {
    const chat = Object.assign({}, completionMixin());
    const candidates = chat.completionCandidates('/jo', true).map(candidate => candidate.text);
    assert.ok(candidates.includes('/join'));
});

test('the colour scheme follows the system until a fixed one is chosen', async () => {
    const { applyColorScheme } = await import('../../src/ui/color-scheme.js');
    const listeners = new Set();
    const query = {
        matches: false,
        addEventListener: (type, listener) => listeners.add(listener),
        removeEventListener: (type, listener) => listeners.delete(listener),
    };
    globalThis.matchMedia = () => query;
    const attributes = {};
    const element = { setAttribute: (name, value) => { attributes[name] = value; } };

    applyColorScheme(element, 'auto');
    assert.equal(attributes['data-bs-theme'], 'dark');
    query.matches = true;
    listeners.forEach(listener => listener());
    assert.equal(attributes['data-bs-theme'], 'light');

    applyColorScheme(element, 'dark');
    assert.equal(attributes['data-bs-theme'], 'dark');
    assert.equal(listeners.size, 0);
    delete globalThis.matchMedia;
});

// Image viewer

/** Click event on a fake element tree: image -> link (-> card). */
function imageClick({ href = 'https://cdn.example.org/a.png', card = null, image = true, ...event } = {}) {
    const cardElement = card ? { className: card } : null;
    const link = {
        getAttribute: name => (name === 'href' ? href : null),
        closest: selector => (selector === '.youtube-card' && card === 'youtube-card' ? cardElement : null),
    };
    const target = {
        closest: selector => {
            if (selector === 'img.chat-media') return image ? { closest: sel => (sel === 'a[href]' ? link : null) } : null;
            return null;
        },
    };
    const calls = [];
    return {
        calls,
        event: {
            button: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false,
            target,
            preventDefault: () => calls.push('preventDefault'),
            stopPropagation: () => calls.push('stopPropagation'),
            ...event,
        },
    };
}

test('a click on a chat image opens the image viewer instead of a new window', () => {
    const { chat } = uiChat();
    const { event, calls } = imageClick();
    assert.equal(chat.handleChatImageClick(event), true);
    assert.deepEqual(calls, ['preventDefault', 'stopPropagation']);
    assert.equal(chat.imageViewer.url, 'https://cdn.example.org/a.png');

    chat.closeImageViewer();
    assert.equal(chat.imageViewer.url, '');
});

test('modifier keys and the middle button keep opening the image in a new tab', () => {
    for (const modifier of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
        const { chat } = uiChat();
        const { event, calls } = imageClick(modifier);
        assert.equal(chat.handleChatImageClick(event), false);
        assert.deepEqual(calls, []);
        assert.equal(chat.imageViewer.url, '');
    }
});

test('YouTube thumbnails and clicks outside images are not taken by the viewer', () => {
    const { chat } = uiChat();
    assert.equal(chat.handleChatImageClick(imageClick({ card: 'youtube-card' }).event), false);
    assert.equal(chat.handleChatImageClick(imageClick({ image: false }).event), false);
    assert.equal(chat.imageViewer.url, '');
});

test('the image viewer only shows http(s) URLs', () => {
    const { chat } = uiChat();
    chat.openImageViewer('javascript:alert(1)');
    assert.equal(chat.imageViewer.url, '');
});
