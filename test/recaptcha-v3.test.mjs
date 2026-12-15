/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// recaptcha_v3: classic reCAPTCHA v3 loads api.js and asks grecaptcha.execute after ready(); Enterprise is unchanged.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// The widget's logger writes rich console output, which the test runner's child protocol cannot carry: silence it.
for (const level of ['log', 'info', 'debug', 'warn', 'error', 'group', 'groupCollapsed', 'groupEnd', 'table', 'dir']) {
    console[level] = () => {};
}

// Minimal browser globals: the provider appends a script and a container, and reads window.grecaptcha.
const appended = [];
const element = () => ({
    style: {}, classList: { add() {}, remove() {} }, appendChild() {}, addEventListener() {}, setAttribute() {},
    querySelector: () => null, remove() {}, parentNode: null,
});
globalThis.window = globalThis;
globalThis.document = {
    createElement: (tag) => {
        const el = element();
        el.tagName = tag;
        return el;
    },
    getElementById: () => null,
    querySelectorAll: () => [],
    head: { appendChild: (el) => { appended.push(el); setTimeout(() => el.onload && el.onload(), 0); } },
    body: { appendChild() {} },
};
if (typeof globalThis.navigator === 'undefined') {
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
}
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

const { default: CaptchaModule } = await import('../js/services/captcha.js');

beforeEach(() => {
    appended.length = 0;
    delete globalThis.grecaptcha;
    CaptchaModule._serviceInstance = null;
});

test('recaptcha_v3 loads the classic api.js with the site key and executes the configured action', async () => {
    const calls = [];
    const ready = await CaptchaModule.initialize('recaptcha_v3', 'site key/1', { action: 'comment' });
    // The script was requested before the library exists; simulate api.js defining grecaptcha.
    assert.equal(ready, false);
    assert.equal(appended[0].src, 'https://www.google.com/recaptcha/api.js?render=site%20key%2F1');

    globalThis.grecaptcha = {
        ready: (cb) => cb(),
        execute: async (key, options) => { calls.push([key, options]); return 'token-123'; },
    };
    CaptchaModule._serviceInstance = null;
    assert.equal(await CaptchaModule.initialize('recaptcha_v3', 'site key/1', { action: 'comment' }), true);
    assert.equal(await CaptchaModule.getToken(), 'token-123');
    assert.deepEqual(calls, [['site key/1', { action: 'comment' }]]);
    assert.equal(appended.length, 1, 'no second script once grecaptcha exists');
});

test('recaptcha_v3 defaults the action to submit and needs no widget render', async () => {
    let rendered = false;
    globalThis.grecaptcha = {
        ready: (cb) => cb(),
        render: () => { rendered = true; },
        execute: async (_key, options) => `t-${options.action}`,
    };
    assert.equal(await CaptchaModule.initialize('recaptcha_v3', 'k'), true);
    assert.equal(await CaptchaModule.getToken(), 't-submit');
    assert.equal(rendered, false);
});

test('recaptcha stays reCAPTCHA Enterprise', async () => {
    await CaptchaModule.initialize('recaptcha', 'k', { size: 'invisible' });
    assert.equal(appended[0].src, 'https://www.google.com/recaptcha/enterprise.js?render=k');
});
