/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/ui/dialog.helpers.js */
/**
 * @module UI/DialogHelpers
 * @description Dialog semantics and keyboard focus handling for the widget modal: the ARIA attributes of a modal
 * dialog, a Tab / Shift+Tab focus trap, and returning focus to the element that opened the dialog.
 * No imports and no globals, so it runs (and is tested) without a browser.
 * @version 1.0.0
 */

/** Elements that can take keyboard focus. */
export const FOCUSABLE_SELECTOR = [
    'a[href]',
    'area[href]',
    'button:not([disabled])',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    'iframe',
    '[contenteditable="true"]',
    '[tabindex]:not([tabindex="-1"])'
].join(',');

/**
 * `true` when `el` can take focus right now: not disabled, not hidden, rendered.
 *
 * @param {Element|null|undefined} el
 * @returns {boolean}
 */
export const isFocusable = (el) => {
    if (!el || typeof el.focus !== 'function') return false;
    if (el.disabled || el.hidden) return false;
    const attr = (name) => (typeof el.getAttribute === 'function' ? el.getAttribute(name) : null);
    if (attr('aria-hidden') === 'true' || attr('tabindex') === '-1') return false;
    if (typeof el.getClientRects === 'function' && el.getClientRects().length === 0) return false;
    return true;
};

/**
 * The focusable elements inside `container`, in DOM order.
 *
 * @param {Element|null} container
 * @returns {Element[]}
 */
export const focusableWithin = (container) => {
    if (!container || typeof container.querySelectorAll !== 'function') return [];
    return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter(isFocusable);
};

/**
 * Where Tab (or Shift+Tab) must move focus to keep it inside the dialog.
 * Returns `null` when the browser's own move stays inside (no wrap needed).
 *
 * @param {Element[]}    focusables - Focusable elements of the dialog, in order.
 * @param {Element|null} active     - The element that has focus now.
 * @param {boolean}      backwards  - `true` for Shift+Tab.
 * @param {Element|null} [fallback] - What to focus when the dialog has nothing focusable (the dialog itself).
 * @returns {Element|null}
 */
export const nextTrapTarget = (focusables, active, backwards, fallback = null) => {
    if (!focusables.length) return fallback;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const index = focusables.indexOf(active);
    if (index === -1) return backwards ? last : first;
    if (backwards && index === 0) return last;
    if (!backwards && index === focusables.length - 1) return first;
    return null;
};

/**
 * Whether `el` has keyboard focus (`:focus-visible`): focus moved there by Tab or the arrow keys, not by a click or
 * a tap. Engines without `:focus-visible` answer `false`.
 *
 * @param {Element|null|undefined} el
 * @returns {boolean}
 */
export const isKeyboardFocused = (el) => {
    if (!el || typeof el.matches !== 'function') return false;
    try {
        return el.matches(':focus-visible');
    } catch {
        return false;
    }
};

/**
 * Marks `dialog` as a modal dialog labelled by the element with id `titleId`. Without a title the
 * `aria-labelledby` is removed and `label` (if any) is used as `aria-label`.
 *
 * @param {Element}     dialog
 * @param {Object}      [options]
 * @param {string}      [options.titleId] - Id of the visible title.
 * @param {boolean}     [options.hasTitle=true] - Whether the title element has text.
 * @param {string}      [options.label] - Accessible name used when there is no title.
 */
export const applyDialogAria = (dialog, { titleId = '', hasTitle = true, label = '' } = {}) => {
    if (!dialog) return;
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('tabindex', '-1');
    if (titleId && hasTitle) {
        dialog.setAttribute('aria-labelledby', titleId);
        dialog.removeAttribute('aria-label');
    } else {
        dialog.removeAttribute('aria-labelledby');
        if (label) dialog.setAttribute('aria-label', label);
        else dialog.removeAttribute('aria-label');
    }
};

/**
 * Moves focus to `el` from code (not from the reader's keyboard), without scrolling and without a focus ring: the
 * browser would otherwise draw one when the page had no pointer input yet (a deep link). The ring still shows when
 * the reader reaches the element with the keyboard. Browsers without the `focusVisible` option ignore it; the CSS rule
 * `[tabindex="-1"]:focus:not(:focus-visible)` covers them.
 *
 * @param {Element|null} el
 * @returns {boolean} Whether `focus` was called.
 */
export const focusFromCode = (el) => {
    if (!el || typeof el.focus !== 'function') return false;
    try {
        el.focus({ preventScroll: true, focusVisible: false });
    } catch {
        try { el.focus(); } catch { return false; /* the node can no longer take focus */ }
    }
    return true;
};

/**
 * Focus management for one dialog: remembers the opener, moves focus into the dialog, keeps Tab inside it,
 * and gives focus back to the opener on close.
 *
 * @param {Object}             deps
 * @param {() => Element|null} deps.getDialog - Returns the dialog element.
 * @param {Document}           deps.doc       - The document (for `activeElement`).
 * @returns {{ open: (initial?: Element|null) => void, close: () => void, handleKeydown: (event: KeyboardEvent) => boolean, isOpen: () => boolean }}
 */
export const createDialogFocus = ({ getDialog, doc }) => {
    let opener = null;
    let open = false;

    const focus = (el) => {
        if (!el || typeof el.focus !== 'function') return;
        try { el.focus({ preventScroll: true }); } catch { el.focus(); }
    };

    return {
        isOpen: () => open,

        /** Call after the dialog is shown. A second call while open keeps the first opener. */
        open(initial = null) {
            const dialog = getDialog();
            if (!open) {
                const active = doc?.activeElement || null;
                opener = active && dialog && typeof dialog.contains === 'function' && dialog.contains(active) ? null : active;
            }
            open = true;
            focus(initial || dialog);
        },

        /** Call after the dialog is hidden. */
        close() {
            if (!open) return;
            open = false;
            const target = opener;
            opener = null;
            if (target && target.isConnected !== false) focus(target);
        },

        /**
         * Keeps Tab inside the dialog. Returns `true` when it moved focus itself.
         *
         * @param {KeyboardEvent} event
         * @returns {boolean}
         */
        handleKeydown(event) {
            if (!open || !event || event.key !== 'Tab') return false;
            const dialog = getDialog();
            if (!dialog) return false;
            const target = nextTrapTarget(focusableWithin(dialog), doc?.activeElement || null, !!event.shiftKey, dialog);
            if (!target) return false;
            if (typeof event.preventDefault === 'function') event.preventDefault();
            focus(target);
            return true;
        }
    };
};

/**
 * Backdrop dismissal that only counts gestures which STARTED on the backdrop. A long press on a comment opens the
 * sheet while the finger or mouse is still down; when it is released over the backdrop, the browser sends a `click`
 * (mouse) or a `contextmenu` (long press on touch) to the backdrop, and the sheet closed again at once. A press that
 * began elsewhere is now ignored; its `contextmenu` is still prevented so no native menu opens over the sheet.
 *
 * @param {{isBackdrop: (target: unknown) => boolean, close: () => void}} options
 * @returns {{reset: () => void, pointerDown: (e: {target: unknown}) => void, click: (e: {target: unknown}) => void,
 *   contextMenu: (e: {target: unknown, preventDefault: () => void}) => void}}
 */
export const createBackdropDismiss = ({ isBackdrop, close }) => {
    let pressedOnBackdrop = false;
    const consume = (target) => {
        const started = pressedOnBackdrop;
        pressedOnBackdrop = false;
        return started && isBackdrop(target);
    };
    return {
        reset: () => { pressedOnBackdrop = false; },
        pointerDown: (e) => { pressedOnBackdrop = isBackdrop(e.target); },
        click: (e) => { if (consume(e.target)) close(); },
        contextMenu: (e) => {
            if (!isBackdrop(e.target)) return;
            e.preventDefault();
            if (consume(e.target)) close();
        }
    };
};
