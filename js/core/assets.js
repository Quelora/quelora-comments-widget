/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/core/assets.js */
/**
 * @module Core/Assets
 * @description Asset URLs from the server (avatar frames, item images) and the values they end up in.
 *
 * The server sends asset paths relative to `assetBaseUrl`, with or without a leading slash (`/gamification/a.png`
 * from the WordPress plugin, `assets/a.png` from older clouds). Every place joins them the same way, with exactly
 * one `/` (WG1), and puts them into CSS through {@link cssUrl}, so a path can never close the `url()` or the
 * attribute it sits in.
 *
 * No DOM access and no imports: the functions are pure and testable under Node.
 */

/** Characters `encodeURIComponent` leaves alone that would end a CSS `url("…")` or an HTML attribute. */
const CSS_URL_UNSAFE = /["'()\\<>\s]/g;

/** The percent escapes of the characters `encodeURIComponent` does not encode. */
const PERCENT = { "'": '%27', '(': '%28', ')': '%29' };

/**
 * The URL of an asset: an absolute `http(s)` URL is kept; any other path is joined to the base with exactly one `/`.
 *
 * @param {unknown} base - `assetBaseUrl` (with or without a trailing slash; empty for the page's origin).
 * @param {unknown} path - The asset path the server sent.
 * @returns {string} The URL, or `''` when there is no path.
 */
export const assetUrl = (base, path) => {
    if (typeof path !== 'string') return '';
    const trimmed = path.trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    const root = typeof base === 'string' ? base.trim().replace(/\/+$/, '') : '';
    return `${root}/${trimmed.replace(/^\/+/, '')}`;
};

/**
 * A CSS `url("…")` value for a URL, with the characters that could end the value or its attribute percent-encoded.
 *
 * @param {unknown} url - The URL.
 * @returns {string} `url("…")`, or `none` when there is no URL.
 */
export const cssUrl = (url) => {
    if (typeof url !== 'string' || !url) return 'none';
    const safe = url.replace(CSS_URL_UNSAFE, (c) => PERCENT[c] || encodeURIComponent(c));
    return `url("${safe}")`;
};

/**
 * The CSS background of an asset: `cssUrl(assetUrl(base, path))`, or `''` when there is no path.
 *
 * @param {unknown} base
 * @param {unknown} path
 * @returns {string}
 */
export const assetBackground = (base, path) => {
    const url = assetUrl(base, path);
    return url ? cssUrl(url) : '';
};

/**
 * A member's name color (`profile.nameColor`, WG3): a `#RRGGBB` value, or `''` for anything else.
 *
 * @param {unknown} value
 * @returns {string}
 */
export const nameColor = (value) => (typeof value === 'string' && /^#[0-9A-Fa-f]{6}$/.test(value) ? value : '');

export default { assetUrl, cssUrl, assetBackground, nameColor };
