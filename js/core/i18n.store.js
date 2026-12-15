/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: quelora/js/core/i18n.store.js */
/**
 * @module Core/I18N/Store
 * @description DOM-free translation state for {@link module:Core/I18N}: the active language,
 * the merged strings and which namespaces are loaded, plus the rules that keep them
 * consistent when namespace loads and language switches overlap.
 *
 * - Every reset or language switch starts a new generation. A namespace load that
 *   finishes for an older generation is discarded and retried in the current language,
 *   so a slow bundle of the previous language can never be merged into the new one.
 * - A switch fetches the new bundles first and swaps the strings in one step: until
 *   then the previous language stays fully resolvable (no `{{key}}` gap), and the
 *   latest switch wins when several overlap.
 * - Namespaces requested but still in flight (or failed) are reloaded by a switch too.
 * - Concurrent loads of the same bundle share one request.
 */

/**
 * Builds the localStorage key of a namespace bundle.
 *
 * @param {string} version   - Build version ('' when unknown).
 * @param {string} lang      - Language code.
 * @param {string} namespace - Namespace identifier.
 * @returns {string}
 */
export const cacheKey = (version, lang, namespace) =>
    version ? `ql_i18n_${version}_${lang}_${namespace}` : `ql_i18n_${lang}_${namespace}`;

/**
 * Replaces the `{{key}}` tokens whose key has a translation and leaves the others
 * as they are, so a later bundle can still resolve them.
 *
 * @param {string}                 text         - Text that may contain tokens.
 * @param {Record<string, string>} translations - Known strings.
 * @returns {string}
 */
export const replaceKnownTokens = (text, translations) =>
    String(text).replace(/{{(\w+)}}/g, (token, key) =>
        Object.prototype.hasOwnProperty.call(translations, key) && translations[key]
            ? translations[key]
            : token
    );

/**
 * Creates the translation state.
 *
 * @param {Object}   options
 * @param {(lang: string, namespace: string) => Promise<Record<string, string>|null>} options.fetchBundle
 *        Loads one bundle; resolves `null` when it cannot be loaded.
 * @param {string}   [options.lang='en'] - Initial language.
 */
export const createLocaleStore = ({ fetchBundle, lang = 'en' }) => {
    let generation   = 0;
    let currentLang  = lang;
    let appliedLang  = lang;
    let translations = {};
    const loaded     = new Set();
    const requested  = new Set();
    const inflight   = new Map();
    let switching    = null;

    /** One shared request per language and namespace while it is in flight. */
    const fetchOnce = (code, namespace) => {
        const key = `${code}\u0000${namespace}`;
        if (!inflight.has(key)) {
            const request = Promise.resolve()
                .then(() => fetchBundle(code, namespace))
                .catch(() => null)
                .finally(() => inflight.delete(key));
            inflight.set(key, request);
        }
        return inflight.get(key);
    };

    /** Fetches the bundles of a language and swaps them in, unless a newer switch started. */
    const runSwitch = async (code) => {
        generation += 1;
        const mine     = generation;
        currentLang    = code;

        const namespaces = Array.from(new Set([...loaded, ...requested]));
        if (!namespaces.includes('common')) namespaces.unshift('common');

        const bundles = await Promise.all(namespaces.map(ns => fetchOnce(code, ns)));
        if (mine !== generation) return 'superseded';

        if (!bundles[namespaces.indexOf('common')]) {
            // Stay in the language whose strings are in effect; loads started meanwhile retry in it.
            generation += 1;
            currentLang = appliedLang;
            return 'failed';
        }

        const next = { ...translations };
        loaded.clear();
        namespaces.forEach((ns, i) => {
            if (!bundles[i]) return;
            Object.assign(next, bundles[i]);
            loaded.add(ns);
        });
        translations = next;
        appliedLang = code;
        return 'applied';
    };

    return {
        /** @returns {string} The active language (the target of a switch in progress). */
        get lang() { return currentLang; },

        /** @returns {Record<string, string>} The strings currently in effect. */
        get translations() { return translations; },

        /** @returns {number} Increases on every reset and language switch. */
        get generation() { return generation; },

        /** @returns {string[]} Namespaces loaded in the active strings. */
        loadedNamespaces: () => Array.from(loaded),

        /**
         * Starts over in a language: no strings, no namespaces. Loads in flight are retried.
         *
         * @param {string} code - Language code.
         */
        reset(code) {
            generation += 1;
            currentLang = code;
            appliedLang = code;
            translations = {};
            loaded.clear();
            requested.clear();
        },

        /**
         * Loads a namespace in the active language.
         *
         * @param {string} namespace
         * @returns {Promise<{ ok: boolean, applied: boolean }>} `applied` when this call merged new strings.
         */
        async load(namespace) {
            requested.add(namespace);
            for (;;) {
                // Never merge into strings that are about to be swapped: wait for the switch.
                if (switching) {
                    await switching;
                    continue;
                }
                if (loaded.has(namespace)) return { ok: true, applied: false };
                const startedIn = generation;
                const bundle = await fetchOnce(currentLang, namespace);
                // The language changed (or the store was reset) while this bundle was on its way.
                if (startedIn !== generation) continue;
                if (!bundle) return { ok: false, applied: false };
                if (loaded.has(namespace)) return { ok: true, applied: false };
                translations = { ...translations, ...bundle };
                loaded.add(namespace);
                return { ok: true, applied: true };
            }
        },

        /**
         * Switches the language. The new strings replace the old ones only once the
         * new `common` bundle has arrived; a namespace whose new bundle fails keeps
         * its previous strings and stays unloaded, so a later load retries it.
         *
         * @param {string} code - Target language.
         * @returns {Promise<'applied'|'unchanged'|'superseded'|'failed'>}
         */
        switchTo(code) {
            if (code === currentLang) return Promise.resolve('unchanged');
            const run = runSwitch(code);
            const done = run.finally(() => {
                if (switching === done) switching = null;
            });
            switching = done;
            return done;
        }
    };
};
