/**
 * Profile Metadata Mixin
 * Pronouns and name colour the users choose themselves (IRCv3 metadata keys "pronouns"
 * and "color"). Pronouns are shown as-is in the profile card. A colour only gives the hue
 * of the nick colour: the theme keeps choosing saturation and lightness, so it stays
 * readable in dark and light mode. A colour the viewer chose for a nick wins over it.
 *
 * The own values are kept per connection (preferences) and published on connect. Like
 * the display name, the server value wins: another device may have changed it meanwhile.
 */
import { normalizeOneLine } from './display-names.js';

export const PRONOUNS_KEY = 'pronouns';
export const PRONOUNS_MAX_LENGTH = 40;
export const COLOR_KEY = 'color';

/** Below this spread between the strongest and weakest channel a colour counts as grey. */
const GREY_SPREAD = 0.08;
/** A published colour selects the nearest swatch within this many degrees. */
const SWATCH_TOLERANCE = 10;

export function normalizePronouns(value) {
    return normalizeOneLine(value, PRONOUNS_MAX_LENGTH);
}

/** "#rrggbb" in lower case, '' for anything else. "#rgb" and a missing "#" are accepted. */
export function normalizeColor(value) {
    const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(value ?? '').trim());
    if (!match) return '';
    const digits = match[1].length === 3 ? match[1].replace(/./g, digit => digit + digit) : match[1];
    return `#${digits.toLowerCase()}`;
}

/** Hue 0-359 of a colour, null when it is no colour or grey (a grey has no hue to keep). */
export function hueOfColor(value) {
    const color = normalizeColor(value);
    if (!color) return null;
    const [r, g, b] = [1, 3, 5].map(index => parseInt(color.slice(index, index + 2), 16) / 255);
    const max = Math.max(r, g, b);
    const spread = max - Math.min(r, g, b);
    if (spread < GREY_SPREAD) return null;
    let hue;
    if (max === r) hue = ((g - b) / spread) % 6;
    else if (max === g) hue = (b - r) / spread + 2;
    else hue = (r - g) / spread + 4;
    return (Math.round(hue * 60) + 360) % 360;
}

/** The colour published for a hue: full enough to read in other clients on white and black. */
export function colorOfHue(hue, saturation = 0.7, lightness = 0.45) {
    const amplitude = saturation * Math.min(lightness, 1 - lightness);
    const channel = offset => {
        const k = (offset + hue / 30) % 12;
        const value = lightness - amplitude * Math.max(-1, Math.min(k - 3, 9 - k, 1));
        return Math.round(value * 255).toString(16).padStart(2, '0');
    };
    return `#${channel(0)}${channel(8)}${channel(4)}`;
}

function hueDistance(a, b) {
    const diff = Math.abs(a - b) % 360;
    return Math.min(diff, 360 - diff);
}

/** The swatch hue closest to a hue, null when none is within tolerance degrees. */
export function nearestSwatchHue(hue, swatches, tolerance = SWATCH_TOLERANCE) {
    if (hue === null || hue === undefined) return null;
    let best = null;
    for (const swatch of swatches) {
        if (hueDistance(hue, swatch) <= tolerance
            && (best === null || hueDistance(hue, swatch) < hueDistance(hue, best))) best = swatch;
    }
    return best;
}

function lower(nick) {
    return String(nick ?? '').toLowerCase();
}

export function profileMetadataMixin() {
    return {
        userPronouns: {},
        userColorHues: {},
        pronounsDraft: '',
        pronounsMaxLength: PRONOUNS_MAX_LENGTH,
        _ownMetadataChecks: new Set(),

        /** Pronouns of a nick as the user wrote them, '' when none are set. */
        pronouns(nick) {
            return this.userPronouns[lower(nick)] || '';
        },

        /** Hue of the colour a nick published, null without one. */
        metadataNickHue(nick) {
            const hue = this.userColorHues[lower(nick)];
            return Number.isInteger(hue) ? hue : null;
        },

        /** A colour someone chose for the nick: the viewer in its card, or the user itself. */
        hasChosenNickColor(nick) {
            return (this.customNickHue?.(nick) ?? null) !== null || this.metadataNickHue(nick) !== null;
        },

        setUserPronouns(nick, value) {
            const key = lower(nick);
            if (!key) return;
            const text = normalizePronouns(value);
            if (text) this.userPronouns[key] = text;
            else delete this.userPronouns[key];
        },

        setUserColor(nick, value) {
            const key = lower(nick);
            if (!key) return;
            const hue = hueOfColor(value);
            if (hue !== null) this.userColorHues[key] = hue;
            else delete this.userColorHues[key];
        },

        renameUserProfileMetadata(oldNick, newNick) {
            const pronouns = this.pronouns(oldNick);
            const hue = this.metadataNickHue(oldNick);
            delete this.userPronouns[lower(oldNick)];
            delete this.userColorHues[lower(oldNick)];
            if (pronouns) this.userPronouns[lower(newNick)] = pronouns;
            if (hue !== null) this.userColorHues[lower(newNick)] = hue;
        },

        // Own values

        /** Set (or with '' remove) the own pronouns and publish them. Returns the stored value. */
        changeOwnPronouns(value) {
            this.setOwnPronouns(value);
            this.publishOwnPronouns();
            return this.ownPronouns;
        },

        /**
         * Set (or with '' remove) the own colour and publish it. Returns the stored value,
         * null for input that is no colour (nothing changes then). A colour the viewer gave
         * the own nick before would hide the published one on this device, so it is dropped.
         */
        changeOwnColor(value) {
            const color = normalizeColor(value);
            if (!color && String(value ?? '').trim()) return null;
            if (color && (this.customNickHue?.(this.nickname) ?? null) !== null) this.setNickColor(this.nickname, null);
            this.setOwnColor(color);
            this.publishOwnColor();
            return this.ownColor;
        },

        /** A swatch picked for the own nick (profile card, settings), null removes the colour. */
        changeOwnColorHue(hue) {
            return this.changeOwnColor(hue === null ? '' : colorOfHue(hue));
        },

        /**
         * The swatch matching the own colour, null when none is set. Without tolerance only a
         * swatch close to it counts (profile card); a select needs the nearest one anyway.
         */
        ownColorSwatchHue(tolerance = SWATCH_TOLERANCE) {
            return nearestSwatchHue(hueOfColor(this.ownColor), this.nickColorHues, tolerance);
        },

        publishOwnPronouns() {
            this.setUserPronouns(this.nickname, this.ownPronouns);
            this._publishOwnMetadata(PRONOUNS_KEY, this.ownPronouns);
        },

        publishOwnColor() {
            this.setUserColor(this.nickname, this.ownColor);
            this._publishOwnMetadata(COLOR_KEY, this.ownColor);
        },

        /** Empty removes the key on the server. */
        _publishOwnMetadata(key, value) {
            if (!this.supportsMetadata || !this.canSendChat()) return;
            this.sendRaw(value ? `METADATA * SET ${key} :${value}` : `METADATA * SET ${key}`);
        },

        /** After connecting: ask the server first, its answer decides (ownProfileMetadataChanged). */
        checkOwnProfileMetadata() {
            if (!this.supportsMetadata || !this.canSendChat()) return;
            this._ownMetadataChecks = new Set([PRONOUNS_KEY, COLOR_KEY]);
            this.sendRaw(`METADATA ${this.nickname} GET ${PRONOUNS_KEY} ${COLOR_KEY}`);
        },

        /**
         * The server reported an own value. A value there is taken over (set on another
         * device). Nothing there after connecting: this device's value is published.
         */
        ownProfileMetadataChanged(key, value) {
            const isPronouns = key === PRONOUNS_KEY;
            const normalized = isPronouns ? normalizePronouns(value) : normalizeColor(value);
            const own = isPronouns ? this.ownPronouns : this.ownColor;
            if (this._ownMetadataChecks.delete(key) && !normalized && own) {
                isPronouns ? this.publishOwnPronouns() : this.publishOwnColor();
                return;
            }
            if (normalized === own) return;
            isPronouns ? this.setOwnPronouns(normalized) : this.setOwnColor(normalized);
        },

        // Colour swatches in the profile card

        /** The own nick on a server with metadata: its swatches publish the colour. */
        publishesNickColor(nick) {
            return Boolean(this.supportsMetadata) && lower(nick) === lower(this.nickname);
        },

        /** The selected swatch of a card: the published colour (own nick) or the viewer's choice. */
        cardNickColorHue(nick) {
            return this.publishesNickColor(nick) ? this.ownColorSwatchHue() : this.customNickHue(nick);
        },

        /** hue = null goes back to the automatic colour. */
        pickCardNickColor(nick, hue) {
            if (this.publishesNickColor(nick)) this.changeOwnColorHue(hue);
            else this.setNickColor(nick, hue);
        },

        /** Save from the field in the own profile card. */
        savePronounsDraft() {
            this.changeOwnPronouns(this.pronounsDraft);
            this.pronounsDraft = this.ownPronouns;
        },
    };
}
