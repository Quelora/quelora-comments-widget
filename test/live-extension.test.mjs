/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// The live mode extension (extensions/live.js): built as an optional chunk of the community build, MIT, without the
// browser-side IP lookup, and registering what CoreModule and the comments module read.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('the community build has the live chunk, its stylesheet and its translations', () => {
    const config = read('js/rollup.community.config.js');
    assert.match(config, /'extensions\/live': r\('extensions\/live\/live\.js'\)/);
    assert.match(config, /LOCALE_NAMESPACES = \[[^\]]*'live'/);
    const css = read('css/extensions/live.css');
    assert.match(css, /#ql-live-loading-overlay/);
    assert.doesNotMatch(css, /@import/);
});

test('the live files are MIT and do not call a third-party host', () => {
    for (const file of ['js/extensions/live/live.js', 'js/extensions/live/live.client.js', 'js/extensions/live/live.ui.js']) {
        const source = read(file);
        assert.match(source, /SPDX-License-Identifier: MIT/, file);
        assert.doesNotMatch(source, /AGPL/, file);
        assert.doesNotMatch(source, /geoStorage|ipapi/, file);
    }
});

test('the chunk registers the client and the UI functions the widget reads', () => {
    const entry = read('js/extensions/live/live.js');
    assert.match(entry, /Modules\.LiveService = LiveChatClient/);
    assert.match(entry, /Object\.assign\(UiModule, LiveUIModule\)/);
    for (const name of ['setLiveModeUI', 'renderLiveStats', 'createLiveReactionBar', 'removeLiveReactionBar', 'showReactionAnimation']) {
        assert.match(read('js/extensions/live/live.ui.js'), new RegExp(`export function ${name}\\(`), name);
        assert.match(entry, new RegExp(`${name}: LiveUI\\.${name}`), name);
    }
});

test('every locale has the live strings the client uses', () => {
    const client = read('js/extensions/live/live.client.js') + read('js/extensions/live/live.ui.js');
    const keys = [...new Set([...client.matchAll(/getTranslation\('([A-Za-z]+)'\)/g)].map((m) => m[1]))];
    for (const lang of fs.readdirSync(path.join(ROOT, 'js/locales'))) {
        const live = JSON.parse(read(`js/locales/${lang}/live.json`));
        for (const key of keys) assert.ok(typeof live[key] === 'string' && live[key] !== '', `${lang}: ${key}`);
    }
});

test('a live check waits for the UI plugins, so a live post is not drawn as an ordinary one', () => {
    const core = read('js/core/core.js');
    assert.match(core, /await Promise\.race\(\[pluginsLoaded, new Promise/);
    assert.match(core, /markPluginsLoaded: \(\) => markPluginsLoaded\(\)/);
    assert.match(read('js/core/quelora-app.js'), /await loadPlugins\(pluginContext\);\s*\} finally \{[\s\S]*?CoreModule\.markPluginsLoaded\(\);/);
});

test('the live stats sit in the comments drawer header, before its close button', () => {
    const header = /header\.insertBefore\([a-zA-Z]+, header\.querySelector\('\.drawer-close-btn'\)\)/;
    assert.match(read('js/modules/comments/comments.js'), header);
    assert.match(read('js/extensions/live/live.ui.js'), header);
    assert.match(read('css/community.css'), /\.drawer-header \.ql-live-stats-container \{/);
});
