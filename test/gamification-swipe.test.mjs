/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// The Karma panel's swipe: from the start edge (the right in right-to-left languages), following the finger, decided
// at 30 % of the panel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    SWIPE,
    atStartEdge,
    lockDirection,
    inward,
    movesPanel,
    hiddenWidth,
    settle,
    offsetTransform,
} from '../js/extensions/gamification/gamification.swipe.js';

test('the start edge is the left, the right in right-to-left languages', () => {
    assert.equal(atStartEdge(0, 390, false), true);
    assert.equal(atStartEdge(SWIPE.EDGE, 390, false), true);
    assert.equal(atStartEdge(SWIPE.EDGE + 1, 390, false), false);
    assert.equal(atStartEdge(389, 390, false), false);
    assert.equal(atStartEdge(389, 390, true), true);
    assert.equal(atStartEdge(390 - SWIPE.EDGE, 390, true), true);
    assert.equal(atStartEdge(10, 390, true), false);
});

test('a gesture is read once it moves past the threshold, vertical when it moves more down than across', () => {
    assert.equal(lockDirection(SWIPE.LOCK, -SWIPE.LOCK), null);
    assert.equal(lockDirection(12, 3), 'horizontal');
    assert.equal(lockDirection(-12, 3), 'horizontal');
    assert.equal(lockDirection(4, 9), 'vertical');
    assert.equal(lockDirection(8, 8), 'vertical');
});

test('only an inward swipe opens and only an outward one closes, mirrored right to left', () => {
    assert.equal(inward(30, false), 30);
    assert.equal(inward(30, true), -30);
    assert.equal(movesPanel(true, inward(30, false)), true);
    assert.equal(movesPanel(true, inward(-30, false)), false);
    assert.equal(movesPanel(true, inward(-30, true)), true);
    assert.equal(movesPanel(false, inward(-30, false)), true);
    assert.equal(movesPanel(false, inward(30, true)), true);
    assert.equal(movesPanel(false, inward(30, false)), false);
});

test('the panel follows the finger within its width', () => {
    assert.equal(hiddenWidth(true, 0, 300), 300);
    assert.equal(hiddenWidth(true, 120, 300), 180);
    assert.equal(hiddenWidth(true, 500, 300), 0);
    assert.equal(hiddenWidth(false, -120, 300), 120);
    assert.equal(hiddenWidth(false, 40, 300), 0);
    assert.equal(hiddenWidth(false, -900, 300), 300);
    assert.equal(offsetTransform(120, false), 'translateX(-120px)');
    assert.equal(offsetTransform(120, true), 'translateX(120px)');
});

test('a swipe past 30 % of the panel opens or closes it, a shorter one goes back', () => {
    assert.equal(settle(true, 91, 300), 'open');
    assert.equal(settle(true, 90, 300), 'closed');
    assert.equal(settle(false, -91, 300), 'closed');
    assert.equal(settle(false, -90, 300), 'open');
});
