/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/core/userState.js */
/**
 * @module Core/UserState
 * @description The browser state that belongs to the signed-in member, and its removal.
 *
 * The logout and the host's `clearSession()` before boot remove the same keys, so a host that ends a member's
 * session before the widget starts (for example WordPress after a logout, or another member logging in on the same
 * browser) leaves nothing of that member behind: no token, no cached profile, no blocked list.
 *
 * Some modules read these keys when they are imported, before any boot (the blocked lists). The
 * `USER_STATE_PURGED` event lets them drop their copy too. It is not `SESSION_CLEARED`: that event also resets the
 * UI and the worker, which do not exist before boot.
 */

/**
 * Keys removed from both `localStorage` and `sessionStorage`.
 *
 * @type {ReadonlyArray<string>}
 */
export const USER_STATE_KEYS = Object.freeze([
    'ql_sso_token',
    'ql_sso_token_expires',
    'ql_profile',
    'ql_hidden_authors',
    'ql_blocked_users',
    'ql_push_session_postponed'
]);

/**
 * The event emitted once the keys are gone.
 */
export const USER_STATE_PURGED = 'USER_STATE_PURGED';

/**
 * Removes the member's keys and tells the modules that keep a copy in memory.
 *
 * @param {{removeLocalItem: Function, removeSessionItem: Function}} storage - The StorageModule.
 * @param {{emit: Function}|null} [bus=null] - The event bus; null to only clear storage.
 * @returns {void}
 */
export function purgeUserState(storage, bus = null) {
    USER_STATE_KEYS.forEach((key) => {
        storage.removeLocalItem(key);
        storage.removeSessionItem(key);
    });
    if (bus) bus.emit(USER_STATE_PURGED);
}
