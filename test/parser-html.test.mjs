/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// R1: the markdown parser's HTML goes into the page through an allow-list of the parser's own tags, and the parser
// escapes the text around mentions and URLs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sanitizeParserHtml } from '../js/core/parserHtml.js';
import { withoutGifImages } from '../js/core/textPreview.js';
import { initSync, parse_markdown } from '../js/worker/pkg/quelora_markdown_parser.js';

initSync({ module: fs.readFileSync(fileURLToPath(new URL('../js/worker/pkg/quelora_markdown_parser_bg.wasm', import.meta.url))) });

const LINK = 'class="ql-link-external" target="_blank" rel="noopener noreferrer"';
const BOB = '<a href="#mention:bob" data-callback="mention:bob">@bob</a>';
const GIF_BLOCK = '<div class="gif-container"><img src="https://media.giphy.com/media/abc123/giphy.gif" alt="GIF" loading="lazy" style="max-width: 100%; height: auto; display: block; border-radius: 8px;" /></div>';

/**
 * Independent check of the "safe" property (spec rich-content §10.1): every `<` starts one of the tags the parser
 * writes, and every link uses an allowed protocol.
 */
const ALLOWED_TAGS = [
    /^<\/?(?:p|strong|em|del|code|pre|ul|ol|li|blockquote|span|a|div)>/,
    /^<br ?\/?>/,
    /^<hr ?\/?>/,
    /^<code class="language-[^\s"<>]+">/,
    /^<blockquote class="ql-quote">/,
    /^<span class='ql-list-item'>/,
    /^<span class="ql-gif-off">/,
    /^<a href="([^"]*)" class="ql-link-external" target="_blank" rel="noopener noreferrer"(?: title="[^"]*")?>/,
    /^<a href="#mention:[A-Za-z0-9_]+" data-callback="mention:[A-Za-z0-9_]+">/,
    /^<div class="gif-container"><img src="https:\/\/media\.giphy\.com\/media\/[A-Za-z0-9]+\/giphy\.gif" alt="GIF" loading="lazy" style="max-width: 100%; height: auto; display: block; border-radius: 8px;" \/><\/div>/,
];
const assertSafe = (html, label) => {
    let i = 0;
    for (let at = html.indexOf('<'); at !== -1; at = html.indexOf('<', i)) {
        const rest = html.slice(at);
        const m = ALLOWED_TAGS.map(re => rest.match(re)).find(Boolean);
        assert.ok(m, `markup not built by the parser at ${at}: ${label}\n${html}`);
        if (m[1] !== undefined) assert.match(m[1].toLowerCase(), /^(?:https?:\/\/|mailto:|#)/, `${label}\n${html}`);
        i = at + m[0].length;
    }
};

test('the parser\'s own output passes unchanged', () => {
    const inputs = [
        'Hello **bold** _it_ ~~del~~',
        'para one\n\npara two',
        '```js\nfunction f() {\n    return 1;\n}\n```',
        '`inline <b>code</b>`',
        'see [docs](https://example.com "Title") now',
        '[x](javascript:alert(1))',
        '[m](mailto:a@b.c) [h](#top)',
        'go https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1 now',
        'see https://e.com/a). Next',
        'https://e.com/"onmouseover=alert(1)',
        '- a\n  - b\n    - c',
        '1. one\n2. two',
        '# Title',
        '![GIF](giphy|abc123)',
        'text https://media.giphy.com/media/abc123/giphy.gif and https://e.com',
        '> [!NOTE]\n> hi @bob',
        'hey @bob and @x_1, Tom & Jerry "q" \'s\' 2 > 1',
        '---',
        'line one  \nline two',
        // The URL runs into the mention: the mention's anchor is cut, its rest is text (pre-existing, text only).
        'https://e.com/@bob and more',
    ];
    for (const input of inputs) {
        const html = parse_markdown(input);
        assert.equal(sanitizeParserHtml(html), html, input);
        assertSafe(html, input);
    }
});

test('R1: the text around a URL or a mention is escaped by the parser', () => {
    assert.equal(
        parse_markdown('a\\&lt;img src=x onerror=alert(1) https://e.com'),
        `<p>a&lt;img src=x onerror=alert(1) <a href="https://e.com" ${LINK}>🔗 Open Link</a></p>`,
    );
    assert.equal(
        parse_markdown('a\\&lt;img src=x onerror=alert(1)&gt; @bob'),
        `<p>a&lt;img src=x onerror=alert(1)&gt; ${BOB}</p>`,
    );
    assert.equal(
        parse_markdown('x \\<script>alert(1)\\</script> https://e.com'),
        `<p>x &lt;script&gt;alert(1)&lt;/script&gt; <a href="https://e.com" ${LINK}>🔗 Open Link</a></p>`,
    );
    for (const input of [
        'a\\<img src=x onerror=alert(1) @bob',
        'x\\<img src=x onerror=alert(1)//@bob',
        '\\<svg onload=alert(1)\\> @bob',
        '> a\\&lt;img src=x onerror=alert(1) @bob',
        '- a\\&lt;img src=x onerror=alert(1) https://e.com',
        '```\n&lt;img src=x onerror=alert(1)&gt; @bob https://e.com\n```',
    ]) {
        const html = parse_markdown(input);
        assertSafe(html, input);
        assert.equal(sanitizeParserHtml(html), html, input);
    }
});

test('the URL that runs into a mention stays text only', () => {
    const html = parse_markdown('https://e.com/@bob x');
    assert.equal(
        html,
        `<p><a href="https://e.com/<a" ${LINK}>🔗 Open Link</a> href="#mention:bob" data-callback="mention:bob">@bob</a> x</p>`,
    );
    assert.equal(sanitizeParserHtml(html), html);
    assertSafe(html, 'url into mention');
    assert.equal((html.match(/<a /g) || []).length, 1);
});

test('the output of the unfixed parser is neutralized (an old cached binary, R12)', () => {
    const old = [
        `<p>a<img src=x onerror=alert(1) <a href="https://e.com" ${LINK}>🔗 Open Link</a></p>`,
        `<p>a<img src=x onerror=alert(1)> ${BOB}</p>`,
        `<p>x &lt;script&gt;alert(1)</script> <a href="https://e.com" ${LINK}>🔗 Open Link</a></p>`,
        `<pre><code><svg onload=alert(1)> ${BOB}\n</code></pre>`,
    ];
    assert.equal(
        sanitizeParserHtml(old[0]),
        `<p>a&lt;img src=x onerror=alert(1) <a href="https://e.com" ${LINK}>🔗 Open Link</a></p>`,
    );
    assert.equal(sanitizeParserHtml(old[1]), `<p>a&lt;img src=x onerror=alert(1)> ${BOB}</p>`);
    assert.equal(
        sanitizeParserHtml(old[2]),
        `<p>x &lt;script&gt;alert(1)&lt;/script> <a href="https://e.com" ${LINK}>🔗 Open Link</a></p>`,
    );
    assert.equal(sanitizeParserHtml(old[3]), `<pre><code>&lt;svg onload=alert(1)> ${BOB}\n</code></pre>`);
    for (const html of old) assertSafe(sanitizeParserHtml(html), html);
});

test('markup the parser does not write is turned into text', () => {
    const cases = [
        ['<img src=x onerror=alert(1)>', '&lt;img src=x onerror=alert(1)>'],
        ['<script>alert(1)</script>', '&lt;script>alert(1)&lt;/script>'],
        ['<svg><a xlink:href="javascript:x">s</a></svg>', '&lt;svg>&lt;a xlink:href="javascript:x">s</a>&lt;/svg>'],
        ['<!--x--><iframe src=x>', '&lt;!--x-->&lt;iframe src=x>'],
        ['<P>up</P><B>b</B>', '&lt;P>up&lt;/P>&lt;B>b&lt;/B>'],
        ['<p onclick="x">a</p>', '&lt;p onclick="x">a</p>'],
        ['<span class="x">a</span>', '&lt;span class="x">a</span>'],
        ['<code class="language-js" onclick="x">', '&lt;code class="language-js" onclick="x">'],
        // Only the parser's single language class: no class of the widget's own interface (UI redress).
        ['<code class="language-js ql-modal ql-profile-dropup">x</code>', '&lt;code class="language-js ql-modal ql-profile-dropup">x</code>'],
        ['<code class="ql-settings__btn">x</code>', '&lt;code class="ql-settings__btn">x</code>'],
        ['<code class="language-">x</code>', '&lt;code class="language-">x</code>'],
        ['<code class="language-js\tql-modal">x</code>', '&lt;code class="language-js\tql-modal">x</code>'],
        ['<code class="language-js\nql-modal">x</code>', '&lt;code class="language-js\nql-modal">x</code>'],
        [`<a href="https://e.com" ${LINK} onclick="x">a</a>`, `&lt;a href="https://e.com" ${LINK} onclick="x">a</a>`],
        ['<a href="#mention:bob" data-callback="mention:eve">@bob</a>', '&lt;a href="#mention:bob" data-callback="mention:eve">@bob</a>'],
        ['<a href="#mention:b-o" data-callback="mention:b-o">@b</a>', '&lt;a href="#mention:b-o" data-callback="mention:b-o">@b</a>'],
        ['<div class="gif-container"><img src="https://evil.example/x.gif" alt="GIF" /></div>', '&lt;div class="gif-container">&lt;img src="https://evil.example/x.gif" alt="GIF" /></div>'],
        ['<img src="https://media.giphy.com/media/abc/giphy.gif" alt="GIF" loading="lazy" style="max-width: 100%; height: auto; display: block; border-radius: 8px;" />', '&lt;img src="https://media.giphy.com/media/abc/giphy.gif" alt="GIF" loading="lazy" style="max-width: 100%; height: auto; display: block; border-radius: 8px;" />'],
        ['<', '&lt;'],
        ['a <b', 'a &lt;b'],
    ];
    for (const [input, expected] of cases) {
        assert.equal(sanitizeParserHtml(input), expected, input);
        assertSafe(sanitizeParserHtml(input), input);
    }
});

test('a link with a protocol the parser does not allow is blocked', () => {
    for (const href of ['javascript:alert(1)', 'JaVaScRiPt:x', ' javascript:x', 'data:text/html,x', 'vbscript:x', '&#106;avascript:x', '//evil.example', '']) {
        assert.equal(
            sanitizeParserHtml(`<a href="${href}" ${LINK}>🔗 Open Link</a>`),
            `<a href="#unsafe-link-blocked" ${LINK}>🔗 Open Link</a>`,
            href,
        );
    }
    assert.equal(
        sanitizeParserHtml(`<a href="https://e.com" ${LINK} title="t &quot;x">a</a>`),
        `<a href="https://e.com" ${LINK} title="t &quot;x">a</a>`,
    );
});

test('W20: the GIF block and its label pass', () => {
    const html = parse_markdown('![GIF](giphy|abc123)');
    assert.equal(html, `<p>${GIF_BLOCK}</p>`);
    assert.equal(sanitizeParserHtml(html), html);
    assert.equal(sanitizeParserHtml(withoutGifImages(html)), '<p><span class="ql-gif-off">[GIF]</span></p>');
});

test('random inputs: parser output passes unchanged and every output is safe', () => {
    const atoms = ['a', ' ', '\n', '@bob', '@x_1', 'https://e.com/', 'http://x.y/?a=1&b=2', '<', '>', '&', '"', "'",
        '\\', '\\<', '\\&lt;', '&lt;', '&gt;', '&amp;', '&quot;', '*', '_', '~~', '`', '```', '> ', '- ', '1. ', '# ',
        '[', ']', '(', ')', '](', '![', 'giphy|abc', 'https://media.giphy.com/media/Ab1/giphy.gif',
        'img src=x onerror=alert(1)', '<b>', '</b>', '<img src=x>', 'javascript:', '"onmouseover=x', '</code></pre>',
        '<a href="#mention:x" data-callback="mention:x">', '<div class="gif-container">', '<p>', '<!--', 'é', '🔗'];
    let seed = 0x5eed;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648);
    for (let i = 0; i < 5000; i++) {
        let input = '';
        for (let n = 1 + next() % 16; n > 0; n--) input += atoms[next() % atoms.length];
        const html = parse_markdown(input);
        assert.equal(sanitizeParserHtml(html), html, input);
        assertSafe(html, input);
        // The sanitizer alone, on hostile HTML: safe and idempotent.
        const clean = sanitizeParserHtml(input);
        assertSafe(clean, input);
        assert.equal(sanitizeParserHtml(clean), clean, input);
    }
});

test('null and undefined give an empty string', () => {
    assert.equal(sanitizeParserHtml(null), '');
    assert.equal(sanitizeParserHtml(undefined), '');
});

test('code keeps the language class the parser writes', () => {
    for (const language of ['js', 'c++', 'c#', 'objective-c', 'html/xml', 'python3', 'a~~&quot;&lt;b&gt;@bob']) {
        const html = `<pre><code class="language-${language}">a</code></pre>`;
        assert.equal(sanitizeParserHtml(html), html, language);
    }
});
