/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// The survey extension (extensions/survey.js): an optional chunk of the community build, MIT, that inserts the
// server's texts as text and sends a guest's vote with a random id instead of a device fingerprint.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    isDrawableSurvey, percentages, guestVoterId, randomHex, VOTER_KEY,
} from '../js/extensions/survey/survey.helpers.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const FILES = ['js/extensions/survey/survey.js', 'js/extensions/survey/survey.helpers.js'];

test('the community build has the survey chunk, its stylesheet and its translations', () => {
    const config = read('js/rollup.community.config.js');
    assert.match(config, /'extensions\/survey': r\('extensions\/survey\/survey\.js'\)/);
    assert.match(config, /LOCALE_NAMESPACES = \[[^\]]*'survey'/);
    assert.match(read('css/extensions/survey.css'), /\.ql-survey-option-button/);
});

test('the survey files are MIT and call no third-party host', () => {
    for (const file of FILES) {
        const source = read(file);
        assert.match(source, /SPDX-License-Identifier: MIT/, file);
        assert.doesNotMatch(source, /AGPL|https?:\/\/(?!quelora\.org\b)/, file);
    }
});

test('server texts are never inserted as HTML', () => {
    const source = read('js/extensions/survey/survey.js');
    assert.doesNotMatch(source, /innerHTML/);
    assert.doesNotMatch(source, /\$\{[^}]*\.(text|question)\}/);
});

test('a guest vote carries no property of the device', () => {
    const source = FILES.map(read).join('\n');
    assert.doesNotMatch(source, /navigator\.|screen\.|getTimezoneOffset|userAgent/);
    assert.match(read('js/extensions/survey/survey.js'), /Modules\.SurveyModule = SurveyModule/);
});

test('the guest voter id is random, kept and replaced when invalid', () => {
    const store = new Map();
    const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
    const first = guestVoterId(storage, randomHex);
    assert.match(first, /^[0-9a-f]{32}$/);
    assert.equal(guestVoterId(storage, () => 'f'.repeat(32)), first, 'kept');
    store.set(VOTER_KEY, 'tampered<script>');
    assert.equal(guestVoterId(storage, () => 'a'.repeat(32)), 'a'.repeat(32), 'replaced');
    const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    assert.equal(guestVoterId(blocked, () => 'b'.repeat(32)), 'b'.repeat(32), 'works without storage');
    assert.notEqual(randomHex(), randomHex());
});

test('only a survey with an id, a question and identified options is drawn', () => {
    const ok = { surveyId: 's1', question: 'Q?', options: [{ optionId: 'o1', text: 'A' }] };
    assert.equal(isDrawableSurvey(ok), true);
    assert.equal(isDrawableSurvey(null), false);
    assert.equal(isDrawableSurvey({ ...ok, surveyId: '' }), false);
    assert.equal(isDrawableSurvey({ ...ok, options: [] }), false);
    assert.equal(isDrawableSurvey({ ...ok, options: [{ text: 'no id' }] }), false);
});

test('shares are whole percentages, zero without votes, never above 100', () => {
    assert.deepEqual(percentages([{ votesCount: 1 }, { votesCount: 2 }], 3), [33, 67]);
    assert.deepEqual(percentages([{ votesCount: 5 }], 0), [0]);
    assert.deepEqual(percentages([{ votesCount: 9 }], 3), [100]);
    assert.deepEqual(percentages([{}, { votesCount: 'x' }], 4), [0, 0]);
    assert.deepEqual(percentages(null, 4), []);
});

test('every locale has the survey strings the module uses', () => {
    const source = read('js/extensions/survey/survey.js');
    const own = ['interactions', 'ready', 'offlineUnavailable'];
    for (const key of own) assert.match(source, new RegExp(`'${key}'|\\{\\{${key}\\}\\}`), key);
    for (const lang of fs.readdirSync(path.join(ROOT, 'js/locales'))) {
        const survey = JSON.parse(read(`js/locales/${lang}/survey.json`));
        const common = JSON.parse(read(`js/locales/${lang}/common.json`));
        for (const key of own) assert.ok(typeof survey[key] === 'string' && survey[key] !== '', `${lang}: ${key}`);
        for (const key of ['close', 'offline', 'thankYouMessage']) assert.ok(common[key], `${lang}: common.${key}`);
    }
});
