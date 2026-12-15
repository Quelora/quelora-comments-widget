/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// The spotlight extension (extensions/spotlight.js): a site's sponsored content as an optional chunk of the
// community build, MIT. It inserts the server's texts as text, loads media only from https: or the cloud's files,
// honours the context words and names nothing with the words ad blockers match.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    PLACEMENT, plainText, foldText, mentionsAny, mediaUrl, isOpenableUrl, byPlacement, inFeedSlots, MAX_IN_FEED,
} from '../js/extensions/spotlight/spotlight.helpers.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const FILES = ['js/extensions/spotlight/spotlight.js', 'js/extensions/spotlight/spotlight.helpers.js'];
const STYLESHEET = 'css/extensions/spotlight.css';

const item = (id, placementKey, contextualKeywords = []) => ({
    type: 'ad',
    creative: { _id: id, placementKey, contextualKeywords },
    campaign: { _id: `c-${id}` },
});

test('the community build has the spotlight chunk and its stylesheet', () => {
    assert.match(read('js/rollup.community.config.js'), /'extensions\/spotlight': r\('extensions\/spotlight\/spotlight\.js'\)/);
    assert.match(read(STYLESHEET), /\.ql-spot-card/);
    assert.match(read('js/extensions/spotlight/spotlight.js'), /Modules\.AdsModule = AdsModule/);
});

test('the spotlight files are MIT and call no third-party host', () => {
    for (const file of [...FILES, STYLESHEET]) {
        const source = read(file);
        assert.match(source, /SPDX-License-Identifier: MIT/, file);
        assert.doesNotMatch(source, /AGPL|https?:\/\/(?!quelora\.org\b)/, file);
    }
});

test('server texts are never inserted as HTML', () => {
    const source = read('js/extensions/spotlight/spotlight.js');
    assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML|outerHTML/);
    assert.doesNotMatch(source, /innerHTML\s*:/);
});

test('classes, data attributes, routes and the stylesheet avoid the words ad blockers match', () => {
    const blocked = /(^|[^a-z])(ads?|sponsor(ed)?|banner|promo(ted)?|advert\w*)([^a-z]|$)/i;
    const names = [];
    const source = read('js/extensions/spotlight/spotlight.js');
    for (const [, list] of source.matchAll(/classes:\s*(\[[^\]]*\]|'[^']*')/g)) names.push(...list.match(/'[^']*'/g));
    for (const [, name] of source.matchAll(/dataset\.(\w+)/g)) names.push(name);
    for (const [name] of source.matchAll(/data-[\w-]+/g)) names.push(name);
    for (const [, route] of source.matchAll(/endpoint:\s*[`']([^`']*)/g)) names.push(route);
    for (const [, name] of read(STYLESHEET).matchAll(/\.(ql-[\w-]+)/g)) names.push(name);
    names.push('extensions/spotlight.js', 'spotlight.css');
    assert.ok(names.length > 20, 'names were collected');
    for (const name of names) assert.doesNotMatch(name.replace(/([a-z])([A-Z])/g, '$1-$2'), blocked, name);
    assert.doesNotMatch(source, /data-spot-placement|spotPlacement/, 'the server placement key stays out of the page');
});

test('context words match whole words, ignoring case and accents', () => {
    assert.equal(mentionsAny('I like this post', ['LIKE']), true);
    assert.equal(mentionsAny('LIKE!', ['like']), true);
    assert.equal(mentionsAny('this is likely', ['LIKE']), false);
    assert.equal(mentionsAny('unlike the others', ['LIKE']), false);
    assert.equal(mentionsAny('un cafe por favor', ['CAFÉ']), true);
    assert.equal(mentionsAny('Un Café', ['cafe']), true);
    assert.equal(mentionsAny('cafetería', ['café']), false);
    assert.equal(mentionsAny('a+b', ['a+b']), true, 'keywords are not regular expressions');
    assert.equal(mentionsAny('anything', []), true, 'no words: anywhere');
    assert.equal(mentionsAny('anything', ['  ', null]), true);
    assert.equal(mentionsAny('', ['like']), false);
    assert.equal(foldText('ÁÉÍÓÚ Ñ'), 'aeiou n');
});

test('media load from https: or the cloud files, and the former folder is asked at the neutral one', () => {
    const base = 'https://media.example.com/';
    assert.equal(mediaUrl('/assets/ads/T/x.png', base), 'https://media.example.com/assets/media/T/x.png');
    assert.equal(mediaUrl('https://media.example.com/assets/ads/T/x.png', base),
        'https://media.example.com/assets/media/T/x.png');
    assert.equal(mediaUrl('https://cdn.example/x.png', base), 'https://cdn.example/x.png');
    assert.equal(mediaUrl('http://cdn.example/x.png', base), null);
    assert.equal(mediaUrl('javascript:alert(1)', base), null);
    assert.equal(mediaUrl('//cdn.example/x.png', base), null);
    assert.equal(mediaUrl('/assets/media/x.png', ''), null);
    assert.equal(mediaUrl(undefined, base), null);
});

test('only http and https destinations open', () => {
    assert.equal(isOpenableUrl('https://cafelaesquina.example/primavera'), true);
    assert.equal(isOpenableUrl('http://example.com'), true);
    assert.equal(isOpenableUrl('javascript:alert(1)'), false);
    assert.equal(isOpenableUrl('data:text/html,x'), false);
    assert.equal(isOpenableUrl('not a url'), false);
});

test('older HTML texts become plain text', () => {
    assert.equal(plainText('<p>Hola <b>mundo</b></p><p>Chau &amp; gracias</p>'), 'Hola mundo\nChau & gracias');
    assert.equal(plainText('a<br>b<br/>c'), 'a\nb\nc');
    assert.equal(plainText('<img src=x onerror=alert(1)>texto'), 'texto');
    assert.equal(plainText(null), '');
});

test('answers split by placement and invalid items are dropped', () => {
    const groups = byPlacement([
        item('1', PLACEMENT.OVERLAY),
        item('2', PLACEMENT.OVERLAY_LIVE),
        item('3', PLACEMENT.TOP),
        item('4', PLACEMENT.IN_FEED),
        item('5', 'unknown'),
        { creative: { _id: '6', placementKey: PLACEMENT.TOP } },
        null,
    ]);
    assert.deepEqual(groups.overlay.map((i) => i.creative._id), ['1', '2']);
    assert.deepEqual(groups.top.map((i) => i.creative._id), ['3']);
    assert.deepEqual(groups.inFeed.map((i) => i.creative._id), ['4']);
    assert.deepEqual(byPlacement({ error: 'x' }), { overlay: [], top: [], inFeed: [] });
});

test('in-feed creatives follow a comment that mentions their words, one per comment, at most three', () => {
    const comments = [
        { text: 'hola', taken: false },
        { text: 'me gusta el café', taken: false },
        { text: 'LIKE', taken: true },
        { text: 'like it', taken: false },
    ];
    const slots = inFeedSlots(comments, [
        item('a', PLACEMENT.IN_FEED, ['like']),
        item('b', PLACEMENT.IN_FEED, ['cafe']),
        item('c', PLACEMENT.IN_FEED, ['nothing']),
        item('d', PLACEMENT.IN_FEED),
    ]);
    assert.deepEqual(slots.map((s) => [s.creative.creative._id, s.index]), [['a', 3], ['b', 1], ['d', 0]]);

    const many = Array.from({ length: 10 }, () => ({ text: 'x', taken: false }));
    const all = Array.from({ length: 10 }, (_, i) => item(String(i), PLACEMENT.IN_FEED));
    assert.equal(inFeedSlots(many, all).length, MAX_IN_FEED);
    assert.deepEqual(inFeedSlots([], all), []);
});
