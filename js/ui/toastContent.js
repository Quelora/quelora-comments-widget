/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/**
 * @file toastContent.js
 * @module UI/ToastContent
 * @description
 * How a toast's body reaches the page. A body is text by default: it is written with `textContent`, so a body that
 * holds a server's text (a push notification, an API message) can never become markup. A caller that builds markup
 * from values it escaped itself (the notification router's styled bodies) wraps it with {@link trustedToastHtml},
 * which is the only way to reach `innerHTML`.
 */

/** Marks the objects {@link trustedToastHtml} makes. */
const TRUSTED = Symbol('ql-toast-html');

/**
 * Wraps markup the caller built and escaped itself, for a toast body.
 *
 * @param {string} markup
 * @returns {{ [TRUSTED]: true, html: string }}
 */
export function trustedToastHtml(markup) {
    return Object.freeze({ [TRUSTED]: true, html: String(markup ?? '') });
}

/**
 * Writes a toast body into its element: markup from {@link trustedToastHtml} as HTML, anything else as text.
 *
 * @param {{ textContent: string, innerHTML: string }} element
 * @param {unknown} body
 * @returns {void}
 */
export function setToastBody(element, body) {
    if (body !== null && typeof body === 'object' && body[TRUSTED] === true) {
        element.innerHTML = body.html;
        return;
    }
    element.textContent = body === null || body === undefined ? '' : String(body);
}
