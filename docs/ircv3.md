# IRCv3 client: supported capabilities

StarChat is an open source IRCv3 client for the web, the desktop and Android. This page lists the IRCv3 capabilities and client tags it supports.

StarChat requests these capabilities when the server offers them and falls back to plain IRC otherwise. It is developed against [Ergo](https://ergo.chat).

## Capabilities

| Capability | Used for |
|------------|----------|
| `sasl` | Login with `PLAIN` or `IRCV3BEARER` ([token](embedding.md)). |
| `message-tags` | Reactions, replies, typing indicators. |
| `server-time` | Correct times in history. |
| `echo-message` | Message IDs of own messages, to react, reply or delete. |
| `account-tag` | The sender's account, so a nick alone is never trusted. |
| `extended-join` | The account of others as soon as they join. |
| `account-notify` | Others logging in or out while they share a channel with you. |
| `setname` | Changed real names. Your own can be set with `/setname`. |
| `multi-prefix` | All prefixes of a user, so someone with op and voice keeps the voice when the op is taken away. |
| `chghost` | No quit and join lines when only the host of a user changes. |
| `invite-notify` | A line in the channel when someone else is invited. Who gets it depends on the server, Ergo sends it to halfops and above. |
| `extended-monitor` | Away state of friends who share no channel with you. |
| `cap-notify` | Capabilities the server adds or removes while you are connected. A `sasl` that appears later is only used on the next connect. |
| `batch` | History and multiline messages. |
| `away-notify` | Away state in the nick list. |
| `chathistory`, `draft/chathistory` | Earlier messages. |
| `draft/event-playback` | Joins, parts and quits in the history. |
| `draft/message-redaction` | Deleting messages. |
| `draft/multiline` | Messages with several lines. |
| `draft/read-marker` | Read position shared across sessions. |
| `draft/metadata-3`, `draft/metadata-2` | Avatars, status, display names (key `display-name`), pronouns (key `pronouns`), name colours (key `color`) and the voice chat a user is in (key `voice`). |
| `draft/webpush`, `soju.im/webpush` | Push while no client is connected. Browsers need [`pushWorker`](options.md#push-notifications), apps the network feature `push`. |

These need no capability:

| Feature | Used for |
|---------|----------|
| WHOX | The accounts of everyone in a channel. |
| `MONITOR` | Online state of friends. |
| Bot mode (`BOT`) | The bot badge next to a name. |
| Network icon (`draft/ICON`) | The icon on the server window button. |
| Standard replies (`FAIL`, `WARN`, `NOTE`) | Shown in the server window. |

Some ircds limit how often a client may set its own metadata (e.g. Ergo default 10 times in 2 minutes, shared by all sessions of an account), and every SET counts, also one that changes nothing. After connecting StarChat therefore asks for all its own keys in one `METADATA <nick> GET` (not limited) and only sets the keys whose local value differs from the server's: avatar, status, now playing and the voice marker are set or removed, for display name, pronouns and colour the server's value wins (see below). A key without an answer after 10 seconds is set as before. A value that is the same as on the server or already on its way is not sent again. StarChat sends a refused own value again after the time the server names in `FAIL METADATA RATE_LIMITED` (or the older numeric `775`), up to three times per key, with the value current then.

### Display names

StarChat reads and sets the key `display-name` from the [metadata key registry](https://ircv3.net/registry#channel-metadata). A display name is one line of at most 32 characters; control characters and invisible direction marks are dropped. It is shown in messages, the nick list, DMs and the profile card. The nick stays visible next to it in messages and in the profile card, and mentions, completion and commands keep using the nick.

On connect the client asks the server for its own value first, in the GET for all own keys. A value there wins, so a name changed on another device is kept. Only when the server has none, the value stored on this device is published.

### Pronouns and name colour

StarChat reads and sets the keys `pronouns` and `color` from the [metadata key registry](https://ircv3.net/registry#user-metadata). Both work like the display name: on connect the client asks for its own values in the same GET, a value on the server wins, and only when the server has none the value stored on this device is published.

Pronouns are one line of at most 40 characters and are shown as written in the profile card, below the name. They are not translated or parsed.

A colour is `#rrggbb` (`#rgb` is accepted and expanded). StarChat only takes its hue: the theme keeps choosing saturation and lightness, so every name stays readable in dark and light mode. A grey has no hue and is ignored. A colour the viewer picked for a nick in its profile card wins over the published one. In the nick list a chosen colour (picked or published) replaces the role colour of the name and its role symbol. On the own profile card and under Settings → Chat the swatches publish the colour; StarChat sends the swatch hue as `#rrggbb` at 70 % saturation and 45 % lightness.

## Client tags

| Tag | Used for |
|-----|----------|
| `+draft/react`, `+draft/unreact` | Reactions. |
| `+draft/reply`, `+reply` | Replies, and the message a reaction refers to. Both names are sent. |
| `+typing` | Typing indicators. |
| `+getstarchat.net/call`, `+getstarchat.net/call-id` | Ringing for calls between friends, as `TAGMSG` to the nick. |

Reactions and replies are hidden when the server denies the tags with `CLIENTTAGDENY`.

### Calls

`+getstarchat.net/call-id` is a random id of up to 32 letters and digits. `+getstarchat.net/call` is one of:

| Value | Sent by | Meaning |
|-------|---------|---------|
| `invite` | caller | Ring. The caller is already in the voice room. |
| `ringing` | callee | It rings. Without it within 6 seconds the caller gives up. |
| `unavailable` | callee | This client takes no calls. |
| `busy` | callee | Already in a call. |
| `accept`, `decline` | callee | The answer. Other sessions of the account stop ringing. |
| `cancel` | caller | Gave up before an answer. |
| `end` | either | Hung up. |

Only invites from friends ring.
