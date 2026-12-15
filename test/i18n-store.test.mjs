/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// Translation state: namespace loads and language switches that overlap must never mix languages
// or leave keys untranslated.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cacheKey, createLocaleStore, replaceKnownTokens } from '../js/core/i18n.store.js';

/** A bundle source whose responses are released by the test, one request at a time. */
const controlledSource = () => {
    const pending = [];
    const fetchBundle = (lang, namespace) => new Promise(resolve => pending.push({ lang, namespace, resolve }));
    const take = (lang, namespace) => {
        const i = pending.findIndex(p => p.lang === lang && p.namespace === namespace);
        assert.ok(i >= 0, `no request for ${lang}/${namespace} (pending: ${pending.map(p => `${p.lang}/${p.namespace}`).join(', ')})`);
        return pending.splice(i, 1)[0];
    };
    const release = async (lang, namespace, bundle) => {
        take(lang, namespace).resolve(bundle);
        await flush();
    };
    return { fetchBundle, pending, release };
};

const flush = () => new Promise(resolve => setImmediate(resolve));

const bundles = {
    en: { common: { send: 'Send', close: 'Close' }, comments: { reply: 'Reply' } },
    es: { common: { send: 'Enviar', close: 'Cerrar' }, comments: { reply: 'Responder' } },
    fr: { common: { send: 'Envoyer', close: 'Fermer' }, comments: { reply: 'Répondre' } },
};

test('cache keys keep the build version and the 24 h cache layout', () => {
    assert.equal(cacheKey('1.2.3', 'es', 'common'), 'ql_i18n_1.2.3_es_common');
    assert.equal(cacheKey('', 'es', 'common'), 'ql_i18n_es_common');
});

test('only tokens with a known translation are replaced', () => {
    const t = { reply: 'Reply', empty: '' };
    assert.equal(replaceKnownTokens('{{reply}} · {{later}}', t), 'Reply · {{later}}');
    assert.equal(replaceKnownTokens('{{empty}}', t), '{{empty}}');
    assert.equal(replaceKnownTokens('{{constructor}}', t), '{{constructor}}');
    assert.equal(replaceKnownTokens('no tokens', t), 'no tokens');
});

test('a namespace load merges its strings and reports that it applied them once', async () => {
    const src = controlledSource();
    const store = createLocaleStore({ fetchBundle: src.fetchBundle, lang: 'en' });
    const first = store.load('common');
    const second = store.load('common');
    await flush();
    assert.equal(src.pending.length, 1, 'concurrent loads share one request');
    await src.release('en', 'common', bundles.en.common);
    const results = await Promise.all([first, second]);
    assert.deepEqual(results.map(r => r.applied).sort(), [false, true]);
    assert.equal(store.translations.send, 'Send');
    assert.deepEqual(await store.load('common'), { ok: true, applied: false });
});

test('a bundle of the previous language that arrives after a switch is discarded and reloaded', async () => {
    const src = controlledSource();
    const store = createLocaleStore({ fetchBundle: src.fetchBundle, lang: 'en' });
    const common = store.load('common');
    await flush();
    await src.release('en', 'common', bundles.en.common);
    await common;

    const comments = store.load('comments');          // in flight in English...
    await flush();
    const switched = store.switchTo('es');            // ...when the reader picks Spanish
    await flush();
    await src.release('en', 'comments', bundles.en.comments); // the stale English bundle lands late
    assert.equal(store.translations.reply, undefined, 'stale bundle not merged');

    await src.release('es', 'common', bundles.es.common);
    await src.release('es', 'comments', bundles.es.comments);
    assert.equal(await switched, 'applied');
    assert.deepEqual(await comments, { ok: true, applied: false });
    assert.equal(store.translations.send, 'Enviar');
    assert.equal(store.translations.reply, 'Responder');
    assert.equal(store.lang, 'es');
    assert.deepEqual(store.loadedNamespaces().sort(), ['comments', 'common']);
});

test('the previous strings stay in effect until the new bundles arrive', async () => {
    const src = controlledSource();
    const store = createLocaleStore({ fetchBundle: src.fetchBundle, lang: 'en' });
    const common = store.load('common');
    await flush();
    await src.release('en', 'common', bundles.en.common);
    await common;

    const switched = store.switchTo('es');
    await flush();
    assert.equal(store.translations.send, 'Send', 'no gap of untranslated keys during the switch');
    await src.release('es', 'common', bundles.es.common);
    assert.equal(await switched, 'applied');
    assert.equal(store.translations.send, 'Enviar');
});

test('the latest of overlapping switches wins, whatever order the bundles arrive in', async () => {
    const src = controlledSource();
    const store = createLocaleStore({ fetchBundle: src.fetchBundle, lang: 'en' });
    const common = store.load('common');
    await flush();
    await src.release('en', 'common', bundles.en.common);
    await common;

    const toEs = store.switchTo('es');
    const toFr = store.switchTo('fr');
    await flush();
    await src.release('fr', 'common', bundles.fr.common);
    await src.release('es', 'common', bundles.es.common); // the earlier switch completes last
    assert.equal(await toFr, 'applied');
    assert.equal(await toEs, 'superseded');
    assert.equal(store.translations.send, 'Envoyer');
    assert.equal(store.lang, 'fr');
});

test('a namespace requested during a switch is loaded in the new language', async () => {
    const src = controlledSource();
    const store = createLocaleStore({ fetchBundle: src.fetchBundle, lang: 'en' });
    const common = store.load('common');
    await flush();
    await src.release('en', 'common', bundles.en.common);
    await common;

    const switched = store.switchTo('es');
    const comments = store.load('comments');
    await flush();
    await src.release('es', 'common', bundles.es.common);
    await switched;
    await flush();
    await src.release('es', 'comments', bundles.es.comments);
    assert.deepEqual(await comments, { ok: true, applied: true });
    assert.equal(store.translations.reply, 'Responder');
    assert.equal(src.pending.length, 0, 'no English request for the late namespace');
});

test('a switch whose common bundle fails keeps the current language', async () => {
    const src = controlledSource();
    const store = createLocaleStore({ fetchBundle: src.fetchBundle, lang: 'en' });
    const common = store.load('common');
    await flush();
    await src.release('en', 'common', bundles.en.common);
    await common;

    const switched = store.switchTo('es');
    await flush();
    await src.release('es', 'common', null);
    assert.equal(await switched, 'failed');
    assert.equal(store.lang, 'en');
    assert.equal(store.translations.send, 'Send');
    assert.deepEqual(store.loadedNamespaces(), ['common']);
});

test('a failed bundle is retried by the next load', async () => {
    const src = controlledSource();
    const store = createLocaleStore({ fetchBundle: src.fetchBundle, lang: 'en' });
    const first = store.load('comments');
    await flush();
    await src.release('en', 'comments', null);
    assert.deepEqual(await first, { ok: false, applied: false });
    const second = store.load('comments');
    await flush();
    await src.release('en', 'comments', bundles.en.comments);
    assert.deepEqual(await second, { ok: true, applied: true });
});

test('a reset during a load retries it in the new language', async () => {
    const src = controlledSource();
    const store = createLocaleStore({ fetchBundle: src.fetchBundle, lang: 'en' });
    const common = store.load('common');
    await flush();
    store.reset('es');
    await src.release('en', 'common', bundles.en.common);
    await src.release('es', 'common', bundles.es.common);
    assert.deepEqual(await common, { ok: true, applied: true });
    assert.equal(store.translations.send, 'Enviar');
});

test('a switch to the active language changes nothing', async () => {
    const store = createLocaleStore({ fetchBundle: async () => ({}), lang: 'en' });
    assert.equal(await store.switchTo('en'), 'unchanged');
});
