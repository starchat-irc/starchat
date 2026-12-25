package net.getstarchat.app;

import java.text.ParseException;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Notification content for one pushed IRC line (same rules as src/push-sw.js).
 *
 * Ergo also pushes MARKREAD when the user read a conversation in another session: that line
 * gives no notification but takes back the one of the conversation ({@link #isReadMarker()}).
 */
final class IrcPushMessage {

    private static final Pattern FORMATTING = Pattern.compile("\u0003(\\d{1,2}(,\\d{1,2})?)?|[\u0002\u000F\u0016\u001D\u001E\u001F\u0011]");
    private static final Pattern CTCP = Pattern.compile("^\u0001(\\S+)(?: (.*?))?\u0001?$", Pattern.DOTALL);

    private static final int MAX_REACTION_LENGTH = 32;

    final String title;
    final String body;
    /** Channel or nick to open on tap, null for server notices. */
    final String target;
    /** Nick of the author ("" for server messages). */
    final String sender;
    /** Channel the message was written in, null for DMs and server messages. */
    final String channel;
    /**
     * Server time in milliseconds: of the message, or for MARKREAD how far the conversation
     * was read. 0 when unknown.
     */
    final long time;
    /** Emoji of a reaction, null for everything else. The service puts it into a translated text. */
    final String reaction;
    private final boolean readMarker;

    private IrcPushMessage(String title, String body, String target, String sender, String channel, long time, String reaction, boolean readMarker) {
        this.title = title;
        this.body = body;
        this.target = target;
        this.sender = sender;
        this.channel = channel;
        this.time = time;
        this.reaction = reaction;
        this.readMarker = readMarker;
    }

    /** MARKREAD: read in another session, the notification of {@link #target} goes away. */
    boolean isReadMarker() {
        return readMarker;
    }

    /** A private message to the user (own notification channel). */
    boolean isDirect() {
        return target != null && channel == null;
    }

    /** One notification per conversation and connection: a newer message replaces the older one. */
    String tag(String profile) {
        return profile + ":" + (target == null ? "server" : target.toLowerCase(Locale.ROOT));
    }

    /** Reactions have a tag of their own, so they never replace the notification of an unread message. */
    String reactionTag(String profile) {
        return tag(profile) + ":reaction";
    }

    static IrcPushMessage parse(String line) {
        return parse(line, "");
    }

    /**
     * @param network title of invites: the name of the connection
     * @return null for lines without anything to show (other TAGMSG, CTCP other than ACTION, unknown
     *     commands), so a newer server that pushes more line types gives no empty notifications
     */
    static IrcPushMessage parse(String line, String network) {
        String rest = line == null ? "" : line.replaceAll("[\r\n]+$", "");
        long time = 0;
        String tags = "";
        if (rest.startsWith("@")) {
            int end = rest.indexOf(' ');
            tags = end == -1 ? rest.substring(1) : rest.substring(1, end);
            time = parseTime(tagValue(tags, "time"));
            rest = end == -1 ? "" : rest.substring(end + 1).trim();
        }
        String nick = "";
        if (rest.startsWith(":")) {
            int end = rest.indexOf(' ');
            String source = end == -1 ? rest.substring(1) : rest.substring(1, end);
            nick = source.split("!", 2)[0];
            rest = end == -1 ? "" : rest.substring(end + 1).trim();
        }
        int trailingAt = rest.indexOf(" :");
        String head = trailingAt == -1 ? rest : rest.substring(0, trailingAt);
        List<String> params = new ArrayList<>();
        for (String part : head.split(" ")) {
            if (!part.isEmpty()) {
                params.add(part);
            }
        }
        String command = params.isEmpty() ? "" : params.remove(0).toUpperCase(Locale.ROOT);
        if (trailingAt != -1) {
            params.add(rest.substring(trailingAt + 2));
        }

        if (command.equals("MARKREAD") && params.size() > 1 && params.get(1).startsWith("timestamp=")) {
            long readUpTo = parseTime(params.get(1).substring("timestamp=".length()));
            return readUpTo == 0 ? null : new IrcPushMessage("", "", params.get(0), "", null, readUpTo, null, true);
        }
        if (command.equals("TAGMSG")) {
            return parseReaction(tags, nick, params, time);
        }
        if (!command.equals("PRIVMSG") && !command.equals("NOTICE")) {
            if (command.equals("INVITE") && params.size() > 1) {
                return new IrcPushMessage(network, nick + " → " + params.get(1), null, nick, null, time, null, false);
            }
            return null;
        }

        String recipient = params.isEmpty() ? "" : params.get(0);
        boolean isChannel = recipient.startsWith("#") || recipient.startsWith("&");
        String text = params.size() > 1 ? params.get(1) : "";
        boolean isAction = false;
        Matcher ctcp = CTCP.matcher(text);
        if (ctcp.matches()) {
            if (!ctcp.group(1).equalsIgnoreCase("ACTION")) {
                return null;
            }
            isAction = true;
            text = ctcp.group(2) == null ? "" : ctcp.group(2);
        }
        text = FORMATTING.matcher(text).replaceAll("").trim();

        return new IrcPushMessage(
            isChannel ? nick + " in " + recipient : nick,
            isAction ? "* " + nick + " " + text : text,
            isChannel ? recipient : nick,
            nick,
            isChannel ? recipient : null,
            time,
            null,
            false);
    }

    /** TAGMSG with a reaction, null for any other TAGMSG. */
    private static IrcPushMessage parseReaction(String tags, String nick, List<String> params, long time) {
        String emoji = tagValue(tags, "+draft/react");
        if (emoji.isEmpty()) {
            emoji = tagValue(tags, "+react");
        }
        emoji = FORMATTING.matcher(emoji).replaceAll("").trim();
        boolean refersToMessage = !tagValue(tags, "+reply").isEmpty() || !tagValue(tags, "+draft/reply").isEmpty();
        if (emoji.isEmpty() || emoji.length() > MAX_REACTION_LENGTH || !refersToMessage || nick.isEmpty() || params.isEmpty()) {
            return null;
        }
        String recipient = params.get(0);
        boolean isChannel = recipient.startsWith("#") || recipient.startsWith("&");
        return new IrcPushMessage(
            isChannel ? nick + " in " + recipient : nick,
            emoji,
            isChannel ? recipient : nick,
            nick,
            isChannel ? recipient : null,
            time,
            emoji,
            false);
    }

    private static String tagValue(String tags, String name) {
        for (String tag : tags.split(";")) {
            if (tag.startsWith(name + "=")) {
                return unescape(tag.substring(name.length() + 1));
            }
        }
        return "";
    }

    /** Escapes of IRCv3 tag values. */
    private static String unescape(String value) {
        StringBuilder result = new StringBuilder();
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (c != '\\') {
                result.append(c);
                continue;
            }
            if (++i == value.length()) {
                break;
            }
            switch (value.charAt(i)) {
                case ':': result.append(';'); break;
                case 's': result.append(' '); break;
                case 'r': result.append('\r'); break;
                case 'n': result.append('\n'); break;
                default: result.append(value.charAt(i));
            }
        }
        return result.toString();
    }

    /** IRCv3 server time ("2026-11-23T10:00:00.000Z"), 0 when missing or not valid. */
    static long parseTime(String value) {
        if (value == null || value.isEmpty()) {
            return 0;
        }
        for (String pattern : new String[] {"yyyy-MM-dd'T'HH:mm:ss.SSSX", "yyyy-MM-dd'T'HH:mm:ssX"}) {
            SimpleDateFormat format = new SimpleDateFormat(pattern, Locale.ROOT);
            format.setTimeZone(TimeZone.getTimeZone("UTC"));
            format.setLenient(false);
            try {
                return format.parse(value).getTime();
            } catch (ParseException ignored) {
                // try the next pattern
            }
        }
        return 0;
    }
}
