/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/modules/notifications/gamificationEmoji.js */
/**
 * The emoji that stands for a gamification notice in the avatar of its toast and of its row in the notifications
 * drawer. The notice has no person behind it, and the Material icon the widget used there needed an icon font the
 * community build does not load, so the avatar showed an empty circle. An emoji needs no font of its own.
 *
 * The server says what was earned with `kind` (`xp` or `coins`); a server that does not send it is read by its
 * `currency` label, which is `XP` for experience and the site's coin name otherwise.
 */
export const GAMIFICATION_EMOJI = Object.freeze({ xp: '⭐', coins: '🪙', other: '🏆' });

/**
 * @param {object} [data] The `data` of a `gamification_summary` payload.
 * @returns {string} One of GAMIFICATION_EMOJI's values.
 */
export function gamificationEmoji(data) {
    const kind = data && typeof data.kind === 'string' ? data.kind : null;
    if (kind === 'xp' || kind === 'coins') return GAMIFICATION_EMOJI[kind];
    const currency = data && typeof data.currency === 'string' ? data.currency.trim() : '';
    if (currency === 'XP') return GAMIFICATION_EMOJI.xp;
    return currency === '' ? GAMIFICATION_EMOJI.other : GAMIFICATION_EMOJI.coins;
}

/**
 * Only the emoji of this module are drawn: anything else stored in an activity reads as the general one.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function knownGamificationEmoji(value) {
    return Object.values(GAMIFICATION_EMOJI).includes(value) ? value : GAMIFICATION_EMOJI.other;
}
