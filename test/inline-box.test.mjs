/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// The comments box in the page on desktop (`thread.inlineDesktop`, js/ui/inlineBox/, css/inline-thread.css): its
// styles reach nothing outside #ql-inline-root (the drawer and mobile render as before), and its pure helpers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    BOX_VIEW,
    MAX_HEIGHT,
    SORTS,
    DEFAULT_SORT,
    isSort,
    maxHeightOf,
    isBoxAnswer,
    isBoxParseId,
    parseIdOf,
    commentIdOfParse,
    initialsOf,
    pluralOf,
    fill,
    shownCount,
    registrationOf,
    withRedirect,
    mergeComments,
    splitGif
} from '../js/ui/inlineBox/inlineBox.helpers.js';
import { schemeOfBackground, paintsBackground } from '../js/ui/threadHost.helpers.js';

const css = readFileSync(new URL('../css/inline-thread.css', import.meta.url), 'utf8');
const strip = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '');

/** The selectors of every style rule of a sheet (at-rule preludes and keyframe steps left out). */
const selectors = (text) => {
    const out = [];
    const body = strip(text).replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
    const re = /([^{};]+)\{/g;
    let match;
    while ((match = re.exec(body))) {
        const prelude = match[1].trim();
        if (!prelude || prelude.startsWith('@')) continue;
        let depth = 0;
        let current = '';
        for (const ch of prelude) {
            if (ch === '(') depth++;
            if (ch === ')') depth--;
            if (ch === ',' && depth === 0) {
                out.push(current);
                current = '';
            } else {
                current += ch;
            }
        }
        out.push(current);
    }
    return out.map((s) => s.trim().replace(/\s+/g, ' ')).filter(Boolean);
};

/** A ConfModule.get-like reader over a flat object of key paths. */
const reader = (values) => (key, fallback) => (Object.prototype.hasOwnProperty.call(values, key) ? values[key] : fallback);

test('every rule of the box is scoped to #ql-inline-root; the only other rule is the drawer view\'s display', () => {
    const list = selectors(css);
    assert.ok(list.length > 60, `rules found: ${list.length}`);
    const outside = list.filter((selector) => !selector.startsWith('#ql-inline-root'));
    assert.deepEqual(outside, ['#ql-root .ql-comments .ql-thread-view']);
    assert.match(strip(css), /#ql-root \.ql-comments \.ql-thread-view \{\s*display: contents;\s*\}/);
});

test('the box styles only its own classes and the panels it hosts, never the drawer\'s thread', () => {
    for (const selector of selectors(css).filter((s) => s.startsWith('#ql-inline-root '))) {
        assert.doesNotMatch(selector, /\.ql-(thread|community-threads|comment-bar|comments)\b/, selector);
        assert.doesNotMatch(selector, /#ql-(root|comments|input|thread-view)\b/, selector);
    }
});

test('the sheet defines no custom property outside the box\'s own and changes no widget token', () => {
    const defined = [...strip(css).matchAll(/(--ql-[\w-]+)\s*:/g)].map((m) => m[1]);
    for (const name of defined) assert.match(name, /^--ql-box-/, name);
});

test('the box follows the page direction (RTL): logical properties only', () => {
    const body = strip(css);
    assert.doesNotMatch(body, /(^|[\s;{])(left|right)\s*:/m, 'no physical left/right offsets');
    assert.doesNotMatch(body, /(margin|padding|border)-(left|right)\s*:/, 'no physical margins, paddings or borders');
    assert.match(body, /\.ql-box__replies \{[^}]*border-inline-start: 2px solid/);
    assert.match(body, /\.ql-box__replies \{[^}]*padding-inline-start: 16px/);
});

test('the list is bounded by the setting and scrolls itself', () => {
    const rule = strip(css).match(/#ql-inline-root \.ql-box__list \{([^}]*)\}/);
    assert.ok(rule, 'list rule');
    assert.match(rule[1], /max-height: var\(--ql-box-max-height, 640px\)/);
    assert.match(rule[1], /overflow-y: auto/);
    assert.match(rule[1], /overscroll-behavior: contain/);
});

test('the separators span the whole list: comments and the linked note reach into its end gutter', () => {
    const body = strip(css);
    const list = body.match(/#ql-inline-root \.ql-box__list \{([^}]*)\}/);
    assert.match(list[1], /padding-inline-end: var\(--ql-box-gutter\)/);
    const rule = body.match(/#ql-inline-root \.ql-box__list > \.ql-box__anchored,\s*#ql-inline-root \.ql-box \.ql-box__items > \.ql-box__comment \{([^}]*)\}/);
    assert.ok(rule, 'separator rule');
    assert.match(rule[1], /margin-inline-end: calc\(-1 \* var\(--ql-box-gutter\)\)/);
    assert.match(rule[1], /padding-inline-end: var\(--ql-box-gutter\)/);
});

test('motion stops under reduced motion and the focus ring stays', () => {
    const body = strip(css);
    const reduced = body.slice(body.indexOf('@media (prefers-reduced-motion: reduce)'));
    assert.ok(reduced.length > 0);
    assert.match(reduced, /\.ql-box__spinner \{\s*animation: none;/);
    assert.match(reduced, /\.ql-box__comment--target \{\s*transition: none;/);
    assert.match(body, /:focus-visible \{\s*outline: 2px solid var\(--ql-focus-color\)/);
});

test('the box has no card: the root paints no background', () => {
    const root = strip(css).match(/#ql-inline-root \{([^}]*)\}/);
    assert.match(root[1], /background: transparent/);
});

test('sorts: the three orders of the public API, newest first by default', () => {
    assert.deepEqual(SORTS.map((s) => s.id), ['newest', 'oldest', 'top']);
    assert.equal(DEFAULT_SORT, 'newest');
    assert.ok(isSort('top'));
    assert.ok(!isSort('smart'));
    assert.ok(!isSort(undefined));
});

test('maximum height: default 640, clamped to 360-1200, numbers in strings accepted', () => {
    assert.equal(maxHeightOf(undefined), MAX_HEIGHT.DEFAULT);
    assert.equal(maxHeightOf('abc'), 640);
    assert.equal(maxHeightOf(''), 640);
    assert.equal(maxHeightOf(NaN), 640);
    assert.equal(maxHeightOf(100), 360);
    assert.equal(maxHeightOf(5000), 1200);
    assert.equal(maxHeightOf('800'), 800);
    assert.equal(maxHeightOf(720.4), 720);
});

test('answers of the box are told apart by their tag; the drawer\'s never are', () => {
    assert.ok(isBoxAnswer({}, { view: BOX_VIEW }));
    assert.ok(isBoxAnswer({ view: BOX_VIEW }, undefined));
    assert.ok(!isBoxAnswer({}, {}));
    assert.ok(!isBoxAnswer(null, null));
    assert.ok(!isBoxAnswer({ view: 'drawer' }, { entityId: 'x' }));
});

test('parse ids round-trip and never match the drawer\'s', () => {
    assert.equal(parseIdOf('abc'), 'ql-box-abc');
    assert.ok(isBoxParseId(parseIdOf('abc')));
    assert.equal(commentIdOfParse(parseIdOf('abc')), 'abc');
    assert.ok(!isBoxParseId('abc'));
    assert.ok(!isBoxParseId(42));
});

test('initials: two words at most, upper case, safe on odd input', () => {
    assert.equal(initialsOf('ana maría lópez'), 'AM');
    assert.equal(initialsOf('  zoe '), 'Z');
    assert.equal(initialsOf(''), '');
    assert.equal(initialsOf(null), '');
});

test('plural forms follow the language', () => {
    assert.equal(pluralOf(1, 'en'), 'One');
    assert.equal(pluralOf(2, 'en'), 'Other');
    assert.equal(pluralOf(0, 'en'), 'Other');
    assert.equal(pluralOf(0, 'fr'), 'One');
    assert.equal(pluralOf(1, 'not a language tag!'), 'One');
});

test('fill replaces known tokens and leaves the others', () => {
    assert.equal(fill('Showing {shown} of {total}', { shown: 3, total: 9 }), 'Showing 3 of 9');
    assert.equal(fill('in reply to {name}', {}), 'in reply to {name}');
});

test('shown count: roots and their replies while there is more, the total at the end', () => {
    const roots = [{ repliesCount: 2 }, { repliesCount: 0 }, {}];
    assert.equal(shownCount(roots, 20, true), 5);
    assert.equal(shownCount(roots, 4, true), 4);
    assert.equal(shownCount(roots, 7, false), 7);
    assert.equal(shownCount(roots, 0, false), 5);
    assert.equal(shownCount(null, undefined, true), 0);
});

test('registration: the site\'s URL, the widget\'s own flow, or none with an external session', () => {
    assert.equal(registrationOf(reader({ 'login.registerUrl': 'https://x.test/wp-login.php?action=register' })),
        'https://x.test/wp-login.php?action=register');
    assert.equal(registrationOf(reader({ 'login.registrationUrl': 'https://x.test/r' })), 'https://x.test/r');
    assert.equal(registrationOf(reader({})), true);
    assert.equal(registrationOf(reader({ 'login.queloraSession': false })), null);
});

test('the redirect is appended with the right separator and encoded', () => {
    assert.equal(withRedirect('https://x.test/login', 'https://x.test/p?a=1#b'),
        'https://x.test/login?redirect_to=https%3A%2F%2Fx.test%2Fp%3Fa%3D1%23b');
    assert.equal(withRedirect('https://x.test/wp-login.php?action=register', 'https://x.test/'),
        'https://x.test/wp-login.php?action=register&redirect_to=https%3A%2F%2Fx.test%2F');
});

test('merging pages keeps order and drops repeats', () => {
    const a = [{ _id: '1' }, { _id: '2' }];
    assert.deepEqual(mergeComments(a, [{ _id: '2' }, { _id: '3' }, { _id: '3' }, {}]).map((c) => c._id), ['1', '2', '3']);
    assert.deepEqual(mergeComments(a, [{ _id: '0' }], 'prepend').map((c) => c._id), ['0', '1', '2']);
    assert.deepEqual(mergeComments(undefined, undefined), []);
});

test('a GIF notation is split from the text', () => {
    assert.deepEqual(splitGif('hello ![GIF](giphy|abc123)'), { text: 'hello', gif: '![GIF](giphy|abc123)' });
    assert.deepEqual(splitGif('plain'), { text: 'plain', gif: null });
    assert.deepEqual(splitGif(undefined), { text: '', gif: null });
});

test('the box takes the page\'s scheme from its background', () => {
    assert.equal(schemeOfBackground('rgb(255, 255, 255)'), 'light');
    assert.equal(schemeOfBackground('rgb(21, 24, 27)'), 'dark');
    assert.equal(schemeOfBackground('rgb(209, 228, 221)'), 'light');
    assert.equal(schemeOfBackground('rgba(30, 30, 30, 1)'), 'dark');
    assert.equal(schemeOfBackground('rgb(30 30 30)'), 'dark');
    assert.equal(schemeOfBackground('not a color'), 'light');
    assert.equal(schemeOfBackground(undefined), 'light');
});

test('a transparent background does not count as the page\'s', () => {
    assert.equal(paintsBackground('rgb(255, 255, 255)'), true);
    assert.equal(paintsBackground('rgba(0, 0, 0, 0)'), false);
    assert.equal(paintsBackground('rgb(0 0 0 / 0)'), false);
    assert.equal(paintsBackground('rgba(0, 0, 0, 0.5)'), true);
    assert.equal(paintsBackground('transparent'), false);
    assert.equal(paintsBackground(''), false);
    assert.equal(paintsBackground(null), false);
});
