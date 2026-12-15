/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/ui/drawer.helpers.js */
/**
 * @module UI/DrawerHelpers
 * @description Drawer steps that need no DOM, kept apart so they can be tested in Node.
 */

/**
 * Viewport width (px) from which the widget uses its desktop layout: drawers become side panels, modals become
 * centered dialogs, and the thread may be shown in the page (`thread.inlineDesktop`, see `threadHost.js`). Below it
 * drawers are bottom sheets. One constant, so the drawer and the thread in the page switch at the same width.
 *
 * @type {number}
 */
export const DESKTOP_BREAKPOINT = 769;

/**
 * Runs a drawer's `afterRender` hook once the script that builds the drawer has finished.
 *
 * The drawers of `js/ui/drawers.js` are built while their module is evaluated, and that module sits in an import
 * cycle (utils → ui → drawers → utils). Rollup puts the cycle in one chunk, in an order that depends on the entry
 * points, so a hook run from the constructor can read an import that is not initialised yet (a ReferenceError).
 * A microtask starts after the chunk has been evaluated, as one chunk evaluates in a single job. The hook may be
 * async: a rejection is reported like a throw, instead of escaping as an unhandled rejection.
 *
 * @param {Function} hook     The hook; `this` is the drawer.
 * @param {Object}   drawer   The drawer.
 * @param {Function} [report] Receives an error the hook throws or rejects with.
 * @returns {Promise<void>} Settles once the hook has run (or failed and been reported).
 */
export function scheduleAfterRender(hook, drawer, report = (error) => console.error(error)) {
    return Promise.resolve()
        .then(() => hook.call(drawer))
        .then(() => undefined, report);
}
