/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/ui/components/gif.attribution.js */
/**
 * @module UI/Components/GifAttribution
 * @description The "Powered by GIPHY" line of the GIF picker. GIPHY's API terms ask every app that shows its results
 * to credit GIPHY where the results appear. Text, translated, with the brand name kept as is; no GIPHY artwork ships
 * with the widget. No DOM globals, so it runs under Node tests.
 * @version 1.0.0
 */

/** CSS class of the attribution line. */
export const GIPHY_ATTRIBUTION_CLASS = 'ql-gif-attribution';

/** Used when the locale has no `poweredByGiphy` text, or a text that lost the brand name. */
export const GIPHY_ATTRIBUTION_FALLBACK = 'Powered by GIPHY';

/**
 * The attribution text in the member's language. A translation must keep the name "GIPHY"; otherwise (a missing key
 * answered with the key itself, an empty string) the English line is used, so the credit is never lost.
 *
 * @param {(key: string) => unknown} [translate]
 * @returns {string}
 */
export const giphyAttributionText = (translate) => {
    const text = typeof translate === 'function' ? translate('poweredByGiphy') : '';
    return typeof text === 'string' && text.includes('GIPHY') ? text.trim() : GIPHY_ATTRIBUTION_FALLBACK;
};

/**
 * Builds the attribution line shown at the foot of the GIF picker panel.
 *
 * @param {Document} doc
 * @param {(key: string) => unknown} [translate]
 * @returns {HTMLElement}
 */
export const createGiphyAttribution = (doc, translate) => {
    const line = doc.createElement('div');
    line.className = GIPHY_ATTRIBUTION_CLASS;
    line.textContent = giphyAttributionText(translate);
    return line;
};
