/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// A small HTML tokenizer for the tests (no dependency): start and end tags with their attributes as a browser reads
// them (quoted and unquoted values, comments, raw-text elements such as <iframe> and <script>), and character
// references in attribute values. It is independent of js/core/parserHtml.js, so the "safe" property of the plan's
// rich-content.md §10.1 is checked on what a browser would see, not on the sanitizer's own patterns.

const RAW_TEXT = new Set(['script', 'style', 'iframe', 'textarea', 'title', 'xmp', 'noembed', 'noframes', 'noscript', 'plaintext']);
const VOID = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'area', 'base', 'col', 'embed', 'source', 'track', 'wbr']);
const SPACE = /[\t\n\f\r ]/;

const decodeEntities = (value) => value
    .replace(/&#x([0-9a-f]+);?/gi, (_, h) => String.fromCodePoint(Math.min(parseInt(h, 16), 0x10ffff)))
    .replace(/&#([0-9]+);?/g, (_, d) => String.fromCodePoint(Math.min(parseInt(d, 10), 0x10ffff)))
    .replace(/&(colon|tab|newline|quot|amp|lt|gt|apos);?/gi, (_, n) => ({ colon: ':', tab: '\t', newline: '\n', quot: '"', amp: '&', lt: '<', gt: '>', apos: "'" })[n.toLowerCase()]);

/**
 * @param {string} html
 * @returns {Array<{type: 'start'|'end', name: string, attrs: Array<[string, string]>, selfClosing?: boolean}>}
 */
export const tokenize = (html) => {
    const tokens = [];
    let i = 0;
    const n = html.length;
    while (i < n) {
        const lt = html.indexOf('<', i);
        if (lt === -1) break;
        i = lt + 1;
        const c = html[i];
        if (c === '!') {
            if (html.startsWith('<!--', lt)) {
                const end = html.indexOf('-->', lt + 4);
                i = end === -1 ? n : end + 3;
            } else {
                const end = html.indexOf('>', i);
                i = end === -1 ? n : end + 1;
            }
            continue;
        }
        if (c === '?') {
            const end = html.indexOf('>', i);
            i = end === -1 ? n : end + 1;
            continue;
        }
        const isEnd = c === '/';
        if (isEnd) i++;
        if (!/[A-Za-z]/.test(html[i] || '')) {
            if (isEnd && html[i] === '>') i++;
            else if (isEnd) { const end = html.indexOf('>', i); i = end === -1 ? n : end + 1; }
            continue;
        }
        let name = '';
        while (i < n && !SPACE.test(html[i]) && html[i] !== '/' && html[i] !== '>') name += html[i++];
        name = name.toLowerCase();
        const attrs = [];
        let selfClosing = false;
        let closed = false;
        while (i < n) {
            while (i < n && (SPACE.test(html[i]) || (html[i] === '/' && html[i + 1] !== '>'))) i++;
            if (html[i] === '/' && html[i + 1] === '>') { selfClosing = true; i += 2; closed = true; break; }
            if (html[i] === '>') { i++; closed = true; break; }
            if (i >= n) break;
            let attr = html[i++];
            while (i < n && !SPACE.test(html[i]) && html[i] !== '/' && html[i] !== '>' && html[i] !== '=') attr += html[i++];
            while (i < n && SPACE.test(html[i])) i++;
            let value = '';
            if (html[i] === '=') {
                i++;
                while (i < n && SPACE.test(html[i])) i++;
                const q = html[i];
                if (q === '"' || q === "'") {
                    const end = html.indexOf(q, i + 1);
                    value = html.slice(i + 1, end === -1 ? n : end);
                    i = end === -1 ? n : end + 1;
                } else {
                    while (i < n && !SPACE.test(html[i]) && html[i] !== '>') value += html[i++];
                }
            }
            attrs.push([attr.toLowerCase(), decodeEntities(value)]);
        }
        if (!closed) break; // an unfinished tag at the end is dropped by the browser
        tokens.push({ type: isEnd ? 'end' : 'start', name, attrs, selfClosing });
        if (!isEnd && RAW_TEXT.has(name)) {
            const end = html.toLowerCase().indexOf(`</${name}`, i);
            i = end === -1 ? n : end;
        }
    }
    return tokens;
};

const ALLOWED_ELEMENTS = new Set(['p', 'br', 'hr', 'strong', 'em', 'del', 'code', 'pre', 'ul', 'ol', 'li', 'blockquote',
    'span', 'a', 'div', 'img', 'button', 'template', 'iframe',
    // Parser fidelity (W25): tables, task list boxes, footnote labels.
    'table', 'thead', 'tbody', 'tr', 'th', 'td', 'input', 'sup']);
const UNSAFE_URL = /^(?:javascript|data|vbscript):/i;

/**
 * The "safe" property (rich-content.md §10.1): only elements the parser builds, no `on*` attribute, no
 * `javascript:`, `data:` or `vbscript:` URL, no `<iframe>` outside `template.ql-embed__player`, no `<img>` outside
 * the GIF block. Returns the first problem, or null.
 *
 * @param {string} html
 * @returns {string|null}
 */
export const unsafeReason = (html) => {
    const stack = [];
    for (const t of tokenize(html)) {
        if (t.type === 'end') {
            const at = stack.map((s) => s.name).lastIndexOf(t.name);
            if (at !== -1) stack.length = at;
            continue;
        }
        if (!ALLOWED_ELEMENTS.has(t.name)) return `element <${t.name}>`;
        for (const [name, value] of t.attrs) {
            if (name.startsWith('on')) return `attribute ${name} on <${t.name}>`;
            if (['href', 'src', 'action', 'formaction', 'xlink:href', 'srcdoc'].includes(name)) {
                if (name === 'srcdoc') return 'srcdoc';
                if (UNSAFE_URL.test(value.replace(/[\u0000- ]/g, ''))) return `${name}=${value}`;
            }
        }
        const cls = (t.attrs.find(([a]) => a === 'class') || [])[1] || '';
        const parent = stack[stack.length - 1];
        if (t.name === 'iframe' && !(parent?.name === 'template' && parent.cls === 'ql-embed__player')) return 'iframe outside a player template';
        if (t.name === 'template' && !(cls === 'ql-embed__player' && parent?.name === 'span' && parent.cls === 'ql-embed')) return 'template outside a placeholder';
        if (t.name === 'img' && !(parent?.name === 'div' && parent.cls === 'gif-container')) return 'img outside the GIF block';
        if (t.name === 'input') {
            const attrs = Object.fromEntries(t.attrs);
            if (attrs.type !== 'checkbox' || !('disabled' in attrs) || !['li', 'p'].includes(parent?.name)) return 'input other than a disabled box in a list item';
        }
        if (t.attrs.some(([a]) => a === 'id' || a === 'name' || a === 'style' && t.name !== 'img')) return `id, name or style on <${t.name}>`;
        if (t.name === 'iframe') {
            const src = (t.attrs.find(([a]) => a === 'src') || [])[1] || '';
            if (!/^https:\/\/(?:www\.youtube-nocookie\.com|player\.vimeo\.com|open\.spotify\.com|w\.soundcloud\.com|www\.tiktok\.com)\//.test(src)) return `iframe src ${src}`;
        }
        if (!VOID.has(t.name) && !t.selfClosing && !RAW_TEXT.has(t.name)) stack.push({ name: t.name, cls });
    }
    return null;
};
