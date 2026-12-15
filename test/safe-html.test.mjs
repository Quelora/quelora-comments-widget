/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// API values (member names, avatar URLs, colors, ids) written into HTML templates are escaped or validated: the
// notification toast, the activity list, the profile header and lists, the mention suggestions, follow requests,
// the live typing line, the report confirmation and the registration form.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { escapeHtml, safeImageUrl, backgroundImageStyle, safeCssColor, safeToken } from '../js/core/safeHtml.js';

test('escapeHtml covers text and quoted attributes', () => {
    assert.equal(escapeHtml('x" onload="alert(1)'), 'x&quot; onload=&quot;alert(1)');
    assert.equal(escapeHtml("<img src=x onerror='1'>&"), '&lt;img src=x onerror=&#039;1&#039;&gt;&amp;');
    assert.equal(escapeHtml(undefined), '');
    assert.equal(escapeHtml(42), '42');
});

test('safeImageUrl keeps http(s), root-relative and raster data URLs only', () => {
    for (const url of ['https://secure.gravatar.com/avatar/x?s=96', 'http://example.test/a.png', ' https://e.test/a.png ',
        '/wp-content/uploads/a.png', 'data:image/png;base64,AAAA', 'data:image/webp;base64,AAAA']) {
        assert.equal(safeImageUrl(url), url.trim(), url);
    }
    for (const url of ['javascript:alert(1)', 'data:text/html,<script>', 'data:image/svg+xml;utf8,<svg onload=1>',
        '//evil.example/a.png', 'vbscript:x', 'a.png', '', null, undefined, 42, {}]) {
        assert.equal(safeImageUrl(url), '', String(url));
    }
});

test('backgroundImageStyle cannot leave the url() or the attribute', () => {
    const style = backgroundImageStyle("https://e.test/a.png') ; color: red; x:url('");
    assert.equal(style, 'background-image: url("https://e.test/a.png%27%29%20;%20color:%20red;%20x:url%28%27");');
    assert.ok(!escapeHtml(backgroundImageStyle('https://e.test/"><img src=x onerror=1>')).includes('"'));
    assert.equal(backgroundImageStyle('javascript:alert(1)'), '');
    assert.equal(backgroundImageStyle(undefined), '');
});

test('safeCssColor accepts the API\'s color forms only', () => {
    for (const c of ['#1E88E5', '#fff', 'red', 'rgb(1, 2, 3)', 'rgba(1,2,3,0.5)', 'hsl(10 20% 30%)', 'var(--ql-primary-color)']) {
        assert.equal(safeCssColor(c), c, c);
    }
    for (const c of ['red; background:url(x)', '"><img src=x>', 'expression(alert(1))', 'url(x)', '', null]) {
        assert.equal(safeCssColor(c, 'fallback'), 'fallback', String(c));
    }
});

test('safeToken accepts icon names and class suffixes only', () => {
    assert.equal(safeToken('alternate_email'), 'alternate_email');
    assert.equal(safeToken('like-comment'), 'like-comment');
    assert.equal(safeToken('x"><img src=x>', 'notifications'), 'notifications');
    assert.equal(safeToken(undefined, 'unknown'), 'unknown');
});

// The templates need a DOM to be imported; this guard keeps the fixed interpolations from coming back. The end-to-end
// suite of the plugin renders them in a browser with a name holding `"` and markup.
test('templates do not interpolate API values unescaped', () => {
    const files = [
        'js/modules/notifications/notificationRouter.js',
        'js/modules/notifications/notifications.ui.js',
        'js/modules/profile/profile.templates.js',
        'js/modules/profile/profile.ui.js',
        'js/modules/comments/comments.js',
        'js/extensions/live/live.ui.js',
        'js/ui/drawers.js',
        'js/ui/modal.js',
    ];
    const forbidden = [
        /background-image: url\('\$\{/,
        /\$\{(?:user|u|p|userProfile|author|req|item|data\.actor|activity\.meta|payload)\??\.(?:name|author|_id|given_name|family_name|picture|background|author_username|actionText|title|message|highlightColor)\s*(?:\}|\|\|)/,
        /\$\{(?:actorName|transcript|titleText|summary|value \|\| '')\}/,
        /\$\{data\.(?:preview|title)\}/,
        /\$\{(?:data\.)?title\}<\/span>/,
    ];
    for (const file of files) {
        const source = fs.readFileSync(fileURLToPath(new URL(`../${file}`, import.meta.url)), 'utf8');
        source.split('\n').forEach((line, i) => {
            // Only lines that build markup (a tag or a quoted attribute); `dataset` and selectors are not HTML.
            if (!/<|="/.test(line)) return;
            for (const re of forbidden) assert.ok(!re.test(line), `${file}:${i + 1}: ${line.trim()}`);
        });
    }
});
