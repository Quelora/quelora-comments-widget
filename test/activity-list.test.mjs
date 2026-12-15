/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeActivities, MAX_ACTIVITIES } from '../js/modules/notifications/activityList.js';

const ids = (list) => list.map((a) => a._id);

test('an empty store answer keeps what the network brought', () => {
    const network = [{ _id: 'a' }, { _id: 'b' }];
    assert.deepEqual(ids(mergeActivities([], network)), ['a', 'b']);
});

test('the newer batch goes first and an activity is listed once', () => {
    const merged = mergeActivities([{ _id: 'c' }, { _id: 'a' }], [{ _id: 'a' }, { _id: 'b' }]);
    assert.deepEqual(ids(merged), ['c', 'a', 'b']);
});

test('duplicates inside one batch are dropped', () => {
    assert.deepEqual(ids(mergeActivities([{ _id: 'a' }, { _id: 'a' }], [])), ['a']);
});

test('the list is capped', () => {
    const many = Array.from({ length: MAX_ACTIVITIES + 20 }, (_, i) => ({ _id: `x${i}` }));
    assert.equal(mergeActivities(many, [{ _id: 'old' }]).length, MAX_ACTIVITIES);
});

test('bad input gives an empty list', () => {
    assert.deepEqual(mergeActivities(null, undefined), []);
});
