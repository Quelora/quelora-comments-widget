/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// "Navigate to Entity" (`entityConfig.goTo`): the comment button of a listing leads to the entity's page with
// `#QUELORA-E-{id}`; on the entity's own page it opens the thread at once (js/modules/posts/goTo.helpers.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commentButtonTarget, isCurrentPage } from '../js/modules/posts/goTo.helpers.js';

const ENTITY = 'a'.repeat(24);
const POST = 'https://blog.example/2026/12/11/a-post/';

test('from a listing the button leads to the post with the entity anchor', () => {
    assert.equal(
        commentButtonTarget({ goTo: true, targetUrl: POST, entityId: ENTITY, currentHref: 'https://blog.example/' }),
        `${POST}#QUELORA-E-${ENTITY}`
    );
    assert.equal(
        commentButtonTarget({ goTo: true, targetUrl: `${POST}#old`, entityId: ENTITY, currentHref: 'https://blog.example/page/2/' }),
        `${POST}#QUELORA-E-${ENTITY}`,
        'a hash on the target is replaced'
    );
});

test('on the post itself the thread opens where the reader is', () => {
    for (const currentHref of [POST, `${POST}#QUELORA-E-${ENTITY}`, POST.slice(0, -1), `${POST}#comments`]) {
        assert.equal(commentButtonTarget({ goTo: true, targetUrl: POST, entityId: ENTITY, currentHref }), null, currentHref);
    }
    assert.equal(
        commentButtonTarget({ goTo: true, targetUrl: '/2026/12/11/a-post/', entityId: ENTITY, currentHref: POST }),
        null,
        'a relative target is resolved against the page'
    );
});

test('without goTo, or without a target, the thread opens where the reader is', () => {
    assert.equal(commentButtonTarget({ goTo: false, targetUrl: POST, entityId: ENTITY, currentHref: 'https://blog.example/' }), null);
    assert.equal(commentButtonTarget({ goTo: true, targetUrl: null, entityId: ENTITY, currentHref: 'https://blog.example/' }), null);
    assert.equal(commentButtonTarget({ goTo: true, targetUrl: '  ', entityId: ENTITY, currentHref: 'https://blog.example/' }), null);
    assert.equal(commentButtonTarget({ goTo: true, targetUrl: POST, entityId: '', currentHref: 'https://blog.example/' }), null);
});

test('the current page is the same origin, path and query; the hash does not count', () => {
    assert.equal(isCurrentPage(POST, `${POST}#x`), true);
    assert.equal(isCurrentPage(`${POST}?p=1`, POST), false, 'another query');
    assert.equal(isCurrentPage('https://other.example/2026/12/11/a-post/', POST), false, 'another origin');
    assert.equal(isCurrentPage('https://blog.example/', 'https://blog.example'), true, 'the root with or without a slash');
    assert.equal(isCurrentPage('http://[bad', POST), false, 'an invalid URL is not the page');
});
