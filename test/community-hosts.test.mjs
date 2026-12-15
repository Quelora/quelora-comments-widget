/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// The community build (js/rollup.community.config.js, vendored by the WordPress plugin) carries no code that loads
// scripts from, or calls, third-party hosts the self-hosted integrations never use: social sign-in SDKs, IP
// geolocation, the default API host, public P2P relays/trackers/STUN and the jsDelivr Emoji Mart (WordPress.org
// guidelines 7 and 8). Builds it into a temporary directory (QUELORA_OUT_DIR) and scans every file it writes;
// dist/ is left alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROLLUP = path.join(ROOT, 'node_modules', 'rollup', 'dist', 'bin', 'rollup');

const FORBIDDEN = [
    'ipapi.co',
    'accounts.google.com',
    'connect.facebook.net',
    'appleid.cdn-apple.com',
    'api.quelora.org',
    'relay.primal.net',
    'openwebtorrent',
    'stun.l.google.com',
    'cdn.jsdelivr.net',
];

/**
 * Hosts whose code left the widget's source, so no build has them, not even with QUELORA_WITH_THIRD_PARTY=1: the P2P
 * layer (it ships with the experimental chat and resilience extensions, D160) and the ipapi.co IP geolocation lookup
 * (the location comes from the API's response headers). Still checked above.
 */
const REMOVED_HOSTS = ['relay.primal.net', 'openwebtorrent', 'stun.l.google.com', 'ipapi.co'];

/**
 * Runs the community build (Rollup and the stylesheet script) into a new temporary directory.
 *
 * @param {Record<string, string>} env - Extra environment variables.
 * @returns {string} The output directory.
 */
function buildCommunity(env = {}) {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'quelora-community-'));
    const options = { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env, QUELORA_OUT_DIR: out } };
    for (const args of [[ROLLUP, '-c', 'js/rollup.community.config.js', '--silent'], ['scripts/build-community-css.mjs']]) {
        const run = spawnSync(process.execPath, args, options);
        assert.equal(run.status, 0, `${args.join(' ')} failed:\n${run.stderr}`);
    }
    return out;
}

/**
 * Lists the forbidden hosts found in the files under `dir`.
 *
 * @param {string} dir
 * @returns {{ file: string, host: string }[]}
 */
function findHosts(dir) {
    const found = [];
    for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const file = path.join(entry.parentPath ?? entry.path, entry.name);
        const contents = fs.readFileSync(file);
        for (const host of FORBIDDEN) {
            if (contents.includes(host)) found.push({ file: path.relative(dir, file), host });
        }
    }
    return found;
}

test('the community build names none of the third-party hosts', () => {
    const out = buildCommunity();
    try {
        assert.ok(fs.existsSync(path.join(out, 'quelora.js')), 'the build wrote quelora.js');
        assert.ok(fs.existsSync(path.join(out, 'css', 'quelora.min.css')), 'the build wrote the stylesheet');
        assert.deepEqual(findHosts(out), []);
    } finally {
        fs.rmSync(out, { recursive: true, force: true });
    }
});

test('QUELORA_WITH_THIRD_PARTY=1 keeps them, as the CDN build does', () => {
    const out = buildCommunity({ QUELORA_WITH_THIRD_PARTY: '1' });
    try {
        const hosts = new Set(findHosts(out).map(({ host }) => host));
        const kept = FORBIDDEN.filter((host) => !REMOVED_HOSTS.includes(host));
        assert.deepEqual([...hosts].sort(), [...kept].sort());
    } finally {
        fs.rmSync(out, { recursive: true, force: true });
    }
});

// conf.js reads `navigator` when it loads: Node 21 or later.
test('unbundled source keeps the full defaults (no build-time replacement)', {
    skip: typeof navigator === 'undefined' && 'needs a global navigator (Node 21+)',
}, async () => {
    const { default: ConfModule } = await import('../js/core/conf.js');
    assert.equal(ConfModule.get('apiUrl'), 'https://api.quelora.org');
});

test('no source file calls an IP geolocation service', () => {
    const files = fs.readdirSync(path.join(ROOT, 'js'), { recursive: true })
        .filter((file) => file.endsWith('.js'))
        .filter((file) => /ipapi\.co|ip-api\.com|ipinfo\.io|ipgeolocation/.test(fs.readFileSync(path.join(ROOT, 'js', file), 'utf8')));
    assert.deepEqual(files, []);
});
