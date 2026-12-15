/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// R7: comment previews outside the thread show GIFs instead of the raw `![GIF](giphy|<id>)` notation, and keep
// comment text escaped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
    escapeHtml,
    splitGifNotation,
    hasGifNotation,
    renderPreviewHtml,
    previewPlainText,
    withoutGifImages,
} from '../js/core/textPreview.js';
import { initSync, parse_markdown } from '../js/worker/pkg/quelora_markdown_parser.js';

const GIF = '![GIF](giphy|3o7TKSjRrfIPjeiVyM)';
const GIF_URL = 'https://media.giphy.com/media/3o7TKSjRrfIPjeiVyM/giphy.gif';

test('a GIF notation becomes a thumbnail, not raw text', () => {
    const html = renderPreviewHtml(`look ${GIF} nice`);
    assert.ok(!html.includes('![GIF]'), html);
    assert.ok(!html.includes('giphy|'), html);
    assert.match(html, /^look <img class="ql-gif-thumb" src="https:\/\/media\.giphy\.com\/media\/3o7TKSjRrfIPjeiVyM\/giphy\.gif" alt="GIF" loading="lazy" data-giphy-id="3o7TKSjRrfIPjeiVyM"> nice$/);
});

test('a GIF-only comment and several GIFs', () => {
    assert.equal((renderPreviewHtml(GIF).match(/<img /g) || []).length, 1);
    assert.equal((renderPreviewHtml(`${GIF}${GIF} and ![GIF](giphy|abc|caption)`).match(/<img /g) || []).length, 3);
    assert.equal(hasGifNotation(`x ${GIF}`), true);
    assert.equal(hasGifNotation('no gif here'), false);
});

test('HTML in comment text stays escaped', () => {
    const html = renderPreviewHtml(`<img src=x onerror=alert(1)> & "q" 'a' ${GIF} <script>alert(1)</script>`);
    assert.ok(!/<script/i.test(html), html);
    assert.ok(!html.includes('<img src=x'), html);
    assert.ok(html.startsWith('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;q&quot; &#039;a&#039; <img class="ql-gif-thumb"'), html);
    assert.ok(html.endsWith('&lt;script&gt;alert(1)&lt;/script&gt;'), html);
});

test('a notation-like text that is not a valid GIF id is left as escaped text', () => {
    const html = renderPreviewHtml('![GIF](giphy|"><script>)');
    assert.ok(!html.includes('<img'), html);
    assert.ok(!html.includes('<script'), html);
});

test('a notation cut off by a truncated preview is dropped', () => {
    assert.equal(renderPreviewHtml('see this ![GIF](giph'), 'see this ');
    assert.equal(renderPreviewHtml('see this ![GIF](giphy|3o7TKSj'), 'see this ');
    assert.equal(renderPreviewHtml('see this !['), 'see this ');
    // A complete notation followed by text is kept.
    assert.match(renderPreviewHtml(`${GIF} ok`), /<img .*> ok$/);
    // Unrelated markdown images are not touched.
    assert.equal(renderPreviewHtml('![alt](x.png)'), '![alt](x.png)');
});

test('maxLength counts text only and cuts at the limit', () => {
    const html = renderPreviewHtml(`abc ${GIF} defghij`, { maxLength: 6 });
    assert.equal(html, `abc <img class="ql-gif-thumb" src="${GIF_URL}" alt="GIF" loading="lazy" data-giphy-id="3o7TKSjRrfIPjeiVyM"> d`);
    assert.equal(renderPreviewHtml('abcdef', { maxLength: 3, ellipsis: '…' }), 'abc…');
    assert.equal(renderPreviewHtml('abc', { maxLength: 3, ellipsis: '…' }), 'abc');
    // The limit applies before escaping: an entity is never cut in half.
    assert.equal(renderPreviewHtml('a&b', { maxLength: 2 }), 'a&amp;');
});

test('plain-text preview (toasts): GIF label, escaped, trimmed', () => {
    assert.equal(previewPlainText(`hi ${GIF}`), 'hi [GIF]');
    assert.equal(previewPlainText(GIF, { gifLabel: 'GIF' }), 'GIF');
    assert.equal(previewPlainText('<b>x</b>  y'), '&lt;b&gt;x&lt;/b&gt; y');
    assert.equal(previewPlainText('abcdef', { maxLength: 4 }), 'abcd');
    assert.equal(previewPlainText('long text ![GIF](giph'), 'long text');
});

test('empty and non-string input', () => {
    for (const value of [undefined, null, '', 42, {}]) {
        assert.equal(renderPreviewHtml(value), '');
        assert.deepEqual(splitGifNotation(value), []);
    }
    assert.equal(escapeHtml(null), '');
    assert.equal(escapeHtml(0), '0');
});

// The profile previews are then replaced by the thread's markdown parser output (same path as the thread). Check
// that this path renders GIFs and does not let comment HTML through.
test('thread markdown parser: renders the GIF and drops HTML', () => {
    const wasm = fs.readFileSync(fileURLToPath(new URL('../js/worker/pkg/quelora_markdown_parser_bg.wasm', import.meta.url)));
    initSync({ module: wasm });
    const html = parse_markdown(`hi ${GIF} <script>alert(1)</script><img src=x onerror=alert(1)>`);
    assert.ok(html.includes(`src="${GIF_URL}"`), html);
    assert.ok(!html.includes('![GIF]'), html);
    assert.ok(!/<script/i.test(html), html);
    assert.ok(!html.includes('onerror'), html);
});

// While the site's GIF switch (`comments.allowGif`) is off, no GIF of any stored form reaches Giphy: the parser's
// output and the previews show a label instead.
test('GIFs off: every form the parser renders becomes a label, nothing loads from Giphy', () => {
    const wasm = fs.readFileSync(fileURLToPath(new URL('../js/worker/pkg/quelora_markdown_parser_bg.wasm', import.meta.url)));
    initSync({ module: wasm });
    const forms = [GIF, GIF_URL, 'https://giphy.com/gifs/funny-cat-3o7TKSjRrfIPjeiVyM'];
    for (const form of forms) {
        const parsed = parse_markdown(`before ${form} after`);
        assert.ok(parsed.includes('giphy.com'), `the parser renders ${form}: ${parsed}`);
        const html = withoutGifImages(parsed);
        assert.ok(!html.includes('giphy.com'), html);
        assert.ok(!html.includes('<img'), html);
        assert.ok(html.includes('<span class="ql-gif-off">[GIF]</span>'), html);
    }
});

test('GIFs off: previews show a label', () => {
    const html = renderPreviewHtml(`look ${GIF} nice`, { gifs: false });
    assert.equal(html, 'look [GIF] nice');
});

test('GIFs on: the parser output is unchanged when it holds no GIF', () => {
    assert.equal(withoutGifImages('<p>plain</p>'), '<p>plain</p>');
    assert.equal(withoutGifImages(undefined), undefined);
});
