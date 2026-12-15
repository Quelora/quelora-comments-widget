/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// The CDN build (`npm run build:cdn`, the files Quelora Cloud hosts for sites without WordPress) is the community
// build (`npm run build:community`, vendored by the WordPress plugin) with one build-time constant on,
// `__QUELORA_THIRD_PARTY__` (js/core/buildFlags.js). Checks the scripts and the configuration say so, then builds
// both into temporary directories (QUELORA_OUT_DIR) and compares them: the same files, byte for byte, except the
// shared chunk, which carries the code that constant keeps (and so gets another content hash in its name).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROLLUP = path.join(ROOT, 'node_modules', 'rollup', 'dist', 'bin', 'rollup');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

/** The shared chunk's name carries a content hash; other files import it by that name. */
const SHARED_CHUNK = /shared-[A-Za-z0-9_-]{8}\.js/g;

/**
 * Runs the build (Rollup and the stylesheet script) into a new temporary directory.
 *
 * @param {Record<string, string>} env - Extra environment variables.
 * @returns {string} The output directory.
 */
function build(env = {}) {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'quelora-build-'));
    const options = { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env, QUELORA_OUT_DIR: out } };
    for (const args of [[ROLLUP, '-c', 'js/rollup.community.config.js', '--silent'], ['scripts/build-community-css.mjs']]) {
        const run = spawnSync(process.execPath, args, options);
        assert.equal(run.status, 0, `${args.join(' ')} failed:\n${run.stderr}`);
    }
    return out;
}

/**
 * Lists the files under `dir`, the shared chunk's hash replaced by a fixed name, with their contents (where the
 * chunk's name is replaced the same way).
 *
 * @param {string} dir
 * @returns {Map<string, Buffer>}
 */
function files(dir) {
    const map = new Map();
    for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const file = path.join(entry.parentPath ?? entry.path, entry.name);
        const name = path.relative(dir, file).split(path.sep).join('/').replace(SHARED_CHUNK, 'shared-HASH.js');
        let contents = fs.readFileSync(file);
        if (name.endsWith('.js')) contents = Buffer.from(contents.toString('utf8').replace(SHARED_CHUNK, 'shared-HASH.js'));
        map.set(name, contents);
    }
    return map;
}

test('build:cdn is build:community with the third-party constant on, in its own directory', () => {
    const { scripts } = JSON.parse(read('package.json'));
    assert.equal(scripts.build, 'npm run build:community');
    assert.equal(scripts['build:cdn'], 'QUELORA_WITH_THIRD_PARTY=1 QUELORA_OUT_DIR=dist-cdn npm run build:community');
    // The configuration reads the variable once, and uses it only for the constant's replacement.
    const config = read('js/rollup.community.config.js').replace(/^\s*\/\/.*$/gm, '');
    assert.equal(config.match(/QUELORA_WITH_THIRD_PARTY/g).length, 1);
    assert.deepEqual(config.match(/\bWITH_THIRD_PARTY\b/g), ['WITH_THIRD_PARTY', 'WITH_THIRD_PARTY']);
    assert.match(config, /__QUELORA_THIRD_PARTY__: JSON\.stringify\(WITH_THIRD_PARTY\)/);
});

test('the two builds differ only in the shared chunk', () => {
    const community = build();
    const cdn = build({ QUELORA_WITH_THIRD_PARTY: '1' });
    try {
        const a = files(community);
        const b = files(cdn);
        assert.deepEqual([...b.keys()].sort(), [...a.keys()].sort(), 'the same files');
        const differing = [...a.keys()].filter((name) => !a.get(name).equals(b.get(name)));
        assert.deepEqual(differing, ['chunks/shared-HASH.js']);
        const shared = b.get('chunks/shared-HASH.js').toString('utf8');
        assert.ok(shared.includes('api.quelora.org'), 'the CDN build keeps the default API host');
        assert.ok(!a.get('chunks/shared-HASH.js').includes('api.quelora.org'), 'the community build has none');
    } finally {
        fs.rmSync(community, { recursive: true, force: true });
        fs.rmSync(cdn, { recursive: true, force: true });
    }
});
