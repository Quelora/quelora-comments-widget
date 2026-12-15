/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/core/featureGates.js */
/**
 * @module Core/FeatureGates
 * @description Feature switches read from the configuration (`/config`, the inline host config or both).
 *
 * Every switch keeps today's behaviour when its key is absent: only an explicit `false` turns a feature off, so a
 * server that does not know a key (the cloud API) sees no change. The keys are documented in the README
 * ("Feature switches").
 *
 * | Key                            | Default | Off hides                                                          |
 * |--------------------------------|---------|--------------------------------------------------------------------|
 * | `followers.enabled`            | `true`  | follow buttons, Followers/Following tabs, pending requests, follower settings |
 * | `followers.suggestions`        | `true`  | "who to follow" suggestions and "not interested" (search stays)    |
 * | `audio.show_mic_button`        | `true`  | the microphone button of the comment box                           |
 * | `notifications.newPosts`       | `true`  | the "Notify new posts" setting                                     |
 * | `profile.allowPasswordChange`  | `true`  | the "Change Password" section (replaced by `login.profileUrl`)     |
 * | `profile.rememberSession`      | `true`  | the "Remember my session" setting                                  |
 * | `serviceWorker.enabled`, `vapid.publicKey` | — | the push switch, unless the service worker is on and a VAPID key is set |
 *
 * Three switches work the other way round, off unless the key holds exactly `true`, because they add controls a
 * backend must serve: `moderation.frontend` (moderation from the thread, `comments/moderation.js`),
 * `profile.socialLinks` (members' social accounts in the profile, `profile/socialLinks.js`) and
 * `features.demographics` (the optional age band and gender for anonymous survey statistics, which the cloud turns
 * on for sites with surveys, `profile/demographics.js`).
 *
 * The functions take an optional reader `(keyPath, defaultValue) => value` so they can be tested without the global
 * configuration; by default they read {@link ConfModule.get}.
 *
 * Elements built before the configuration is known (the static drawers in `ui/drawers.js`) carry
 * `data-ql-feature="<gate>"`; {@link applyFeatureGates} hides or shows them once the configuration is applied.
 *
 * @version 1.0.0
 */
import ConfModule from './conf.js';

/** @typedef {(keyPath: string, defaultValue?: unknown) => unknown} ConfigReader */

/** @type {ConfigReader} */
const _defaultReader = (keyPath, defaultValue) => ConfModule.get(keyPath, defaultValue);

/**
 * VAPID keys that are placeholders, not real keys.
 * @type {Set<string>}
 */
const VAPID_PLACEHOLDERS = new Set(['default-public-key', 'YOUR_VAPID_PUBLIC_KEY', '']);

/**
 * `true` unless the key holds exactly `false`.
 *
 * @param {ConfigReader} read
 * @param {string} keyPath
 * @returns {boolean}
 */
const _on = (read, keyPath) => read(keyPath, true) !== false;

/**
 * Whether a VAPID public key is a real key (not empty, not a placeholder).
 *
 * @param {unknown} key
 * @returns {boolean}
 */
export const isVapidKeyConfigured = (key) => typeof key === 'string' && !VAPID_PLACEHOLDERS.has(key);

/** @param {ConfigReader} [read] @returns {boolean} Members can follow each other (`followers.enabled`). */
export const followersEnabled = (read = _defaultReader) => _on(read, 'followers.enabled');

/**
 * "Who to follow" suggestions (`followers.suggestions`). Off whenever following itself is off.
 * @param {ConfigReader} [read]
 * @returns {boolean}
 */
export const followerSuggestionsEnabled = (read = _defaultReader) =>
    followersEnabled(read) && _on(read, 'followers.suggestions');

/** @param {ConfigReader} [read] @returns {boolean} The comment box shows the microphone (`audio.show_mic_button`). */
export const micButtonEnabled = (read = _defaultReader) => _on(read, 'audio.show_mic_button');

/** @param {ConfigReader} [read] @returns {boolean} The "Notify new posts" setting is shown (`notifications.newPosts`). */
export const newPostsNotificationsEnabled = (read = _defaultReader) => _on(read, 'notifications.newPosts');

/** @param {ConfigReader} [read] @returns {boolean} The profile form offers a password change (`profile.allowPasswordChange`). */
export const passwordChangeEnabled = (read = _defaultReader) => _on(read, 'profile.allowPasswordChange');

/** @param {ConfigReader} [read] @returns {boolean} The "Remember my session" setting is shown (`profile.rememberSession`). */
export const rememberSessionEnabled = (read = _defaultReader) => _on(read, 'profile.rememberSession');

/**
 * Moderation from the thread (`moderation.frontend`): only an explicit `true` turns it on, so a backend that does not
 * know the key keeps the thread and its menu unchanged. Who may moderate comes from the server's answers, never from
 * here (`comments/moderation.js`).
 *
 * @param {ConfigReader} [read]
 * @returns {boolean}
 */
export const threadModerationEnabled = (read = _defaultReader) => read('moderation.frontend', false) === true;

/**
 * Members' social accounts (`profile.socialLinks`): only an explicit `true` turns them on, so a backend that does not
 * know the key keeps the profile, its form and the report dialog unchanged. What a profile shows comes from the
 * profile reads (`socialLinks`, `socialLinksEdit`), never from here.
 *
 * @param {ConfigReader} [read]
 * @returns {boolean}
 */
export const socialLinksEnabled = (read = _defaultReader) => read('profile.socialLinks', false) === true;

/**
 * The optional age band and gender for anonymous survey statistics (`features.demographics`): only an explicit `true`
 * turns the settings section on. The cloud sets it for a site whose plan includes surveys; the WordPress plugin's
 * local mode never does (it has no surveys).
 *
 * @param {ConfigReader} [read]
 * @returns {boolean}
 */
export const demographicsEnabled = (read = _defaultReader) => read('features.demographics', false) === true;

/**
 * The push switch is useful only with a service worker and a real VAPID key: hidden when `serviceWorker.enabled`
 * is `false` or no VAPID key is configured.
 *
 * @param {ConfigReader} [read]
 * @returns {boolean}
 */
export const pushSwitchEnabled = (read = _defaultReader) =>
    _on(read, 'serviceWorker.enabled') && isVapidKeyConfigured(read('vapid.publicKey', ''));

/**
 * The host's account page (`login.profileUrl`), where members change their password when the widget does not offer
 * it. Only absolute http(s) URLs are accepted.
 *
 * @param {ConfigReader} [read]
 * @returns {string} The URL, or `''`.
 */
export const externalProfileUrl = (read = _defaultReader) => {
    const value = read('login.profileUrl', '');
    if (typeof value !== 'string' || value.trim() === '') return '';
    try {
        const url = new URL(value.trim());
        return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : '';
    } catch {
        return '';
    }
};

/**
 * The state of every gate used by `data-ql-feature` markers.
 *
 * @param {ConfigReader} [read]
 * @returns {{followers: boolean, followerSuggestions: boolean, push: boolean, newPosts: boolean, rememberSession: boolean, passwordChange: boolean, micButton: boolean, demographics: boolean}}
 */
export const featureGateStates = (read = _defaultReader) => ({
    followers: followersEnabled(read),
    followerSuggestions: followerSuggestionsEnabled(read),
    push: pushSwitchEnabled(read),
    newPosts: newPostsNotificationsEnabled(read),
    rememberSession: rememberSessionEnabled(read),
    passwordChange: passwordChangeEnabled(read),
    micButton: micButtonEnabled(read),
    demographics: demographicsEnabled(read),
});

/**
 * The "Show activity" choice to display. A stored `followers` value is shown as `onlyme` while following is off,
 * which is how the server enforces it then; the stored value itself is not rewritten.
 *
 * @param {unknown} stored - `settings.privacy.showActivity`.
 * @param {boolean} followersOn - {@link followersEnabled}.
 * @returns {string}
 */
export const displayedActivityVisibility = (stored, followersOn) => {
    const value = typeof stored === 'string' && stored !== '' ? stored : 'everyone';
    return value === 'followers' && !followersOn ? 'onlyme' : value;
};

/**
 * Hides (`display: none`) every element under `root` marked `data-ql-feature="<gate>"` whose gate is off, and
 * restores the others. Unknown gate names are left alone.
 *
 * @param {ParentNode} root
 * @param {Record<string, boolean>} states - {@link featureGateStates}.
 * @returns {number} How many elements are hidden.
 */
export const applyFeatureGates = (root, states) => {
    if (!root || typeof root.querySelectorAll !== 'function') return 0;
    let hidden = 0;
    root.querySelectorAll('[data-ql-feature]').forEach((el) => {
        const gate = el.dataset?.qlFeature;
        if (!gate || !Object.prototype.hasOwnProperty.call(states, gate)) return;
        if (states[gate]) {
            if (el.style.display === 'none') el.style.display = '';
        } else {
            el.style.display = 'none';
            hidden += 1;
        }
    });
    return hidden;
};

const FeatureGates = {
    isVapidKeyConfigured,
    followersEnabled,
    followerSuggestionsEnabled,
    micButtonEnabled,
    newPostsNotificationsEnabled,
    passwordChangeEnabled,
    rememberSessionEnabled,
    pushSwitchEnabled,
    threadModerationEnabled,
    socialLinksEnabled,
    demographicsEnabled,
    externalProfileUrl,
    featureGateStates,
    displayedActivityVisibility,
    applyFeatureGates,
};

export default FeatureGates;
