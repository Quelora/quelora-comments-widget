/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/core/tenantState.js */
/**
 * @module Core/TenantState
 * @description Whether the site's cloud tenant is suspended, on the page's side. The public API refuses every route
 * of a suspended tenant with `403 {"success": false, "code": "tenant_suspended", "message": "…"}` and no data; the
 * remote config or the worker learns it from the first such answer. From then on, for the rest of the page view, the
 * thread shows one neutral message (`commentsUnavailable`), no composer, no error toast, and no request is sent; a
 * post whose counts the refusal left unknown shows the same message in place of its interaction bar.
 *
 * A read-only tenant (its plan ended) is served as usual, and the public API says every
 * post is closed (`comment_status: "closed"`); only the creation of a comment or a reply is refused, with
 * `403 {"success": false, "code": "tenant_read_only", "message": "…"}`. A page loaded before the change still holds
 * open posts: the first such refusal marks the page view as read-only, and from then on every thread shows the closed
 * state the post's `comment_status: "closed"` gives (no composer), without an error toast or a retry. The live socket
 * refuses a new live message the same way, with `{"action": "ERROR", "code": "TENANT_READ_ONLY"}` and the socket left
 * open (isTenantReadOnlyLiveEvent()); a read-only tenant closes live threads too.
 * No imports, so it runs under `node --test` as is.
 */

let suspended = false;

let readOnly = false;

/**
 * Records that the tenant is suspended (for the rest of the page view).
 *
 * @returns {boolean} True when this call changed the state (the first time).
 */
export const markTenantSuspended = () => {
    if (suspended) return false;
    suspended = true;
    return true;
};

/**
 * @returns {boolean} Whether the tenant is suspended.
 */
export const isTenantSuspended = () => suspended;

/**
 * Records that the tenant is read-only (for the rest of the page view).
 *
 * @returns {boolean} True when this call changed the state (the first time).
 */
export const markTenantReadOnly = () => {
    if (readOnly) return false;
    readOnly = true;
    return true;
};

/**
 * @returns {boolean} Whether the tenant is read-only.
 */
export const isTenantReadOnly = () => readOnly;

/**
 * Whether a thread takes no new comments: the tenant is read-only (live threads included, since the live socket
 * refuses their messages too), or the post's configuration says it is closed (`comment_status: "closed"`), which a
 * live thread leaves to the live mode.
 *
 * @param {?object} config The post's configuration (`config` of its stats).
 * @param {boolean} [live=false] Whether the thread is live.
 * @returns {boolean}
 */
export const commentsClosed = (config, live = false) =>
    readOnly || (!live && config?.comment_status === 'closed');

/**
 * Whether a live socket event is the refusal of a new live message by a read-only tenant:
 * `{"action": "ERROR", "code": "TENANT_READ_ONLY", "message": "…"}`. The socket stays open; the thread is closed like
 * the public API's `403 tenant_read_only`, not shown as a live error.
 *
 * @param {unknown} event The parsed event.
 * @returns {boolean}
 */
export const isTenantReadOnlyLiveEvent = (event) =>
    !!event && typeof event === 'object' && event.action === 'ERROR' && event.code === 'TENANT_READ_ONLY';

/** The message when the locale has no `commentsUnavailable` text. */
export const TENANT_SUSPENDED_FALLBACK = 'Comments are temporarily unavailable.';

/**
 * The neutral message of a suspended tenant, in the visitor's language: the `commentsUnavailable` translation, or
 * the English text when the locale has none (an untranslated key comes back as `{{key}}`).
 *
 * @param {(key: string) => unknown} translate The translator (`I18n.getTranslation`).
 * @returns {string} The text.
 */
export const tenantSuspendedText = (translate) => {
    let text;
    try {
        text = translate('commentsUnavailable');
    } catch {
        text = null;
    }
    return typeof text === 'string' && text !== '' && !text.startsWith('{{') ? text : TENANT_SUSPENDED_FALLBACK;
};

/**
 * Forgets the state (tests only).
 *
 * @returns {void}
 */
export const resetTenantState = () => {
    suspended = false;
    readOnly = false;
};

export default {
    markTenantSuspended,
    isTenantSuspended,
    markTenantReadOnly,
    isTenantReadOnly,
    commentsClosed,
    isTenantReadOnlyLiveEvent,
    resetTenantState,
    tenantSuspendedText,
};
