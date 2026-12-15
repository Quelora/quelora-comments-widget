/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// W25: parser fidelity. The vendored binary with FIDELITY (0x400) shows the text as typed;
// the sanitizer keeps exactly its markup (§13.6) and turns anything else into text; the XSS vectors F1–F30 (§13.7)
// stay safe; callouts get their titles; the flags without FIDELITY keep parse_markdown's bytes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sanitizeParserHtml } from '../js/core/parserHtml.js';
import { FIDELITY_FLAG, CALLOUT_KEYS, decorateCallouts, embedText } from '../js/core/richContent.js';
import { unsafeReason } from './html-tokens.mjs';
import * as glue from '../js/worker/pkg/quelora_markdown_parser.js';

glue.initSync({ module: fs.readFileSync(fileURLToPath(new URL('../js/worker/pkg/quelora_markdown_parser_bg.wasm', import.meta.url))) });
const { parse_markdown, render_markdown } = glue;

const F = FIDELITY_FLAG;
const FLAG_SETS = [F, F | 0x1f, F | 0x100, F | 0x200, F | 0x11f, F | 0x31f, F | 0x10f];
const LINK = 'class="ql-link-external ql-link-text" target="_blank" rel="noopener noreferrer"';
const BOB = '<a href="#mention:bob" data-callback="mention:bob">@bob</a>';

const assertSafe = (html, label) => assert.equal(unsafeReason(html), null, `${label}\n${html}`);
const assertKept = (html, label) => {
    assertSafe(html, label);
    assert.equal(sanitizeParserHtml(html), html, label);
};

test('the binary shows what was typed (R4, R5, R6, R11)', () => {
    const cases = [
        ['x &lt;b&gt; y', '<p>x &amp;lt;b&amp;gt; y</p>'],
        ['a <b>bold</b> c', '<p>a &lt;b&gt;bold&lt;/b&gt; c</p>'],
        ['para one\n\npara two', '<p>para one</p>\n<p>para two</p>'],
        ['one  \ntwo\nthree', '<p>one<br />\ntwo<br />\nthree</p>'],
        ['see [docs](https://example.com) now', `<p>see <a href="https://example.com" ${LINK}>docs</a> now</p>`],
        ['<https://e.com/a>', `<p><a href="https://e.com/a" ${LINK}>https://e.com/a</a></p>`],
        ['- a\n  - b', '<ul>\n<li>a<ul>\n<li>b</li>\n</ul>\n</li>\n</ul>'],
        ['3. a', '<ol start="3">\n<li>a</li>\n</ol>'],
        ['- [ ] todo\n- [x] done', '<ul>\n<li><input type="checkbox" disabled="">todo</li>\n<li><input type="checkbox" checked="" disabled="">done</li>\n</ul>'],
        ['| a | b |\n|:--|--:|\n| 1 | 2 |', '<div class="ql-table"><table><thead><tr><th class="ql-align-left">a</th><th class="ql-align-right">b</th></tr></thead><tbody><tr><td class="ql-align-left">1</td><td class="ql-align-right">2</td></tr></tbody></table></div>'],
        ['> [!NOTE]\n> hi', '<blockquote class="ql-quote ql-callout" data-callout="note"><p class="ql-callout__title"></p>\n<p>hi</p>\n</blockquote>'],
        ['a[^1]\n\n[^1]: b', '<p>a<sup class="ql-footnote-ref">1</sup></p>\n<div class="ql-footnote"><sup class="ql-footnote__label">1</sup>\n<p>b</p>\n</div>'],
        ['@bob &lt;i&gt;', `<p>${BOB} &amp;lt;i&amp;gt;</p>`],
    ];
    for (const [input, expected] of cases) {
        assert.equal(render_markdown(input, F), expected, input);
        assertKept(expected, input);
    }
});

test('without FIDELITY the output is the one of 8.1 (the cloud path and every switch combination)', () => {
    for (const input of ['x &lt;b&gt; y', '[docs](https://e.com)', '| a |\n|---|\n| 1 |', '> [!NOTE]\n> hi', '- a\n  - b']) {
        assert.equal(render_markdown(input, 0), parse_markdown(input), input);
        assert.equal(render_markdown(input, 0x200), parse_markdown(input), input);
        assert.doesNotMatch(render_markdown(input, 0x31f), /ql-link-text|<table|ql-callout|<ul>/, input);
    }
});

const SAMPLES = [
    'x &lt;b&gt; y &amp; &#60; &#x3C;', 'a <b>bold</b> c <img src=x onerror=alert(1)>', '<div>\nblock <b>x</b>\n</div>',
    'para\n\npara  \nbreak\nline', '    indented\n      code', '- a\n  - b\n    - c\n      - d\n        - e\n          - f',
    '1. a\n\n   b\n2. c', '0. zero', '- [ ] a\n- [x] b\n\n- [X] loose', '| a | b | c |\n|:-|:-:|-:|\n| [x](https://e.com) | @bob | `c` |\n| | x ||',
    '> [!TIP]\n> a\n\n> [!WARNING]\n> b\n\n> [!CAUTION]\n> c\n\n> [!IMPORTANT]\n> d\n\n> [!OTHER]\n> e',
    'a[^1] b[^x]\n\n[^1]: one **two**', '> - > - > - > - > - > - deep', '<https://e.com/a> <a@b.co> https://e.com/?a=1&b=2',
    '```js\nconst a = 1;\n\n    if (a<b) {}\n```', 'https://youtu.be/dQw4w9WgXcQ and https://vimeo.com/76979871',
    '> https://youtu.be/dQw4w9WgXcQ', '| v |\n|---|\n| https://youtu.be/dQw4w9WgXcQ |', 'a https://giphy.com/gifs/x-Ab1 b',
    '![GIF](giphy|abc123)', '# Title\n\n***\n\n~~del~~ *em* **strong**',
];

test('the sanitizer is the identity on the parser\'s FIDELITY output, which is safe', () => {
    for (const flags of FLAG_SETS) {
        for (const input of SAMPLES) assertKept(render_markdown(input, flags), `${flags.toString(16)}: ${input}`);
    }
});

test('markup that is not exactly the parser\'s fidelity markup is text', () => {
    const variants = [
        `<a href="https://e.com" class="ql-link-text" ${LINK.slice(LINK.indexOf('target'))}>x</a>`,
        '<a href="https://e.com" class="ql-link-external ql-link-text" target="_blank" rel="noopener noreferrer" onclick="x">x</a>',
        '<ol start="x">', '<ol start="1234567890">', '<ol reversed>', '<ul class="x">', '<li value="3">',
        '<table>', '<table border="1">', '<div class="ql-table">', '<div class="ql-table"><table onclick="x">',
        '<th style="text-align: left">', '<td class="ql-align-justify">', '<td colspan="2">', '<tr id="x">',
        '<input type="checkbox">', '<input type="checkbox" disabled="" onclick="x">', '<input type="text" disabled="">',
        '<input type="checkbox" checked="" disabled="" autofocus>', '<input disabled="" type="checkbox">',
        '<blockquote class="ql-quote ql-callout" data-callout="other"><p class="ql-callout__title"></p>',
        '<blockquote class="ql-quote ql-callout" data-callout="note"><p class="ql-callout__title">x</p>',
        '<blockquote class="ql-quote ql-callout" data-callout="note">',
        '<sup>', '<sup id="fn-1" class="ql-footnote-ref">', '<sup class="ql-footnote-ref" id="x">',
        '<div class="ql-footnote" id="fn-1"><sup class="ql-footnote__label">', '<div class="ql-footnote">',
        '<a href="#fn-1" class="ql-footnote-ref">',
    ];
    for (const html of variants) {
        const clean = sanitizeParserHtml(html);
        assert.notEqual(clean, html, html);
        assertSafe(clean, html);
        assert.doesNotMatch(clean, /<(?:table|input|sup)|<[^>]*(?: on\w+=| id=| style=| autofocus)/, `${html}\n${clean}`);
    }
    // A link whose protocol is not allowed is blocked, keeping its fidelity class.
    assert.equal(
        sanitizeParserHtml(`<a href="javascript:alert(1)" ${LINK}>x</a>`),
        `<a href="#unsafe-link-blocked" ${LINK}>x</a>`,
    );
});

/** The XSS vectors of rich-content.md §13.7. */
const VECTORS = [
    'a\\&lt;img src=x onerror=alert(1) https://e.com',
    'a\\&lt;img src=x onerror=alert(1)&gt; @bob',
    'a&lt;img src=x onerror=alert(1)&gt; https://e.com @bob',
    '&lt;script&gt;alert(1)&lt;/script&gt;',
    '&amp;lt;img src=x onerror=alert(1)&amp;gt;',
    '&#60;img src=x onerror=alert(1)&#62; &#x3C;svg onload=alert(1)&#x3E;',
    '&amp;#60;script&amp;#62;',
    '\\&amp;lt;img src=x onerror=alert(1)&amp;gt; @bob',
    'a <img src=x onerror=alert(1)> b',
    '<script>alert(1)</script>',
    '<div onclick="alert(1)">\n<img src=x onerror=alert(1)>\n</div>',
    '> <img src=x onerror=alert(1)>\n> - <svg onload=alert(1)>',
    '| <img src=x onerror=alert(1)> |\n|---|\n| <script>x</script> |',
    '- [ ] <img src=x onerror=alert(1)>\n- [x] &lt;img src=x onerror=alert(1)&gt;',
    '[&lt;img src=x onerror=alert(1)&gt;](https://e.com)',
    '[x](&#106;avascript:alert(1)) [y](java&#x09;script:alert(1)) [z](&#x6A;avascript&#x3A;alert(1))',
    '[x](https://e.com/&quot;onmouseover=&quot;alert(1))',
    '@bob&lt;img src=x onerror=alert(1)&gt;',
    '`&lt;img src=x onerror=alert(1)&gt;` `<img src=x onerror=alert(1)>`',
    '```html\n&lt;img src=x onerror=alert(1)&gt;\n<img src=x onerror=alert(1)>\n```',
    'https://e.com/"onmouseover="alert(1)',
    "https://e.com/'onmouseover='alert(1)",
    '[x](https://e.com "a&quot; onmouseover=&quot;alert(1)")',
    '[x](<https://e.com/" onmouseover="alert(1)>)',
    '<https://e.com/"onmouseover="alert(1)>',
    '[x](<#" onmouseover="alert(1)>)',
    '> [!NOTE]\n> <img src=x onerror=alert(1)> &lt;b&gt;',
    'a[^1]\n\n[^1]: <img src=x onerror=alert(1)> &lt;svg onload=alert(1)&gt;\n\nb[^"><img src=x onerror=alert(1)>]\n\n[^"><img src=x onerror=alert(1)>]: c',
    '| a |\n|:-:|\n| [x](javascript:alert(1)) |',
    '1. https://youtu.be/dQw4w9WgXcQ"onload="alert(1)\n   - &lt;iframe src=javascript:alert(1)&gt;',
];

test('F1–F30: every vector is safe and passes the sanitizer unchanged', () => {
    assert.equal(VECTORS.length, 30);
    for (const [i, input] of VECTORS.entries()) {
        for (const flags of FLAG_SETS) {
            const html = render_markdown(input, flags);
            assertKept(html, `F${i + 1} ${flags.toString(16)}`);
            assert.doesNotMatch(html, /<img src=x|<script|<svg|<iframe|<div onclick|href="java/i, `F${i + 1}`);
        }
    }
    // F1, R1's vector: as typed, with its link.
    assert.equal(
        render_markdown(VECTORS[0], F),
        `<p>a&amp;lt;img src=x onerror=alert(1) <a href="https://e.com" ${LINK}>https://e.com</a></p>`,
    );
    assert.equal((render_markdown(VECTORS[15], F).match(/href="#unsafe-link-blocked"/g) || []).length, 3, 'F16');
});

test('random inputs with every FIDELITY flag set: safe, and the sanitizer leaves them unchanged', () => {
    const atoms = ['a', ' ', '\n', '\n\n', '  \n', '@bob', 'https://e.com/', 'https://youtu.be/dQw4w9WgXcQ', '<', '>', '&',
        '"', '\\', '&lt;', '&amp;lt;', '&#60;', '<b>', '<img src=x onerror=1>', '\n<div>\n', '| a ', '|', '\n|---|---|\n',
        '- ', '  - ', '1. ', '3. ', '- [ ] ', '- [x] ', '> ', '> [!NOTE]\n', '[^1]', '\n[^1]: ', '[', '](', ')',
        'javascript:', '"onload=x', '```', '\n```js\n', '    ', '`', '*', '_', '# ', '![GIF](giphy|abc)', 'é', '🔗'];
    let seed = 0x8f1d;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648);
    for (let i = 0; i < 3000; i++) {
        let input = '';
        for (let n = 1 + next() % 16; n > 0; n--) input += atoms[next() % atoms.length];
        for (const flags of [F, F | 0x31f]) assertKept(render_markdown(input, flags), JSON.stringify(input));
    }
});

test('callout titles: translated, English while translations are missing, in all twelve languages', () => {
    const t = (k) => ({ calloutNote: 'Nota' })[k] || `{{${k}}}`;
    assert.equal(embedText(t, 'calloutNote'), 'Nota');
    assert.equal(embedText(t, 'calloutCaution'), 'Caution');
    const dir = fileURLToPath(new URL('../js/locales/', import.meta.url));
    for (const lang of fs.readdirSync(dir)) {
        const common = JSON.parse(fs.readFileSync(`${dir}${lang}/common.json`, 'utf8'));
        for (const key of Object.values(CALLOUT_KEYS)) assert.ok(typeof common[key] === 'string' && common[key].trim(), `${lang} ${key}`);
    }

    // decorateCallouts on a minimal DOM: each title gets its kind's text; other quotes are left alone.
    const title = () => ({ textContent: '' });
    const callout = (kind, t) => ({ getAttribute: () => kind, querySelector: (sel) => (sel === ':scope > .ql-callout__title' ? t : null) });
    const titles = { note: title(), warning: title(), other: title() };
    const container = { querySelectorAll: () => [callout('note', titles.note), callout('warning', titles.warning), callout('other', titles.other)] };
    decorateCallouts(container, (k) => ({ calloutNote: 'Nota' })[k] || `{{${k}}}`);
    assert.equal(titles.note.textContent, 'Nota');
    assert.equal(titles.warning.textContent, 'Warning');
    assert.equal(titles.other.textContent, '');
    decorateCallouts(null, () => '');
});
