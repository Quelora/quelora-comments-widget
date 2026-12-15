/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/extensions/gamification/gamification.swipe.js */
/**
 * @module Extensions/Gamification/Swipe
 * @description The arithmetic of the Karma panel's swipe, kept apart from the DOM so it can be tested in Node.
 * The panel slides in from the start side (the left, the right in right-to-left languages), as the cloud panel did
 * (`EDGE_THRESHOLD` 25 px, 30 % of the panel to decide). Distances are "inward": towards the inside of the screen
 * from the start side.
 */

export const SWIPE = {
    /** Width of the screen's start edge where a swipe opens the panel. */
    EDGE: 25,
    /** Movement before a gesture is read as horizontal or vertical (the drawers' own threshold). */
    LOCK: 5,
    /** Part of the panel's width a swipe must cover to open or close it. */
    RATIO: 0.3,
};

/**
 * Whether a touch starts on the screen's start edge.
 *
 * @param {number}  x             - The touch's `clientX`.
 * @param {number}  viewportWidth
 * @param {boolean} rtl
 * @returns {boolean}
 */
export const atStartEdge = (x, viewportWidth, rtl) => (rtl ? x >= viewportWidth - SWIPE.EDGE : x <= SWIPE.EDGE);

/**
 * The movement's direction once it is clear: `horizontal`, `vertical`, or `null` while it is too small.
 *
 * @param {number} dx
 * @param {number} dy
 * @returns {'horizontal'|'vertical'|null}
 */
export const lockDirection = (dx, dy) => {
    if (Math.abs(dx) <= SWIPE.LOCK && Math.abs(dy) <= SWIPE.LOCK) return null;
    return Math.abs(dx) > Math.abs(dy) ? 'horizontal' : 'vertical';
};

/**
 * A horizontal movement measured inward (positive towards the inside of the screen).
 *
 * @param {number}  dx
 * @param {boolean} rtl
 * @returns {number}
 */
export const inward = (dx, rtl) => (rtl ? -dx : dx);

/**
 * Whether a horizontal swipe moves the panel the way it can go: inward to open it, outward to close it.
 *
 * @param {boolean} opening
 * @param {number}  travel  - Inward distance.
 * @returns {boolean}
 */
export const movesPanel = (opening, travel) => (opening ? travel > 0 : travel < 0);

/**
 * How much of the panel is still hidden while the finger drags it: it follows the finger, within the panel.
 *
 * @param {boolean} opening
 * @param {number}  travel  - Inward distance since the touch started.
 * @param {number}  width   - The panel's width.
 * @returns {number} 0 (all shown) to `width` (all hidden).
 */
export const hiddenWidth = (opening, travel, width) => {
    const hidden = opening ? width - travel : -travel;
    return Math.max(0, Math.min(width, hidden));
};

/**
 * Where the panel goes when the finger lifts.
 *
 * @param {boolean} opening
 * @param {number}  travel  - Inward distance since the touch started.
 * @param {number}  width   - The panel's width.
 * @returns {'open'|'closed'}
 */
export const settle = (opening, travel, width) => {
    const threshold = width * SWIPE.RATIO;
    if (opening) return travel > threshold ? 'open' : 'closed';
    return -travel > threshold ? 'closed' : 'open';
};

/**
 * The panel's `transform` for a hidden width: it hides towards the start side.
 *
 * @param {number}  hidden
 * @param {boolean} rtl
 * @returns {string}
 */
export const offsetTransform = (hidden, rtl) => `translateX(${rtl ? hidden : -hidden}px)`;
