/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// The emoji in the avatar of a gamification notice (toast and drawer): by the server's `kind`, else by its currency.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GAMIFICATION_EMOJI, gamificationEmoji, knownGamificationEmoji } from '../js/modules/notifications/gamificationEmoji.js';

test('the kind the server sends picks the emoji', () => {
    assert.equal(gamificationEmoji({ kind: 'xp', currency: 'Queloros' }), GAMIFICATION_EMOJI.xp);
    assert.equal(gamificationEmoji({ kind: 'coins', currency: 'XP' }), GAMIFICATION_EMOJI.coins);
});

test('without a kind, XP is experience and any other currency is coins', () => {
    assert.equal(gamificationEmoji({ summary: '+100 XP', currency: 'XP' }), '⭐');
    assert.equal(gamificationEmoji({ summary: '+1 Queloro', currency: 'Queloro' }), '🪙');
    assert.equal(gamificationEmoji({}), '🏆');
    assert.equal(gamificationEmoji(undefined), '🏆');
});

test('only the known emoji are drawn from a stored activity', () => {
    assert.equal(knownGamificationEmoji('🪙'), '🪙');
    assert.equal(knownGamificationEmoji('<img src=x onerror=alert(1)>'), '🏆');
});
