/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// Feature switches read from /config: an absent key keeps today's behaviour, only an explicit false turns off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import FeatureGates, {
    followersEnabled,
    followerSuggestionsEnabled,
    micButtonEnabled,
    newPostsNotificationsEnabled,
    passwordChangeEnabled,
    rememberSessionEnabled,
    pushSwitchEnabled,
    threadModerationEnabled,
    socialLinksEnabled,
    externalProfileUrl,
    isVapidKeyConfigured,
    featureGateStates,
    displayedActivityVisibility,
    applyFeatureGates,
    demographicsEnabled,
} from '../js/core/featureGates.js';
import ConfModule from '../js/core/conf.js';

/** A ConfModule.get-like reader over a plain object. */
const reader = (config) => (keyPath, defaultValue) => {
    let value = config;
    for (const key of keyPath.split('.')) {
        if (value === null || typeof value !== 'object' || !(key in value)) return defaultValue;
        value = value[key];
    }
    return value === undefined ? defaultValue : value;
};

const VAPID = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';

/** Boolean switches: [name, function, key path]. */
const SWITCHES = [
    ['followers.enabled', followersEnabled, ['followers', 'enabled']],
    ['followers.suggestions', followerSuggestionsEnabled, ['followers', 'suggestions']],
    ['audio.show_mic_button', micButtonEnabled, ['audio', 'show_mic_button']],
    ['notifications.newPosts', newPostsNotificationsEnabled, ['notifications', 'newPosts']],
    ['profile.allowPasswordChange', passwordChangeEnabled, ['profile', 'allowPasswordChange']],
    ['profile.rememberSession', rememberSessionEnabled, ['profile', 'rememberSession']],
];

const withKey = ([group, key], value) => ({ [group]: { [key]: value } });

for (const [name, gate, path] of SWITCHES) {
    test(`${name}: absent key keeps the feature`, () => {
        assert.equal(gate(reader({})), true);
        assert.equal(gate(reader({ [path[0]]: {} })), true);
    });

    test(`${name}: true keeps the feature`, () => {
        assert.equal(gate(reader(withKey(path, true))), true);
    });

    test(`${name}: false turns the feature off`, () => {
        assert.equal(gate(reader(withKey(path, false))), false);
    });

    test(`${name}: only a real false turns it off (null, 0, "false" keep it)`, () => {
        for (const value of [null, 0, 'false', '']) {
            assert.equal(gate(reader(withKey(path, value))), true, `value ${JSON.stringify(value)}`);
        }
    });
}

test('followers.suggestions is off whenever followers.enabled is off', () => {
    assert.equal(followerSuggestionsEnabled(reader({ followers: { enabled: false } })), false);
    assert.equal(followerSuggestionsEnabled(reader({ followers: { enabled: false, suggestions: true } })), false);
    assert.equal(followerSuggestionsEnabled(reader({ followers: { enabled: true, suggestions: false } })), false);
    assert.equal(followersEnabled(reader({ followers: { enabled: true, suggestions: false } })), true);
});

test('push switch: needs the service worker and a real VAPID key', () => {
    // Absent keys: no VAPID key, so the switch (which could not work) is hidden.
    assert.equal(pushSwitchEnabled(reader({})), false);
    assert.equal(pushSwitchEnabled(reader({ vapid: { publicKey: VAPID } })), true);
    assert.equal(pushSwitchEnabled(reader({ serviceWorker: { enabled: true }, vapid: { publicKey: VAPID } })), true);
    assert.equal(pushSwitchEnabled(reader({ serviceWorker: { enabled: false }, vapid: { publicKey: VAPID } })), false);
    assert.equal(pushSwitchEnabled(reader({ serviceWorker: { enabled: true }, vapid: { publicKey: null } })), false);
    assert.equal(pushSwitchEnabled(reader({ vapid: { publicKey: 'default-public-key' } })), false);
    assert.equal(pushSwitchEnabled(reader({ vapid: { publicKey: 'YOUR_VAPID_PUBLIC_KEY' } })), false);
});

test('VAPID key check matches the service worker registration rule', () => {
    assert.equal(isVapidKeyConfigured(VAPID), true);
    for (const key of [null, undefined, '', 'default-public-key', 'YOUR_VAPID_PUBLIC_KEY', 42]) {
        assert.equal(isVapidKeyConfigured(key), false, String(key));
    }
});

test('login.profileUrl: only absolute http(s) URLs', () => {
    assert.equal(externalProfileUrl(reader({})), '');
    assert.equal(externalProfileUrl(reader({ login: { profileUrl: '' } })), '');
    assert.equal(externalProfileUrl(reader({ login: { profileUrl: 'https://example.com/wp-admin/profile.php' } })),
        'https://example.com/wp-admin/profile.php');
    assert.equal(externalProfileUrl(reader({ login: { profileUrl: ' http://example.com/account ' } })),
        'http://example.com/account');
    assert.equal(externalProfileUrl(reader({ login: { profileUrl: 'javascript:alert(1)' } })), '');
    assert.equal(externalProfileUrl(reader({ login: { profileUrl: '/wp-admin/profile.php' } })), '');
    assert.equal(externalProfileUrl(reader({ login: { profileUrl: 42 } })), '');
});

test('the default reader is ConfModule: defaults keep every feature, updates apply', () => {
    assert.equal(followersEnabled(), true);
    assert.equal(micButtonEnabled(), true);
    assert.equal(passwordChangeEnabled(), true);
    ConfModule.updateConfig({ followers: { enabled: false }, audio: { show_mic_button: false } });
    try {
        assert.equal(followersEnabled(), false);
        assert.equal(followerSuggestionsEnabled(), false);
        assert.equal(micButtonEnabled(), false);
        assert.equal(passwordChangeEnabled(), true);
    } finally {
        ConfModule.updateConfig({ followers: { enabled: true }, audio: { show_mic_button: true } });
    }
});

test('local mode values turn off everything the plugin does not offer', () => {
    const local = reader({
        followers: { enabled: false, suggestions: false },
        audio: { show_mic_button: false },
        notifications: { newPosts: false },
        profile: { allowPasswordChange: false, rememberSession: false },
        serviceWorker: { enabled: false },
        vapid: { publicKey: null },
    });
    assert.deepEqual(featureGateStates(local), {
        followers: false,
        followerSuggestions: false,
        push: false,
        newPosts: false,
        rememberSession: false,
        passwordChange: false,
        micButton: false,
        demographics: false,
    });
});

test('features.demographics: off unless the cloud sets exactly true (D164)', () => {
    assert.equal(demographicsEnabled(reader({})), false, 'local mode and absent key');
    assert.equal(demographicsEnabled(reader({ features: {} })), false);
    for (const value of [false, 'true', 1, null, {}]) {
        assert.equal(demographicsEnabled(reader({ features: { demographics: value } })), false, String(value));
    }
    assert.equal(demographicsEnabled(reader({ features: { demographics: true, sse: true } })), true);
    assert.equal(featureGateStates(reader({ features: { demographics: true } })).demographics, true);
    assert.equal(FeatureGates.demographicsEnabled(reader({ features: { demographics: true } })), true);
});

test('privacy display: a stored "followers" shows as "onlyme" only while following is off', () => {
    assert.equal(displayedActivityVisibility('followers', false), 'onlyme');
    assert.equal(displayedActivityVisibility('followers', true), 'followers');
    assert.equal(displayedActivityVisibility('everyone', false), 'everyone');
    assert.equal(displayedActivityVisibility('onlyme', false), 'onlyme');
    assert.equal(displayedActivityVisibility(undefined, false), 'everyone');
    assert.equal(displayedActivityVisibility('', true), 'everyone');
});

/** Minimal element/root stand-ins for applyFeatureGates. */
const fakeElement = (feature, display = '') => ({ dataset: { qlFeature: feature }, style: { display } });
const fakeRoot = (elements) => ({ querySelectorAll: (selector) => (selector === '[data-ql-feature]' ? elements : []) });

test('applyFeatureGates hides marked elements whose gate is off and restores the others', () => {
    const follow = fakeElement('followers');
    const push = fakeElement('push');
    const posts = fakeElement('newPosts', 'none'); // hidden earlier, now back on
    const unknown = fakeElement('somethingElse');
    const hidden = applyFeatureGates(fakeRoot([follow, push, posts, unknown]), { followers: false, push: false, newPosts: true });
    assert.equal(hidden, 2);
    assert.equal(follow.style.display, 'none');
    assert.equal(push.style.display, 'none');
    assert.equal(posts.style.display, '');
    assert.equal(unknown.style.display, '');
});

test('applyFeatureGates with every feature on changes nothing (absent keys)', () => {
    const elements = ['followers', 'push', 'newPosts', 'rememberSession'].map((f) => fakeElement(f));
    const states = { ...featureGateStates(reader({ vapid: { publicKey: VAPID } })) };
    assert.equal(applyFeatureGates(fakeRoot(elements), states), 0);
    for (const el of elements) assert.equal(el.style.display, '');
});

test('applyFeatureGates ignores a missing root', () => {
    assert.equal(applyFeatureGates(null, {}), 0);
    assert.equal(FeatureGates.applyFeatureGates({}, {}), 0);
});

test('moderation.frontend: off unless the key holds exactly true', () => {
    assert.equal(threadModerationEnabled(reader({})), false);
    assert.equal(threadModerationEnabled(reader({ moderation: {} })), false);
    for (const value of [false, 'true', 1, null, {}, ['true']]) {
        assert.equal(threadModerationEnabled(reader({ moderation: { frontend: value } })), false, String(value));
    }
    assert.equal(threadModerationEnabled(reader({ moderation: { frontend: true } })), true);
    assert.equal(FeatureGates.threadModerationEnabled, threadModerationEnabled);
});

test('profile.socialLinks: off unless the key holds exactly true', () => {
    assert.equal(socialLinksEnabled(reader({})), false);
    assert.equal(socialLinksEnabled(reader({ profile: { allowPasswordChange: false } })), false);
    for (const value of [false, 'true', 1, null, {}, ['true']]) {
        assert.equal(socialLinksEnabled(reader({ profile: { socialLinks: value } })), false, String(value));
    }
    assert.equal(socialLinksEnabled(reader({ profile: { socialLinks: true } })), true);
    assert.equal(FeatureGates.socialLinksEnabled, socialLinksEnabled);
});
