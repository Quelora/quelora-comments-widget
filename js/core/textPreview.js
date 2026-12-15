/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/core/textPreview.js */
/**
 * @module Core/TextPreview
 * @description Safe previews of comment text outside the thread (profile lists, activity feed, toasts).
 *
 * Comment text is stored as written, with GIFs as the markdown notation `![GIF](giphy|<id>)`. The thread renders it
 * with the WASM markdown parser; previews that are not parsed (or until the parser answers) use these helpers, so
 * the reader never sees the raw notation:
 *
 * - {@link renderPreviewHtml}: escaped text, each GIF as a small `<img class="ql-gif-thumb">` from the same Giphy
 *   URL the parser uses (`lib.rs::giphy_html`).
 * - {@link previewPlainText}: escaped text, each GIF as a short label (for one-line toasts).
 * - {@link withoutGifImages}: the parser's HTML with each GIF replaced by a short label, for a site whose GIF switch
 *   (`comments.allowGif`) is off, so a GIF written in a comment makes no request to Giphy.
 *
 * A notation cut off at the end of a server-truncated preview (`… ![GIF](giph`) is dropped.
 *
 * No DOM access and no imports: the functions are pure and testable under Node.
 *
 * @version 1.0.0
 */

/** Same notation as `GIPHY_REGEX` in the markdown parser and `GIPHY_NOTATION_REGEX` in `utils.js`. */
const GIPHY_NOTATION_SOURCE = '!\\[GIF\\]\\(giphy\\|([a-zA-Z0-9]+)(?:\\|[^)]*)?\\)';

/** Start of the notation, used to drop an incomplete one at the end of a truncated text. */
const GIPHY_NOTATION_START = '![GIF](giphy|';

/** Same CDN URL as the parser's GIF output. */
const GIPHY_CDN_BASE = 'https://media.giphy.com/media';

/**
 * A GIF in the parser's HTML output (`lib.rs::giphy_html`): one container around one Giphy image.
 */
const PARSED_GIF_REGEX = /<div class="gif-container"><img [^>]*><\/div>/g;

/** The label a GIF is shown as while GIFs are off. */
const GIF_LABEL = '[GIF]';

/**
 * Escapes the five HTML-significant characters.
 *
 * @param {unknown} text
 * @returns {string}
 */
export const escapeHtml = (text) => {
    if (text === null || text === undefined) return '';
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
};

/**
 * Removes an incomplete GIF notation at the very end of the text (a preview truncated by the server).
 *
 * @param {string} text
 * @returns {string}
 */
const _dropTrailingPartialNotation = (text) => {
    const start = text.lastIndexOf('![');
    if (start === -1) return text;
    const tail = text.slice(start);
    if (tail.includes(')')) return text;
    const isPartial = GIPHY_NOTATION_START.startsWith(tail) || tail.startsWith(GIPHY_NOTATION_START);
    return isPartial ? text.slice(0, start) : text;
};

/**
 * Splits comment text into text and GIF segments.
 *
 * @param {unknown} text
 * @returns {Array<{type: 'text', value: string} | {type: 'gif', id: string}>}
 */
export const splitGifNotation = (text) => {
    if (typeof text !== 'string' || text === '') return [];
    const source = _dropTrailingPartialNotation(text);
    const regex = new RegExp(GIPHY_NOTATION_SOURCE, 'g');
    const segments = [];
    let last = 0;
    let match;
    while ((match = regex.exec(source)) !== null) {
        if (match.index > last) segments.push({ type: 'text', value: source.slice(last, match.index) });
        segments.push({ type: 'gif', id: match[1] });
        last = match.index + match[0].length;
    }
    if (last < source.length) segments.push({ type: 'text', value: source.slice(last) });
    return segments;
};

/**
 * Whether the text holds at least one GIF notation.
 *
 * @param {unknown} text
 * @returns {boolean}
 */
export const hasGifNotation = (text) => typeof text === 'string' && new RegExp(GIPHY_NOTATION_SOURCE).test(text);

/**
 * Walks the segments, keeping at most `maxLength` characters of text (GIFs count as none).
 *
 * @param {ReturnType<typeof splitGifNotation>} segments
 * @param {number} maxLength
 * @returns {{segments: ReturnType<typeof splitGifNotation>, truncated: boolean}}
 */
const _limit = (segments, maxLength) => {
    if (!Number.isFinite(maxLength) || maxLength < 0) return { segments, truncated: false };
    const kept = [];
    let budget = maxLength;
    for (const segment of segments) {
        if (segment.type === 'gif') {
            if (budget <= 0 && kept.length) return { segments: kept, truncated: true };
            kept.push(segment);
            continue;
        }
        if (segment.value.length <= budget) {
            kept.push(segment);
            budget -= segment.value.length;
            continue;
        }
        if (budget > 0) kept.push({ type: 'text', value: segment.value.slice(0, budget) });
        return { segments: kept, truncated: true };
    }
    return { segments: kept, truncated: false };
};

/**
 * Builds the URL of a Giphy GIF from its id (alphanumeric only, enforced by the notation).
 *
 * @param {string} id
 * @returns {string}
 */
export const giphyUrl = (id) => `${GIPHY_CDN_BASE}/${encodeURIComponent(id)}/giphy.gif`;

/**
 * HTML preview of comment text: escaped text, GIFs as small thumbnails.
 *
 * @param {unknown} text - Raw comment text.
 * @param {{maxLength?: number, ellipsis?: string, gifClass?: string, gifs?: boolean}} [options]
 *   `maxLength`: characters of text to keep (GIFs not counted); `ellipsis`: appended when cut (default none);
 *   `gifs`: false while the site's GIF switch is off, which shows each GIF as a label and loads nothing from Giphy.
 * @returns {string} Safe HTML.
 */
export const renderPreviewHtml = (text, options = {}) => {
    const { maxLength = Infinity, ellipsis = '', gifClass = 'ql-gif-thumb', gifs = true } = options;
    const { segments, truncated } = _limit(splitGifNotation(text), maxLength);
    const gifHtml = (id) => (gifs
        ? `<img class="${escapeHtml(gifClass)}" src="${giphyUrl(id)}" alt="GIF" loading="lazy" data-giphy-id="${escapeHtml(id)}">`
        : escapeHtml(GIF_LABEL));
    const html = segments.map((segment) => (segment.type === 'gif'
        ? gifHtml(segment.id)
        : escapeHtml(segment.value))).join('');
    return truncated ? `${html}${escapeHtml(ellipsis)}` : html;
};

/**
 * Plain-text preview of comment text, HTML-escaped: GIFs become `gifLabel`.
 *
 * @param {unknown} text - Raw comment text.
 * @param {{maxLength?: number, ellipsis?: string, gifLabel?: string}} [options]
 * @returns {string} Escaped text.
 */
export const previewPlainText = (text, options = {}) => {
    const { maxLength = Infinity, ellipsis = '', gifLabel = '[GIF]' } = options;
    const plain = splitGifNotation(text)
        .map((segment) => (segment.type === 'gif' ? gifLabel : segment.value))
        .join('')
        .replace(/\s+/g, ' ')
        .trim();
    if (Number.isFinite(maxLength) && maxLength >= 0 && plain.length > maxLength) {
        return escapeHtml(plain.slice(0, maxLength) + ellipsis);
    }
    return escapeHtml(plain);
};

/**
 * The parser's HTML with each GIF replaced by a short label, for a site whose GIF switch is off: the stored text keeps
 * its GIF, but the reader's browser asks Giphy for nothing.
 *
 * @param {string} html - Output of the markdown parser.
 * @returns {string}
 */
export const withoutGifImages = (html) => (typeof html === 'string'
    ? html.replace(PARSED_GIF_REGEX, `<span class="ql-gif-off">${escapeHtml(GIF_LABEL)}</span>`)
    : html);

const TextPreview = {
    escapeHtml,
    splitGifNotation,
    hasGifNotation,
    giphyUrl,
    renderPreviewHtml,
    previewPlainText,
    withoutGifImages,
};

export default TextPreview;
