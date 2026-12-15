/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// A push subscription made with another VAPID key than the site's current one is replaced (key rotation), and one
// made with the current key is sent to the site again once per browser session (the site imported its keys, D153).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base64UrlBytes, shouldSendSubscription, subscriptionUsesKey } from '../js/modules/notifications/pushKey.js';

const KEY = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';
const OTHER = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';

/** A subscription as the browser gives it, made with `key`. */
const subscription = (key) => ({ options: { applicationServerKey: base64UrlBytes(key).buffer } });

test('base64UrlBytes reads both alphabets, with or without padding', () => {
    assert.equal(base64UrlBytes(KEY).length, 65);
    assert.equal(base64UrlBytes(KEY)[0], 4);
    const standard = KEY.replace(/-/g, '+').replace(/_/g, '/') + '=';
    assert.deepEqual(base64UrlBytes(standard), base64UrlBytes(KEY));
    assert.equal(base64UrlBytes(''), null);
    assert.equal(base64UrlBytes('%%%'), null);
    assert.equal(base64UrlBytes(null), null);
});

test('a subscription made with the current key is kept', () => {
    assert.equal(subscriptionUsesKey(subscription(KEY), KEY), true);
});

test('a subscription made with another key is not', () => {
    assert.equal(subscriptionUsesKey(subscription(OTHER), KEY), false);
    const shorter = { options: { applicationServerKey: new Uint8Array(64).buffer } };
    assert.equal(subscriptionUsesKey(shorter, KEY), false);
});

test('without the key of the subscription, or with an unreadable site key, the subscription is kept', () => {
    assert.equal(subscriptionUsesKey({}, KEY), true);
    assert.equal(subscriptionUsesKey({ options: { applicationServerKey: null } }, KEY), true);
    assert.equal(subscriptionUsesKey(null, KEY), true);
    assert.equal(subscriptionUsesKey(subscription(KEY), '%%%'), true);
});

test('without a subscription, or with one made with another key, the browser subscribes and sends it', () => {
    for (const sent of [false, true]) {
        assert.equal(shouldSendSubscription(null, KEY, sent), true);
        assert.equal(shouldSendSubscription(subscription(OTHER), KEY, sent), true);
    }
});

test('a subscription made with the current key is sent again once per session', () => {
    // A site that moved to a new database and imported its own keys holds no subscription; the browser still does.
    assert.equal(shouldSendSubscription(subscription(KEY), KEY, false), true);
    assert.equal(shouldSendSubscription(subscription(KEY), KEY, true), false);
    // A browser that does not tell the subscription's key: the subscription is kept and sent once too.
    assert.equal(shouldSendSubscription({}, KEY, false), true);
    assert.equal(shouldSendSubscription({}, KEY, true), false);
});
