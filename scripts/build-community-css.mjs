/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// node scripts/build-community-css.mjs   (run after the community Rollup build)
//
// Resolves the @import list of css/quelora.css, minus the interaction placer
// sheet unless QUELORA_WITH_PLACER=1, and writes
// one minified file to dist/css/quelora.min.css. This replaces ~27 sequential
// @import requests with one. The minification is deliberately conservative:
// comments and redundant whitespace only, no rewriting of selectors or values.
//
// The stylesheets of the optional UI modules (css/extensions/<name>.css) are
// written next to their chunks, dist/extensions/<name>.css: each chunk adds its
// own when it loads, so none of it is fetched while the module is off.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSS_DIR = path.join(ROOT, 'css');
// QUELORA_OUT_DIR: the same output directory as js/rollup.community.config.js (default dist/).
const DIST = process.env.QUELORA_OUT_DIR ? path.resolve(process.env.QUELORA_OUT_DIR) : path.join(ROOT, 'dist');
const OUT_FILE = path.join(DIST, 'css', 'quelora.min.css');

const EXCLUDED = new Set();
if (process.env.QUELORA_WITH_PLACER !== '1') EXCLUDED.add('interaction-placer.css');

const IMPORT_RE = /@import\s+url\(\s*['"]?([^'")]+)['"]?\s*\)\s*;/g;

/**
 * Inlines the @import url(...) rules of a stylesheet, recursively.
 *
 * @param {string} file - Absolute path of the stylesheet.
 * @param {Set<string>} seen - Files already inlined (guards against cycles).
 * @returns {string}
 */
function inline(file, seen) {
    if (seen.has(file)) return '';
    seen.add(file);
    const source = fs.readFileSync(file, 'utf8');
    return source.replace(IMPORT_RE, (rule, target) => {
        if (/^[a-z]+:|^\/\//i.test(target)) {
            throw new Error(`Remote @import not allowed in the community build: ${target}`);
        }
        if (EXCLUDED.has(path.basename(target))) return '';
        return inline(path.resolve(path.dirname(file), target), seen);
    });
}

/**
 * Removes comments and collapses whitespace. Spaces are only removed around
 * `{`, `}`, `;` and `,`, where CSS never needs them; `:` and combinators are
 * left alone because a space there can be significant in selectors.
 *
 * @param {string} css
 * @returns {string}
 */
function minify(css) {
    return css
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\s+/g, ' ')
        .replace(/\s*([{};,])\s*/g, '$1')
        .replace(/;}/g, '}')
        .trim();
}

const HEADER = '/* Quelora community widget. Copyright (C) 2026 Germán Zelaya. SPDX-License-Identifier: MIT. Source: https://github.com/Quelora/quelora-comments-widget */\n';

const css = minify(inline(path.join(CSS_DIR, 'quelora.css'), new Set()));
fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
fs.writeFileSync(OUT_FILE, HEADER + css + '\n');
console.log(`Wrote ${path.relative(ROOT, OUT_FILE)} (${Buffer.byteLength(HEADER + css)} bytes)`);

const EXTENSIONS_DIR = path.join(CSS_DIR, 'extensions');
for (const name of fs.readdirSync(EXTENSIONS_DIR).filter((file) => file.endsWith('.css')).sort()) {
    const out = path.join(DIST, 'extensions', name);
    const sheet = minify(inline(path.join(EXTENSIONS_DIR, name), new Set()));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, HEADER + sheet + '\n');
    console.log(`Wrote ${path.relative(ROOT, out)} (${Buffer.byteLength(HEADER + sheet)} bytes)`);
}
