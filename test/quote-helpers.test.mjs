/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// Quote tool: the quoted range is painted with a CSS Custom Highlight (native selection where the API is missing),
// the handles sit beside the range's boundaries instead of over its glyphs, a drag is clamped to the source comment
// and the popup keeps its place (above the range when there is room, below otherwise).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    HIGHLIGHT_NAME,
    HANDLE,
    paintMode,
    eventPoint,
    caretLineLeft,
    handleBox,
    grabOffset,
    dragTarget,
    clampSide,
    clampSideByHeight,
    isQuotable,
    popupPosition,
    labelOr,
    hidesOnDrawerChange
} from '../js/modules/features/quote.helpers.js';

const quoteCss = fs.readFileSync(new URL('../css/quote.css', import.meta.url), 'utf8');

test('the Highlight API is used when CSS.highlights and Highlight exist', () => {
    const highlights = { set() {}, delete() {} };
    assert.equal(paintMode({ CSS: { highlights }, Highlight: function Highlight() {} }), 'highlight');
});

test('without the Highlight API the native selection paints the range', () => {
    assert.equal(paintMode({}), 'selection');
    assert.equal(paintMode({ CSS: {} }), 'selection');
    assert.equal(paintMode({ CSS: { highlights: { set() {}, delete() {} } } }), 'selection');
    assert.equal(paintMode({ CSS: { highlights: {} }, Highlight: function Highlight() {} }), 'selection');
    assert.equal(paintMode(undefined), 'selection');
});

test('the stylesheet paints the highlight the script registers', () => {
    assert.match(quoteCss, new RegExp(`::highlight\\(${HIGHLIGHT_NAME}\\)\\s*\\{[^}]*background-color`));
});

test('the native selection fallback makes the source selectable and paints its selection', () => {
    // The drawer sets user-select: none; the old rule targeted .comment-text, which the thread body never has.
    assert.match(quoteCss, /\.ql-quote-source \*[^{]*\{[^}]*user-select: text/);
    assert.match(quoteCss, /\.ql-quote-source::selection/);
    assert.doesNotMatch(quoteCss, /\.comment-text/);
});

test('the highlight and the handles use theme variables', () => {
    assert.match(quoteCss, /::highlight\(ql-quote\)\s*\{[^}]*var\(--ql-primary-color/);
    assert.match(quoteCss, /--ql-quote-handle-color: var\(--ql-primary-strong, var\(--ql-primary-color/);
});

test('the stylesheet sizes match the geometry the script assumes', () => {
    assert.match(quoteCss, new RegExp(`--ql-quote-caret-width: ${HANDLE.CARET_WIDTH}px`));
    assert.match(quoteCss, new RegExp(`--ql-quote-knob-size: ${HANDLE.KNOB_SIZE}px`));
});

test('a mouse event at x = 0 still has a point', () => {
    assert.deepEqual(eventPoint({ clientX: 0, clientY: 12 }), { x: 0, y: 12 });
});

test('a touch event uses its first touch, a touchend its changed touch', () => {
    assert.deepEqual(eventPoint({ touches: [{ clientX: 5, clientY: 6 }] }), { x: 5, y: 6 });
    assert.deepEqual(eventPoint({ touches: [], changedTouches: [{ clientX: 7, clientY: 8 }] }), { x: 7, y: 8 });
    assert.equal(eventPoint({ touches: [] }), null);
    assert.equal(eventPoint(null), null);
});

test('the caret lines never cover the first or last selected glyph', () => {
    const w = HANDLE.CARET_WIDTH;
    // Left to right: the first glyph starts at x = 100 (line at 98..100), the last ends at x = 200 (line at 200..202).
    assert.equal(caretLineLeft(100, true, false), 100 - w);
    assert.equal(caretLineLeft(200, false, false), 200);
    // Right to left: the first glyph ends at x = 200 (line at 200..202), the last starts at x = 100 (line at 98..100).
    assert.equal(caretLineLeft(200, true, true), 200);
    assert.equal(caretLineLeft(100, false, true), 100 - w);
});

test('a handle box is the boundary line, in document coordinates', () => {
    const caret = { x: 40, top: 100, bottom: 120 };
    assert.deepEqual(handleBox(caret, true, { x: 0, y: 300 }), { left: 38, top: 400, height: 20 });
    assert.deepEqual(handleBox(caret, false, { x: 5, y: 0 }), { left: 45, top: 100, height: 20 });
    assert.equal(handleBox({ x: 0, top: 10, bottom: 5 }, true, { x: 0, y: 0 }).height, 0);
});

test('a drag follows the caret line, not the finger on the knob', () => {
    // End handle: line 200..202 x 100..120; the finger grabbed the knob 16 px below the line's middle.
    const line = { left: 200, top: 100, height: 20 };
    const offset = grabOffset({ x: 203, y: 126 }, line);
    assert.deepEqual(offset, { dx: 2, dy: 16 });
    // Moved 30 px right and one 20 px line down: the caret asked for is on the next line, at the line's middle.
    assert.deepEqual(dragTarget({ x: 233, y: 146 }, offset), { x: 231, y: 130 });
    assert.deepEqual(dragTarget({ x: 1, y: 2 }, null), { x: 1, y: 2 });
});

test('a caret before or after the source comment is clamped to its edge', () => {
    assert.equal(clampSide(-1), 'start');
    assert.equal(clampSide(0), 'inside');
    assert.equal(clampSide(1), 'end');
});

test('a point with no caret is clamped by its height against the source', () => {
    const rect = { top: 100, bottom: 200 };
    assert.equal(clampSideByHeight(50, rect), 'start');
    assert.equal(clampSideByHeight(250, rect), 'end');
    assert.equal(clampSideByHeight(150, rect), null);
});

test('a range is quotable only while it holds visible text', () => {
    assert.equal(isQuotable('a'), true);
    assert.equal(isQuotable('  hola '), true);
    assert.equal(isQuotable(''), false); // A boundary dragged past the other one collapses the range.
    assert.equal(isQuotable(' \n\t'), false);
    assert.equal(isQuotable(undefined), false);
});

test('the popup is centred above the range when there is room for it and the start knob', () => {
    const p = popupPosition({
        start: { left: 100, top: 300 },
        end: { right: 300, bottom: 360 },
        width: 120,
        height: 36,
        viewportWidth: 400,
        scroll: { x: 0, y: 1000 }
    });
    assert.equal(p.placement, 'above');
    assert.equal(p.left, 140);
    assert.equal(p.top, 1000 + 300 - 36 - HANDLE.KNOB_SIZE - 10);
});

test('the popup goes below the range, clear of the end knob, near the top of the viewport', () => {
    const p = popupPosition({
        start: { left: 100, top: 70 },
        end: { right: 300, bottom: 140 },
        width: 120,
        height: 36,
        viewportWidth: 400,
        scroll: { x: 0, y: 0 }
    });
    assert.equal(p.placement, 'below');
    assert.equal(p.top, 140 + HANDLE.KNOB_SIZE + 10);
});

test('the popup stays inside the viewport', () => {
    const base = { width: 120, height: 36, viewportWidth: 400, scroll: { x: 0, y: 0 }, start: { top: 300 }, end: { bottom: 320 } };
    assert.equal(popupPosition({ ...base, start: { ...base.start, left: 0 }, end: { ...base.end, right: 20 } }).left, 10);
    assert.equal(popupPosition({ ...base, start: { ...base.start, left: 380 }, end: { ...base.end, right: 400 } }).left, 270);
    // Clamped in viewport coordinates, then moved by the horizontal scroll.
    assert.equal(popupPosition({ ...base, scroll: { x: 50, y: 0 }, start: { ...base.start, left: 0 }, end: { ...base.end, right: 20 } }).left, 60);
});

test('labels come from the locale, with a fallback while the key is missing', () => {
    assert.equal(labelOr('Citar', 'Quote'), 'Citar');
    assert.equal(labelOr('{{quote}}', 'Quote'), 'Quote');
    assert.equal(labelOr('', 'Close'), 'Close');
    assert.equal(labelOr(undefined, 'Close'), 'Close');
});

test('the tool hides when the drawer that holds the comment closes or is stacked over', () => {
    const source = {};
    const drawer = { contains: (node) => node === source };
    const other = { contains: () => false };
    assert.equal(hidesOnDrawerChange({ id: 'ql-comments', state: 'closed' }, drawer, source), true);
    assert.equal(hidesOnDrawerChange({ id: 'ql-comments', state: 'hide' }, drawer, source), true);
    assert.equal(hidesOnDrawerChange({ id: 'x', state: 'closed' }, null, source), true);
    assert.equal(hidesOnDrawerChange({ id: 'ql-likes', state: 'closed' }, other, source), false);
    assert.equal(hidesOnDrawerChange({ id: 'ql-comments', state: 'open' }, drawer, source), false);
    assert.equal(hidesOnDrawerChange({ id: 'ql-comments', state: 'closed' }, drawer, null), false);
});

test('every locale has the popup labels', () => {
    const dir = new URL('../js/locales/', import.meta.url);
    for (const lang of fs.readdirSync(dir)) {
        const common = JSON.parse(fs.readFileSync(new URL(`${lang}/common.json`, dir), 'utf8'));
        const strings = common.translations || common;
        assert.ok(findKey(strings, 'quote'), `${lang}: quote`);
        assert.ok(findKey(strings, 'close'), `${lang}: close`);
    }
});

function findKey(obj, key) {
    if (!obj || typeof obj !== 'object') return false;
    if (typeof obj[key] === 'string' && obj[key].trim()) return true;
    return Object.values(obj).some((value) => findKey(value, key));
}
