/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// W23: the flags of a parseMarkdown request, the choice of the parser's
// entry point, the check of a player template before it is loaded, the sanitizer's rich content markup and the
// "safe" property of the parser's output.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sanitizeParserHtml } from '../js/core/parserHtml.js';
import {
    EMBED_PROVIDERS, FRAME_SANDBOX, FRAME_REFERRER_POLICY, HIGHLIGHT_FLAG, PREVIEW_FLAG, FIDELITY_FLAG,
    richContentFlags, markdownRenderer, playerFrameProblem, embedText,
} from '../js/core/richContent.js';
import { tokenize, unsafeReason } from './html-tokens.mjs';
import * as glue from '../js/worker/pkg/quelora_markdown_parser.js';

const wasmExports = glue.initSync({ module: fs.readFileSync(fileURLToPath(new URL('../js/worker/pkg/quelora_markdown_parser_bg.wasm', import.meta.url))) });
const { parse_markdown, render_markdown, render_features } = glue;

const ALL_EMBEDS = 0x1f;
const EMBEDS = ALL_EMBEDS;
const CODE = HIGHLIGHT_FLAG;
const ALL = ALL_EMBEDS | HIGHLIGHT_FLAG;
const PREVIEW = ALL | PREVIEW_FLAG;

const URLS = {
    youtube: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s',
    shorts: 'https://youtube.com/shorts/dQw4w9WgXcQ',
    vimeo: 'https://vimeo.com/76979871/abcdef12#t=1m2s',
    spotify: 'https://open.spotify.com/track/0Lr4kGOYn9l83EjuK6cZFQ?si=x',
    spotifyAlbum: 'https://open.spotify.com/album/0Lr4kGOYn9l83EjuK6cZFQ',
    soundcloud: 'https://soundcloud.com/forss/flickermood',
    soundcloudSet: 'https://soundcloud.com/forss/sets/a-b',
    tiktok: 'https://www.tiktok.com/@scout.2015_/video/6718335390845095173',
};

const assertSafe = (html, label) => assert.equal(unsafeReason(html), null, `${label}\n${html}`);

// ---------------------------------------------------------------------------------------------------------------
// Flags (§3.4)
// ---------------------------------------------------------------------------------------------------------------

test('no richContent in /config: no flags, so the worker calls parse_markdown (the cloud path)', () => {
    for (const value of [undefined, null, '', 'yes', 1, true, [], ['youtube']]) {
        assert.equal(richContentFlags(value), undefined, String(value));
        assert.equal(richContentFlags(value, { preview: true }), undefined, String(value));
    }
});

test('the flags follow the providers and highlighting that are exactly true, with FIDELITY always (W25)', () => {
    const defaults = { embeds: { youtube: true, vimeo: true, spotify: true, soundcloud: true, tiktok: false }, codeHighlighting: true };
    assert.equal(FIDELITY_FLAG, 0x400);
    assert.equal(richContentFlags(defaults), 0x50f);
    assert.equal(richContentFlags(defaults, { preview: true }), 0x70f);
    assert.equal(richContentFlags({ embeds: { youtube: true, vimeo: true, spotify: true, soundcloud: true, tiktok: true }, codeHighlighting: true }), 0x51f);
    assert.equal(richContentFlags({ embeds: { youtube: false, vimeo: false, spotify: false, soundcloud: false, tiktok: false }, codeHighlighting: false }), 0x400);
    assert.equal(richContentFlags({}), 0x400);
    assert.equal(richContentFlags({ embeds: { youtube: 'true', vimeo: 1, tiktok: true, x: true }, codeHighlighting: 'true' }), 0x410);
    assert.equal(richContentFlags({ embeds: null, codeHighlighting: true }), 0x500);
    assert.equal(richContentFlags({ embeds: Object.create({ youtube: true }) }), 0x400, 'inherited keys are not settings');
});

// ---------------------------------------------------------------------------------------------------------------
// Entry point (§3.4, R12)
// ---------------------------------------------------------------------------------------------------------------

test('the worker uses render_markdown only with flags and a binary that exports it', () => {
    const calls = [];
    const fake = {
        parse_markdown: (t) => { calls.push(['parse', t]); return 'P'; },
        render_markdown: (t, f) => { calls.push(['render', t, f]); return 'R'; },
        render_features: () => 0x31f,
    };
    const old = markdownRenderer({ parse_markdown() {} }, fake);
    assert.equal(old('a', 0x11f), 'P', 'a cached old binary without render_markdown');
    const rich = markdownRenderer({ parse_markdown() {}, render_markdown() {}, render_features() {} }, fake);
    assert.equal(rich('b'), 'P');
    assert.equal(rich('c', undefined), 'P');
    assert.equal(rich('d', '1'), 'P');
    assert.equal(rich('e', -1), 'P');
    assert.equal(rich('f', 0xffff), 'R');
    assert.deepEqual(calls.at(-1), ['render', 'f', 0x31f], 'unknown bits are dropped');
    assert.equal(rich('g', 0), 'R');
    assert.equal(markdownRenderer(null, fake)('h', 1), 'P');
});

test('with the vendored binary: no flags or flags 0 give parse_markdown byte for byte', () => {
    assert.equal(render_features(), 0x71f);
    const render = markdownRenderer(wasmExports, { parse_markdown, render_markdown, render_features });
    for (const input of [...Object.values(URLS), 'hi @bob https://e.com', '```js\n  const a = 1;\n\n```', '![GIF](giphy|abc123)', 'a\\&lt;img src=x onerror=alert(1) https://e.com']) {
        assert.equal(render(input), parse_markdown(input), input);
        assert.equal(render(input, 0), parse_markdown(input), input);
        assert.equal(render(input, PREVIEW_FLAG), parse_markdown(input), input);
    }
    assert.match(render(URLS.youtube, 0x01), /class="ql-embed"/);
});

// ---------------------------------------------------------------------------------------------------------------
// Click to load (§4.3)
// ---------------------------------------------------------------------------------------------------------------

/** The template content of a parser placeholder as a minimal DOM-like fragment. */
const fragmentOf = (html) => {
    const inner = html.match(/<template class="ql-embed__player">([\s\S]*?)<\/template>/)[1];
    const tokens = tokenize(inner).filter((t) => t.type === 'start');
    return { childNodes: tokens.map((t) => elementLike(t.name, t.attrs)) };
};
const elementLike = (name, attrs) => ({
    nodeType: 1,
    tagName: name.toUpperCase(),
    childNodes: [],
    getAttributeNames: () => attrs.map(([a]) => a),
    getAttribute: (a) => (attrs.find(([k]) => k === a) || [])[1] ?? null,
});
const withAttr = (fragment, name, value) => {
    const frame = fragment.childNodes[0];
    const attrs = frame.getAttributeNames().map((a) => [a, frame.getAttribute(a)]);
    const at = attrs.findIndex(([a]) => a === name);
    if (value === undefined) attrs.splice(at, 1);
    else if (at === -1) attrs.push([name, value]);
    else attrs[at] = [name, value];
    return { childNodes: [elementLike('iframe', attrs)] };
};

test('every provider\'s template from the parser passes the check, on its own origin', () => {
    for (const [label, url] of Object.entries(URLS)) {
        const html = render_markdown(url, ALL);
        const key = html.match(/data-embed="([a-z]+)"/)[1];
        const fragment = fragmentOf(html);
        assert.equal(playerFrameProblem(key, fragment), null, label);
        assert.equal(new URL(fragment.childNodes[0].getAttribute('src')).origin, EMBED_PROVIDERS[key].origin, label);
        assert.equal(fragment.childNodes[0].getAttribute('sandbox'), FRAME_SANDBOX);
        assert.equal(fragment.childNodes[0].getAttribute('referrerpolicy'), FRAME_REFERRER_POLICY);
        assert.doesNotMatch(fragment.childNodes[0].getAttribute('src'), /autoplay=1|auto_play=true/, 'never autoplay');
    }
});

test('a template that is not exactly the parser\'s frame is refused', () => {
    const good = fragmentOf(render_markdown(URLS.youtube, ALL));
    const cases = [
        ['vimeo', good, 'another provider\'s placeholder'],
        ['x', good, 'unknown provider'],
        ['__proto__', good, 'prototype key'],
        ['youtube', withAttr(good, 'src', 'https://www.youtube.com/embed/dQw4w9WgXcQ'), 'not the privacy-enhanced origin'],
        ['youtube', withAttr(good, 'src', 'http://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'), 'http'],
        ['youtube', withAttr(good, 'src', 'https://www.youtube-nocookie.com.evil.example/embed/x'), 'look-alike host'],
        ['youtube', withAttr(good, 'src', 'https://user@www.youtube-nocookie.com/embed/x'), 'user info'],
        ['youtube', withAttr(good, 'src', 'https://www.youtube-nocookie.com:8443/embed/x'), 'port'],
        ['youtube', withAttr(good, 'src', 'javascript:alert(1)'), 'javascript'],
        ['youtube', withAttr(good, 'src', 'data:text/html,<script>alert(1)</script>'), 'data'],
        ['youtube', withAttr(good, 'src', '/embed/x'), 'relative'],
        ['youtube', withAttr(good, 'sandbox', `${FRAME_SANDBOX} allow-top-navigation`), 'wider sandbox'],
        ['youtube', withAttr(good, 'sandbox', undefined), 'no sandbox'],
        ['youtube', withAttr(good, 'referrerpolicy', 'unsafe-url'), 'referrer policy'],
        ['youtube', withAttr(good, 'allow', 'autoplay; camera; microphone'), 'allow list'],
        ['youtube', withAttr(good, 'loading', 'lazy'), 'loading'],
        ['youtube', withAttr(good, 'onload', 'alert(1)'), 'event handler'],
        ['youtube', withAttr(good, 'srcdoc', '<script>alert(1)</script>'), 'srcdoc'],
        ['youtube', withAttr(good, 'class', 'x'), 'class'],
        ['youtube', { childNodes: [] }, 'empty'],
        ['youtube', { childNodes: [good.childNodes[0], good.childNodes[0]] }, 'two frames'],
        ['youtube', { childNodes: [{ nodeType: 3, tagName: undefined }] }, 'text'],
        ['youtube', { childNodes: [elementLike('script', [])] }, 'script'],
        ['youtube', { childNodes: [{ ...good.childNodes[0], childNodes: [{}] }] }, 'frame with content'],
        ['youtube', null, 'no content'],
    ];
    for (const [key, fragment, label] of cases) assert.notEqual(playerFrameProblem(key, fragment), null, label);
});

test('labels: translated, with the provider, English while translations are missing', () => {
    const t = (k) => ({ embedNotice: 'Conecta con {provider}.', embedLoadVideo: 'Cargar video' })[k] || `{{${k}}}`;
    assert.equal(embedText(t, 'embedNotice', 'Vimeo'), 'Conecta con Vimeo.');
    assert.equal(embedText(t, 'embedLoadVideo'), 'Cargar video');
    assert.equal(embedText(t, 'embedLoadAudio'), 'Load player');
    assert.equal(embedText(t, 'embedFrameTitle', 'YouTube'), 'YouTube player');
    assert.equal(embedText(null, 'embedNotice', 'TikTok'), 'Loading it connects to TikTok, which receives your IP address and may set cookies.');
});

test('the locales carry the four embed keys in all twelve languages', () => {
    const dir = fileURLToPath(new URL('../js/locales/', import.meta.url));
    const langs = fs.readdirSync(dir).sort();
    assert.deepEqual(langs, ['ar', 'de', 'en', 'es', 'fr', 'he', 'hi', 'it', 'ja', 'pt', 'ru', 'zh']);
    for (const lang of langs) {
        const common = JSON.parse(fs.readFileSync(`${dir}${lang}/common.json`, 'utf8'));
        for (const key of ['embedLoadVideo', 'embedLoadAudio', 'embedNotice', 'embedFrameTitle']) {
            assert.equal(typeof common[key], 'string', `${lang} ${key}`);
            assert.ok(common[key].trim(), `${lang} ${key}`);
        }
        assert.ok(common.embedNotice.includes('{provider}'), `${lang} embedNotice`);
        assert.ok(common.embedFrameTitle.includes('{provider}'), `${lang} embedFrameTitle`);
    }
});

// ---------------------------------------------------------------------------------------------------------------
// Sanitizer (W21 extended) and the safe property (§10.1)
// ---------------------------------------------------------------------------------------------------------------

const SAMPLES = [
    ...Object.values(URLS).map((u) => `see ${u} now`),
    'https://vimeo.com/123?h=abcdef1',
    'https://player.vimeo.com/video/76979871',
    'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    'https://m.youtube.com/live/dQw4w9WgXcQ',
    `${URLS.youtube} ${URLS.vimeo} ${URLS.spotify} ${URLS.soundcloud}`,
    `- item ${URLS.youtube}\n- **bold ${URLS.vimeo}**`,
    `# Title ${URLS.tiktok}`,
    '```js\nconst a = 1; // one\n  if (a<b && c>d) { return "x"; }\n```',
    '```python\n@dec\ndef f(x):\n    return r"\\d" + f\'{x}\'  # c\n```',
    '```html\n<img src=x onerror=alert(1)>\n<!-- c -->\n```',
    '```diff\n@@ -1 +1 @@\n+a\n-b\n```',
    '```c++\n#include <x>\nint main() {}\n```',
    '```cs\n[Attr] class A {}\n```',
    '```xml\n<a b="c"/>\n```',
    '```unknown\nx < y\n```',
    '```\nplain\n\n\n  more\n```',
    '``` js" onclick="x\ncode\n```',
    '```<script>\nx\n```',
    'text `inline <b>code</b>` text',
    'a https://giphy.com/gifs/funny-cat-XyZ1 b https://youtu.be/dQw4w9WgXcQ c',
    '![GIF](giphy|abc123)',
    'hey @bob https://e.com/a). Next',
    '> https://youtu.be/dQw4w9WgXcQ',
];

test('the sanitizer is the identity on the parser\'s rich output, which is safe', () => {
    for (const flags of [0, EMBEDS, CODE, ALL, PREVIEW, PREVIEW_FLAG | CODE, PREVIEW_FLAG | EMBEDS, 0x01, 0x10]) {
        for (const input of SAMPLES) {
            const html = render_markdown(input, flags);
            assert.equal(sanitizeParserHtml(html), html, `${flags.toString(16)}: ${input}`);
            assertSafe(html, `${flags.toString(16)}: ${input}`);
        }
    }
    // The markup is present where expected.
    assert.match(render_markdown(SAMPLES[0], ALL), /<template class="ql-embed__player"><iframe /);
    assert.match(render_markdown(SAMPLES[0], PREVIEW), /class="ql-link-external ql-embed-link" data-embed="youtube"/);
    const js = SAMPLES.find((x) => x.startsWith('```js\n'));
    assert.match(render_markdown(js, ALL), /<pre class="ql-code" dir="ltr" tabindex="0" data-lang="JavaScript"><code class="language-javascript"><span class="qlc-kw">/);
    assert.match(render_markdown(js, PREVIEW), /<pre class="ql-code ql-code--preview" dir="ltr"><code>/);
});

const LINK = 'class="ql-link-external" target="_blank" rel="noopener noreferrer"';
const placeholder = render_markdown(URLS.youtube, ALL).replace(/^<p>|<\/p>$/g, '');
const previewLink = render_markdown(URLS.youtube, PREVIEW).match(/<a [^>]*>/)[0];

test('markup that is not exactly the parser\'s rich content is text', () => {
    const mutate = (from, to) => {
        assert.ok(placeholder.includes(from), from);
        return placeholder.replace(from, to);
    };
    const variants = [
        mutate('www.youtube-nocookie.com/embed', 'evil.example/embed'),
        mutate('https://www.youtube-nocookie.com/', 'http://www.youtube-nocookie.com/'),
        mutate('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=42', 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=42&autoplay=1'),
        mutate(' sandbox="allow-scripts', ' sandbox="allow-top-navigation allow-scripts'),
        mutate(' referrerpolicy="strict-origin-when-cross-origin"', ' referrerpolicy="unsafe-url"'),
        mutate(' loading="eager"', ' loading="eager" onload="alert(1)"'),
        mutate(' allowfullscreen=""', ' allowfullscreen="" srcdoc="x"'),
        mutate('allow="autoplay; encrypted-media; fullscreen; picture-in-picture"', 'allow="camera"'),
        mutate('data-embed="youtube"', 'data-embed="vimeo"'),
        mutate('aria-label="YouTube"', 'aria-label="YouTube" onclick="x"'),
        mutate('width="560" height="315"', 'width="315" height="315"'),
        mutate('data-embed-shape="landscape"', 'data-embed-shape="strip"'),
        mutate('href="https://www.youtube.com/watch', 'href="https://evil.example/watch'),
        mutate('>www.youtube.com/watch?v=dQw4w9WgXcQ&amp;t=42s</a>', '>www.evil.example/</a>'),
        mutate('<span class="ql-embed__notice"></span>', '<span class="ql-embed__notice">x</span>'),
        mutate('<button type="button" class="ql-embed__load"></button>', '<button type="submit" class="ql-embed__load"></button>'),
        mutate('</iframe></template>', '</iframe><iframe src="https://evil.example/"></iframe></template>'),
        placeholder.slice(0, -'</span>'.length),
    ];
    for (const html of variants) {
        const out = sanitizeParserHtml(html);
        assert.notEqual(out, html, html);
        assert.doesNotMatch(out, /<iframe|<template|<button/, html);
        assertSafe(out, html);
    }
    const hostile = [
        '<template class="ql-embed__player"><iframe class="ql-embed__frame" src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"></iframe></template>',
        '<iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"></iframe>',
        '<button type="button" class="ql-embed__load">x</button>',
        '<span class="ql-embed" data-embed="youtube">x</span>',
        '<span class="ql-embed__notice"></span>',
        '<pre class="ql-code" dir="ltr" tabindex="0" data-lang="Brainfuck">',
        '<pre class="ql-code" dir="rtl" tabindex="0">',
        '<pre class="ql-code" dir="ltr" tabindex="0" data-lang="JavaScript" onclick="x">',
        '<span class="qlc-evil">',
        '<span class="qlc-kw" onclick="x">',
        `<a href="https://evil.example/watch?v=dQw4w9WgXcQ" class="ql-link-external ql-embed-link" data-embed="youtube" target="_blank" rel="noopener noreferrer">`,
        `<a href="javascript:alert(1)" class="ql-link-external ql-embed-link" data-embed="youtube" target="_blank" rel="noopener noreferrer">`,
        previewLink.replace('data-embed="youtube"', 'data-embed="vimeo"'),
        previewLink.replace('rel="noopener noreferrer"', 'rel="opener"'),
    ];
    for (const html of hostile) {
        const out = sanitizeParserHtml(html);
        assert.ok(out.startsWith('&lt;'), html);
        assertSafe(out, html);
    }
    // The exact forms pass.
    assert.equal(sanitizeParserHtml(previewLink), previewLink);
    assert.equal(sanitizeParserHtml(`a ${placeholder} b`), `a ${placeholder} b`);
    assert.equal(sanitizeParserHtml(`<a href="https://e.com" ${LINK}>x</a>`), `<a href="https://e.com" ${LINK}>x</a>`);
});

// X1–X37 (rich-content.md §10.1).
const VECTORS = [
    ['X1', 'a\\&lt;img src=x onerror=alert(1) https://e.com', [0, ALL]],
    ['X2', 'a\\<img src=x onerror=alert(1) @bob', [0]],
    ['X3', 'x\\<img src=x onerror=alert(1)//@bob', [0]],
    ['X4', '\\<svg onload=alert(1)\\> @bob', [0]],
    ['X5', 'a\\&lt;img src=x onerror=alert(1) https://youtu.be/dQw4w9WgXcQ', [ALL]],
    ['X6', '[x](javascript:alert(1)) [x](JaVaScRiPt:alert(1)) [x](data:text/html,x) [x](vbscript:x)', [0]],
    ['X7', 'https://e.com/"onmouseover=alert(1)', [0]],
    ['X8', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ"onload="x', [ALL]],
    ['X9', 'https://www.youtube.com.evil.example/watch?v=dQw4w9WgXcQ', [ALL]],
    ['X10', 'https://evil.example/www.youtube.com/watch?v=dQw4w9WgXcQ', [ALL]],
    ['X11', 'https://www.youtube.com@evil.example/watch?v=dQw4w9WgXcQ', [ALL]],
    ['X12', 'https://www.youtube.com:8443/watch?v=dQw4w9WgXcQ', [ALL]],
    ['X13', 'https://www.youtubе.com/watch?v=dQw4w9WgXcQ', [ALL]],
    ['X14', 'https://youtu.be/dQw4w9WgXcQ%22onerror=x', [ALL]],
    ['X15', 'https://WWW.YOUTUBE.COM/watch?v=dQw4w9WgXcQ', [ALL]],
    ['X16', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=999999', [ALL]],
    ['X17', 'https://open.spotify.com/track/0Lr4kGOYn9l83EjuK6cZFQ?si=a"><img src=x onerror=1>', [ALL]],
    ['X18', 'https://soundcloud.com/forss/flickermood?x="><script>', [ALL]],
    ['X19', 'https://soundcloud.com/discover/sets/x https://soundcloud.com/forss/likes', [ALL]],
    ['X20', 'https://vimeo.com/76979871/zzzzzz', [ALL]],
    ['X21', '[watch](https://youtu.be/dQw4w9WgXcQ) <https://youtu.be/dQw4w9WgXcQ>', [ALL]],
    ['X22', '`https://youtu.be/dQw4w9WgXcQ`', [ALL]],
    ['X23', '> https://youtu.be/dQw4w9WgXcQ', [ALL]],
    ['X24', 'https://youtu.be/dQw4w9WgXcQ https://youtu.be/aaaaaaaaaaa https://youtu.be/bbbbbbbbbbb https://youtu.be/ccccccccccc', [ALL]],
    ['X25', 'see https://youtu.be/dQw4w9WgXcQ).', [ALL]],
    ['X26', 'a https://giphy.com/gifs/funny-cat-XyZ1 b https://youtu.be/dQw4w9WgXcQ c', [ALL]],
    ['X27', '![GIF](giphy|abc123)', [0, ALL]],
    ['X28', '![GIF](giphy|abc"x)', [0]],
    ['X29', Object.values(URLS).join(' '), [PREVIEW]],
    ['X30', '```js" onclick="x\ncode\n```', [CODE]],
    ['X31', '```<script>\ncode\n```', [CODE]],
    ['X32', '```js\n</code></pre><img src=x onerror=alert(1)>\n```', [CODE]],
    ['X33', '```js\n"</span><img src=x onerror=1>"\n```', [CODE]],
    ['X34', '```js\n/* never closed\n```', [CODE]],
    ['X35', '```html\n<img src=x onerror=alert(1)>\n```', [CODE]],
    ['X36', `\`\`\`js\n${'a'.repeat(8193)}\n\`\`\``, [CODE]],
];

test('X1–X37: every vector is safe, passes the sanitizer unchanged, and flags 0 is parse_markdown', () => {
    for (const [id, input, modes] of VECTORS) {
        for (const flags of [...modes, 0, ALL, PREVIEW]) {
            const html = render_markdown(input, flags);
            assertSafe(html, `${id} ${flags.toString(16)}`);
            assert.equal(sanitizeParserHtml(html), html, `${id} ${flags.toString(16)}`);
        }
        assert.equal(render_markdown(input, 0), parse_markdown(input), `X37 ${id}`);
    }
    const count = (html, re) => (html.match(re) || []).length;
    assert.equal(count(render_markdown(VECTORS[23][1], ALL), /class="ql-embed"/g), 3, 'X24: three placeholders');
    assert.equal(count(render_markdown(VECTORS[28][1], PREVIEW), /ql-embed-link/g), Object.keys(URLS).length, 'X29');
    assert.doesNotMatch(render_markdown(VECTORS[28][1], PREVIEW), /<template|<button|<iframe/, 'X29');
    for (const i of [7, 8, 9, 10, 11, 12, 13, 18, 19, 20, 21, 22]) {
        assert.doesNotMatch(render_markdown(VECTORS[i][1], ALL), /ql-embed"/, VECTORS[i][0]);
    }
    assert.doesNotMatch(render_markdown(VECTORS[29][1], CODE), /onclick="/, 'X30');
    assert.doesNotMatch(render_markdown(VECTORS[30][1], CODE), /language-/, 'X31');
});

test('random inputs with every flag set: safe, and the sanitizer leaves them unchanged', () => {
    const atoms = ['a', ' ', '\n', '@bob', 'https://e.com/', ...Object.values(URLS), 'https://youtu.be/dQw4w9WgXcQ',
        'https://media.giphy.com/media/Ab1/giphy.gif', '<', '>', '&', '"', "'", '\\', '\\<', '\\&lt;', '&lt;', '&gt;',
        '*', '_', '`', '```', '```js\n', '```html\n', '```py\n', '~~~\n', '> ', '- ', '# ', '[', '](', ')', '"onload=x',
        '</code></pre>', '<iframe src=x>', '<template>', '</span>', 'javascript:', '/*', '//', '#', '$x', 'é', '🔗'];
    let seed = 0xc0de;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648);
    for (let i = 0; i < 3000; i++) {
        let input = '';
        for (let n = 1 + next() % 14; n > 0; n--) input += atoms[next() % atoms.length];
        for (const flags of [ALL, PREVIEW]) {
            const html = render_markdown(input, flags);
            assertSafe(html, JSON.stringify(input));
            assert.equal(sanitizeParserHtml(html), html, JSON.stringify(input));
        }
        const clean = sanitizeParserHtml(input);
        assertSafe(clean, JSON.stringify(input));
        assert.equal(sanitizeParserHtml(clean), clean, JSON.stringify(input));
    }
});

test('the sanitizer\'s player origins are the click check\'s origins', () => {
    for (const [key, provider] of Object.entries(EMBED_PROVIDERS)) {
        const html = render_markdown(SAMPLES.find((s) => render_markdown(s, ALL).includes(`data-embed="${key}"`)), ALL);
        const src = html.match(/<iframe class="ql-embed__frame" src="([^"]+)"/)[1];
        assert.equal(new URL(src.replace(/&amp;/g, '&')).origin, provider.origin, key);
        assert.equal(html.match(/ allow="([^"]+)"/)[1], provider.allow, key);
    }
});
