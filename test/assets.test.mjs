/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// WG1 and WG3 : asset paths joined with exactly one `/`, put into CSS
// without a way out of the value, and name colors limited to #RRGGBB.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assetUrl, cssUrl, assetBackground, nameColor } from '../js/core/assets.js';

test('asset paths join the base with exactly one slash', () => {
    for (const base of ['https://example.com/wp-content/uploads/quelora-comments', 'https://example.com/wp-content/uploads/quelora-comments/']) {
        for (const path of ['/gamification/frame.png', 'gamification/frame.png', '//gamification/frame.png']) {
            assert.equal(assetUrl(base, path), 'https://example.com/wp-content/uploads/quelora-comments/gamification/frame.png');
        }
    }
    assert.equal(assetUrl('', '/gamification/a.png'), '/gamification/a.png');
    assert.equal(assetUrl(undefined, 'a.png'), '/a.png');
});

test('absolute URLs are kept and empty paths give nothing', () => {
    assert.equal(assetUrl('https://cdn.example', 'https://other.example/a.png'), 'https://other.example/a.png');
    for (const path of ['', '   ', null, undefined, 42, {}]) assert.equal(assetUrl('https://cdn.example', path), '');
    assert.equal(assetBackground('https://cdn.example', ''), '');
});

test('a URL cannot leave its CSS value or attribute', () => {
    const value = cssUrl(`https://cdn.example/a'b"c(d)e\\f g<h>.png`);
    assert.equal(value, 'url("https://cdn.example/a%27b%22c%28d%29e%5Cf%20g%3Ch%3E.png")');
    assert.equal(cssUrl(''), 'none');
    assert.equal(cssUrl(null), 'none');
    assert.equal(assetBackground('https://cdn.example', '/gamification/x.png'), 'url("https://cdn.example/gamification/x.png")');
    assert.doesNotMatch(assetBackground('https://cdn.example', `x.png'); background: url(evil`), /'\)|\(evil/);
});

test('name colors are #RRGGBB or nothing', () => {
    assert.equal(nameColor('#1a2B3c'), '#1a2B3c');
    for (const value of ['#fff', 'red', '#12345g', '#1234567', 'expression(alert(1))', '', null, undefined, 7]) {
        assert.equal(nameColor(value), '');
    }
});
