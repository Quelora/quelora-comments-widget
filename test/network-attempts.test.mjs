/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// W10: write requests are never retried.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Utils } from '../js/worker/utilsWorker.js';

test('GET and HEAD keep the configured attempts', () => {
    assert.equal(Utils.networkAttempts('GET', 3), 3);
    assert.equal(Utils.networkAttempts('get', 3), 3);
    assert.equal(Utils.networkAttempts('HEAD', 3), 3);
    assert.equal(Utils.networkAttempts(undefined, 3), 3, 'fetch defaults to GET');
    assert.equal(Utils.networkAttempts('GET', 1), 1, 'skipRetries still wins');
});

test('non-idempotent methods get a single attempt', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'post', 'patch']) {
        assert.equal(Utils.networkAttempts(method, 3), 1, method);
    }
});
