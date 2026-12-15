/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/**
 * The widget's own service worker registration (js/core/swRegistration.js): a wider-scoped worker of another
 * service (a push or PWA plugin at `/`) is never reused or subscribed; the widget registers its own at its scope.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isOwnRegistration, ownRegistration } from '../js/core/swRegistration.js';

const PAGE = 'https://blog.example.org/2026/12/a-post/';
const SCOPE = '/wp-content/plugins/quelora-comments/widget/';
const SCRIPT = `${SCOPE}sw.js`;

/** A fake `navigator.serviceWorker` whose getRegistration answers `found`. */
function container(found) {
    const registered = [];
    return {
        registered,
        getRegistration: async () => found,
        register: async (script, options) => {
            registered.push({ script, scope: options.scope });
            return { scope: new URL(options.scope, PAGE).href, own: true };
        },
    };
}

test('a registration at exactly the widget scope is the widget\'s', () => {
    assert.equal(isOwnRegistration({ scope: `https://blog.example.org${SCOPE}` }, SCOPE, PAGE), true);
});

test('a wider-scoped worker of another service is not the widget\'s', () => {
    assert.equal(isOwnRegistration({ scope: 'https://blog.example.org/' }, SCOPE, PAGE), false);
    assert.equal(isOwnRegistration({ scope: 'https://blog.example.org/wp-content/' }, SCOPE, PAGE), false);
    assert.equal(isOwnRegistration(null, SCOPE, PAGE), false);
    assert.equal(isOwnRegistration({}, SCOPE, PAGE), false);
});

test('the existing own registration is reused, nothing is registered', async () => {
    const own = { scope: `https://blog.example.org${SCOPE}` };
    const sw = container(own);
    assert.equal(await ownRegistration(sw, SCRIPT, SCOPE, PAGE), own);
    assert.deepEqual(sw.registered, []);
});

test('with only a root worker of another service, the widget registers its own at its scope', async () => {
    const other = { scope: 'https://blog.example.org/' };
    const sw = container(other);
    const reg = await ownRegistration(sw, SCRIPT, SCOPE, PAGE);
    assert.notEqual(reg, other);
    assert.deepEqual(sw.registered, [{ script: SCRIPT, scope: SCOPE }]);
});

test('with no worker at all, the widget registers its own', async () => {
    const sw = container(undefined);
    await ownRegistration(sw, SCRIPT, SCOPE, PAGE);
    assert.deepEqual(sw.registered, [{ script: SCRIPT, scope: SCOPE }]);
});
