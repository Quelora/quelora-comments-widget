/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// W9: query-string construction for normal and plain-permalink API bases.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Utils } from '../js/worker/utilsWorker.js';

const entities = ['5f1e2d3c4b5a69788796a5b4'];
const mapping = { '5f1e2d3c4b5a69788796a5b4': 'post-123' };

test('normal bases produce the same URL as the previous concatenation', () => {
    for (const base of ['https://api.quelora.org', 'https://example.com/wp-json/quelora/v1']) {
        const params = new URLSearchParams({ entities: JSON.stringify(entities) });
        params.append('mapping', JSON.stringify(mapping));
        assert.equal(Utils.buildUrl(base, '/posts/stats', params), `${base}/posts/stats?${params}`);

        const gif = new URLSearchParams({ q: 'cat & dog', offset: 0 });
        assert.equal(Utils.buildUrl(base, '/giphy/search', gif), `${base}/giphy/search?${gif}`);

        assert.equal(Utils.buildUrl(base, '/profile/abc/search', 'type=followers&query=ana'),
            `${base}/profile/abc/search?type=followers&query=ana`);
        assert.equal(Utils.buildUrl(base, '/profile/get', ''), `${base}/profile/get`);
    }
});

test('plain permalinks: the path goes into rest_route and params are added with &', () => {
    const base = 'https://example.com/?rest_route=/quelora/v1';
    const params = new URLSearchParams({ entities: JSON.stringify(entities) });
    params.append('mapping', JSON.stringify(mapping));

    const url = new URL(Utils.buildUrl(base, '/posts/stats', params));
    assert.equal(url.origin + url.pathname, 'https://example.com/');
    assert.equal(url.searchParams.get('rest_route'), '/quelora/v1/posts/stats');
    assert.equal(url.searchParams.get('entities'), JSON.stringify(entities));
    assert.equal(url.searchParams.get('mapping'), JSON.stringify(mapping));
    assert.equal(url.search.split('?').length, 2, 'exactly one ?');
});

test('plain permalinks: trailing slash on the route and string queries', () => {
    const url = new URL(Utils.buildUrl('https://example.com/index.php?rest_route=/quelora/v1/', '/profile/abc/search', 'type=followers&query=a%20b'));
    assert.equal(url.pathname, '/index.php');
    assert.equal(url.searchParams.get('rest_route'), '/quelora/v1/profile/abc/search');
    assert.equal(url.searchParams.get('type'), 'followers');
    assert.equal(url.searchParams.get('query'), 'a b');
});

test('other bases with a query string keep it and extend the path', () => {
    const url = new URL(Utils.buildUrl('https://example.com/api?tenant=x', '/posts/stats', { entities: '[]' }));
    assert.equal(url.pathname, '/api/posts/stats');
    assert.equal(url.searchParams.get('tenant'), 'x');
    assert.equal(url.searchParams.get('entities'), '[]');
});
