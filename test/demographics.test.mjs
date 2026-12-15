/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: test/demographics.test.mjs */
// The member's optional age band and gender (features.demographics): the values match the server's, a save always
// carries the consent text version, nothing chosen means a withdrawal, answers are checked, the worker never caches
// them, the drawer section is gated and every language has its strings.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import {
    AGE_BANDS, GENDERS, DEMOGRAPHICS_CONSENT_VERSION, VALUE_LABEL_KEYS, validValue, requestFor, readAnswer, formOf,
    readForm, fillForm, setBusy, setStatus,
} from '../js/modules/profile/demographics.js';
import { ApiEndpoints } from '../js/worker/endpointsWorker.js';

test('the values are the server\'s: adult bands only, closed genders, nothing like a birth date', () => {
    assert.deepEqual(AGE_BANDS, ['18-24', '25-34', '35-44', '45-54', '55-64', '65+', 'prefer_not_to_say']);
    assert.deepEqual(GENDERS, ['woman', 'man', 'non_binary', 'another', 'prefer_not_to_say']);
    assert.equal(DEMOGRAPHICS_CONSENT_VERSION, '1');
    for (const value of ['', '17', '16-17', '1990-01-01', 'female', null, undefined, 3]) {
        assert.equal(validValue('ageBand', value), null);
        assert.equal(validValue('gender', value), null);
    }
    assert.equal(validValue('birthDate', '18-24'), null);
});

test('a save sends both fields and the consent text version; nothing chosen is a withdrawal', () => {
    assert.deepEqual(requestFor({ ageBand: '25-34', gender: 'woman' }), {
        action: 'updateDemographics', body: { ageBand: '25-34', gender: 'woman', consentTextVersion: '1' },
    });
    assert.deepEqual(requestFor({ ageBand: '65+', gender: '' }), {
        action: 'updateDemographics', body: { ageBand: '65+', gender: null, consentTextVersion: '1' },
    });
    assert.deepEqual(requestFor({ gender: 'prefer_not_to_say' }), {
        action: 'updateDemographics', body: { ageBand: null, gender: 'prefer_not_to_say', consentTextVersion: '1' },
    });
    assert.deepEqual(requestFor({}), { action: 'withdrawDemographics', body: null });
    assert.deepEqual(requestFor({ ageBand: 'nonsense', gender: '' }), { action: 'withdrawDemographics', body: null });
});

test('answers are checked: only listed values are kept', () => {
    assert.equal(readAnswer(null), null);
    assert.equal(readAnswer({ status: 'error', code: 'invalid_request' }), null);
    assert.deepEqual(readAnswer({ status: 'ok', demographics: null, enabled: true }),
        { ageBand: null, gender: null, enabled: true });
    assert.deepEqual(readAnswer({ status: 'ok', demographics: { ageBand: '35-44', gender: '<img>', consentedAt: 'x' },
        enabled: false }), { ageBand: '35-44', gender: null, enabled: false });
});

/** A minimal element: attributes, `value`, `hidden`, `disabled`, `textContent`; `innerHTML` is refused. */
const element = (attributes = {}) => {
    const el = {
        attributes: { ...attributes }, value: '', hidden: false, disabled: false, textContent: '',
        setAttribute(name, value) { this.attributes[name] = String(value); },
        removeAttribute(name) { delete this.attributes[name]; },
        getAttribute(name) { return this.attributes[name] ?? null; },
    };
    Object.defineProperty(el, 'innerHTML', { set() { throw new Error('innerHTML is not used'); } });
    return el;
};

const fakeDrawer = () => {
    const parts = {
        'select[data-demographics-field="ageBand"]': element(),
        'select[data-demographics-field="gender"]': element(),
        '[data-demographics-action="save"]': element(),
        '[data-demographics-action="withdraw"]': element(),
        '[data-demographics-status]': element(),
    };
    const section = element({ 'data-ql-demographics': '' });
    section.querySelector = (selector) => parts[selector] || null;
    return { root: { querySelector: (selector) => (selector === '[data-ql-demographics]' ? section : null) }, parts, section };
};

test('the form: filled from the answer, read back, withdrawal offered only when something is shared', () => {
    const { root, parts, section } = fakeDrawer();
    assert.ok(formOf(root));
    assert.equal(formOf({ querySelector: () => null }), null);

    fillForm(root, { ageBand: '45-54', gender: null }, 'Saved.');
    assert.equal(parts['select[data-demographics-field="ageBand"]'].value, '45-54');
    assert.equal(parts['select[data-demographics-field="gender"]'].value, '');
    assert.equal(parts['[data-demographics-action="withdraw"]'].hidden, false);
    assert.equal(parts['[data-demographics-status]'].textContent, 'Saved.');
    assert.deepEqual(readForm(root), { ageBand: '45-54', gender: null });

    fillForm(root, null);
    assert.equal(parts['[data-demographics-action="withdraw"]'].hidden, true);
    assert.deepEqual(readForm(root), { ageBand: null, gender: null });

    setBusy(root, true);
    assert.equal(section.getAttribute('aria-busy'), 'true');
    assert.equal(parts['[data-demographics-action="save"]'].disabled, true);
    setBusy(root, false);
    assert.equal(section.getAttribute('aria-busy'), null);
    assert.equal(parts['[data-demographics-action="save"]'].disabled, false);
    setStatus(root, 'Could not save.');
    assert.equal(parts['[data-demographics-status]'].textContent, 'Could not save.');
});

test('the worker: GET, PATCH and DELETE /profile/demographics, never cached, errors to demographicsFailed', () => {
    const calls = [];
    const ctx = { apiUrl: 'https://api.example', fetch: (...args) => calls.push(args) };
    ApiEndpoints.getDemographics(ctx, {});
    ApiEndpoints.updateDemographics(ctx, { ageBand: '18-24', gender: null, consentTextVersion: '1' });
    ApiEndpoints.withdrawDemographics(ctx, {});
    assert.deepEqual(calls.map(([name, url, options, success, , payload]) =>
        [name, url, options.method, options.body, success, payload.errorAction]), [
        ['getDemographics', 'https://api.example/profile/demographics', 'GET', undefined, 'demographicsReceived', 'demographicsFailed'],
        ['updateDemographics', 'https://api.example/profile/demographics', 'PATCH',
            { ageBand: '18-24', gender: null, consentTextVersion: '1' }, 'demographicsReceived', 'demographicsFailed'],
        ['withdrawDemographics', 'https://api.example/profile/demographics', 'DELETE', undefined, 'demographicsReceived', 'demographicsFailed'],
    ]);
    const worker = readFileSync(new URL('../js/worker/queloraWorker.js', import.meta.url), 'utf8');
    const cacheConfig = worker.slice(worker.indexOf('CACHE_CONFIG: {'), worker.indexOf('}', worker.indexOf('CACHE_CONFIG: {')));
    assert.doesNotMatch(cacheConfig, /Demographics/, 'no cache entry for these actions');
});

test('the drawer: the section is gated by features.demographics and starts at "Not shared"', () => {
    const drawers = readFileSync(new URL('../js/ui/drawers.js', import.meta.url), 'utf8');
    assert.match(drawers, /_HTML\.accordion\('demographicsSettings', _HTML\.demographicsForm\(\), 'demographics'\)/);
    assert.match(drawers, /<option value="" class="t">\{\{demographicsNotShared\}\}<\/option>/);
    const gates = readFileSync(new URL('../js/core/featureGates.js', import.meta.url), 'utf8');
    assert.match(gates, /read\('features\.demographics', false\) === true/);
});

test('every language has the strings, and the consent text says 18+, optional and removable', () => {
    const keys = ['demographicsSettings', 'demographicsConsent', 'demographicsAgeBand', 'demographicsGender',
        'demographicsNotShared', 'demographicsSave', 'demographicsRemove', 'demographicsSaved', 'demographicsRemoved',
        'demographicsError', ...Object.values(VALUE_LABEL_KEYS)];
    const languages = readdirSync(new URL('../js/locales/', import.meta.url));
    assert.equal(languages.length, 12);
    for (const lang of languages) {
        const profile = JSON.parse(readFileSync(new URL(`../js/locales/${lang}/profile.json`, import.meta.url), 'utf8'));
        for (const key of keys) assert.equal(typeof profile[key], 'string', `${lang} ${key}`);
        assert.match(profile.demographicsConsent, /18/, lang);
    }
});
