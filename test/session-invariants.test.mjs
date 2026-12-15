/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// Host session invariants: what the host's clearSession() removes before boot, the answers that the
// community widget refuses (signed binary answers), and the configurable network timeout and attempts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { USER_STATE_KEYS, USER_STATE_PURGED, purgeUserState } from '../js/core/userState.js';
import { Utils } from '../js/worker/utilsWorker.js';

const makeStorage = () => {
    const local = new Map();
    const session = new Map();
    return {
        local,
        session,
        removeLocalItem: (key) => { local.delete(key); },
        removeSessionItem: (key) => { session.delete(key); },
    };
};

test('purging the member state removes the logout keys from both storages and tells the modules', () => {
    const storage = makeStorage();
    for (const key of USER_STATE_KEYS) {
        storage.local.set(key, 'x');
        storage.session.set(key, 'x');
    }
    storage.local.set('ql_theme', 'dark');
    storage.local.set('ql_language', 'es');
    const events = [];

    purgeUserState(storage, { emit: (name) => events.push(name) });

    assert.deepEqual([...storage.local.keys()], ['ql_theme', 'ql_language'], 'browser preferences stay');
    assert.equal(storage.session.size, 0);
    assert.deepEqual(events, [USER_STATE_PURGED]);
});

test('the member keys include the token, the profile cache and the blocked list', () => {
    for (const key of ['ql_sso_token', 'ql_sso_token_expires', 'ql_profile', 'ql_hidden_authors', 'ql_blocked_users']) {
        assert.ok(USER_STATE_KEYS.includes(key), key);
    }
});

test('a signed binary answer (a tenant with the resilience layer on) is refused by name', () => {
    const answer = (type) => ({ headers: { get: (name) => (name === 'content-type' ? type : null) } });
    assert.throws(() => Utils.assertJsonAnswer(answer('application/octet-stream')), /SignedBinaryAnswer/);
    assert.throws(() => Utils.assertJsonAnswer(answer('application/resilience+bin')), /SignedBinaryAnswer/);
    assert.doesNotThrow(() => Utils.assertJsonAnswer(answer('application/json; charset=utf-8')));
    assert.doesNotThrow(() => Utils.assertJsonAnswer(answer(null)));
});

test('network settings default to the built-in values', () => {
    const defaults = { timeoutMs: 5000, attempts: 3 };
    assert.deepEqual(Utils.networkSettings(undefined, defaults), defaults);
    assert.deepEqual(Utils.networkSettings(null, defaults), defaults);
    assert.deepEqual(Utils.networkSettings({}, defaults), defaults);
});

test('network settings take valid configured values and ignore the rest', () => {
    const defaults = { timeoutMs: 5000, attempts: 3 };
    assert.deepEqual(Utils.networkSettings({ timeoutMs: 12000, attempts: 2 }, defaults), { timeoutMs: 12000, attempts: 2 });
    assert.deepEqual(Utils.networkSettings({ timeoutMs: '15000', attempts: '1' }, defaults), { timeoutMs: 15000, attempts: 1 });
    assert.deepEqual(Utils.networkSettings({ timeoutMs: 10, attempts: 0 }, defaults), defaults, 'below range');
    assert.deepEqual(Utils.networkSettings({ timeoutMs: 600000, attempts: 99 }, defaults), defaults, 'above range');
    assert.deepEqual(Utils.networkSettings({ timeoutMs: 7500.5, attempts: 'x' }, defaults), defaults, 'not integers');
});
