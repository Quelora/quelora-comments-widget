/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: quelora/js/modules/features/quote.helpers.js */
/**
 * Pure helpers of the Quote tool (quote.js): geometry of the selection handles and of the popup, the clamping of a
 * dragged boundary to the source comment and the choice of how the quoted range is painted. They take plain numbers
 * and objects, so they run (and are tested) without a DOM.
 */

/** Name of the CSS Custom Highlight that paints the quoted range (`::highlight(ql-quote)` in css/quote.css). */
export const HIGHLIGHT_NAME = 'ql-quote';

/** Geometry of the handles, in px. Mirrors css/quote.css (`--ql-quote-caret-width`, `--ql-quote-knob-size`). */
export const HANDLE = Object.freeze({
    CARET_WIDTH: 2,
    KNOB_SIZE: 12
});

/**
 * How the quoted range is painted: a CSS Custom Highlight where the browser has the API (no native selection, so no
 * native handles or callout menu), otherwise the native selection of the source comment.
 *
 * @param {{ CSS?: any, Highlight?: any }} env - Usually `globalThis`.
 * @returns {'highlight'|'selection'}
 */
export function paintMode(env) {
    const css = env?.CSS;
    const highlights = css?.highlights;
    return highlights && typeof highlights.set === 'function' && typeof highlights.delete === 'function'
        && typeof env.Highlight === 'function'
        ? 'highlight'
        : 'selection';
}

/**
 * The viewport point of a mouse or touch event. `clientX` 0 is a valid coordinate (the old `clientX || touch`
 * dropped it); a `touchend` has no `touches`, only `changedTouches`.
 *
 * @param {{ clientX?: number, clientY?: number, touches?: ArrayLike<any>, changedTouches?: ArrayLike<any> }} e
 * @returns {{ x: number, y: number }|null}
 */
export function eventPoint(e) {
    if (!e) return null;
    const touch = e.touches?.[0] || e.changedTouches?.[0];
    const source = touch || e;
    const { clientX: x, clientY: y } = source;
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

/**
 * Left edge of a handle's caret line. The line sits next to the boundary, on the side away from the selected glyph,
 * so it never covers a selected character: left of the first glyph for the start of a left-to-right run, right of
 * the last glyph for its end, and the reverse in a right-to-left run.
 *
 * @param {number} x - Viewport x of the boundary (edge of the first or last selected glyph).
 * @param {boolean} isStart - Start handle (true) or end handle (false).
 * @param {boolean} [rtl=false] - The boundary is in a right-to-left run.
 * @param {number} [width=HANDLE.CARET_WIDTH]
 * @returns {number}
 */
export function caretLineLeft(x, isStart, rtl = false, width = HANDLE.CARET_WIDTH) {
    const glyphAfterLine = isStart !== rtl; // LTR start, RTL end: the selected glyph is to the right of the line.
    return glyphAfterLine ? x - width : x;
}

/**
 * Document position and size of a handle's caret line.
 *
 * @param {{ x: number, top: number, bottom: number, rtl?: boolean }} caret - Viewport geometry of the boundary.
 * @param {boolean} isStart
 * @param {{ x: number, y: number }} scroll - window.scrollX / scrollY.
 * @returns {{ left: number, top: number, height: number }}
 */
export function handleBox(caret, isStart, scroll) {
    return {
        left: caretLineLeft(caret.x, isStart, Boolean(caret.rtl)) + scroll.x,
        top: caret.top + scroll.y,
        height: Math.max(0, caret.bottom - caret.top)
    };
}

/**
 * Offset between the pointer that grabbed a handle and the middle of that handle's caret line, so that the boundary
 * follows the line, not the finger: the finger sits on the knob, above or below the text.
 *
 * @param {{ x: number, y: number }} pointer - Viewport point of the grab.
 * @param {{ left: number, top: number, height: number }} lineRect - Viewport rect of the caret line.
 * @returns {{ dx: number, dy: number }}
 */
export function grabOffset(pointer, lineRect) {
    return {
        dx: pointer.x - (lineRect.left + HANDLE.CARET_WIDTH / 2),
        dy: pointer.y - (lineRect.top + lineRect.height / 2)
    };
}

/**
 * The point whose caret a drag asks for: the pointer minus the grab offset.
 *
 * @param {{ x: number, y: number }} pointer
 * @param {{ dx: number, dy: number }|null} offset
 * @returns {{ x: number, y: number }}
 */
export function dragTarget(pointer, offset) {
    return offset ? { x: pointer.x - offset.dx, y: pointer.y - offset.dy } : { x: pointer.x, y: pointer.y };
}

/**
 * Where a point outside the source comment is clamped to.
 *
 * @param {number} cmp - Range.comparePoint() of the point against the source's contents: -1 before, 0 inside,
 *   1 after.
 * @returns {'inside'|'start'|'end'}
 */
export function clampSide(cmp) {
    if (cmp < 0) return 'start';
    if (cmp > 0) return 'end';
    return 'inside';
}

/**
 * Where a drag point with no caret under it (outside any text) is clamped to, by its height against the source.
 *
 * @param {number} y - Viewport y of the point.
 * @param {{ top: number, bottom: number }} sourceRect - Viewport rect of the source comment.
 * @returns {'start'|'end'|null} null: beside the comment, keep the current boundary.
 */
export function clampSideByHeight(y, sourceRect) {
    if (y < sourceRect.top) return 'start';
    if (y > sourceRect.bottom) return 'end';
    return null;
}

/**
 * A boundary move is kept only when the range still holds visible text: a start dragged past the end (or the
 * reverse) collapses the candidate range to an empty string.
 *
 * @param {string} text - toString() of the candidate range.
 * @returns {boolean}
 */
export function isQuotable(text) {
    return typeof text === 'string' && /\S/u.test(text);
}

/**
 * Document position of the popup: centred over the range, kept inside the viewport, above the range when there is
 * room for it and the start knob, otherwise below the range and the end knob.
 *
 * @param {Object} o
 * @param {{ left: number, top: number }} o.start - Viewport rect of the first line of the range.
 * @param {{ right: number, bottom: number }} o.end - Viewport rect of the last line of the range.
 * @param {number} o.width - Popup width.
 * @param {number} o.height - Popup height.
 * @param {number} o.viewportWidth
 * @param {{ x: number, y: number }} o.scroll
 * @param {number} [o.margin=10] - Gap between the knob and the popup.
 * @param {number} [o.edge=10] - Minimum distance from the viewport's left and right edges.
 * @param {number} [o.topPadding=50] - Space kept free at the top of the viewport.
 * @param {number} [o.knob=HANDLE.KNOB_SIZE]
 * @returns {{ left: number, top: number, placement: 'above'|'below' }}
 */
export function popupPosition({ start, end, width, height, viewportWidth, scroll, margin = 10, edge = 10, topPadding = 50, knob = HANDLE.KNOB_SIZE }) {
    const centre = start.left + (end.right - start.left) / 2 - width / 2;
    const maxLeft = Math.max(edge, viewportWidth - width - edge);
    const left = Math.max(edge, Math.min(maxLeft, centre)) + scroll.x;

    const gap = knob + margin;
    if (start.top - topPadding > height + knob) {
        return { left, top: start.top - height - gap + scroll.y, placement: 'above' };
    }
    return { left, top: end.bottom + gap + scroll.y, placement: 'below' };
}

/**
 * A translated label, or the fallback while the key is missing (I18n.getTranslation returns `{{key}}` then).
 *
 * @param {string|undefined} translated
 * @param {string} fallback
 * @returns {string}
 */
export function labelOr(translated, fallback) {
    return typeof translated === 'string' && translated.trim() && !/^\{\{\w+\}\}$/.test(translated)
        ? translated
        : fallback;
}

/**
 * Whether a drawer state change must hide the Quote tool: the drawer that holds the quoted comment was closed or
 * hidden (another drawer stacked over it). A drawer element that cannot be found counts as holding it.
 *
 * @param {{ state?: string }|undefined} payload - DRAWER_STATE_CHANGE payload.
 * @param {{ contains: (node: any) => boolean }|null} drawerEl
 * @param {any} source - The quoted comment body, or null when the tool is idle.
 * @returns {boolean}
 */
export function hidesOnDrawerChange(payload, drawerEl, source) {
    if (!source) return false;
    if (payload?.state !== 'closed' && payload?.state !== 'hide') return false;
    return !drawerEl || drawerEl.contains(source);
}
