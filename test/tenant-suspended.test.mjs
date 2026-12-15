/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// A suspended cloud tenant: the public API answers 403 {"success": false, "code": "tenant_suspended", "message"} and
// no data. The widget recognises it, boots without throwing, stores nothing, and says it once for the page view.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Utils } from '../js/worker/utilsWorker.js';
import bootstrapRemoteConfig from '../js/core/remoteConfig.js';
import {
    markTenantSuspended,
    isTenantSuspended,
    resetTenantState,
    tenantSuspendedText,
    TENANT_SUSPENDED_FALLBACK,
} from '../js/core/tenantState.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SUSPENDED = { success: false, code: 'tenant_suspended', message: 'The site is suspended.' };
const CID = 'QU-TEST-CID';
const API = 'https://api.example.test';

test('only a 403 with the tenant_suspended code is a suspension', () => {
    assert.equal(Utils.isTenantSuspended(403, SUSPENDED), true);
    assert.equal(Utils.isTenantSuspended(403, { code: 'site_key_revoked' }), false);
    assert.equal(Utils.isTenantSuspended(403, { message: 'Forbidden' }), false);
    assert.equal(Utils.isTenantSuspended(401, SUSPENDED), false);
    assert.equal(Utils.isTenantSuspended(500, SUSPENDED), false);
    for (const body of [null, undefined, 'tenant_suspended', 403, ['tenant_suspended']]) {
        assert.equal(Utils.isTenantSuspended(403, body), false, String(body));
    }
});

test('a suspended Response is recognised without consuming its body', async () => {
    const response = new Response(JSON.stringify(SUSPENDED), { status: 403 });
    assert.equal(await Utils.tenantSuspendedResponse(response), true);
    assert.deepEqual(await response.json(), SUSPENDED, 'the caller can still read the body');
});

test('other Responses are not a suspension, and nothing throws', async () => {
    assert.equal(await Utils.tenantSuspendedResponse(new Response('Forbidden', { status: 403 })), false);
    assert.equal(await Utils.tenantSuspendedResponse(new Response('', { status: 403 })), false);
    assert.equal(await Utils.tenantSuspendedResponse(new Response(JSON.stringify(SUSPENDED), { status: 200 })), false);
    assert.equal(await Utils.tenantSuspendedResponse(null), false);
    const broken = { status: 403, clone: () => ({ text: async () => { throw new Error('read'); } }) };
    assert.equal(await Utils.tenantSuspendedResponse(broken), false);
});

test('the page state is set once and stays for the page view', () => {
    resetTenantState();
    assert.equal(isTenantSuspended(), false);
    assert.equal(markTenantSuspended(), true);
    assert.equal(markTenantSuspended(), false, 'the second mark changes nothing');
    assert.equal(isTenantSuspended(), true);
    resetTenantState();
    assert.equal(isTenantSuspended(), false);
});

test('the message is the locale\'s text, or the English one when the locale has none', () => {
    assert.equal(tenantSuspendedText(() => 'Los comentarios no están disponibles por ahora.'),
        'Los comentarios no están disponibles por ahora.');
    for (const missing of [() => '{{commentsUnavailable}}', () => '', () => undefined, () => { throw new Error('x'); }]) {
        assert.equal(tenantSuspendedText(missing), TENANT_SUSPENDED_FALLBACK);
    }
    assert.equal(TENANT_SUSPENDED_FALLBACK, 'Comments are temporarily unavailable.');
});

test('a post whose counts the refusal left unknown shows the message in place of its bar', () => {
    // No DOM under node --test: the wiring is checked in the source (the plugin's end-to-end test renders it).
    const source = fs.readFileSync(path.join(ROOT, 'js', 'modules', 'posts', 'entity.ui.js'), 'utf8');
    assert.match(source, /if \(stat\._missing && isTenantSuspended\(\)\) \{[\s\S]*?_DomHelper\.renderSuspended\(barEl\);[\s\S]*?continue;/);
    const css = fs.readFileSync(path.join(ROOT, 'css', 'interaction.css'), 'utf8');
    assert.match(css, /\.ql-interaction--suspended \.ql-tenant-suspended \{/);
});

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

const security = {
    encrypt: async (text) => `enc:${text}`,
    decrypt: async (text) => (text.startsWith('enc:') ? text.slice(4) : null),
};

const makeConf = () => {
    const applied = [];
    return { applied, updateConfig: (config) => { applied.push(config); } };
};

let fetchCalls;
const realFetch = globalThis.fetch;

beforeEach(() => {
    fetchCalls = 0;
    globalThis.fetch = async () => {
        fetchCalls += 1;
        return new Response(JSON.stringify(SUSPENDED), { status: 403 });
    };
});

afterEach(() => {
    globalThis.fetch = realFetch;
});

test('without a cached config, a suspended /config boots on no config instead of throwing', async () => {
    const storage = makeStorage();
    const conf = makeConf();
    const result = await bootstrapRemoteConfig(CID, API, storage, conf, security, {});
    assert.deepEqual(result, { tenantSuspended: true });
    assert.deepEqual(conf.applied, [{}]);
    assert.equal(storage.items.size, 0, 'nothing is stored');
    assert.equal(fetchCalls, 1, 'asked once, no retry');
});

test('with a stale cached config, a suspended /config boots on the cached one and keeps it as it was', async () => {
    const storage = makeStorage();
    const cached = { config: { comments: { allowGif: true } }, fetchedAt: Date.now() - 2 * 60 * 60 * 1000 };
    storage.setLocalItem('ql_widget_config', await security.encrypt(JSON.stringify(cached)));
    const before = storage.getLocalItem('ql_widget_config');
    const conf = makeConf();
    const result = await bootstrapRemoteConfig(CID, API, storage, conf, security, {});
    assert.deepEqual(result, { tenantSuspended: true });
    assert.deepEqual(conf.applied, [cached.config]);
    assert.equal(storage.getLocalItem('ql_widget_config'), before, 'the cache is not rewritten');
});

test('another 403 is an ordinary failure: without a cache the boot still stops', async () => {
    globalThis.fetch = async () => new Response(JSON.stringify({ code: 'forbidden' }), { status: 403 });
    await assert.rejects(bootstrapRemoteConfig(CID, API, makeStorage(), makeConf(), security, {}));
});

test('a working /config is not a suspension', async () => {
    globalThis.fetch = async () => new Response(JSON.stringify({ comments: {} }), { status: 200 });
    const result = await bootstrapRemoteConfig(CID, API, makeStorage(), makeConf(), security, {});
    assert.deepEqual(result, { tenantSuspended: false });
});

test('every locale says that comments are unavailable', () => {
    const locales = fs.readdirSync(path.join(ROOT, 'js', 'locales'));
    assert.equal(locales.length, 12);
    for (const locale of locales) {
        const common = JSON.parse(fs.readFileSync(path.join(ROOT, 'js', 'locales', locale, 'common.json'), 'utf8'));
        assert.equal(typeof common.commentsUnavailable, 'string', locale);
        assert.ok(common.commentsUnavailable.trim().length > 0, locale);
        assert.ok(!/[<>{}]/.test(common.commentsUnavailable), locale);
    }
});
