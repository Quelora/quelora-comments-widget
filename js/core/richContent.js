/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/core/richContent.js */
/**
 * @module Core/RichContent
 * @description Embeds and code highlighting of comments (W23).
 *
 * The markdown parser (crate `markdown-parser` of `quelora-comments-wasm`) has two entry points:
 * `parse_markdown(text)`, today's output, and `render_markdown(text, flags)`, which turns links of the providers
 * named by `flags` into click-to-load placeholders and highlights fenced code. The site's `/config` turns them on with `richContent`
 * (`{embeds: {youtube, vimeo, spotify, soundcloud, tiktok}, codeHighlighting}`); without that key (the cloud today)
 * the worker keeps calling `parse_markdown`, so the output is byte for byte unchanged. With `richContent` the flags
 * also carry `FIDELITY` (W25): the text is shown as typed, with paragraphs, line breaks,
 * nested lists, tables, task lists, callouts and footnotes; {@link decorateCallouts} writes the callouts' titles.
 *
 * A placeholder holds the provider's player in an inert `<template>`. Nothing is requested from the provider until a
 * reader presses the placeholder's button: {@link loadEmbed} then checks that the template holds exactly the frame
 * the parser writes (the provider's own origin, the fixed sandbox, referrer policy and `allow` list) before it puts
 * the frame in the page.
 *
 * Pure parts ({@link richContentFlags}, {@link markdownRenderer}, {@link playerFrameProblem}) take no DOM and are
 * tested under Node; the DOM parts run only when called.
 *
 * @version 1.0.0
 */
import handleLog from './logs.js';

/** `render_markdown` flags (`rich-content.md` §3.3). */
export const EMBED_FLAGS = Object.freeze({
    youtube: 0x01,
    vimeo: 0x02,
    spotify: 0x04,
    soundcloud: 0x08,
    tiktok: 0x10,
});
export const HIGHLIGHT_FLAG = 0x100;
export const PREVIEW_FLAG = 0x200;
/** Parser fidelity (`rich-content.md` §13): set whenever `/config` carries `richContent`, no setting of its own. */
export const FIDELITY_FLAG = 0x400;

/** The sandbox of every player frame (`rich-content.md` §4.3). */
export const FRAME_SANDBOX = 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation';

/** The referrer policy of every player frame: YouTube refuses to play without the site's origin. */
export const FRAME_REFERRER_POLICY = 'strict-origin-when-cross-origin';

/** The attributes the parser writes on a player frame, and nothing else. */
const FRAME_ATTRIBUTES = Object.freeze(['class', 'src', 'title', 'width', 'height', 'allow', 'allowfullscreen', 'sandbox', 'referrerpolicy', 'loading']);

const VIDEO_ALLOW = 'autoplay; encrypted-media; fullscreen; picture-in-picture';

/**
 * The providers: display name, the only origin a player may load from, the kind of player (the button's label) and
 * the frame's `allow` list (`rich-content.md` §4.3, §4.4).
 */
export const EMBED_PROVIDERS = Object.freeze({
    youtube: Object.freeze({ name: 'YouTube', origin: 'https://www.youtube-nocookie.com', kind: 'video', allow: VIDEO_ALLOW }),
    vimeo: Object.freeze({ name: 'Vimeo', origin: 'https://player.vimeo.com', kind: 'video', allow: VIDEO_ALLOW }),
    spotify: Object.freeze({ name: 'Spotify', origin: 'https://open.spotify.com', kind: 'audio', allow: VIDEO_ALLOW }),
    soundcloud: Object.freeze({ name: 'SoundCloud', origin: 'https://w.soundcloud.com', kind: 'audio', allow: 'autoplay' }),
    tiktok: Object.freeze({ name: 'TikTok', origin: 'https://www.tiktok.com', kind: 'video', allow: 'fullscreen' }),
});

/**
 * Returns the provider of a `data-embed` value, or null.
 *
 * @param {unknown} key
 * @returns {{name: string, origin: string, kind: string, allow: string}|null}
 */
export const embedProvider = (key) => (typeof key === 'string' && Object.hasOwn(EMBED_PROVIDERS, key) ? EMBED_PROVIDERS[key] : null);

/** English texts, used while the translations have not loaded. */
const FALLBACK_TEXTS = Object.freeze({
    embedLoadVideo: 'Load video',
    embedLoadAudio: 'Load player',
    embedNotice: 'Loading it connects to {provider}, which receives your IP address and may set cookies.',
    embedFrameTitle: '{provider} player',
    calloutNote: 'Note',
    calloutTip: 'Tip',
    calloutImportant: 'Important',
    calloutWarning: 'Warning',
    calloutCaution: 'Caution',
});

/** The callout kinds the parser writes (`data-callout`) and their title keys. */
export const CALLOUT_KEYS = Object.freeze({
    note: 'calloutNote',
    tip: 'calloutTip',
    important: 'calloutImportant',
    warning: 'calloutWarning',
    caution: 'calloutCaution',
});

/**
 * The flags of a `parseMarkdown` request from the `/config` key `richContent`.
 *
 * Only `true` turns a provider or the highlighting on; `FIDELITY` is always set. When `richContent` is not an object
 * (the key is absent, as in the cloud's `/config`), there are no flags and the worker calls `parse_markdown`.
 *
 * @param {unknown} richContent - `ConfModule.get('richContent')`.
 * @param {{preview?: boolean}} [options] - `preview` for the profile lists: labelled links, no players.
 * @returns {number|undefined}
 */
export const richContentFlags = (richContent, { preview = false } = {}) => {
    if (!richContent || typeof richContent !== 'object' || Array.isArray(richContent)) return undefined;
    const embeds = richContent.embeds && typeof richContent.embeds === 'object' ? richContent.embeds : {};
    let flags = FIDELITY_FLAG;
    for (const [key, bit] of Object.entries(EMBED_FLAGS)) {
        if (Object.hasOwn(embeds, key) && embeds[key] === true) flags |= bit;
    }
    if (Object.hasOwn(richContent, 'codeHighlighting') && richContent.codeHighlighting === true) flags |= HIGHLIGHT_FLAG;
    if (preview) flags |= PREVIEW_FLAG;
    return flags;
};

/**
 * Chooses the parser's entry point (worker side, `rich-content.md` §3.4).
 *
 * `render_markdown` is used only when the request carries flags and the loaded binary exports both
 * `render_markdown` and `render_features` (a browser may pair this glue with a cached older binary, R12); the
 * flags are reduced to the ones the binary understands. Otherwise `parse_markdown`.
 *
 * @param {object|null|undefined} exports - The WebAssembly instance's exports (what the glue's init resolves to).
 * @param {{parse_markdown: Function, render_markdown: Function, render_features: Function}} glue
 * @returns {(text: string, flags?: unknown) => string}
 */
export const markdownRenderer = (exports, glue) => {
    const rich = !!exports && typeof exports.render_markdown === 'function' && typeof exports.render_features === 'function';
    const features = rich ? glue.render_features() >>> 0 : 0;
    return (text, flags) => (rich && Number.isInteger(flags) && flags >= 0
        ? glue.render_markdown(text, (flags & features) >>> 0)
        : glue.parse_markdown(text));
};

/**
 * Says why a placeholder's template may not be loaded, or null when it holds exactly one frame as the parser writes
 * it: an `IFRAME` with only the parser's attributes, its `src` on the provider's origin, the fixed sandbox, referrer
 * policy, `loading` and the provider's `allow` list.
 *
 * @param {string} providerKey - `data-embed` of the placeholder.
 * @param {{childNodes: ArrayLike<any>}|null|undefined} content - The template's content.
 * @returns {string|null}
 */
export const playerFrameProblem = (providerKey, content) => {
    const provider = embedProvider(providerKey);
    if (!provider) return 'unknown provider';
    const nodes = content?.childNodes;
    if (!nodes || nodes.length !== 1) return 'the template must hold exactly one node';
    const frame = nodes[0];
    if (!frame || frame.nodeType !== 1 || String(frame.tagName).toUpperCase() !== 'IFRAME') return 'not a frame';
    if (frame.childNodes && frame.childNodes.length) return 'the frame has content';
    const names = [...frame.getAttributeNames()].map((n) => n.toLowerCase()).sort();
    const expected = [...FRAME_ATTRIBUTES].sort();
    if (names.length !== expected.length || names.some((n, i) => n !== expected[i])) return 'unexpected attributes';
    if (frame.getAttribute('class') !== 'ql-embed__frame') return 'unexpected class';
    if (frame.getAttribute('sandbox') !== FRAME_SANDBOX) return 'unexpected sandbox';
    if (frame.getAttribute('referrerpolicy') !== FRAME_REFERRER_POLICY) return 'unexpected referrer policy';
    if (frame.getAttribute('allow') !== provider.allow) return 'unexpected allow list';
    if (frame.getAttribute('loading') !== 'eager') return 'unexpected loading';
    let url;
    try {
        url = new URL(frame.getAttribute('src'));
    } catch (_) {
        return 'invalid src';
    }
    if (url.origin !== provider.origin || url.username || url.password) return 'src not on the provider origin';
    return null;
};

/**
 * Returns a translated text with `{provider}` replaced, or the English text while the translations are missing.
 *
 * @param {(key: string) => string} translate - `I18n.getTranslation`.
 * @param {keyof FALLBACK_TEXTS} key
 * @param {string} providerName
 * @returns {string}
 */
export const embedText = (translate, key, providerName = '') => {
    let text = typeof translate === 'function' ? translate(key) : '';
    if (typeof text !== 'string' || !text || text === `{{${key}}}`) text = FALLBACK_TEXTS[key] || '';
    return text.split('{provider}').join(providerName);
};

/**
 * Writes the button label and the notice of every placeholder in `container` (the parser writes them empty because
 * it has no translations). Called right after the parser's HTML is inserted.
 *
 * @param {ParentNode|null} container
 * @param {(key: string) => string} translate - `I18n.getTranslation`.
 * @returns {void}
 */
export const decorateEmbeds = (container, translate) => {
    if (!container || typeof container.querySelectorAll !== 'function') return;
    for (const embed of container.querySelectorAll('.ql-embed')) {
        const provider = embedProvider(embed.getAttribute('data-embed'));
        if (!provider) continue;
        const button = embed.querySelector(':scope > .ql-embed__load');
        const notice = embed.querySelector(':scope > .ql-embed__notice');
        if (button) button.textContent = embedText(translate, provider.kind === 'audio' ? 'embedLoadAudio' : 'embedLoadVideo');
        if (notice) notice.textContent = embedText(translate, 'embedNotice', provider.name);
    }
};

/**
 * Loads the player of the placeholder whose button was pressed: checks the template ({@link playerFrameProblem}),
 * then replaces the notice and the button with the frame, marks the placeholder `is-loaded` and moves the focus to
 * the frame. Never adds an autoplay parameter.
 *
 * @param {Element} button - A `.ql-embed__load` button.
 * @param {(key: string) => string} translate - `I18n.getTranslation`.
 * @returns {boolean} Whether the frame was inserted.
 */
export const loadEmbed = (button, translate) => {
    const embed = button?.closest?.('.ql-embed');
    if (!embed || button.parentElement !== embed || embed.classList.contains('is-loaded')) return false;
    const providerKey = embed.getAttribute('data-embed');
    const template = embed.querySelector(':scope > template.ql-embed__player');
    const problem = template ? playerFrameProblem(providerKey, template.content) : 'no player template';
    if (problem) {
        handleLog(`Embed not loaded (${providerKey}): ${problem}`, 'RichContent', 'warn', '🎬');
        return false;
    }
    const provider = embedProvider(providerKey);
    const frame = document.importNode(template.content.firstChild, false);
    frame.setAttribute('title', embedText(translate, 'embedFrameTitle', provider.name));
    embed.querySelector(':scope > .ql-embed__notice')?.remove();
    button.replaceWith(frame);
    template.remove();
    embed.classList.add('is-loaded');
    frame.focus();
    return true;
};

/**
 * Writes the title of every callout (`> [!NOTE]` and its siblings) in `container`: the parser writes it empty because
 * it has no translations. Called right after the parser's HTML is inserted.
 *
 * @param {ParentNode|null} container
 * @param {(key: string) => string} translate - `I18n.getTranslation`.
 * @returns {void}
 */
export const decorateCallouts = (container, translate) => {
    if (!container || typeof container.querySelectorAll !== 'function') return;
    for (const callout of container.querySelectorAll('blockquote.ql-callout')) {
        const kind = callout.getAttribute('data-callout');
        const key = typeof kind === 'string' && Object.hasOwn(CALLOUT_KEYS, kind) ? CALLOUT_KEYS[kind] : null;
        const title = callout.querySelector(':scope > .ql-callout__title');
        if (key && title) title.textContent = embedText(translate, key);
    }
};

const _bound = new WeakSet();

/**
 * Registers the one delegated click listener on the widget's root that loads players.
 *
 * @param {Element|null} root - `#ql-root`.
 * @param {(key: string) => string} translate - `I18n.getTranslation`.
 * @returns {void}
 */
export const bindEmbedLoading = (root, translate) => {
    if (!root || _bound.has(root)) return;
    _bound.add(root);
    root.addEventListener('click', (event) => {
        const button = event.target?.closest?.('.ql-embed__load');
        if (!button || !root.contains(button)) return;
        event.preventDefault();
        loadEmbed(button, translate);
    });
};

export default {
    EMBED_FLAGS,
    HIGHLIGHT_FLAG,
    PREVIEW_FLAG,
    FIDELITY_FLAG,
    EMBED_PROVIDERS,
    richContentFlags,
    markdownRenderer,
    playerFrameProblem,
    decorateEmbeds,
    decorateCallouts,
    loadEmbed,
    bindEmbedLoading,
};
