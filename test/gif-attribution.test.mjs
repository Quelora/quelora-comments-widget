/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// The "Powered by GIPHY" credit of the GIF picker (js/ui/components/gif.attribution.js): GIPHY's API terms ask for
// it wherever its results are shown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    GIPHY_ATTRIBUTION_CLASS,
    GIPHY_ATTRIBUTION_FALLBACK,
    giphyAttributionText,
    createGiphyAttribution,
} from '../js/ui/components/gif.attribution.js';

/** A document that builds plain objects and records how they were written. */
const fakeDocument = () => ({
    createElement: (tag) => ({ tag, className: '', textContent: null, innerHTML: null }),
});

test('the attribution line is a text line with its class', () => {
    const line = createGiphyAttribution(fakeDocument(), () => 'Con la tecnología de GIPHY');
    assert.equal(line.tag, 'div');
    assert.equal(line.className, GIPHY_ATTRIBUTION_CLASS);
    assert.equal(line.textContent, 'Con la tecnología de GIPHY');
    assert.equal(line.innerHTML, null, 'written as text, never as markup');
});

test('the translation is asked under poweredByGiphy', () => {
    const asked = [];
    giphyAttributionText((key) => { asked.push(key); return 'Powered by GIPHY'; });
    assert.deepEqual(asked, ['poweredByGiphy']);
});

test('the English credit is used when the translation is missing or lost the brand name', () => {
    for (const translate of [undefined, null, () => undefined, () => '', () => 'poweredByGiphy',
        () => '{{poweredByGiphy}}', () => 'Powered by Giphy', () => 42]) {
        assert.equal(giphyAttributionText(translate), GIPHY_ATTRIBUTION_FALLBACK);
    }
    assert.equal(GIPHY_ATTRIBUTION_FALLBACK, 'Powered by GIPHY');
});

test('every locale credits GIPHY by name', () => {
    const dir = new URL('../js/locales/', import.meta.url);
    const langs = fs.readdirSync(dir);
    assert.ok(langs.length >= 12);
    for (const lang of langs) {
        const common = JSON.parse(fs.readFileSync(new URL(`${lang}/common.json`, dir), 'utf8'));
        const text = common.poweredByGiphy;
        assert.equal(typeof text, 'string', `${lang}: poweredByGiphy`);
        assert.ok(text.includes('GIPHY'), `${lang}: keeps the brand name`);
        assert.equal(giphyAttributionText(() => text), text.trim(), lang);
    }
});

test('the GIF picker panel appends the attribution', () => {
    const source = fs.readFileSync(new URL('../js/ui/components/gif.js', import.meta.url), 'utf8');
    assert.match(source, /import \{ createGiphyAttribution \} from '\.\/gif\.attribution\.js';/);
    assert.match(source, /panel\.appendChild\(createGiphyAttribution\(document,/);
    const css = fs.readFileSync(new URL('../css/gif.css', import.meta.url), 'utf8');
    assert.match(css, /\.ql-gif-attribution \{/);
});
