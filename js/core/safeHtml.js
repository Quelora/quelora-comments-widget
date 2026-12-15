/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/core/safeHtml.js */
/**
 * @module Core/SafeHtml
 * @description Helpers for values from the API (member names, avatar URLs, colors, ids) that the widget writes into
 * HTML templates set with `innerHTML`.
 *
 * - {@link escapeHtml}: text and quoted attribute values.
 * - {@link safeImageUrl}: an image URL only when it is `http(s)`, a root-relative path or a raster `data:image`.
 * - {@link backgroundImageStyle}: a `background-image` declaration for such a URL (to be escaped as an attribute).
 * - {@link safeCssColor}: a color only in the forms the API sends (hex, a name, `rgb[a]()`/`hsl[a]()`, `var(--…)`).
 * - {@link safeToken}: an icon name or class suffix only of `[A-Za-z0-9_-]`.
 *
 * No DOM access: the functions are pure and testable under Node.
 *
 * @version 1.0.0
 */

import { escapeHtml } from './textPreview.js';
import { cssUrl } from './assets.js';

export { escapeHtml };

const IMAGE_URL_REGEX = /^(?:https?:\/\/|\/(?!\/)|data:image\/(?:png|jpe?g|gif|webp|avif);)/i;
const CSS_COLOR_REGEX = /^(?:#[0-9a-f]{3,8}|[a-z]{3,30}|(?:rgba?|hsla?)\([0-9.,%\s/]+\)|var\(--[a-z0-9-]+\))$/i;
const TOKEN_REGEX = /^[A-Za-z0-9_-]+$/;

/**
 * @param {unknown} url
 * @returns {string} The trimmed URL, or `''` when it is not an allowed image URL.
 */
export const safeImageUrl = (url) => {
    if (typeof url !== 'string') return '';
    const trimmed = url.trim();
    return IMAGE_URL_REGEX.test(trimmed) ? trimmed : '';
};

/**
 * @param {unknown} url
 * @returns {string} `background-image: url("…");`, or `''` when the URL is not allowed. Escape it for an attribute.
 */
export const backgroundImageStyle = (url) => {
    const safe = safeImageUrl(url);
    return safe ? `background-image: ${cssUrl(safe)};` : '';
};

/**
 * @param {unknown} value
 * @param {string} [fallback='']
 * @returns {string}
 */
export const safeCssColor = (value, fallback = '') => {
    if (typeof value !== 'string') return fallback;
    const trimmed = value.trim();
    return CSS_COLOR_REGEX.test(trimmed) ? trimmed : fallback;
};

/**
 * @param {unknown} value
 * @param {string} [fallback='']
 * @returns {string}
 */
export const safeToken = (value, fallback = '') =>
    (typeof value === 'string' && TOKEN_REGEX.test(value) ? value : fallback);

export default { escapeHtml, safeImageUrl, backgroundImageStyle, safeCssColor, safeToken };
