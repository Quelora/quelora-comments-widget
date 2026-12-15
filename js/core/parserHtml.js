/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/core/parserHtml.js */
/**
 * @module Core/ParserHtml
 * @description Allow-list for the markdown parser's HTML before it goes into the page.
 *
 * The WASM markdown parser (crate `markdown-parser` of `quelora-comments-wasm`) is the sanitizer of comment text, and
 * its output is put into the page with `innerHTML`. A parser defect therefore becomes a stored XSS (finding R1: text
 * around a mention or URL was written unescaped), and a browser can pair a new worker with a cached old binary (R12). As a second
 * line of defence, {@link sanitizeParserHtml} keeps only the tags the parser writes, in the exact form it writes
 * them, and turns every other `<` into text.
 *
 * The output holds no markup this module did not match against the allow-list below, so the result does not depend
 * on how a browser would repair malformed input. For the parser's own output the function is the identity (checked
 * by the tests against the golden vectors), so rendering and the GIF label (W20) are unchanged.
 *
 * Allowed:
 * - `p`, `br`, `hr`, `strong`, `em`, `del`, `code`, `pre`, `ul`, `ol`, `li`, `blockquote`, `span`, `a`, `div`
 *   without attributes, and their end tags;
 * - `<code class="language-…">` (one class: `language-` and one word, no space), `<blockquote class="ql-quote">`, `<span class='ql-list-item'>`,
 *   `<span class="ql-gif-off">` (the GIF label of {@link module:Core/TextPreview.withoutGifImages});
 * - links: `<a href="…" class="ql-link-external" target="_blank" rel="noopener noreferrer">` with an optional
 *   `title`, whose `href` starts with `http://`, `https://`, `mailto:` or `#` (any other is written as
 *   `#unsafe-link-blocked`, as the parser does);
 * - mentions: `<a href="#mention:NAME" data-callback="mention:NAME">` with NAME of `[A-Za-z0-9_]`;
 * - the GIF block: `<div class="gif-container">` holding one `img` from `https://media.giphy.com/media/ID/giphy.gif`
 *   with the parser's fixed `alt`, `loading` and `style`;
 * - rich content (`render_markdown`, W23):
 *   - an embed placeholder, matched whole from its opening `<span class="ql-embed" …>` to its closing `</span>`, for
 *     the five providers only: the provider's name, kind, shape and frame size, a canonical link on the provider's
 *     own host (its text the link without `https://`), the empty notice and button, and a `<template>` holding one
 *     `<iframe>` whose `src` is on the provider's player origin and whose `allow`, `sandbox`, `referrerpolicy` and
 *     `loading` are the parser's fixed values. A `template`, `iframe` or `button` anywhere else is text;
 *   - a preview link `<a href="…" class="ql-link-external ql-embed-link" data-embed="…" …>` with the provider's
 *     canonical link;
 *   - code blocks `<pre class="ql-code" dir="ltr" tabindex="0" data-lang="…">` (a known language's display name),
 *     `<pre class="ql-code" dir="ltr" tabindex="0">`, `<pre class="ql-code ql-code--preview" dir="ltr">` and the
 *     token spans `<span class="qlc-…">` of the twelve token classes;
 * - parser fidelity (`FIDELITY`, W25):
 *   - links `<a href="…" class="ql-link-external ql-link-text" …>` with the same `href` check as the links above;
 *   - `<ol start="N">` (one to nine digits);
 *   - tables: `<div class="ql-table"><table>` (matched together), `thead`, `tbody`, `tr`, `th`, `td` without
 *     attributes and their end tags, and `<th>`/`<td>` with `class="ql-align-left|center|right"`;
 *   - task list boxes `<input type="checkbox" disabled="">` and `<input type="checkbox" checked="" disabled="">`;
 *   - callouts `<blockquote class="ql-quote ql-callout" data-callout="note|tip|important|warning|caution">` matched
 *     with their empty `<p class="ql-callout__title"></p>`;
 *   - footnotes `<sup class="ql-footnote-ref">`, `<div class="ql-footnote"><sup class="ql-footnote__label">` (matched
 *     together) and `</sup>`; no `id` anywhere.
 *
 * No DOM access and no imports: the function is pure and testable under Node.
 *
 * @version 1.2.0
 */

/** The `href` protocols the parser allows (`lib.rs::is_safe_href`). */
const SAFE_HREF_REGEX = /^(?:https?:\/\/|mailto:|#)/i;

/** Written in place of an `href` that is not allowed. */
const BLOCKED_HREF = '#unsafe-link-blocked';

/** Attributes of the parser's link anchors after `href` (`lib.rs`, Markdown links and bare URLs). */
const LINK_ATTRS = ' class="ql-link-external" target="_blank" rel="noopener noreferrer"';

/**
 * The tags the parser writes, each anchored at the current position (sticky). Attribute values cannot hold `"`, so
 * every match ends where the browser ends the tag.
 */
const PLAIN_TAG = /<\/?(?:p|strong|em|del|code|pre|ul|ol|li|blockquote|span|a|div)>|<br ?\/?>|<hr ?\/?>/y;
/**
 * A code element with the one class the parser gives it: `language-` and the first word of the fence's info string
 * (escaped, so it holds no quote or angle bracket, and never a space, since the word ends at the first one). A space
 * would start a second class (the widget's own `ql-…`, to dress a comment as the widget's interface): that is not
 * the parser's markup, so the tag is turned into text.
 */
const CODE_LANGUAGE_TAG = /<code class="language-[^\s"<>]+">/y;
const CLASS_TAG = /<blockquote class="ql-quote">|<span class='ql-list-item'>|<span class="ql-gif-off">/y;
const LINK_TAG = /<a href="([^"]*)" class="ql-link-external( ql-link-text)?" target="_blank" rel="noopener noreferrer"( title="[^"]*")?>/y;
const MENTION_TAG = /<a href="#mention:([A-Za-z0-9_]+)" data-callback="mention:\1">/y;
const GIF_BLOCK = /<div class="gif-container"><img src="https:\/\/media\.giphy\.com\/media\/[A-Za-z0-9]+\/giphy\.gif" alt="GIF" loading="lazy" style="max-width: 100%; height: auto; display: block; border-radius: 8px;" \/><\/div>/y;

/** Display names of the highlighter's languages (`data-lang`, `rich-content.md` §5.2). */
const CODE_LANGUAGES = ['Bash', 'C', 'C\\+\\+', 'C#', 'CSS', 'Diff', 'Go', 'HTML / XML', 'Java', 'JavaScript', 'JSON', 'Kotlin',
    'PHP', 'Python', 'Ruby', 'Rust', 'SQL', 'Swift', 'TypeScript', 'YAML'];
const CODE_BLOCK_TAG = new RegExp(
    `<pre class="ql-code" dir="ltr" tabindex="0"(?: data-lang="(?:${CODE_LANGUAGES.join('|')})")?>`
    + '|<pre class="ql-code ql-code--preview" dir="ltr">'
    + '|<span class="qlc-(?:kw|lit|str|com|num|meta|var|key|tag|attr|add|del)">',
    'y',
);

/** The markup of parser fidelity (`rich-content.md` §13.6), each tag in exactly the form the parser writes. */
const FIDELITY_TAG = new RegExp(
    '<ol start="[0-9]{1,9}">'
    + '|</?(?:thead|tbody|tr|th|td)>|</table>|</sup>'
    + '|<div class="ql-table"><table>'
    + '|<t[hd] class="ql-align-(?:left|center|right)">'
    + '|<input type="checkbox"(?: checked="")? disabled="">'
    + '|<blockquote class="ql-quote ql-callout" data-callout="(?:note|tip|important|warning|caution)"><p class="ql-callout__title"></p>'
    + '|<sup class="ql-footnote-ref">'
    + '|<div class="ql-footnote"><sup class="ql-footnote__label">',
    'y',
);

/** The fixed attributes of every player frame (`rich-content.md` §4.3). */
const FRAME_SANDBOX = 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation';
const VIDEO_ALLOW = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
const START = '[0-9]{1,5}';

/**
 * The embed providers as the parser writes them (`rich-content.md` §4.4): the canonical link and the player `src`
 * (regular expression sources, `&` written `&amp;`), the frame's `allow`, and the allowed `[shape, width, height]`.
 */
const EMBEDS = {
    youtube: {
        name: 'YouTube', kind: 'video', allow: VIDEO_ALLOW,
        link: `https://www\\.youtube\\.com/(?:watch\\?v=[A-Za-z0-9_-]{11}(?:&amp;t=${START}s)?|shorts/[A-Za-z0-9_-]{11})`,
        src: `https://www\\.youtube-nocookie\\.com/embed/[A-Za-z0-9_-]{11}(?:\\?start=${START})?`,
        sizes: [['landscape', '560', '315'], ['portrait', '315', '560']],
    },
    vimeo: {
        name: 'Vimeo', kind: 'video', allow: VIDEO_ALLOW,
        link: `https://vimeo\\.com/[0-9]{1,12}(?:/[0-9a-f]{6,20})?(?:#t=${START}s)?`,
        src: `https://player\\.vimeo\\.com/video/[0-9]{1,12}\\?dnt=1(?:&amp;h=[0-9a-f]{6,20})?(?:#t=${START}s)?`,
        sizes: [['landscape', '640', '360']],
    },
    spotify: {
        name: 'Spotify', kind: 'audio', allow: VIDEO_ALLOW,
        link: 'https://open\\.spotify\\.com/(?:track|album|playlist|episode|show|artist)/[A-Za-z0-9]{22}',
        src: 'https://open\\.spotify\\.com/embed/(?:track|album|playlist|episode|show|artist)/[A-Za-z0-9]{22}',
        sizes: [['strip', '100%', '152'], ['strip', '100%', '352']],
    },
    soundcloud: {
        name: 'SoundCloud', kind: 'audio', allow: 'autoplay',
        link: 'https://soundcloud\\.com/[a-z0-9_-]{1,64}/(?:sets/)?[a-z0-9_-]{1,128}',
        src: 'https://w\\.soundcloud\\.com/player/\\?url=https%3A%2F%2Fsoundcloud\\.com%2F[a-z0-9_-]{1,64}(?:%2Fsets)?%2F[a-z0-9_-]{1,128}&amp;auto_play=false&amp;visual=false',
        sizes: [['strip', '100%', '166'], ['strip', '100%', '450']],
    },
    tiktok: {
        name: 'TikTok', kind: 'video', allow: 'fullscreen',
        link: 'https://www\\.tiktok\\.com/@[A-Za-z0-9._]{2,24}/video/[0-9]{15,21}',
        src: 'https://www\\.tiktok\\.com/player/v1/[0-9]{15,21}\\?rel=0',
        sizes: [['portrait', '325', '578']],
    },
};

/**
 * Per provider: the whole placeholder (groups: shape, link `href`, link text, width, height) and the preview link.
 * The provider's key and name are written literally, so a placeholder cannot mix two providers.
 */
const EMBED_TAGS = Object.entries(EMBEDS).map(([key, e]) => ({
    sizes: e.sizes,
    placeholder: new RegExp(
        `<span class="ql-embed" data-embed="${key}" data-embed-kind="${e.kind}" data-embed-shape="(landscape|portrait|strip)" role="group" aria-label="${e.name}">`
        + `<span class="ql-embed__head"><span class="ql-embed__provider">${e.name}</span> `
        + `<a class="ql-embed__link ql-link-external" href="(${e.link})" target="_blank" rel="noopener noreferrer" dir="ltr">([^<>"]*)</a></span>`
        + '<span class="ql-embed__notice"></span><button type="button" class="ql-embed__load"></button>'
        + `<template class="ql-embed__player"><iframe class="ql-embed__frame" src="${e.src}" title="${e.name}" width="(100%|[0-9]{3})" height="([0-9]{3})" allow="${e.allow}" allowfullscreen="" sandbox="${FRAME_SANDBOX}" referrerpolicy="strict-origin-when-cross-origin" loading="eager"></iframe></template>`
        + '</span>',
        'y',
    ),
    preview: new RegExp(`<a href="${e.link}" class="ql-link-external ql-embed-link" data-embed="${key}" target="_blank" rel="noopener noreferrer">`, 'y'),
}));

const VERBATIM_TAGS = [PLAIN_TAG, CODE_LANGUAGE_TAG, CLASS_TAG, MENTION_TAG, GIF_BLOCK, CODE_BLOCK_TAG, FIDELITY_TAG];

/**
 * Matches `regex` (sticky) at `index` of `html`.
 *
 * @param {RegExp} regex
 * @param {string} html
 * @param {number} index
 * @returns {RegExpExecArray|null}
 */
const _matchAt = (regex, html, index) => {
    regex.lastIndex = index;
    return regex.exec(html);
};

/**
 * Returns the allowed tag that starts at `index` of `html`, as it is to be written, and its length in the input.
 *
 * @param {string} html
 * @param {number} index - Position of a `<`.
 * @returns {{out: string, length: number}|null}
 */
const _tagAt = (html, index) => {
    for (const regex of VERBATIM_TAGS) {
        const m = _matchAt(regex, html, index);
        if (m) return { out: m[0], length: m[0].length };
    }
    for (const embed of EMBED_TAGS) {
        const preview = _matchAt(embed.preview, html, index);
        if (preview) return { out: preview[0], length: preview[0].length };
        const p = _matchAt(embed.placeholder, html, index);
        if (p && p[3] === p[2].slice('https://'.length)
            && embed.sizes.some(([shape, width, height]) => shape === p[1] && width === p[4] && height === p[5])) {
            return { out: p[0], length: p[0].length };
        }
    }
    const link = _matchAt(LINK_TAG, html, index);
    if (link) {
        const href = SAFE_HREF_REGEX.test(link[1]) ? link[1] : BLOCKED_HREF;
        const attrs = link[2] ? LINK_ATTRS.replace('"ql-link-external"', '"ql-link-external ql-link-text"') : LINK_ATTRS;
        return { out: `<a href="${href}"${attrs}${link[3] || ''}>`, length: link[0].length };
    }
    return null;
};

/**
 * Keeps the parser's own tags and writes every other `<` as `&lt;`.
 *
 * @param {unknown} html - Output of the markdown parser (possibly with the GIF label of `withoutGifImages`).
 * @returns {string} HTML whose every tag is one of the allow-list.
 */
export const sanitizeParserHtml = (html) => {
    if (html === null || html === undefined) return '';
    const input = String(html);
    let out = '';
    let last = 0;
    let index = input.indexOf('<');
    while (index !== -1) {
        out += input.slice(last, index);
        const tag = _tagAt(input, index);
        if (tag) {
            out += tag.out;
            last = index + tag.length;
        } else {
            out += '&lt;';
            last = index + 1;
        }
        index = input.indexOf('<', last);
    }
    return out + input.slice(last);
};

export default { sanitizeParserHtml };
