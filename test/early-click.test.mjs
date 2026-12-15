/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// A click on the comment button of a bar still drawn as the loading placeholder is kept and acted on once the bar
// is drawn (js/modules/posts/earlyClick.helpers.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEarlyClicks, placeholderCommentEntity } from '../js/modules/posts/earlyClick.helpers.js';

const ENTITY = 'a'.repeat(24);

// A minimal element: closest() walks the parents by a predicate per selector, querySelector() looks for a class.
const el = ({ matches = [], attrs = {}, parent = null, hasSkeleton = false } = {}) => ({
    parent,
    closest(selector) {
        for (let node = this; node; node = node.parent) {
            if (node.matchesList.includes(selector)) return node;
        }
        return null;
    },
    matchesList: matches,
    getAttribute: (name) => attrs[name] ?? null,
    querySelector: (selector) => (hasSkeleton && selector === '.ql-interaction--skeleton' ? {} : null)
});

const barWith = (hasSkeleton) => {
    const bar = el({ matches: ['.ql-interaction'], attrs: { 'data-entity-interaction': ENTITY }, hasSkeleton });
    const item = el({ matches: ['[data-interaction-type="comment"]'], parent: bar });
    const icon = el({ parent: item });
    return { bar, item, icon };
};

test('a click on the comment button of a placeholder bar names its entity', () => {
    const { item, icon } = barWith(true);
    assert.equal(placeholderCommentEntity(icon), ENTITY);
    assert.equal(placeholderCommentEntity(item), ENTITY);
});

test('a drawn bar, another button or a click elsewhere is left alone', () => {
    assert.equal(placeholderCommentEntity(barWith(false).icon), null, 'the drawn bar has its own handler');
    const skeleton = barWith(true).bar;
    const share = el({ matches: ['[data-interaction-type="share"]'], parent: skeleton });
    assert.equal(placeholderCommentEntity(share), null);
    assert.equal(placeholderCommentEntity(el()), null);
    assert.equal(placeholderCommentEntity(null), null);
    assert.equal(placeholderCommentEntity({}), null, 'a target without closest(), such as the document');
});

test('a kept click is taken once', () => {
    const clicks = createEarlyClicks();
    assert.equal(clicks.take(ENTITY), false);
    clicks.note(ENTITY);
    clicks.note(ENTITY);
    clicks.note(null);
    assert.equal(clicks.take(ENTITY), true);
    assert.equal(clicks.take(ENTITY), false);
});

test('a click the reader gave up on long ago is dropped', () => {
    let time = 0;
    const clicks = createEarlyClicks({ maxAgeMs: 10000, now: () => time });
    clicks.note(ENTITY);
    time = 10000;
    assert.equal(clicks.take(ENTITY), true);
    clicks.note(ENTITY);
    time = 20001;
    assert.equal(clicks.take(ENTITY), false);
    assert.equal(clicks.take(ENTITY), false, 'and forgotten');
});
