/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/modules/notifications/pushKey.js */
/**
 * @module Modules/Notifications/PushKey
 * @description Whether a browser push subscription was made with the VAPID public key the site sends now.
 *
 * A push service accepts messages for a subscription only when they are signed with the private half of the key the
 * subscription was made with (RFC 8292). After the site rotates its keys, the subscription the browser keeps is
 * useless: the widget drops it and subscribes again with the new key. Without DOM access, so the unit tests read it.
 */

/**
 * The bytes of a base64url (or base64) string, or null when it is not one.
 *
 * @param {string} text
 * @returns {Uint8Array|null}
 */
export function base64UrlBytes(text) {
    if (typeof text !== 'string' || text === '') return null;
    const standard = text.replace(/-/g, '+').replace(/_/g, '/');
    const padded = standard + '='.repeat((4 - (standard.length % 4)) % 4);
    try {
        const binary = globalThis.atob(padded);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        return bytes;
    } catch (_) {
        return null;
    }
}

/**
 * Whether the subscription was made with `publicKey`. A browser that does not tell which key a subscription uses
 * (`options.applicationServerKey` missing) is taken at its word: the subscription is kept, as before.
 *
 * @param {{options?: {applicationServerKey?: ArrayBuffer|null}}|null} subscription The browser's subscription.
 * @param {string} publicKey The site's VAPID public key (base64url).
 * @returns {boolean}
 */
export function subscriptionUsesKey(subscription, publicKey) {
    const current = subscription?.options?.applicationServerKey;
    if (!current) return true;
    const expected = base64UrlBytes(publicKey);
    if (!expected) return true;
    const actual = new Uint8Array(current);
    if (actual.length !== expected.length) return false;
    for (let i = 0; i < actual.length; i++) {
        if (actual[i] !== expected[i]) return false;
    }
    return true;
}

/**
 * Whether the widget hands the browser's subscription to the site at session start, for a member who allowed
 * notifications and has push on:
 *
 * - no subscription, or one made with another key (the site rotated or imported other keys): always; the browser
 *   subscribes with the current key and the site stores it (W27, W30);
 * - a subscription made with the current key: once per browser session. The site may not hold it any more although
 *   the browser does: the site moved to a new server or database and imported its own keys (decision D153), or the
 *   row was lost. Sending it again stores it again, and costs one request per session when the site already has it
 *   (the site keeps one row per endpoint).
 *
 * @param {{options?: {applicationServerKey?: ArrayBuffer|null}}|null} subscription The browser's subscription.
 * @param {string} publicKey The site's VAPID public key (base64url).
 * @param {boolean} sentThisSession Whether this member's subscription was already sent in this browser session.
 * @returns {boolean}
 */
export function shouldSendSubscription(subscription, publicKey, sentThisSession) {
    if (!subscription || !subscriptionUsesKey(subscription, publicKey)) return true;
    return !sentThisSession;
}
