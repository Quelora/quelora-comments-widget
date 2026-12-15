/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// W19: a fetched config without a `configVersion` of its own (the cloud `/config`) is stored with the page's value,
// so the next boot with the same page value uses the cache instead of fetching `/config` again.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import bootstrapRemoteConfig from '../js/core/remoteConfig.js';

const CID = 'QU-TEST-CID';
const API = 'https://api.example.test';

/** In-memory localStorage stand-in. */
const makeStorage = () => {
    const items = new Map();
    return {
        items,
        getLocalItem: (key) => (items.has(key) ? items.get(key) : null),
        setLocalItem: (key, value) => { items.set(key, value); },
        removeLocalItem: (key) => { items.delete(key); },
    };
};

/** Reversible stand-in for the AES-GCM module: the tests check what is stored, not the cipher. */
const security = {
    encrypt: async (text) => `enc:${text}`,
    decrypt: async (text) => (text.startsWith('enc:') ? text.slice(4) : null),
};

const makeConf = () => {
    const applied = [];
    return { applied, updateConfig: (config) => { applied.push(config); } };
};

let fetchCalls;
let fetchBody;
const realFetch = globalThis.fetch;

beforeEach(() => {
    fetchCalls = 0;
    fetchBody = { comments: { allowGif: false } };
    globalThis.fetch = async () => {
        fetchCalls += 1;
        return { ok: true, status: 200, json: async () => structuredClone(fetchBody) };
    };
});

afterEach(() => {
    globalThis.fetch = realFetch;
});

const stored = async (storage) => JSON.parse(await security.decrypt(storage.getLocalItem('ql_widget_config')));

test('a fetched config without a version is stored with the page version', async () => {
    const storage = makeStorage();
    const conf = makeConf();

    await bootstrapRemoteConfig(CID, API, storage, conf, security, { configVersion: '1.0.0-cloud-3' });

    assert.equal(fetchCalls, 1);
    assert.equal((await stored(storage)).config.configVersion, '1.0.0-cloud-3');
    assert.equal(conf.applied[0].configVersion, '1.0.0-cloud-3');
    assert.deepEqual(conf.applied[0].comments, { allowGif: false });
});

test('the next boot with the same page version uses the cache', async () => {
    const storage = makeStorage();
    const host = { configVersion: '1.0.0-cloud-3' };

    await bootstrapRemoteConfig(CID, API, storage, makeConf(), security, host);
    const conf = makeConf();
    await bootstrapRemoteConfig(CID, API, storage, conf, security, host);

    assert.equal(fetchCalls, 1, 'the second boot does not fetch /config');
    assert.equal(conf.applied.length, 1);
});

test('a new page version fetches /config again and stores the new value', async () => {
    const storage = makeStorage();

    await bootstrapRemoteConfig(CID, API, storage, makeConf(), security, { configVersion: '1.0.0-cloud-3' });
    await bootstrapRemoteConfig(CID, API, storage, makeConf(), security, { configVersion: '1.0.0-cloud-4' });

    assert.equal(fetchCalls, 2);
    assert.equal((await stored(storage)).config.configVersion, '1.0.0-cloud-4');
});

test('a fetched config with its own version keeps it', async () => {
    const storage = makeStorage();
    fetchBody = { configVersion: 'server-7', comments: { allowGif: true } };

    await bootstrapRemoteConfig(CID, API, storage, makeConf(), security, { configVersion: 'page-1' });

    assert.equal((await stored(storage)).config.configVersion, 'server-7');
});

test('without a page version nothing is added', async () => {
    const storage = makeStorage();

    await bootstrapRemoteConfig(CID, API, storage, makeConf(), security, {});
    await bootstrapRemoteConfig(CID, API, storage, makeConf(), security, {});

    assert.equal(fetchCalls, 1, 'the hour-long cache still applies');
    assert.equal('configVersion' in (await stored(storage)).config, false);
});

test('a host bootstrap config is applied without the network and is not stored', async () => {
    const storage = makeStorage();
    storage.setLocalItem('ql_widget_config', 'enc:{"config":{"old":true},"fetchedAt":1}');
    const conf = makeConf();
    let encrypted = 0;
    const counting = { ...security, encrypt: async (text) => { encrypted += 1; return security.encrypt(text); } };
    const body = { comments: { allowGif: true } };

    await bootstrapRemoteConfig(CID, API, storage, conf, counting, { bootstrapConfig: body });

    assert.equal(fetchCalls, 0);
    assert.equal(encrypted, 0, 'no key derivation on boot');
    assert.deepEqual(conf.applied, [body]);
    assert.equal(storage.getLocalItem('ql_widget_config'), null, 'an older stored copy is dropped');
});

// W20: a cached config older than five minutes is still applied at once, and `/config` is fetched again in the
// background, so a change made in the cloud portal reaches the next page load within minutes.
const MINUTE = 60 * 1000;
const cachedAgo = (storage, minutes, config) => {
    const fetchedAt = Date.now() - minutes * MINUTE;
    storage.setLocalItem('ql_widget_config', `enc:${JSON.stringify({ config, fetchedAt })}`);
};
const settle = () => new Promise((resolve) => { setTimeout(resolve, 0); });

test('a cache younger than five minutes is used without the network', async () => {
    const storage = makeStorage();
    cachedAgo(storage, 2, { configVersion: 'v1', comments: { allowGif: true } });

    await bootstrapRemoteConfig(CID, API, storage, makeConf(), security, { configVersion: 'v1' });
    await settle();

    assert.equal(fetchCalls, 0);
});

test('an older fresh cache is applied and refreshed in the background for the next boot', async () => {
    const storage = makeStorage();
    cachedAgo(storage, 10, { configVersion: 'v1', comments: { allowGif: true } });
    const conf = makeConf();

    await bootstrapRemoteConfig(CID, API, storage, conf, security, { configVersion: 'v1' });
    await settle();

    assert.equal(fetchCalls, 1);
    assert.deepEqual(conf.applied.map((config) => config.comments), [{ allowGif: true }], 'this boot keeps the cache');
    const next = await stored(storage);
    assert.deepEqual(next.config.comments, { allowGif: false });
    assert.equal(next.config.configVersion, 'v1', 'stored with the page version (W19)');
});

test('a failed or suspended background refresh keeps the cached copy', async () => {
    for (const answer of [{ ok: false, status: 500, json: async () => ({}) },
        { ok: false, status: 403, json: async () => ({ code: 'tenant_suspended' }) }]) {
        globalThis.fetch = async () => { fetchCalls += 1; return answer; };
        const storage = makeStorage();
        cachedAgo(storage, 10, { configVersion: 'v1', comments: { allowGif: true } });

        await bootstrapRemoteConfig(CID, API, storage, makeConf(), security, { configVersion: 'v1' });
        await settle();

        assert.deepEqual((await stored(storage)).config.comments, { allowGif: true });
    }
    assert.equal(fetchCalls, 2);
});
