/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: quelora/js/core/i18n.js */
/**
 * @module Core/I18N
 * @description Internationalisation engine with lazy namespace loading,
 * MutationObserver-based auto-translation, RTL support and speech-variant resolution.
 *
 * Design decisions:
 * - Namespaces are loaded on demand and cached in localStorage with a 24-hour TTL.
 * - The MutationObserver targets only `#ql-root` (not `document.body`) to avoid
 *   imposing overhead on the host page when the module is used as an embedded widget.
 * - DOM updates are spread across animation frames in chunks to prevent long tasks.
 * - A re-entrancy guard on each element prevents double-translation during
 *   concurrent language switches.
 * - Loads and language switches go through a locale store (./i18n.store.js): a bundle
 *   of a previous language is never merged into the current one, a switch swaps the
 *   strings in one step and the latest switch wins.
 * - Whenever a bundle arrives, the DOM is re-translated, including `{{key}}` tokens
 *   that were rendered as plain text before their namespace was loaded.
 *
 * @version 2.5.0
 */
import handleLog from './logs.js';
import StorageModule from './storage.js';
import CoreModule from './core.js';
import { cacheKey, createLocaleStore, replaceKnownTokens } from './i18n.store.js';

/** Number of DOM elements translated per animation frame to avoid long tasks. */
const I18N_UPDATE_CHUNK_SIZE = 50;

/** Locale bundles are cached in localStorage for 24 hours. */
const I18N_CACHE_TTL_MS = 86400 * 1000;

/** Attributes in which a raw `{{key}}` token is resolved once its namespace arrives. */
const RAW_TOKEN_ATTRIBUTES = ['title', 'placeholder', 'aria-label', 'alt'];

/** Subtrees never scanned for raw tokens: member-written text and form values. */
const RAW_TOKEN_SKIP = '.ql-thread__body, textarea, input, select, script, style, [contenteditable="true"]';

/**
 * @typedef {Object} TranslationConfig
 * @property {string}      className - CSS class that marks translatable elements.
 * @property {string|null} attribute - HTML attribute to translate, or null for text content.
 */

/**
 * Module-private state container.
 *
 * @type {{
 *   basePath:            string,
 *   version:             string,
 *   store:               ReturnType<typeof createLocaleStore>,
 *   observer:            MutationObserver|null,
 *   speechVariants:      Record<string, string>,
 *   langNames:           Record<string, string>,
 *   translationConfig:   TranslationConfig[]
 * }}
 */
const state = {
    basePath: '',
    version: '',
    store: null,
    observer: null,
    /** Widget subtrees outside `#ql-root` (the thread in the page) that are translated like `#ql-root`. */
    extraRoots: new Set(),
    speechVariants: {
        'ar': 'ar-SA', 'de': 'de-DE', 'en': 'en-US', 'es': 'es-ES',
        'fr': 'fr-FR', 'he': 'he-IL', 'hi': 'hi-IN', 'it': 'it-IT',
        'ja': 'ja-JP', 'pt': 'pt-PT', 'ru': 'ru-RU', 'zh': 'zh-CN'
    },
    langNames: {
        'ar': '{{arabic}}',    'de': '{{german}}',     'en': '{{english}}',
        'es': '{{spanish}}',   'fr': '{{french}}',     'he': '{{hebrew}}',
        'hi': '{{hindi}}',     'it': '{{italian}}',    'ja': '{{japanese}}',
        'pt': '{{portuguese}}','ru': '{{russian}}',    'zh': '{{chinese}}'
    },
    translationConfig: []
};

// =============================================================================
// BUNDLE LOADING
// =============================================================================

/**
 * Loads one namespace bundle for a language: the localStorage copy when present
 * (24-hour TTL, keyed by build version), otherwise the JSON file. A 404 for a
 * language the build does not ship falls back to the English file.
 *
 * @param {string} lang      - Language code.
 * @param {string} namespace - Namespace identifier.
 * @returns {Promise<Record<string, string>|null>} The strings, or `null` on failure.
 */
const _fetchBundle = async (lang, namespace) => {
    const storageKey = cacheKey(state.version, lang, namespace);
    const cached     = StorageModule.getLocalItem(storageKey);

    if (cached) {
        try {
            return JSON.parse(cached);
        } catch {
            StorageModule.removeLocalItem(storageKey);
        }
    }

    const query  = state.version ? `?v=${encodeURIComponent(state.version)}` : '';
    const urlFor = (code) => `${state.basePath}${code}/${namespace}.json${query}`;

    try {
        let response = await fetch(urlFor(lang));
        if (response.status === 404 && lang !== 'en') response = await fetch(urlFor('en'));
        if (!response.ok) throw new Error(`HTTP ${response.status} loading ${namespace}`);

        const bundle = await response.json();
        try {
            StorageModule.setLocalItem(storageKey, JSON.stringify(bundle), I18N_CACHE_TTL_MS);
        } catch {
            // A full localStorage only costs the cache, not the strings.
        }
        return bundle;
    } catch (error) {
        handleLog(
            `Failed to load translations for namespace "${namespace}" (${lang}): ${error.message}`,
            'I18N.loadModuleTranslations',
            'warn'
        );
        return null;
    }
};

state.store = createLocaleStore({ fetchBundle: _fetchBundle });

// =============================================================================
// PRIVATE HELPERS
// =============================================================================

/**
 * Recursively replaces `{{key}}` placeholder tokens within a string
 * using the currently loaded translations.
 *
 * @param {string} text - Raw string that may contain placeholder tokens.
 * @returns {string} String with all resolvable tokens substituted.
 */
const _replaceKeys = (text) =>
    text.replace(/{{(\w+)}}/g, (_, key) => getTranslation(key));

/**
 * Persists the Web Speech API locale string for the current language.
 *
 * @param {string} lang - BCP-47 language code.
 */
const _setSpeechVariant = (lang) => {
    const variant = state.speechVariants[lang] || 'en-US';
    StorageModule.setLocalItem('ql_i18n_transcription', variant, 86400 * 1000);
};

/**
 * Applies the correct `dir` and `lang` attributes to the widget theme root (`#ql-theme-root`),
 * enabling RTL layout for Arabic and Hebrew without touching the host page's `<html>`.
 *
 * @param {string} lang - BCP-47 language code.
 */
const _applyTextDirection = (lang) => {
    const root = document.getElementById('ql-theme-root');
    if (!root) return;
    root.lang = lang;
    root.dir = ['ar', 'he'].includes(lang) ? 'rtl' : 'ltr';
};

/**
 * Applies every entry in `state.translationConfig` across the current document.
 */
const _applyTranslationConfig = () => {
    state.translationConfig.forEach(cfg => translateByClass(cfg.className, cfg.attribute));
};

// =============================================================================
// DOM TRANSLATION ENGINE
// =============================================================================

/**
 * Translates a single DOM element in-place.
 *
 * The translation key is resolved from the following sources (in priority order):
 * 1. `data-i18n-original` attribute — stored original token from a previous render.
 * 2. A configured HTML attribute (e.g. `placeholder`).
 * 3. The element's own text content when it matches the `{{key}}` pattern.
 * 4. `data-i18n-key` attribute.
 *
 * A re-entrancy guard (`data-i18n-processing`) prevents double-translation
 * caused by recursive MutationObserver callbacks.
 *
 * @param {Element}     element           - The DOM element to translate.
 * @param {string|null} [attribute=null]  - HTML attribute to translate instead of text content.
 * @param {string}      [className='t']   - Originating CSS class (stored for re-translation).
 */
const _translateNode = (element, attribute = null, className = 't') => {
    if (!element?.isConnected || element.dataset.i18nProcessing === 'true') return;

    try {
        element.dataset.i18nProcessing = 'true';

        let key = null;

        if (element.dataset.i18nOriginal) {
            const match = element.dataset.i18nOriginal.match(/^{{(.*?)}}$/);
            if (match) key = match[1].trim();
        }

        if (!key) {
            key = attribute
                ? element.getAttribute(attribute)?.replace(/^{{|}}$/g, '')
                : (element.textContent.trim().match(/^{{(.*?)}}$/)?.[1]?.trim() ?? null);
        }

        if (!key && element.dataset.i18nKey) {
            key = element.dataset.i18nKey.replace(/{{|}}/g, '');
        }

        if (!element.dataset.i18nOriginal) {
            element.dataset.i18nOriginal = attribute
                ? (element.getAttribute(attribute) || '')
                : element.textContent;
        }

        element.dataset.i18nKey       = key || '';
        element.dataset.i18nAttribute = attribute || '';
        element.dataset.i18nClass     = className;

        const translation = key
            ? getTranslation(key).replace(/{{|}}/g, '')
            : _replaceKeys(element.dataset.i18nOriginal).replace(/{{|}}/g, '');

        if (attribute) {
            element.setAttribute(attribute, translation);
        } else {
            const textNodes = Array.from(element.childNodes).filter(
                n => n.nodeType === Node.TEXT_NODE && n.textContent.trim()
            );

            if (textNodes.length > 0) {
                // A single text node rendered from a token template is re-translated even
                // after its braces were stripped by an earlier pass (bundle not loaded yet).
                const fromTemplate = textNodes.length === 1 && element.dataset.i18nOriginal.includes('{{');
                textNodes.forEach(n => {
                    if (n.textContent.includes('{{') || key || fromTemplate) n.textContent = translation;
                });
            } else if (element.dataset.i18nOriginal.includes('{{') || key) {
                element.textContent = translation;
            }
        }
    } catch {
        // Silently absorb per-element translation errors to avoid
        // breaking the host page when encountering unexpected DOM states.
    } finally {
        element.dataset.i18nProcessing = 'false';
    }
};

/**
 * Resolves raw `{{key}}` tokens in the text and label attributes of a subtree: strings
 * a module put in the DOM through {@link getTranslation} before its namespace arrived.
 * Only tokens with a known translation are replaced; member-written text is skipped.
 *
 * @param {Node|null} root - Subtree to scan.
 */
const _translateRawTokens = (root) => {
    if (!root || typeof document.createTreeWalker !== 'function') return;
    if (root.nodeType === Node.ELEMENT_NODE && root.closest?.(RAW_TOKEN_SKIP)) return;

    const translations = state.store.translations;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
        acceptNode: (node) => {
            if (node.nodeType === Node.TEXT_NODE) {
                return node.nodeValue.includes('{{') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
            }
            return node.matches(RAW_TOKEN_SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
        }
    });

    for (let node = walker.currentNode; node; node = walker.nextNode()) {
        if (node.nodeType === Node.TEXT_NODE) {
            const next = replaceKnownTokens(node.nodeValue, translations);
            if (next !== node.nodeValue) node.nodeValue = next;
            continue;
        }
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        RAW_TOKEN_ATTRIBUTES.forEach(name => {
            const value = node.getAttribute(name);
            if (!value || !value.includes('{{')) return;
            const next = replaceKnownTokens(value, translations);
            if (next !== value) node.setAttribute(name, next);
        });
    }
};

/**
 * Iterates all translatable elements in the document and applies the current translations.
 *
 * Processing is split across animation frames in chunks of {@link I18N_UPDATE_CHUNK_SIZE}
 * to prevent blocking the main thread during large DOM updates.
 *
 * @returns {Promise<void>} Resolves when every element has been processed.
 */
const _updateDOM = () => new Promise(resolve => {
    const elements = [
        ...document.querySelectorAll('[data-i18n-key]'),
        ...document.querySelectorAll('.t')
    ];

    state.translationConfig.forEach(cfg => {
        elements.push(...document.querySelectorAll(`.${cfg.className}`));
    });

    let i = 0;

    const process = () => {
        const end = Math.min(i + I18N_UPDATE_CHUNK_SIZE, elements.length);

        for (; i < end; i++) {
            const el  = elements[i];
            const cfg = state.translationConfig.find(c => el.classList.contains(c.className));
            _translateNode(
                el,
                el.dataset.i18nAttribute || cfg?.attribute || null,
                el.dataset.i18nClass     || 't'
            );
        }

        if (i < elements.length) {
            requestAnimationFrame(process);
        } else {
            _translateRawTokens(document.getElementById('ql-theme-root') || document.getElementById('ql-root'));
            state.extraRoots.forEach(root => _translateRawTokens(root));
            resolve();
        }
    };

    requestAnimationFrame(process);
});

/**
 * Installs a `MutationObserver` on the widget root (`#ql-root`) to automatically
 * translate newly added element subtrees without requiring explicit calls.
 *
 * Observing only `#ql-root` (rather than `document.body`) avoids imposing
 * unnecessary overhead on the host page's own DOM mutations when the module
 * is used as an embedded widget.
 *
 * A pre-existing observer is always disconnected before a new one is attached
 * to prevent listener accumulation across language switches.
 */
const _initMutationObserver = () => {
    if (state.observer) state.observer.disconnect();

    const observationRoot = document.getElementById('ql-root') || document.body;

    // Strings are swapped in one step by a language switch, so nodes added at any time
    // can be translated with the strings in effect; nothing is suppressed meanwhile.
    state.observer = new MutationObserver(mutations => {
        mutations.forEach(m => {
            m.addedNodes.forEach(node => {
                if (node.nodeType === Node.ELEMENT_NODE) {
                    translateElement(/** @type {Element} */ (node));
                    _translateRawTokens(node);
                }
            });
        });
    });

    state.observer.observe(observationRoot, { childList: true, subtree: true });
    state.extraRoots.forEach(root => state.observer.observe(root, { childList: true, subtree: true }));
};

/**
 * Translates a widget subtree that lives outside `#ql-root` (the thread shown in the page, `threadHost.js`) like
 * `#ql-root` itself: its content now, and nodes added to it later. Kept across language switches.
 *
 * @param {Element|null} root
 */
const observeRoot = (root) => {
    if (!root || state.extraRoots.has(root)) return;
    state.extraRoots.add(root);
    if (state.observer) state.observer.observe(root, { childList: true, subtree: true });
    translateElement(root);
    _translateRawTokens(root);
};

// =============================================================================
// PUBLIC API
// =============================================================================

/**
 * Initialises the I18N module for a given language and set of namespaces.
 *
 * Always pre-loads the `common` and `profile` namespaces eagerly to
 * minimise first-paint translation gaps. All other namespaces are loaded
 * on demand via {@link loadModuleTranslations}.
 *
 * The MutationObserver is installed first, so nodes rendered while the
 * bundles are on their way are translated as soon as they are added and
 * again when the bundles arrive.
 *
 * @param {string}             [lang='en']           - BCP-47 language code.
 * @param {string}             [basePath='']         - Base URL path to locale JSON files (no trailing slash).
 * @param {TranslationConfig[]}[translationConfig=[]]- Additional element-class mappings for custom components.
 * @param {string}             [version='']          - Build version: added to the cache keys and as `?v=` to the URLs.
 * @returns {Promise<void>}
 */
const initializeI18N = async (lang = 'en', basePath = '', translationConfig = [], version = '') => {
    try {
        state.version           = typeof version === 'string' ? version : String(version || '');
        state.basePath          = basePath.endsWith('/') ? basePath : `${basePath}/`;
        state.translationConfig = Array.isArray(translationConfig) ? translationConfig : [];
        state.store.reset(lang);

        _initMutationObserver();
        _applyTextDirection(lang);
        _setSpeechVariant(lang);

        await Promise.all([
            loadModuleTranslations('common'),
            loadModuleTranslations('profile')
        ]);

        _applyTranslationConfig();
    } catch (error) {
        handleLog(error, 'I18N.initializeI18N');
    }
};

/**
 * Lazily loads a translation namespace in the active language and re-translates
 * the DOM with it, including nodes rendered before it arrived.
 *
 * Bundles are cached in `localStorage` with a 24-hour TTL, keyed by build version
 * (see {@link _fetchBundle}). If the namespace is already loaded the call resolves
 * immediately. A load that overlaps a language switch ends in the new language:
 * it waits for the switch, and a bundle of the previous language is discarded.
 *
 * @param {string} namespace - Locale namespace identifier (e.g. `'chat'`, `'profile'`).
 * @returns {Promise<boolean>} `true` if the namespace is loaded.
 */
const loadModuleTranslations = async (namespace) => {
    const { ok, applied } = await state.store.load(namespace);
    if (applied) await _updateDOM();
    return ok;
};

/**
 * Switches the active language, reloads every loaded or requested namespace,
 * updates the DOM direction attribute and the speech variant, and persists
 * the preference to the backend when a session is active.
 *
 * The new strings replace the old ones in one step once the new bundles have
 * arrived, so the interface never shows untranslated keys in between. When
 * switches overlap, the latest one wins; the earlier ones resolve `false`.
 *
 * @param {string} lang - Target BCP-47 language code.
 * @returns {Promise<boolean>} `true` if the language was switched successfully.
 */
const changeLanguage = async (lang) => {
    try {
        const result = await state.store.switchTo(lang);
        if (result !== 'applied') {
            if (result === 'failed') handleLog(`Could not switch the language to "${lang}"`, 'I18N.changeLanguage', 'warn');
            return false;
        }

        _setSpeechVariant(lang);
        _applyTextDirection(lang);
        await _updateDOM();

        const hasSession =
            StorageModule.getLocalItem('ql_sso_token') ||
            StorageModule.getSessionItem('ql_sso_token');

        if (hasSession && state.store.lang === lang) {
            CoreModule.postWorkerMessage({
                action: 'updateSettings',
                payload: { key: 'interface.defaultLanguage', value: lang }
            });
        }

        return true;
    } catch (error) {
        handleLog(error, 'I18N.changeLanguage');
        return false;
    }
};

/**
 * Resolves a translation key to its localised string value.
 *
 * Returns the key wrapped in `{{  }}` when no translation is found,
 * making untranslated tokens visually obvious during development and
 * letting the DOM pass resolve them once the namespace loads.
 *
 * @param {string} key - Translation key.
 * @returns {string} Translated string, or `{{key}}` when the key is absent.
 */
const getTranslation = (key) => state.store.translations[key] || `{{${key}}}`;

/**
 * Removes all cached namespace entries for the current language from `localStorage`
 * and resets the in-memory translation state.
 *
 * Call this when deploying a new locale version to force a full re-fetch
 * on the next initialisation.
 */
const clearCache = () => {
    const lang = state.store.lang;
    state.store.loadedNamespaces().forEach(ns => {
        StorageModule.removeLocalItem(cacheKey(state.version, lang, ns));
    });
    StorageModule.removeLocalItem(`ql_i18n_${lang}`);

    state.store.reset(lang);
};

/**
 * Translates all translatable descendants of a given container element.
 * Also checks whether the container itself requires translation.
 *
 * Use this method after injecting dynamic fragments (modals, drawers, server HTML)
 * to avoid depending on the MutationObserver's asynchronous callback timing.
 *
 * @param {Element} container - Root element whose subtree should be translated.
 */
const translateElement = (container) => {
    if (!container) return;

    if (container.matches?.('.t') || container.hasAttribute?.('data-i18n-key')) {
        _translateNode(container);
    }

    container.querySelectorAll('.t, [data-i18n-key]').forEach(el => _translateNode(el));

    state.translationConfig.forEach(cfg => {
        if (container.matches?.(`.${cfg.className}`)) {
            _translateNode(container, cfg.attribute, cfg.className);
        }
        container.querySelectorAll(`.${cfg.className}`).forEach(el => {
            _translateNode(el, cfg.attribute, cfg.className);
        });
    });
};

/**
 * Translates all elements matching a given CSS class name.
 *
 * @param {string}      className          - CSS class to query.
 * @param {string|null} [attribute=null]   - Optional HTML attribute to translate instead of text content.
 */
const translateByClass = (className, attribute = null) => {
    document.querySelectorAll(`.${className}`).forEach(el =>
        _translateNode(el, attribute, className)
    );
};

/**
 * Returns the persisted Web Speech API locale string (e.g. `'es-ES'`).
 * Falls back to `'en-US'` when no value has been stored.
 *
 * @returns {string} BCP-47 speech locale string.
 */
const getSpeechVariant = () =>
    StorageModule.getLocalItem('ql_i18n_transcription') || 'en-US';

/**
 * Returns the list of supported BCP-47 language codes.
 *
 * @returns {string[]}
 */
const getSupportedLanguages = () => Object.keys(state.speechVariants);

/**
 * Returns the map of language codes to their `{{key}}` name tokens.
 * Tokens are resolved through {@link getTranslation} at render time.
 *
 * @returns {Record<string, string>}
 */
const getLanguageNames = () => state.langNames;

// =============================================================================
// MODULE EXPORT
// =============================================================================

const I18n = {
    initializeI18N,
    loadModuleTranslations,
    changeLanguage,
    translateByClass,
    translateElement,
    observeRoot,
    getTranslation,
    clearCache,
    getSpeechVariant,
    getSupportedLanguages,
    getLanguageNames
};

export default I18n;