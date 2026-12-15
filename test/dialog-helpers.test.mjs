/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// The widget modal is a dialog: ARIA attributes, a Tab focus trap, and focus returned to the opener on close.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    FOCUSABLE_SELECTOR,
    isFocusable,
    focusableWithin,
    nextTrapTarget,
    applyDialogAria,
    createDialogFocus,
    createBackdropDismiss,
    isKeyboardFocused,
    focusFromCode,
} from '../js/ui/dialog.helpers.js';
import { readFileSync } from 'node:fs';

/** A minimal element: attributes, focus recording, optional children. */
const el = (name, { disabled = false, hidden = false, rendered = true, attrs = {}, children = [] } = {}) => {
    const attributes = new Map(Object.entries(attrs));
    const node = {
        name,
        disabled,
        hidden,
        isConnected: true,
        children,
        focused: 0,
        setAttribute: (k, v) => attributes.set(k, String(v)),
        getAttribute: (k) => (attributes.has(k) ? attributes.get(k) : null),
        removeAttribute: (k) => attributes.delete(k),
        hasAttribute: (k) => attributes.has(k),
        getClientRects: () => (rendered ? [{}] : []),
        querySelectorAll: () => children,
        contains: (other) => other === node || children.includes(other),
        focus() { node.focused += 1; doc.activeElement = node; },
    };
    return node;
};

const doc = { activeElement: null };

test('the focusable selector covers buttons, fields, links and tabindex, not tabindex="-1"', () => {
    for (const part of ['button:not([disabled])', 'input:not([disabled])', 'textarea:not([disabled])', 'select:not([disabled])', 'a[href]', '[tabindex]:not([tabindex="-1"])']) {
        assert.ok(FOCUSABLE_SELECTOR.includes(part), part);
    }
});

test('isFocusable skips disabled, hidden, aria-hidden, tabindex -1 and unrendered elements', () => {
    assert.equal(isFocusable(el('ok')), true);
    assert.equal(isFocusable(el('disabled', { disabled: true })), false);
    assert.equal(isFocusable(el('hidden', { hidden: true })), false);
    assert.equal(isFocusable(el('aria', { attrs: { 'aria-hidden': 'true' } })), false);
    assert.equal(isFocusable(el('minus', { attrs: { tabindex: '-1' } })), false);
    assert.equal(isFocusable(el('display-none', { rendered: false })), false);
    assert.equal(isFocusable(null), false);
});

test('focusableWithin keeps DOM order and drops what cannot take focus', () => {
    const a = el('a');
    const b = el('b', { disabled: true });
    const c = el('c');
    assert.deepEqual(focusableWithin(el('dialog', { children: [a, b, c] })).map((n) => n.name), ['a', 'c']);
    assert.deepEqual(focusableWithin(null), []);
});

test('nextTrapTarget wraps Tab from the last element and Shift+Tab from the first', () => {
    const [a, b, c] = [el('a'), el('b'), el('c')];
    const list = [a, b, c];
    assert.equal(nextTrapTarget(list, c, false), a);
    assert.equal(nextTrapTarget(list, a, true), c);
    assert.equal(nextTrapTarget(list, a, false), null, 'moving forward inside: the browser handles it');
    assert.equal(nextTrapTarget(list, c, true), null);
});

test('nextTrapTarget brings focus back in from outside the dialog, or to the dialog when it has nothing focusable', () => {
    const [a, b] = [el('a'), el('b')];
    const outside = el('outside');
    const dialog = el('dialog');
    assert.equal(nextTrapTarget([a, b], outside, false), a);
    assert.equal(nextTrapTarget([a, b], outside, true), b);
    assert.equal(nextTrapTarget([], outside, false, dialog), dialog);
});

test('applyDialogAria marks a modal dialog labelled by its title', () => {
    const dialog = el('dialog');
    applyDialogAria(dialog, { titleId: 'ql-modal-title', hasTitle: true });
    assert.equal(dialog.getAttribute('role'), 'dialog');
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    assert.equal(dialog.getAttribute('aria-labelledby'), 'ql-modal-title');
    assert.equal(dialog.getAttribute('tabindex'), '-1');
});

test('applyDialogAria drops aria-labelledby when the title is empty, and can use a label instead', () => {
    const dialog = el('dialog');
    applyDialogAria(dialog, { titleId: 'ql-modal-title', hasTitle: true });
    applyDialogAria(dialog, { titleId: 'ql-modal-title', hasTitle: false });
    assert.equal(dialog.getAttribute('aria-labelledby'), null);
    assert.equal(dialog.getAttribute('aria-label'), null);
    applyDialogAria(dialog, { hasTitle: false, label: 'Report' });
    assert.equal(dialog.getAttribute('aria-label'), 'Report');
});

test('open moves focus into the dialog and close gives it back to the opener', () => {
    const opener = el('opener');
    const first = el('first');
    const dialog = el('dialog', { children: [first] });
    const focus = createDialogFocus({ getDialog: () => dialog, doc });

    doc.activeElement = opener;
    focus.open();
    assert.equal(doc.activeElement, dialog);
    assert.equal(focus.isOpen(), true);

    focus.close();
    assert.equal(doc.activeElement, opener);
    assert.equal(focus.isOpen(), false);
});

test('opening again while open (edit -> report) keeps the first opener', () => {
    const opener = el('opener');
    const inside = el('inside');
    const dialog = el('dialog', { children: [inside] });
    const focus = createDialogFocus({ getDialog: () => dialog, doc });

    doc.activeElement = opener;
    focus.open();
    inside.focus();
    focus.open();
    focus.close();
    assert.equal(doc.activeElement, opener);
});

test('close does not focus an opener that left the document', () => {
    const opener = el('opener');
    const dialog = el('dialog');
    const focus = createDialogFocus({ getDialog: () => dialog, doc });

    doc.activeElement = opener;
    focus.open();
    opener.isConnected = false;
    focus.close();
    assert.equal(opener.focused, 0);
});

test('Tab on the last element wraps to the first; Shift+Tab on the first wraps to the last', () => {
    const [a, b] = [el('a'), el('b')];
    const dialog = el('dialog', { children: [a, b] });
    const focus = createDialogFocus({ getDialog: () => dialog, doc });
    focus.open();

    let prevented = 0;
    const key = (shiftKey) => ({ key: 'Tab', shiftKey, preventDefault: () => { prevented += 1; } });

    b.focus();
    assert.equal(focus.handleKeydown(key(false)), true);
    assert.equal(doc.activeElement, a);

    assert.equal(focus.handleKeydown(key(true)), true);
    assert.equal(doc.activeElement, b);
    assert.equal(prevented, 2);

    a.focus();
    assert.equal(focus.handleKeydown(key(false)), false, 'a -> b stays inside: not handled');
});

test('the trap ignores other keys and does nothing while closed', () => {
    const a = el('a');
    const dialog = el('dialog', { children: [a] });
    const focus = createDialogFocus({ getDialog: () => dialog, doc });
    const event = { key: 'Tab', shiftKey: false, preventDefault() {} };
    assert.equal(focus.handleKeydown(event), false);
    focus.open();
    assert.equal(focus.handleKeydown({ key: 'Enter' }), false);
});

test('backdrop: a press released on the backdrop after starting elsewhere does not close', () => {
    const backdrop = {};
    const sheet = {};
    let closed = 0;
    let prevented = 0;
    const d = createBackdropDismiss({ isBackdrop: (t) => t === backdrop, close: () => { closed += 1; } });
    const ctx = (target) => ({ target, preventDefault: () => { prevented += 1; } });

    // Long press on a comment opened the sheet: no pointerdown reached the backdrop, the release does.
    d.click({ target: backdrop });
    d.contextMenu(ctx(backdrop));
    assert.equal(closed, 0);
    assert.equal(prevented, 1, 'the native menu is still suppressed over the backdrop');

    // A press inside the sheet released on the backdrop (a drag out) does not close either.
    d.pointerDown({ target: sheet });
    d.click({ target: backdrop });
    assert.equal(closed, 0);

    // A tap that starts and ends on the backdrop closes.
    d.pointerDown({ target: backdrop });
    d.click({ target: backdrop });
    assert.equal(closed, 1);

    // A long press on the backdrop itself closes once (contextmenu), and the following click does not close twice.
    d.pointerDown({ target: backdrop });
    d.contextMenu(ctx(backdrop));
    d.click({ target: backdrop });
    assert.equal(closed, 2);

    // Clicks inside the sheet never close.
    d.pointerDown({ target: sheet });
    d.click({ target: sheet });
    assert.equal(closed, 2);
});

test('keyboard focus is :focus-visible; a click, a missing element or an old engine is not', () => {
    const withFocusVisible = (visible) => ({ matches: (sel) => sel === ':focus-visible' && visible });
    assert.equal(isKeyboardFocused(withFocusVisible(true)), true);
    assert.equal(isKeyboardFocused(withFocusVisible(false)), false);
    assert.equal(isKeyboardFocused(null), false);
    assert.equal(isKeyboardFocused({}), false);
    assert.equal(isKeyboardFocused({ matches: () => { throw new SyntaxError('unknown pseudo-class'); } }), false);
});

// ---------------------------------------------------------------------------
// Focus from code: no focus ring (the "Comments" heading of the thread)
// ---------------------------------------------------------------------------

test('focusFromCode focuses without scrolling and without a focus ring', () => {
    const calls = [];
    const node = { focus: (options) => calls.push(options) };
    assert.equal(focusFromCode(node), true);
    assert.deepEqual(calls, [{ preventScroll: true, focusVisible: false }]);
});

test('focusFromCode falls back to a plain focus, and ignores what cannot take focus', () => {
    const calls = [];
    const node = { focus: (options) => { calls.push(options); if (options) throw new TypeError('no options'); } };
    assert.equal(focusFromCode(node), true);
    assert.deepEqual(calls, [{ preventScroll: true, focusVisible: false }, undefined]);
    assert.equal(focusFromCode({ focus: () => { throw new Error('gone'); } }), false);
    assert.equal(focusFromCode(null), false);
    assert.equal(focusFromCode({}), false);
});

test('a focus from code shows no ring in the drawer and in the page, and the keyboard still gets one', () => {
    const css = (file) => readFileSync(new URL(`../css/${file}`, import.meta.url), 'utf8');
    const misc = css('misc.css');
    assert.match(
        misc,
        /:is\(#ql-root, #ql-inline-root\) \[tabindex="-1"\]:focus:not\(:focus-visible\) \{\s*outline: none;/,
        'both roots: the drawer\'s (#ql-root) and the thread in the page (#ql-inline-root)'
    );
    const inline = css('inline-thread.css');
    // The comments box's heading (focused when the reader opens the comments or follows a link).
    assert.match(inline, /\.ql-box__title:focus:not\(:focus-visible\) \{\s*outline: none;/);
    assert.match(inline, /\.ql-box :is\(button, textarea, \[tabindex\]\):focus-visible \{\s*outline: 2px solid/, 'the keyboard ring stays');
    assert.doesNotMatch(inline, /\.ql-box__title:focus \{/, 'no rule removes the ring for every focus');
});

