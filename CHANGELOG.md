# Changelog

Changes that people using StarChat, or running a network or a site with it, will notice. Internal refactors, test changes and dependency updates that change nothing for them are left out.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Below 1.0.0 a minor release may still change options or the discovery format; the release notes say what to adjust.

The section of a released version is the text of its GitHub release, so it is written to stand on its own.

## [Unreleased]

### Added
- `starchat/core`: the IRC core without the interface as its own import, for pages that bring their own UI. It loads neither Bootstrap nor Alpine.js nor LiveKit.
- `extended-join`: the account of others is known as soon as they join, and the join line in the channel shows it.
- When someone invites you to a channel, a bar above the chat shows it with a button to join. Before, invitations were not shown at all. With `invite-notify` you also see when others are invited to your channel (on Ergo from halfop up).
- The profile card shows the real name when it is not just the nick. `/setname` changes your own on servers with `setname`.
- More IRCv3: `account-notify`, `cap-notify`, `chghost`, `extended-monitor`, `multi-prefix`, `setname` and WHOX. The away state of friends is now also updated without a common channel, and a changed host no longer looks like a quit and a join. What each one is used for is in the [IRCv3 docs](https://getstarchat.net/docs/ircv3.html).
- Push notifications for reactions, and for replies in channels that do not mention you, in the browser and the Android app. The network needs a supported ircd, such as Ergo newer than 2.19 with `webpush.tags.send-replies: true`.
- Building the mobile app: `STARCHAT_KEYSTORE_PROPERTIES` names the file with the signing key, so every edition can keep its own.

### Changed
- Desktop and mobile app: when the server rejects the stored account login (over SASL or the token login of the network's API), the chat stays connected as a guest instead of going back to the login dialog. The server window says that the login failed and shows the server's reply, and the desktop app shows the reply in its dialog for new credentials. Reconnects stay guest until the next login.
- Desktop app: "Continue as guest" in that dialog connects as guest and opens the server window.
- The nick list no longer shows the account behind the name. It is in the profile card.
- A login typed into the login dialog that the server rejects shows the server's reply next to the error, and the dialog offers "Connect as guest".

### Fixed
- Someone with op and voice lost the voice in the nick list when the op was taken away.
- Desktop app: the chosen theme is applied when a chat starts. Before, the chat often missed it at startup and followed the system colours, so parts of the window were light and others dark.

## [0.2.0] - 2026-12-01

### Added
- DM windows now track the user when they change their names and merge the conversation or change the recipient of the conversation.
- The always-on setting now says that it disables nick changes.
- The hostable web page takes `?channel=a,b` (up to 10 channels): they are joined and the first one is shown, so a site can link to its channels.
- `mountChat({ channels })`: channels the page asks for, e.g. from an invite link. The first one is shown instead of the remembered start channel or the last active channel of the account, and the login dialog shows the invitation.
- Editions of the desktop and mobile app can run their own start script before the chat starts (`chat.startScript` in `edition.json`), for example to migrate settings of an older app stored under other keys. See the desktop docs, section Start script.
- Support for display names (IRCv3 metadata key `display-name`). Set your own with `/displayname`, in your own profile card or under Settings -> Chat. Messages, the nick list, DMs and the profile card show them, with the nick still visible next to the name in messages and the profile card.
- Pronouns and name colour (IRCv3 metadata keys `pronouns` and `color`). Set your own with `/pronouns` and `/color`, in your own profile card or under Settings -> Chat. Pronouns are shown in the profile card. A colour sets the hue of the name in messages, the profile card and the nick list; a colour you picked for someone yourself still wins.
- Clicking an image in the chat shows it enlarged over the chat instead of opening a new window. Ctrl/Shift click or the middle mouse button still open it in a new tab, and the viewer has a link to the original.
- Network icon (IRCv3 draft, ISUPPORT `draft/ICON`): the server window button in the side rail shows the icon of the network when the server sends one.

### Changed
- **Sites that embed StarChat:** the theme no longer styles the page around the chat, so `mountChat()` can render into a box of any page: no `body` rules any more (font and colours are set on the chat), the light theme rules only apply inside a chat in light mode, and on small screens the chat fills its element instead of the whole screen. Pages that relied on the theme for `body` should set height and margin themselves, like `web/index.html`.
- The server list only shows networks the client can reach where it runs. The browser leaves out networks that have neither a WebSocket in the list nor a discovery file that could name one (`"discovery": false`); the desktop and Android apps still show them and connect over TCP. The primary server of an edition is always shown.

### Fixed
- The chat fills the element it is mounted into. It left a 30 pixel strip free at the bottom, which showed the page background.
- The "+" menu and other popups above the input bar had dark text on a dark background when the page around the chat does not use the dark Bootstrap theme.
- The second line of a nick list entry (now playing, typing, custom status) took the colour and weight of the nick above it. It is now small and muted like the custom status.
- Own metadata (avatar, status, display name, pronouns, colour, now playing, voice) that the server refused with `FAIL METADATA RATE_LIMITED` is sent again after the time the server names. Before, only the older numeric 775 was retried, and the value was lost until the next change or connect. The refusal no longer shows up as an error in the server window.
- Fewer metadata SETs after connecting, so Ergo's limit (10 in 2 minutes per account by default) is no longer hit on reconnects and with several devices. The client asks for all own keys in one GET and only sets those that differ from the server, instead of setting avatar, status, now playing and the voice marker again on every connect. A value already on the server or on its way is not sent twice.

## [0.1.1] - 2026-11-26

### Added
- More networks in the server list: OFTC, Rizon, DALnet, EsperNet, hackint, Snoonet, EFnet, IRCnet, QuakeNet and Undernet. All of them are listed for TCP only, so they show up in the desktop and Android apps, not in the browser.
- Attachments can now be removed with an x

### Changed
- Server list entries now say whether the network has a discovery file (`"discovery": true` or `false`). With `false` the client no longer asks for one, which saves a request on every connect. Entries without the field are looked up as before.
- All CSS definitions are now in starchat/theme.css
- Given the gif picker some more spacing from the border.

### Fixed
- Pushed lines without anything to show (reactions, read markers, unknown commands) no longer give an empty notification.
- Adding an image attachment caused the input line to grow in size. The size of the image is now fixed.
- Tipps are now shown smaller and in the right corner.
- Colour palette and nickserv messages are now above the input.

## [0.1.0] - 2026-11-23

The first release. StarChat is an IRCv3 client for the web, the desktop and Android. It connects directly to the network the user picks, there is no central StarChat server.

### Added
- **Web client** to host as a static page: `starchat-web-0.1.0.zip`, network and channels in `config.json`. See [Hosting the web client](https://getstarchat.net/docs/hosting.html).
- **Library** on npm (`npm install starchat`) with `mountChat()`. Users of your site can be logged in by the page, and `layout: 'headless'` gives a chat box without frame for games. See [mountChat() options](https://getstarchat.net/docs/options.html).
- **Desktop app** for Windows, Linux and macOS: several networks at once, plain TCP for networks without WebSocket, `irc://` links, updates from this release page.
- **Android app**, built from the same chat. It comes to Google Play after the test phase there. (Testers needed)
- **IRCv3** where the server offers it: history, reactions, replies, typing indicators, deleting messages, multiline messages, read markers shared across sessions, avatars and push notifications. See [IRCv3 support](https://getstarchat.net/docs/ircv3.html).
- **Discovery file** (`/.well-known/starchat.json`): a network can offer profiles, friends, uploads, GIF search, communities, events, voice chat and calls. Each is optional and stays hidden on networks without it. Networks whose IRC server cannot check tokens (Anope, for example) log in to the API with `api-login`. See [Features](https://getstarchat.net/docs/features.html).
- **Server list** of networks to pick from. Networks are added by pull request to `servers/servers.json`. Feel free to add your own.
- **Translations**: English and German
- **Themes**: light and dark theme.

### Notes
- The desktop installers are not signed yet. Windows SmartScreen and macOS Gatekeeper warn on the first start.
- `starchat-android-0.1.0-play.aab` is the package for Google Play and cannot be installed directly. If there's demand for the .apk, I'll make one.

[Unreleased]: https://github.com/starchat-irc/starchat/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/starchat-irc/starchat/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/starchat-irc/starchat/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/starchat-irc/starchat/releases/tag/v0.1.0
