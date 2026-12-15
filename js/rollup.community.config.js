/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// npx rollup -c js/rollup.community.config.js   (or: npm run build:community, npm run build:cdn)
//
// The widget's only build configuration, in two flavours that differ by one build-time constant:
//  - community (`npm run build:community`, into dist/): for self-hosted integrations such as the WordPress plugin;
//  - CDN (`npm run build:cdn`, QUELORA_WITH_THIRD_PARTY=1, into dist-cdn/): the files Quelora Cloud hosts for sites
//    without WordPress (see below). test/cdn-build.test.mjs checks that the two differ only by that constant.
// What it builds:
//  - worker build adds the community ActivitiesWorkerDB entry, loaded through
//    the plugins.worker manifest as "./modules/notifications/activitiesWorker.db.js";
//  - no raw css/ tree
//    (scripts/build-community-css.mjs writes dist/css/quelora.min.css);
//  - sw.js, the Web Push service worker, copied as is: self-hosted sites send
//    push too; the widget registers it only
//    with a VAPID key and `serviceWorker.enabled` not false. Set
//    QUELORA_WITHOUT_SW=1 to leave it out;
//  - locales limited to the namespaces the widget loads;
//  - optional UI modules (extensions/*.js, loaded only when /config lists them in plugins.ui):
//    gamification (extensions/gamification.js), live mode (extensions/live.js, the client of a server's
//    /ws/live), post surveys (extensions/survey.js), a site's sponsored content (extensions/spotlight.js) and the
//    real-time notification stream (extensions/sse.js, the client of a server's /notifications/stream, with its
//    worker side worker/modules/sse/sseWorker.js, loaded through plugins.worker as "./modules/sse/sseWorker.js");
//    their stylesheets extensions/<name>.css are written by scripts/build-community-css.mjs;
//  - the interaction placer is opt-in with QUELORA_WITH_PLACER=1;
//  - by default no code that loads scripts from, or calls, third-party hosts the self-hosted
//    integrations never use: __QUELORA_THIRD_PARTY__ (js/core/buildFlags.js) is
//    false, so the minifier drops the social sign-in SDK loaders (Google, Facebook,
//    Apple; their buttons are not offered) and the default hosts of the configuration
//    (the widget has no IP geolocation lookup at all: the location comes from the
//    API's response headers): `apiUrl`, `assetBaseUrl`
//    and `login.baseUrl` default to '' (api.quelora.org in the CDN build), and
//    `emoji.scriptUrl` has no jsDelivr fallback (without it the emoji picker stays hidden). The integrator
//    passes its own values, as the WordPress plugin does. QUELORA_WITH_THIRD_PARTY=1 (the CDN build) keeps them,
//    for sites without WordPress that sign in through Quelora Cloud. test/community-hosts.test.mjs checks the output.
// Output goes to dist/ (or QUELORA_OUT_DIR), which is cleaned first.
import terser from '@rollup/plugin-terser';
import resolve from '@rollup/plugin-node-resolve';
import commonjs from '@rollup/plugin-commonjs';
import copy from 'rollup-plugin-copy';
import json from '@rollup/plugin-json';
import replace from '@rollup/plugin-replace';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const r = (...s) => path.resolve(__dirname, ...s);
// QUELORA_OUT_DIR moves the output (the tests build into a temporary directory); scripts/build-community-css.mjs
// reads it too.
const DIST = process.env.QUELORA_OUT_DIR ? path.resolve(process.env.QUELORA_OUT_DIR) : r('../dist');

const WITH_PLACER = process.env.QUELORA_WITH_PLACER === '1';
const WITH_SW = process.env.QUELORA_WITHOUT_SW !== '1';
const WITH_THIRD_PARTY = process.env.QUELORA_WITH_THIRD_PARTY === '1';

// Locale namespaces the widget loads (core, profile, notifications and the extensions).
const LOCALE_NAMESPACES = ['common', 'profile', 'notifications', 'gamification', 'live', 'survey'];

/**
 * Deep-merges a language file over the English file of the same namespace: keys the language lacks keep the English
 * text; keys it has are kept as they are. Every file comes out minified.
 *
 * @param {Buffer} contents The language file.
 * @param {string} name     The file name (`<namespace>.json`).
 * @returns {string}
 */
function withEnglishFallback(contents, name) {
    const english = JSON.parse(fs.readFileSync(r('locales', 'en', name), 'utf8'));
    const own = JSON.parse(contents.toString());
    const merge = (base, over) => {
        const out = { ...base };
        for (const [key, value] of Object.entries(over)) {
            out[key] = value && typeof value === 'object' && !Array.isArray(value)
                && base[key] && typeof base[key] === 'object'
                ? merge(base[key], value)
                : value;
        }
        return out;
    };
    return JSON.stringify(merge(english, own));
}

// --- CLEAN DIST ---
if (fs.existsSync(DIST)) {
    fs.rmSync(DIST, { recursive: true, force: true });
}

// --- EXTERMINATE DEBUG ---
const exterminateDebug = () => {
    const STUB = `export function registerDebug() {}\nexport default function() {}`;
    let counter = 0;
    return {
        name: 'exterminate-debug',
        resolveId(source) {
            if (source.includes('-debug.js') || source.endsWith('debug.js')) {
                return { id: `\0debug-stub-${counter++}`, moduleSideEffects: false };
            }
            return null;
        },
        load(id) {
            if (id.startsWith('\0debug-stub')) return { code: STUB, moduleSideEffects: false };
            return null;
        },
        transform(code) {
            if (code.includes('debug.js')) {
                return {
                    code: code.replace(
                        /import\s*\(\s*['"][^'"]*debug\.js['"]\s*\)/g,
                        'Promise.resolve({ default: function(){}, registerDebug: function(){} })'
                    ),
                    map: null,
                };
            }
            return null;
        },
    };
};

// QUELORA_DEBUG=1 (npm run build:community:debug) keeps the logger, the console and the debug helpers and writes
// source maps, for development sites. Releases are always built without it.
const DEBUG = process.env.QUELORA_DEBUG === '1';

const BANNER = '/*! Quelora community widget. Copyright (C) 2026 Germán Zelaya. SPDX-License-Identifier: MIT. Source: https://github.com/Quelora/quelora-comments-widget. Icon paths: Google Material Icons, Apache-2.0. */';

// --- TERSER ---
const terserConfig = () => ({
    ecma: 2020,
    module: true,
    compress: DEBUG
        ? { passes: 1 }
        : {
            passes: 3,
            drop_console: true,
            unsafe: true,
            pure_funcs: ['handleLog', 'handleLogs', 'registerDebug', 'QueloraDebug', 'window.QueloraDebug'],
        },
    mangle: !DEBUG,
    // Every built file carries the license line; the icon paths are Google's Material Icons (Apache-2.0).
    format: { comments: false, preamble: BANNER },
});

const basePlugins = (browser = true) => [
    replace({
        'process.env.NODE_ENV': JSON.stringify('production'),
        __QUELORA_THIRD_PARTY__: JSON.stringify(WITH_THIRD_PARTY),
        // Lets Rollup itself drop the dead branches (and their dynamic imports), not only the minifier.
        'typeof __QUELORA_THIRD_PARTY__': JSON.stringify('boolean'),
        preventAssignment: true,
    }),
    ...(DEBUG ? [] : [exterminateDebug()]),
    json({ compact: true }),
    resolve({ preferBuiltins: false, browser }),
    commonjs({ include: /node_modules/, ignoreDynamicRequires: true }),
    terser(terserConfig()),
];

const localeTargets = [
    {
        src: LOCALE_NAMESPACES.map((ns) => r(`locales/*/${ns}.json`)),
        dest: path.join(DIST, 'locales'),
        // Keep the <lang>/ directory of each file.
        rename: (name, extension, fullPath) => `${path.basename(path.dirname(fullPath))}/${name}.${extension}`,
        // A key a language lacks gets the English text, so the reader never sees a raw `{{key}}`.
        transform: (contents, name) => withEnglishFallback(contents, name),
    },
];
if (WITH_PLACER) {
    localeTargets.push({ src: r('locales/en/placer.json'), dest: path.join(DIST, 'locales/en') });
}

export default [
    // BUILD 1 — MAIN APP (shared code lands in dist/chunks/shared-[hash].js)
    {
        input: {
            'quelora': r('quelora.js'),
            // Optional UI modules: the app imports one only when /config lists it in plugins.ui.
            'extensions/gamification': r('extensions/gamification/gamification.js'),
            'extensions/live': r('extensions/live/live.js'),
            'extensions/survey': r('extensions/survey/survey.js'),
            'extensions/spotlight': r('extensions/spotlight/spotlight.js'),
            'extensions/sse': r('extensions/sse/sse.js'),
            ...(WITH_PLACER ? { 'plugins/placer/interaction-placer': r('plugins/placer/interaction-placer.js') } : {}),
        },
        output: {
            dir: DIST,
            format: 'esm',
            entryFileNames: '[name].js',
            chunkFileNames: 'chunks/[name]-[hash].js',
            sourcemap: DEBUG,
            // Single shared chunk (avoids circular-chunk TDZ errors).
            manualChunks(id) {
                if (id.includes('/node_modules/')) return 'vendor';
                if (/\/js\/(core|ui|modules|services)\//.test(id)) return 'shared';
            },
        },
        external: ['sw.js'],
        plugins: [
            ...basePlugins(true),
            copy({
                targets: [
                    { src: r('worker/pkg/**/*.wasm'), dest: path.join(DIST, 'worker/pkg') },
                    ...localeTargets,
                    ...(WITH_SW ? [{ src: r('sw.js'), dest: DIST }] : []),
                ],
            }),
        ],
    },

    // BUILD 2 — WEB WORKER + COMMUNITY WORKER PLUGINS
    {
        input: {
            'worker/queloraWorker': r('worker/queloraWorker.js'),
            'worker/modules/notifications/activitiesWorker.db': r('worker/modules/notifications/activitiesWorker.db.js'),
            'worker/modules/sse/sseWorker': r('worker/modules/sse/sseWorker.js'),
        },
        output: {
            dir: DIST,
            format: 'esm',
            entryFileNames: '[name].js',
            chunkFileNames: 'worker/chunks/[name]-[hash].js',
            sourcemap: DEBUG,
            // Shared worker code in one chunk; the activities DB and the SSE
            // client stay their own lazily imported files instead of being
            // folded into that chunk.
            manualChunks(id) {
                if (/\/js\/(core|worker)\//.test(id)
                    && !id.endsWith('queloraWorker.js')
                    && !id.endsWith('activitiesWorker.db.js')
                    && !id.endsWith('sseWorker.js')) return 'worker-shared';
            },
        },
        plugins: basePlugins(false),
    },
];
