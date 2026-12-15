/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/modules/posts/earlyClick.helpers.js */
/**
 * @module Posts/EarlyClickHelpers
 * @description A click on the comment button of a bar that is still the loading placeholder (the skeleton drawn
 * before the post's stats arrive) is kept and acted on once the bar is drawn, instead of being lost: the placeholder
 * has no click handler, and drawing the bar replaces its buttons. Kept apart from the DOM so it can be tested in Node.
 */

export const BAR_SELECTOR = '.ql-interaction';
export const COMMENT_SELECTOR = '[data-interaction-type="comment"]';
export const SKELETON_CLASS = 'ql-interaction--skeleton';
export const ENTITY_ATTRIBUTE = 'data-entity-interaction';

/**
 * The entity whose comment button a click landed on while its bar was still the placeholder, or `null`.
 *
 * @param {EventTarget|null} target - The click's target.
 * @returns {string|null}
 */
export const placeholderCommentEntity = (target) => {
    if (!target || typeof target.closest !== 'function') return null;
    const item = target.closest(COMMENT_SELECTOR);
    const bar = item ? item.closest(BAR_SELECTOR) : null;
    if (!bar || !bar.querySelector(`.${SKELETON_CLASS}`)) return null;
    return bar.getAttribute(ENTITY_ATTRIBUTE) || null;
};

/**
 * The entities whose comment button was clicked before their bar was drawn. Each is taken once, and only while the
 * click is recent: stats that arrive much later (a failed fetch retried when the connection comes back) must not
 * act on a click the reader has long given up on.
 *
 * @param {{ maxAgeMs?: number, now?: () => number }} [options]
 * @returns {{ note: (entityId: string|null) => void, take: (entityId: string) => boolean }}
 */
export const createEarlyClicks = ({ maxAgeMs = 10000, now = () => Date.now() } = {}) => {
    const pending = new Map();
    return {
        note: (entityId) => {
            if (entityId) pending.set(entityId, now());
        },
        take: (entityId) => {
            const at = pending.get(entityId);
            if (at === undefined) return false;
            pending.delete(entityId);
            return now() - at <= maxAgeMs;
        }
    };
};
