/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/modules/profile/profile.helpers.js */
/**
 * @module Modules/Profile/Helpers
 * @description Pure helpers shared by the profile module, its UI and the worker message handlers. No DOM globals and
 * no imports, so they run under Node tests.
 * @version 1.0.0
 */

/** Worker actions of the follow button. A failure re-enables the buttons of that member. */
export const FOLLOW_ACTIONS = Object.freeze(['followUser', 'unfollowUser', 'cancelFollowRequest']);

/** The "Show activity" entry of the profile menu (built by `createProfileDropupUI`). */
export const ACTIVITY_MENU_ITEM_SELECTOR = '.ql-profile-dropup__item[data-action="activity"]';

/**
 * The follow lists of a profile, named as the API types of `GET /profile/{author}/search?type=follower|followed`.
 * The same id is the dropdown item's `data-tab`, the content pane's class, the search type and the paging cursor key.
 */
export const PROFILE_FOLLOW_LISTS = Object.freeze({ FOLLOWERS: 'follower', FOLLOWING: 'followed' });

/**
 * Profile tabs only the owner sees. The follower and following lists are anybody's (as the API serves them), so they
 * are not in this list; the menu's "Search accounts" action is not a tab.
 */
export const OWN_ONLY_PROFILE_TABS = Object.freeze(['blocked', 'follow-request', 'bookmarks']);

/**
 * Whether a follow list id is one of {@link PROFILE_FOLLOW_LISTS}.
 *
 * @param {unknown} type
 * @returns {boolean}
 */
export const isFollowListType = (type) => type === PROFILE_FOLLOW_LISTS.FOLLOWERS || type === PROFILE_FOLLOW_LISTS.FOLLOWING;

/** Prefix of the markdown request ids of profile previews, kept apart from thread comment ids. */
export const PROFILE_PREVIEW_PREFIX = 'ql-pp-';

/**
 * Whether a worker action is one of the follow button's.
 *
 * @param {unknown} action
 * @returns {boolean}
 */
export const isFollowAction = (action) => FOLLOW_ACTIONS.includes(action);

/**
 * Re-enables every follow button of a member after a failed follow, unfollow or cancel, so it can be tried again.
 *
 * @param {ParentNode} root - Usually `document`.
 * @param {unknown} memberId
 * @returns {number} How many buttons were re-enabled.
 */
export const restoreFollowButtons = (root, memberId) => {
    if (!root || typeof root.querySelectorAll !== 'function' || memberId === null || memberId === undefined) return 0;
    const id = String(memberId).replace(/["\\]/g, '\\$&');
    let restored = 0;
    root.querySelectorAll(`.follow-button[data-member-id="${id}"]`).forEach((button) => {
        if (button.disabled) restored += 1;
        button.disabled = false;
    });
    return restored;
};

/**
 * The list of blocked members in a `GET /profile/blocked` answer: an array, or an object holding one.
 *
 * @param {unknown} result
 * @returns {Array<Object>}
 */
export const blockedListFrom = (result) => {
    if (Array.isArray(result)) return result;
    if (result && typeof result === 'object') {
        for (const key of ['blocked', 'list', 'result', 'items']) {
            if (Array.isArray(result[key])) return result[key];
        }
        if (result.result && typeof result.result === 'object') return blockedListFrom(result.result);
    }
    return [];
};

/**
 * Entries of the profile menu. "Pending requests" and "Search accounts" are left out while following is off: the
 * account search exists to find people to follow, and on hosts without followers its endpoint may not exist.
 * Without the divider they would leave, the menu keeps a single divider before "Log out".
 *
 * @param {{followers: boolean}} gates
 * @returns {Array<{action?: string, icon?: string, text?: string, divider?: boolean}>}
 */
export const profileMenuItems = (gates) => {
    const items = [
        { action: 'view-profile', icon: 'person', text: 'myProfile' },
        { action: 'settings', icon: 'settings', text: 'settings' },
        { action: 'activity', icon: 'notifications', text: 'showActivity' },
        ...(gates?.followers === false ? [] : [
            { divider: true },
            { action: 'follow-request', icon: 'person_add', text: 'followRequest' },
            { action: 'followers', icon: 'person_search', text: 'searchAccounts' }
        ]),
        { divider: true },
        { action: 'logout', icon: 'logout', text: 'logout' }
    ];
    return items;
};

/**
 * Id of the next profile preview sent to the markdown parser.
 *
 * @param {number} sequence
 * @returns {string}
 */
export const profilePreviewId = (sequence) => `${PROFILE_PREVIEW_PREFIX}${sequence}`;

/**
 * Whether a markdown answer belongs to a profile preview.
 *
 * @param {unknown} id
 * @returns {boolean}
 */
export const isProfilePreviewId = (id) => typeof id === 'string' && id.startsWith(PROFILE_PREVIEW_PREFIX);

// ============================================================
// OWN PROFILE CACHE FRESHNESS
// ============================================================

/** How long a cached own profile is served without a background read, when `/config` does not say. */
export const PROFILE_CACHE_MAX_AGE_DEFAULT_SECONDS = 300;

/** The longest age `profile.cacheMaxAgeSeconds` may set (one day); a larger value falls back to the default. */
export const PROFILE_CACHE_MAX_AGE_LIMIT_SECONDS = 86400;

/**
 * The age, in milliseconds, after which the cached own profile is read again in the background: the site's
 * `profile.cacheMaxAgeSeconds` when it is a whole number from 0 to {@link PROFILE_CACHE_MAX_AGE_LIMIT_SECONDS}, the
 * default otherwise (absent, empty, negative, fractional, too large or not a number). 0 means once per page load.
 *
 * @param {unknown} seconds - The configured value.
 * @returns {number}
 */
export const profileCacheMaxAgeMs = (seconds) => {
    const fallback = PROFILE_CACHE_MAX_AGE_DEFAULT_SECONDS * 1000;
    const isNumber = typeof seconds === 'number';
    if (!isNumber && !(typeof seconds === 'string' && /^\d+$/.test(seconds.trim()))) return fallback;
    const value = Number(seconds);
    if (!Number.isInteger(value) || value < 0 || value > PROFILE_CACHE_MAX_AGE_LIMIT_SECONDS) return fallback;
    return value * 1000;
};

/**
 * What the session cache stores: the profile and when it was read from the server.
 *
 * @param {object} profile
 * @param {number} fetchedAt - Epoch milliseconds of the server read the profile came from.
 * @returns {{ fetchedAt: number, profile: object }}
 */
export const profileCacheEntry = (profile, fetchedAt) => ({
    fetchedAt: Number.isFinite(fetchedAt) && fetchedAt > 0 ? fetchedAt : 0,
    profile,
});

/**
 * Reads a decrypted session cache entry. A cache written before entries carried `fetchedAt` holds the bare profile:
 * it is served, with an unknown age (0), so it is read again in the background.
 *
 * @param {unknown} stored - The parsed cache value.
 * @returns {{ fetchedAt: number, profile: object }|null}
 */
export const readProfileCacheEntry = (stored) => {
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return null;
    const isEntry = Object.prototype.hasOwnProperty.call(stored, 'fetchedAt')
        && stored.profile && typeof stored.profile === 'object' && !Array.isArray(stored.profile);
    if (isEntry) return profileCacheEntry(stored.profile, Number(stored.fetchedAt));
    return profileCacheEntry(stored, 0);
};

/**
 * Whether a cached own profile should be read again in the background. The age counts from the later of the last
 * server read and the last background attempt, so a failing read is not retried on every access: once per max age,
 * or once per page load when the max age is 0.
 *
 * @param {object} times
 * @param {number} times.now - Epoch milliseconds now.
 * @param {number} times.fetchedAt - Server read of the cached profile (0 when unknown).
 * @param {number} [times.attemptedAt=0] - Last background read started.
 * @param {number} times.maxAgeMs - From {@link profileCacheMaxAgeMs}.
 * @param {number} times.pageLoadedAt - When this page loaded the widget.
 * @returns {boolean}
 */
export const isProfileCacheStale = ({ now, fetchedAt, attemptedAt = 0, maxAgeMs, pageLoadedAt }) => {
    const since = Math.max(Number(fetchedAt) || 0, Number(attemptedAt) || 0);
    if (maxAgeMs === 0) return since < pageLoadedAt;
    return now - since >= maxAgeMs;
};
