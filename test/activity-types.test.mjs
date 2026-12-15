/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// Activity list labels: every type the server emits has a label in every locale the widget ships.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
    ACTIVITY_LABEL_KEYS,
    FALLBACK_LABEL_KEY,
    activityLabelKey,
    activityIcon,
    isProfileActivity,
} from '../js/modules/notifications/activityTypes.js';

const LOCALES_DIR = new URL('../js/locales/', import.meta.url).pathname;
const LOCALES = readdirSync(LOCALES_DIR).filter(name => !name.startsWith('.')).sort();
const strings = (lang) => JSON.parse(readFileSync(join(LOCALES_DIR, lang, 'notifications.json'), 'utf8'));

/** The follow activity types the plugin emits (followers, D89). */
const FOLLOW_TYPES = ['follower', 'follower-request', 'follow-approval'];

const assertLabelled = (types) => {
    for (const lang of LOCALES) {
        const bundle = strings(lang);
        for (const type of types) {
            const key = activityLabelKey(type);
            assert.notEqual(key, FALLBACK_LABEL_KEY, `${type} has its own label`);
            const text = bundle[key];
            assert.equal(typeof text, 'string', `${lang}: "${key}" (${type}) is missing`);
            assert.ok(text.trim().length > 0, `${lang}: "${key}" is empty`);
            assert.ok(!/{{|}}|undefined/.test(text), `${lang}: "${key}" is not a finished string`);
        }
    }
};

test('the widget ships the twelve locales', () => {
    assert.deepEqual(LOCALES, ['ar', 'de', 'en', 'es', 'fr', 'he', 'hi', 'it', 'ja', 'pt', 'ru', 'zh']);
});

test('follower, follower-request and follow-approval have a label in every locale', () => {
    assertLabelled(FOLLOW_TYPES);
});

test('likes, comments, replies, shares and mentions have a label in every locale', () => {
    assertLabelled(['like', 'comment', 'reply', 'share', 'mention']);
});

test('the follow labels are about the reader', () => {
    assert.equal(strings('en')[activityLabelKey('follower')], 'started following you');
    assert.equal(strings('en')[activityLabelKey('follower-request')], 'requested to follow you');
    assert.equal(strings('es')[activityLabelKey('follower-request')], 'solicitó seguirte');
    assert.equal(activityLabelKey('follow-approval'), activityLabelKey('follow_approved'));
});

test('follow activities open the actor profile and have a follow icon', () => {
    for (const type of FOLLOW_TYPES) {
        assert.equal(isProfileActivity(type), true, type);
        assert.notEqual(activityIcon(type), 'notifications', type);
    }
    assert.equal(isProfileActivity('like'), false);
});

test('a like on a comment reads differently from a like on the post', () => {
    assert.equal(activityLabelKey('like', { references: { commentId: 'c1' } }), 'likedYourComment');
    assert.equal(activityLabelKey('like', { entity: { type: 'comment' } }), 'likedYourComment');
    assert.equal(activityLabelKey('like', {}), 'likedPost');
});

test('unknown types fall back to "performed an action", which every locale has', () => {
    assert.equal(activityLabelKey('something-new'), FALLBACK_LABEL_KEY);
    assert.equal(activityLabelKey('constructor'), FALLBACK_LABEL_KEY);
    for (const lang of LOCALES) assert.ok(strings(lang)[FALLBACK_LABEL_KEY], lang);
    assert.ok(Object.isFrozen(ACTIVITY_LABEL_KEYS));
});

test('the GIF button has a name in every locale', () => {
    for (const lang of LOCALES) {
        const common = JSON.parse(readFileSync(join(LOCALES_DIR, lang, 'common.json'), 'utf8'));
        assert.ok(typeof common.insertGif === 'string' && common.insertGif.includes('GIF'), lang);
    }
});
