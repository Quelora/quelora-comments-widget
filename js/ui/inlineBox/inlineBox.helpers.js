/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/ui/inlineBox/inlineBox.helpers.js */
/**
 * @module UI/InlineBox/Helpers
 * @description The decisions of the comments box in the page (`inlineBox.js`) that need no DOM, kept apart so they
 * can be tested in Node: its orders, its height, its counts and labels, and which worker answers are its own.
 */

/** Tag of the box's worker requests (`view` in the payload); the worker sends it back with every answer. */
export const BOX_VIEW = 'inline-box';

/** Prefix of the ids the box sends to the Markdown parser, so the parsed HTML comes back to it. */
export const BOX_PARSE_PREFIX = 'ql-box-';

/** `/config` key of the box's maximum height, sent with `thread.inlineDesktop`. */
export const MAX_HEIGHT_KEY = 'thread.inlineMaxHeight';

/** The box's maximum height, in CSS pixels: the default and the range the settings allow. */
export const MAX_HEIGHT = Object.freeze({ DEFAULT: 640, MIN: 360, MAX: 1200 });

/**
 * The orders of the box, as the public API names them (`sort`), with their label keys. The first is the default:
 * a comment just published shows first.
 */
export const SORTS = Object.freeze([
    Object.freeze({ id: 'newest', labelKey: 'boxSortNewest' }),
    Object.freeze({ id: 'oldest', labelKey: 'boxSortOldest' }),
    Object.freeze({ id: 'top', labelKey: 'boxSortTop' })
]);

export const DEFAULT_SORT = SORTS[0].id;

/**
 * Whether a value is one of the box's orders.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export const isSort = (value) => SORTS.some((sort) => sort.id === value);

/**
 * The box's maximum height from the configuration: an integer in range, else the default.
 *
 * @param {unknown} value - `thread.inlineMaxHeight`.
 * @returns {number}
 */
export const maxHeightOf = (value) => {
    const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    if (typeof number !== 'number' || !Number.isFinite(number)) return MAX_HEIGHT.DEFAULT;
    return Math.min(MAX_HEIGHT.MAX, Math.max(MAX_HEIGHT.MIN, Math.round(number)));
};

/**
 * Whether a worker answer belongs to the box: its request carried the box's tag.
 *
 * @param {unknown} payload         - The answer's payload (create and refusal answers carry the tag there).
 * @param {unknown} originalPayload - The request, when the worker sends it back.
 * @returns {boolean}
 */
export const isBoxAnswer = (payload, originalPayload) =>
    (originalPayload !== null && typeof originalPayload === 'object' && originalPayload.view === BOX_VIEW)
    || (payload !== null && typeof payload === 'object' && payload.view === BOX_VIEW);

/**
 * @param {unknown} id - A parser id.
 * @returns {boolean} Whether the parsed HTML is for the box.
 */
export const isBoxParseId = (id) => typeof id === 'string' && id.startsWith(BOX_PARSE_PREFIX);

/**
 * @param {string} commentId
 * @returns {string} The parser id of a comment of the box.
 */
export const parseIdOf = (commentId) => `${BOX_PARSE_PREFIX}${commentId}`;

/**
 * @param {string} parseId
 * @returns {string} The comment id of a parser id of the box.
 */
export const commentIdOfParse = (parseId) => String(parseId).slice(BOX_PARSE_PREFIX.length);

/**
 * Up to two initials of a name, for an avatar without a picture.
 *
 * @param {unknown} name
 * @returns {string}
 */
export const initialsOf = (name) => {
    if (typeof name !== 'string') return '';
    return name.trim().split(/\s+/).filter(Boolean).slice(0, 2)
        .map((word) => Array.from(word)[0] || '').join('').toUpperCase();
};

/**
 * The plural category of a count in a language, for the keys that have a `One` and an `Other` form.
 *
 * @param {number} count
 * @param {string} [lang]
 * @returns {'One'|'Other'}
 */
export const pluralOf = (count, lang) => {
    try {
        return new Intl.PluralRules(lang || 'en').select(count) === 'one' ? 'One' : 'Other';
    } catch (_) {
        return count === 1 ? 'One' : 'Other';
    }
};

/**
 * Fills `{name}` placeholders of a translated string.
 *
 * @param {string} template
 * @param {Record<string, string|number>} values
 * @returns {string}
 */
export const fill = (template, values) =>
    String(template).replace(/\{(\w+)\}/g, (token, key) =>
        (Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : token));

/**
 * How many comments the loaded root comments stand for: each root with all its replies, so that the count reaches
 * the post's total once every page is loaded. Never above the total, and the total once nothing more is to load.
 *
 * @param {Array<{ repliesCount?: number }>} roots - The root comments loaded.
 * @param {number} total   - The post's comment count (`comments.total`).
 * @param {boolean} hasMore - Whether more root comments can be loaded.
 * @returns {number}
 */
export const shownCount = (roots, total, hasMore) => {
    const safeTotal = Number.isFinite(total) && total > 0 ? Math.floor(total) : 0;
    const covered = (Array.isArray(roots) ? roots : []).reduce((sum, root) => {
        const replies = Number.isFinite(root?.repliesCount) && root.repliesCount > 0 ? Math.floor(root.repliesCount) : 0;
        return sum + 1 + replies;
    }, 0);
    if (!hasMore) return safeTotal || covered;
    return safeTotal ? Math.min(covered, safeTotal) : covered;
};

/**
 * Whether a guest is offered to register: with an external session (the WordPress plugin, D1) only when the site
 * sends a registration URL (`users_can_register`); with Quelora's own login, always (its registration flow).
 *
 * @param {(keyPath: string, defaultValue?: unknown) => unknown} read - Configuration reader.
 * @returns {string|true|null} The registration URL, `true` for the widget's own flow, or null for none.
 */
export const registrationOf = (read) => {
    const url = read('login.registerUrl', '') || read('login.registrationUrl', '');
    if (typeof url === 'string' && url) return url;
    return read('login.queloraSession', true) === false ? null : true;
};

/**
 * Appends `redirect_to` to an external login or registration URL.
 *
 * @param {string} base     - The URL.
 * @param {string} returnTo - Where the provider sends the member back.
 * @returns {string}
 */
export const withRedirect = (base, returnTo) =>
    `${base}${base.includes('?') ? '&' : '?'}redirect_to=${encodeURIComponent(returnTo)}`;

/**
 * Inserts comments into a list without duplicates: a page may repeat a comment the box already shows (one the member
 * just published, or a page asked again after a change).
 *
 * @template {{ _id: string }} T
 * @param {T[]} current
 * @param {T[]} incoming
 * @param {'append'|'prepend'} [where='append']
 * @returns {T[]}
 */
export const mergeComments = (current, incoming, where = 'append') => {
    const list = Array.isArray(current) ? current.slice() : [];
    const seen = new Set(list.map((item) => item?._id));
    const fresh = (Array.isArray(incoming) ? incoming : []).filter((item) => item?._id && !seen.has(item._id) && seen.add(item._id));
    return where === 'prepend' ? fresh.concat(list) : list.concat(fresh);
};

/**
 * A comment's text without the GIF notation, for the composer of an edit (the GIF stays as it was unless removed).
 *
 * @param {unknown} text
 * @returns {{ text: string, gif: string|null }}
 */
export const splitGif = (text) => {
    const source = typeof text === 'string' ? text : '';
    const match = source.match(/!\[GIF\]\(giphy\|[a-zA-Z0-9]+(?:\|[^)]*)?\)/);
    return {
        text: (match ? source.replace(match[0], '') : source).trim(),
        gif: match ? match[0] : null
    };
};

// ---- Live view (inlineBox.live.js) ---------------------------------------------------------------------------

/** Messages shown when the reader joins: the latest ones of the thread. */
export const LIVE_HISTORY = 50;

/** The reactions of the live thread, as in the drawer. */
export const REACTIONS = Object.freeze(['❤️', '👍', '😂', '😮', '😢', '🙏']);

/** How close to the end of the list (px) the reader counts as following the conversation. */
const FOLLOW_MARGIN = 120;

/**
 * The watchers line: "1 watcher active" or "N watchers active".
 *
 * @param {number} watchers
 * @param {(key: string) => string} t
 * @returns {string}
 */
export const watchersText = (watchers, t) => {
    const count = Number.isFinite(watchers) && watchers > 0 ? Math.floor(watchers) : 0;
    return count === 1 ? t('oneWatcherActive') : `${count} ${t('watchersActive')}`;
};

/**
 * Who is typing, without the reader: "Ana is typing", "Ana, Luis are typing", or '' for nobody.
 *
 * @param {Array<{ name?: string, author?: string }>} typingUsers
 * @param {string|null} selfAuthor
 * @param {(key: string) => string} t
 * @returns {string}
 */
export const typingText = (typingUsers, selfAuthor, t) => {
    const names = (Array.isArray(typingUsers) ? typingUsers : [])
        .filter((user) => user && (!selfAuthor || user.author !== selfAuthor))
        .map((user) => String(user.name || '').trim())
        .filter(Boolean);
    if (names.length === 0) return '';
    return `${names.join(', ')} ${t(names.length === 1 ? 'isTyping' : 'areTyping')}…`;
};

/**
 * Whether a scrolled list is at (or near) its end.
 *
 * @param {{ scrollHeight: number, scrollTop: number, clientHeight: number }} list
 * @returns {boolean}
 */
export const followsEnd = (list) => list.scrollHeight - list.scrollTop - list.clientHeight < FOLLOW_MARGIN;
