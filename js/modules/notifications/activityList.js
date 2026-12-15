/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/modules/notifications/activityList.js */
/**
 * @module Modules/Notifications/ActivityList
 * @description Merges activity batches into the list shown in the activity drawer.
 */

/** The most activities the drawer keeps. */
export const MAX_ACTIVITIES = 100;

/**
 * Puts `incoming` first and keeps the items of `current` whose `_id` is not in it, up to {@link MAX_ACTIVITIES}.
 * The same activity can arrive from the local store and from the network; it is listed once.
 *
 * @param {Array<object>} incoming Newer batch (already normalized).
 * @param {Array<object>} current  The list shown so far.
 * @returns {Array<object>} The merged list.
 */
export function mergeActivities(incoming, current) {
    const first = Array.isArray(incoming) ? incoming : [];
    const ids = new Set(first.map((a) => a?._id).filter(Boolean));
    const seen = new Set();
    const unique = first.filter((a) => {
        if (!a?._id) return true;
        if (seen.has(a._id)) return false;
        seen.add(a._id);
        return true;
    });
    const rest = (Array.isArray(current) ? current : []).filter((a) => !a?._id || !ids.has(a._id));
    return [...unique, ...rest].slice(0, MAX_ACTIVITIES);
}
