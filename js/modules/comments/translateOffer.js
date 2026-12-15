/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/**
 * The two-letter, lower-case primary subtag of a language tag ("pt-BR" → "pt"), or '' when there is none.
 *
 * @param {unknown} tag
 * @returns {string}
 */
export const primaryLanguage = (tag) => {
    if (typeof tag !== 'string') return '';
    const primary = tag.trim().split(/[-_]/)[0].toLowerCase();
    return /^[a-z]{2}$/.test(primary) ? primary : '';
};

/**
 * The reader's language, read synchronously so a comment can be rendered at once: a member's widget language from
 * the profile already loaded, else the browser's language.
 *
 * @param {object|null} profile  The member's loaded profile (null for guests or while it loads).
 * @param {string} browserLanguage navigator.language.
 * @returns {string}
 */
export const readerLanguage = (profile, browserLanguage) =>
    primaryLanguage(profile?.settings?.interface?.defaultLanguage) || primaryLanguage(browserLanguage);

/**
 * Whether a comment gets the Translate link: auto translation is on and the comment is not known to be in the
 * reader's language (an unknown language, "un" or missing, still offers it).
 *
 * @param {boolean} autoTranslate
 * @param {string|undefined} commentLanguage
 * @param {string} reader The reader's language (readerLanguage()).
 * @returns {boolean}
 */
export const offersTranslation = (autoTranslate, commentLanguage, reader) => {
    if (!autoTranslate) return false;
    const comment = primaryLanguage(commentLanguage);
    return !comment || !reader || comment !== reader;
};
