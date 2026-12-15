/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// The Translate link: shown only when the comment is not known to be in the reader's language.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { primaryLanguage, readerLanguage, offersTranslation } from '../js/modules/comments/translateOffer.js';

test('primaryLanguage keeps the two-letter primary subtag', () => {
    assert.equal(primaryLanguage('pt-BR'), 'pt');
    assert.equal(primaryLanguage('zh_Hant'), 'zh');
    assert.equal(primaryLanguage('EN'), 'en');
    assert.equal(primaryLanguage('fil'), '');
    assert.equal(primaryLanguage(undefined), '');
    assert.equal(primaryLanguage(Promise.resolve('en')), '');
});

test('a member reads in the profile language, then the browser language', () => {
    assert.equal(readerLanguage({ settings: { interface: { defaultLanguage: 'es' } } }, 'en-US'), 'es');
    assert.equal(readerLanguage({ settings: {} }, 'en-US'), 'en');
    assert.equal(readerLanguage(null, 'fr-CA'), 'fr');
});

test('no link when auto translation is off', () => {
    assert.equal(offersTranslation(false, 'es', 'en'), false);
});

test('no link on a comment already in the reader language', () => {
    assert.equal(offersTranslation(true, 'en', 'en'), false);
    assert.equal(offersTranslation(true, 'en-GB', 'en'), false);
});

test('a link on a comment in another or an unknown language', () => {
    assert.equal(offersTranslation(true, 'es', 'en'), true);
    assert.equal(offersTranslation(true, 'un', 'en'), true);
    assert.equal(offersTranslation(true, undefined, 'en'), true);
});
