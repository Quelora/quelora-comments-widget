/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// Freshness of the own-profile session cache (js/modules/profile/profile.helpers.js). The cache is encrypted with the
// host's token, which lasts across page loads, so without an age the cached profile would be served for the whole
// session. A non-forced read serves the cache at once and, once it is older than `profile.cacheMaxAgeSeconds`
// (default 5 minutes; 0 = once per page load), reads it again in the background.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    PROFILE_CACHE_MAX_AGE_DEFAULT_SECONDS,
    PROFILE_CACHE_MAX_AGE_LIMIT_SECONDS,
    profileCacheMaxAgeMs,
    profileCacheEntry,
    readProfileCacheEntry,
    isProfileCacheStale,
} from '../js/modules/profile/profile.helpers.js';

const MINUTE = 60 * 1000;
const DEFAULT_MS = 5 * MINUTE;

test('the max age defaults to 5 minutes when /config does not set it', () => {
    assert.equal(PROFILE_CACHE_MAX_AGE_DEFAULT_SECONDS, 300);
    for (const value of [undefined, null, '']) assert.equal(profileCacheMaxAgeMs(value), DEFAULT_MS, String(value));
});

test('a whole number of seconds from /config is used, 0 included', () => {
    assert.equal(profileCacheMaxAgeMs(0), 0);
    assert.equal(profileCacheMaxAgeMs(60), 60000);
    assert.equal(profileCacheMaxAgeMs('120'), 120000);
    assert.equal(profileCacheMaxAgeMs(PROFILE_CACHE_MAX_AGE_LIMIT_SECONDS), PROFILE_CACHE_MAX_AGE_LIMIT_SECONDS * 1000);
});

test('a value that is not a whole number of seconds in range falls back to the default', () => {
    for (const value of [-1, 1.5, '1.5', '-1', ' ', 'abc', NaN, Infinity, true, false, {}, [], [60], PROFILE_CACHE_MAX_AGE_LIMIT_SECONDS + 1]) {
        assert.equal(profileCacheMaxAgeMs(value), DEFAULT_MS, String(value));
    }
});

test('the cache entry carries the profile and when it was read', () => {
    const profile = { author: 'a1', name: 'Ann' };
    assert.deepEqual(profileCacheEntry(profile, 1234), { fetchedAt: 1234, profile });
    assert.deepEqual(profileCacheEntry(profile, undefined), { fetchedAt: 0, profile }, 'unknown time');
    assert.deepEqual(profileCacheEntry(profile, -5), { fetchedAt: 0, profile });
    const stored = JSON.parse(JSON.stringify(profileCacheEntry(profile, 99)));
    assert.deepEqual(readProfileCacheEntry(stored), { fetchedAt: 99, profile });
});

test('a cache written before entries had a time is served as a profile of unknown age', () => {
    const legacy = { author: 'a1', name: 'Ann', followRequests: [] };
    assert.deepEqual(readProfileCacheEntry(legacy), { fetchedAt: 0, profile: legacy });
});

test('a cache that holds no profile is not an entry', () => {
    for (const stored of [null, undefined, 'x', 42, [], [{ author: 'a' }]]) {
        assert.equal(readProfileCacheEntry(stored), null, JSON.stringify(stored));
    }
});

test('with the default age, a profile younger than 5 minutes is fresh and an older one is stale', () => {
    const pageLoadedAt = 1_000_000;
    const now = pageLoadedAt + 10 * MINUTE;
    const base = { now, maxAgeMs: DEFAULT_MS, pageLoadedAt };
    assert.equal(isProfileCacheStale({ ...base, fetchedAt: now - 4 * MINUTE }), false);
    assert.equal(isProfileCacheStale({ ...base, fetchedAt: now - 5 * MINUTE }), true);
    assert.equal(isProfileCacheStale({ ...base, fetchedAt: now - 60 * MINUTE }), true, 'read on an earlier page');
    assert.equal(isProfileCacheStale({ ...base, fetchedAt: 0 }), true, 'unknown age');
});

test('one background read per max age: a recent attempt holds the next one, even when it failed', () => {
    const now = 50 * MINUTE;
    const base = { now, fetchedAt: now - 30 * MINUTE, maxAgeMs: DEFAULT_MS, pageLoadedAt: 0 };
    assert.equal(isProfileCacheStale({ ...base, attemptedAt: now - MINUTE }), false);
    assert.equal(isProfileCacheStale({ ...base, attemptedAt: now - 6 * MINUTE }), true);
});

test('a max age of 0 reads the cached profile again once per page load', () => {
    const pageLoadedAt = 10 * MINUTE;
    const base = { maxAgeMs: 0, pageLoadedAt };
    assert.equal(isProfileCacheStale({ ...base, now: pageLoadedAt + 100, fetchedAt: pageLoadedAt - MINUTE }), true,
        'read on an earlier page');
    assert.equal(isProfileCacheStale({ ...base, now: pageLoadedAt + 30 * MINUTE, fetchedAt: pageLoadedAt + 200 }), false,
        'already read on this page');
    assert.equal(isProfileCacheStale({
        ...base, now: pageLoadedAt + 30 * MINUTE, fetchedAt: pageLoadedAt - MINUTE, attemptedAt: pageLoadedAt + 100,
    }), false, 'already tried on this page');
});

// The module wiring cannot load under Node (DOM, worker, crypto): these checks pin the contract in the source.
const profileSource = fs.readFileSync(new URL('../js/modules/profile/profile.js', import.meta.url), 'utf8');

test('a non-forced read serves the cached profile and starts the background check before returning', () => {
    const body = profileSource.slice(profileSource.indexOf('getOwnProfile: async'), profileSource.indexOf('saveFetchedOwnProfile: async'));
    assert.match(body, /if \(STATE\.userProfile\) \{\s*_revalidateIfStale\(\);\s*return STATE\.userProfile;/);
    assert.match(profileSource, /ConfModule\.get\('profile\.cacheMaxAgeSeconds', null\)/);
});

test('the background read is shared through STATE.fetchLock and announces a changed profile', () => {
    const revalidate = profileSource.slice(profileSource.indexOf('const _revalidateIfStale'), profileSource.indexOf('// PUBLIC API'));
    assert.match(revalidate, /if \(STATE\.fetchLock\) return;/);
    assert.match(revalidate, /_fetchOwnProfile\(\)/);
    assert.match(revalidate, /eventBus\.emit\(CONSTANTS\.EVENTS\.UPDATED, fresh\)/);
    const fetchOwn = profileSource.slice(profileSource.indexOf('const _fetchOwnProfile'), profileSource.indexOf('const _revalidateIfStale'));
    assert.match(fetchOwn, /if \(STATE\.fetchLock\) return STATE\.fetchLock;/);
    assert.match(fetchOwn, /STATE\.fetchedAt >= requestedAt/, 'waits for an answer newer than the request');
});

test('the own-profile answer is saved with its time by both worker handlers', () => {
    for (const file of ['../js/quelora.js', '../js/core/quelora-app.js']) {
        const source = fs.readFileSync(new URL(file, import.meta.url), 'utf8');
        assert.match(source, /returnMyProfile: \(payload\) => \{\s*ProfileModule\.saveFetchedOwnProfile\(payload\.profile\);/, file);
    }
    assert.match(profileSource, /saveSessionProfile\(profile, fetchedAt\);/);
});

test('the one-off fresh reads stay: follow requests (#43) and the frame after an equip (#45)', () => {
    assert.match(profileSource, /const own = \(await ProfileModule\.getOwnProfile\(true\)\) \|\| \(await ProfileModule\.getOwnProfile\(\)\);/);
    assert.match(profileSource, /eventBus\.on\(CONSTANTS\.EVENTS\.REFRESH, async \(\) => \{\s*await ProfileModule\.getOwnProfile\(true\);/);
    const gamification = fs.readFileSync(new URL('../js/extensions/gamification/gamification.js', import.meta.url), 'utf8');
    assert.match(gamification, /if \(request !== 'buy'\) eventBus\.emit\('USER_PROFILE_REFRESH'\);/);
});
