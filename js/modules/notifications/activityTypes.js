/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/modules/notifications/activityTypes.js */
/**
 * @module Modules/Notifications/ActivityTypes
 * @description Label keys (notifications namespace), icons and link kind of each activity type in the activity
 * list. The label follows the actor's name ("Ana <label>"). No imports, so it runs under Node tests.
 * @version 1.0.0
 */

/** Label key of each activity type. Unknown types read {@link FALLBACK_LABEL_KEY}. */
export const ACTIVITY_LABEL_KEYS = Object.freeze({
    follow: 'startedFollowing',
    // The follow rows of the activity feed are about the reader: a new follower, a request to follow them,
    // and the approval of the reader's own request (actor: the member who approved it).
    follower: 'startedFollowingYou',
    'follower-request': 'requestedToFollowYou',
    'follow-approval': 'acceptedFollowRequest',
    follow_approved: 'acceptedFollowRequest',
    like: 'likedPost',
    comment: 'commentedOnPost',
    reply: 'repliedToYourComment',
    share: 'sharedPost',
    mention: 'mentionedYou',
    system: 'systemNotification'
});

/** Label of a type without its own. */
export const FALLBACK_LABEL_KEY = 'performedAnAction';

/** Types whose item opens the actor's profile instead of a comment. */
export const PROFILE_ACTIVITY_TYPES = Object.freeze(['follow', 'follower', 'follower-request', 'follow-approval', 'follow_approved']);

const ACTIVITY_ICONS = Object.freeze({
    like: 'favorite',
    comment: 'chat_bubble_outline',
    reply: 'chat_bubble_outline',
    share: 'share',
    follow: 'person_add',
    follower: 'person_add',
    'follower-request': 'person_add',
    'follow-approval': 'check_circle',
    follow_approved: 'check_circle',
    system_reward: 'star',
    gamification_summary: 'emoji_events',
    mention: 'alternate_email'
});

/**
 * Label key of an activity: a like on a comment or reply reads differently from a like on the post.
 *
 * @param {string} type
 * @param {{entity?: {type?: string}, references?: {commentId?: string, replyId?: string}}} [activity]
 * @returns {string}
 */
export const activityLabelKey = (type, activity = {}) => {
    if (type === 'like' && (activity?.entity?.type === 'comment' || activity?.references?.commentId || activity?.references?.replyId)) {
        return 'likedYourComment';
    }
    return Object.prototype.hasOwnProperty.call(ACTIVITY_LABEL_KEYS, type) ? ACTIVITY_LABEL_KEYS[type] : FALLBACK_LABEL_KEY;
};

/**
 * Icon name of an activity type.
 *
 * @param {string} type
 * @returns {string}
 */
export const activityIcon = (type) =>
    (Object.prototype.hasOwnProperty.call(ACTIVITY_ICONS, type) ? ACTIVITY_ICONS[type] : 'notifications');

/**
 * Whether an activity of this type links to the actor's profile.
 *
 * @param {string} type
 * @returns {boolean}
 */
export const isProfileActivity = (type) => PROFILE_ACTIVITY_TYPES.includes(type);
