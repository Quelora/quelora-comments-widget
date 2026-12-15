/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/modules/posts/goTo.helpers.js */
/**
 * @module Posts/GoToHelpers
 * @description Where the comment button of an interaction bar leads with `entityConfig.goTo` ("Navigate to
 * Entity"), kept apart from the DOM so it can be tested in Node.
 */

/**
 * Whether a URL is the page the reader is on: same origin, path (a trailing slash aside) and query. The hash is not
 * compared.
 *
 * @param {string} target  - The entity's URL (absolute or relative to `current`).
 * @param {string} current - `window.location.href`.
 * @returns {boolean}
 */
export const isCurrentPage = (target, current) => {
    try {
        const a = new URL(target, current);
        const b = new URL(current);
        const path = (url) => url.pathname.replace(/\/+$/, '') || '/';
        return a.origin === b.origin && path(a) === path(b) && a.search === b.search;
    } catch (_) {
        return false;
    }
};

/**
 * The URL the comment button navigates to, or `null` to open the thread where the reader is.
 *
 * With `goTo` the button leads to the entity's own page with `#QUELORA-E-{id}`, which opens the thread there. On the
 * entity's own page the thread opens at once instead: navigating to the same page would only change the hash, which
 * the widget handles a second later, and not at all when the hash is already the same.
 *
 * @param {{ goTo: boolean, targetUrl: string|null, entityId: string, currentHref: string }} request
 * @returns {string|null}
 */
export const commentButtonTarget = ({ goTo, targetUrl, entityId, currentHref }) => {
    if (!goTo || typeof targetUrl !== 'string' || !targetUrl.trim() || !entityId) return null;
    const base = targetUrl.trim().split('#')[0];
    if (!base || isCurrentPage(base, currentHref)) return null;
    return `${base}#QUELORA-E-${entityId}`;
};
