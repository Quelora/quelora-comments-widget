/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/**
 * Toast bodies (js/ui/toastContent.js): text by default, so a server's text (a push notification shown while the
 * page is open, an API message) never becomes markup; markup only when the caller wrapped what it built itself.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setToastBody, trustedToastHtml } from '../js/ui/toastContent.js';

/** An element that records how it was written. */
function element() {
    return { textContent: null, innerHTML: null };
}

test('a body is written as text', () => {
    for (const body of ['<img src=x onerror="alert(1)">', 'Tom & Jerry <b>', '{"html":"<b>x</b>"}']) {
        const el = element();
        setToastBody(el, body);
        assert.equal(el.textContent, body);
        assert.equal(el.innerHTML, null, 'innerHTML is never touched.');
    }
});

test('an object that only looks like wrapped markup is text too', () => {
    const el = element();
    setToastBody(el, { html: '<img src=x onerror=alert(1)>' });
    assert.equal(el.innerHTML, null);
    assert.equal(el.textContent, '[object Object]');
});

test('missing bodies are empty and numbers are text', () => {
    for (const [body, text] of [[null, ''], [undefined, ''], [42, '42']]) {
        const el = element();
        setToastBody(el, body);
        assert.equal(el.textContent, text);
    }
});

test('markup the caller wrapped is written as HTML', () => {
    const el = element();
    setToastBody(el, trustedToastHtml('<span class="x">ok</span>'));
    assert.equal(el.innerHTML, '<span class="x">ok</span>');
    assert.equal(el.textContent, null);
    assert.ok(Object.isFrozen(trustedToastHtml('a')));
});
