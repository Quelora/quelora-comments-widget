/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// The live view of the comments box in the page (js/ui/inlineBox/inlineBox.live.js, D159): its pure helpers (inlineBox.helpers.js), its
// styles and its strings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { LIVE_HISTORY, REACTIONS, watchersText, typingText, followsEnd } from '../js/ui/inlineBox/inlineBox.helpers.js';

const t = (key) => `<${key}>`;
const css = readFileSync(new URL('../css/inline-thread.css', import.meta.url), 'utf8');
const liveCss = css.slice(css.indexOf('5. Live mode'));

test('joining a live shows a bounded history and the drawer\'s reactions', () => {
    assert.ok(LIVE_HISTORY > 0 && LIVE_HISTORY <= 100);
    assert.deepEqual([...REACTIONS], ['❤️', '👍', '😂', '😮', '😢', '🙏']);
    assert.ok(Object.isFrozen(REACTIONS));
});

test('watchers: one, many, and nothing odd for a missing count', () => {
    assert.equal(watchersText(1, t), '<oneWatcherActive>');
    assert.equal(watchersText(7, t), '7 <watchersActive>');
    assert.equal(watchersText(2.9, t), '2 <watchersActive>');
    assert.equal(watchersText(undefined, t), '0 <watchersActive>');
    assert.equal(watchersText(-3, t), '0 <watchersActive>');
});

test('typing: the others only, singular and plural, empty for nobody', () => {
    const users = [{ author: 'me', name: 'Yo' }, { author: 'a', name: 'Ana' }, { author: 'l', name: 'Luis' }];
    assert.equal(typingText(users, 'me', t), 'Ana, Luis <areTyping>…');
    assert.equal(typingText(users.slice(0, 2), 'me', t), 'Ana <isTyping>…');
    assert.equal(typingText([{ author: 'me', name: 'Yo' }], 'me', t), '');
    assert.equal(typingText([{ author: 'x', name: '  ' }], null, t), '');
    assert.equal(typingText(undefined, null, t), '');
});

test('the list follows the conversation only when the reader is near its end', () => {
    assert.equal(followsEnd({ scrollHeight: 1000, scrollTop: 600, clientHeight: 400 }), true);
    assert.equal(followsEnd({ scrollHeight: 1000, scrollTop: 500, clientHeight: 400 }), true);
    assert.equal(followsEnd({ scrollHeight: 1000, scrollTop: 100, clientHeight: 400 }), false);
});

test('live styles: inside the box, the order buttons and summary hidden, motion stops when asked', () => {
    assert.ok(liveCss.length > 0, 'the live section exists');
    for (const rule of liveCss.match(/^[^@\s}][^{]*\{/gm) || []) {
        if (/^\d+%|^(from|to)\b/.test(rule.trim())) continue;
        assert.match(rule, /#ql-inline-root/, `scoped: ${rule}`);
    }
    assert.match(liveCss, /\.ql-box--live \.ql-box__summary,\s*#ql-inline-root \.ql-box--live \.ql-box__sort \{ display: none; \}/);
    assert.match(liveCss, /prefers-reduced-motion: reduce[\s\S]*ql-box__live-dot/);
});

test('every language names the live box and its reactions', () => {
    const root = new URL('../js/locales/', import.meta.url);
    const langs = readdirSync(root);
    assert.equal(langs.length, 12);
    for (const lang of langs) {
        const strings = JSON.parse(readFileSync(new URL(`${lang}/live.json`, root), 'utf8'));
        for (const key of ['liveNow', 'liveReactions', 'oneWatcherActive', 'watchersActive', 'isTyping', 'areTyping']) {
            assert.equal(typeof strings[key], 'string', `${lang}: ${key}`);
            assert.ok(strings[key].trim() !== '', `${lang}: ${key}`);
        }
    }
});
