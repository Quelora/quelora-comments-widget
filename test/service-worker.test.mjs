/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/**
 * The service worker (js/sw.js), a classic script evaluated here in a VM with a fake `self`: a notification opens
 * only the site's own pages, and the worker deletes only its own old caches.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SOURCE = readFileSync(new URL('../js/sw.js', import.meta.url), 'utf8');
const ORIGIN = 'https://blog.example.org';

/**
 * Evaluates the worker.
 *
 * @param {string[]} cacheKeys The origin's caches.
 * @returns {{ context: object, listeners: object, deleted: string[], opened: string[] }}
 */
function load(cacheKeys = []) {
    const listeners = {};
    const deleted = [];
    const opened = [];
    const self = {
        location: { origin: ORIGIN },
        addEventListener: (type, listener) => { listeners[type] = listener; },
        skipWaiting: () => {},
        clients: {
            claim: async () => {},
            matchAll: async () => [],
            openWindow: async (url) => { opened.push(url); },
        },
        registration: { showNotification: async () => {} },
    };
    const caches = {
        keys: async () => cacheKeys,
        delete: async (key) => { deleted.push(key); return true; },
        open: async () => ({ match: async () => null }),
    };
    const context = vm.createContext({ self, caches, URL, console, setTimeout, Promise });
    vm.runInContext(SOURCE, context);
    return { context, listeners, deleted, opened };
}

test('a deep link opens only the site\'s own pages', () => {
    const { context } = load();
    const link = (url) => context.buildDeepLink({ type: 'reply', url });

    assert.equal(link(`${ORIGIN}/2026/a-post/#QUELORA-Q-e-c-r`), `${ORIGIN}/2026/a-post/#QUELORA-Q-e-c-r`);
    assert.equal(link('/2026/a-post/#QUELORA-Q-e-c'), `${ORIGIN}/2026/a-post/#QUELORA-Q-e-c`, 'Relative to the site.');
    for (const url of [
        'https://evil.example/phish',
        'https://blog.example.org.evil.example/',
        'http://blog.example.org/',
        '//evil.example/x',
        'javascript:alert(1)',
        'data:text/html,<script>alert(1)</script>',
        'https://user@evil.example/',
    ]) {
        assert.equal(link(url), `${ORIGIN}/`, url);
    }
    assert.equal(context.buildDeepLink({ type: 'comment', entity: 'e', commentId: 'c' }), `${ORIGIN}#QUELORA-Q-e-c`);
});

test('a click on a notification never opens another site', async () => {
    for (const [stored, expected] of [
        [`${ORIGIN}/post/#QUELORA-Q-e-c`, `${ORIGIN}/post/#QUELORA-Q-e-c`],
        ['https://evil.example/', `${ORIGIN}/`],
        [undefined, `${ORIGIN}/`],
    ]) {
        const { listeners, opened } = load();
        let done;
        listeners.notificationclick({
            notification: { close: () => {}, data: { link: stored } },
            waitUntil: (promise) => { done = promise; },
        });
        await done;
        assert.deepEqual(opened, [expected], String(stored));
    }
});

test('activation deletes only the worker\'s own old caches', async () => {
    const { listeners, deleted } = load([
        'ql-notifications-v1',
        'ql-notifications-v2',
        'ql-notifications-v3',
        'workbox-precache-v2-https://blog.example.org/',
        'my-pwa-pages',
        'other-plugin-cache',
    ]);
    let done;
    listeners.activate({ waitUntil: (promise) => { done = promise; } });
    await done;
    assert.deepEqual(deleted, ['ql-notifications-v1', 'ql-notifications-v2']);
});
