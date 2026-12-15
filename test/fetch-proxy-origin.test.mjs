/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// W8: origin and path check applied by the worker before fetchProxy sends a
// request carrying the bearer token.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Utils } from '../js/worker/utilsWorker.js';

const API = 'https://example.com/wp-json/quelora/v1';
const LOGIN = 'https://api.quelora.org/';

test('allows the API base and paths below it', () => {
    assert.equal(Utils.isAllowedProxyUrl(`${API}/profile/x/search?type=a`, [API]), true);
    assert.equal(Utils.isAllowedProxyUrl(API, [API]), true);
    assert.equal(Utils.isAllowedProxyUrl(`${API}/`, [`${API}/`]), true);
});

test('rejects a host that only shares a string prefix with the API', () => {
    assert.equal(Utils.isAllowedProxyUrl('https://example.com.evil.tld/wp-json/quelora/v1/x', ['https://example.com']), false);
    assert.equal(Utils.isAllowedProxyUrl('https://example.com@evil.tld/wp-json/quelora/v1/x', [API]), false);
});

test('rejects other schemes, ports and origins', () => {
    assert.equal(Utils.isAllowedProxyUrl('http://example.com/wp-json/quelora/v1/x', [API]), false);
    assert.equal(Utils.isAllowedProxyUrl('https://example.com:8443/wp-json/quelora/v1/x', [API]), false);
    assert.equal(Utils.isAllowedProxyUrl('https://evil.tld/wp-json/quelora/v1/x', [API]), false);
    assert.equal(Utils.isAllowedProxyUrl('javascript:alert(1)', [API]), false);
});

test('rejects paths outside the API path, including dot segments', () => {
    assert.equal(Utils.isAllowedProxyUrl('https://example.com/wp-admin/admin-ajax.php', [API]), false);
    assert.equal(Utils.isAllowedProxyUrl(`${API}/../../../wp-admin/`, [API]), false);
    assert.equal(Utils.isAllowedProxyUrl(`${API}/%2e%2e/%2e%2e/x`, [API]), false);
    assert.equal(Utils.isAllowedProxyUrl('https://example.com/wp-json/quelora/v1x', [API]), false);
});

test('allows the login base as a second base and ignores empty bases', () => {
    assert.equal(Utils.isAllowedProxyUrl('https://api.quelora.org/login', [API, LOGIN]), true);
    assert.equal(Utils.isAllowedProxyUrl('https://api.quelora.org/login', [API, '']), false);
    assert.equal(Utils.isAllowedProxyUrl('https://api.quelora.org/login', [API, 'not a url']), false);
});

test('rejects malformed or missing targets', () => {
    assert.equal(Utils.isAllowedProxyUrl('', [API]), false);
    assert.equal(Utils.isAllowedProxyUrl('undefined/profile', [API]), false);
    assert.equal(Utils.isAllowedProxyUrl(`${API}/x`, []), false);
});
