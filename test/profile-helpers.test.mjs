/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// Bug fixes from the dead-actions audit: failed follow (H3), the "Show activity" menu selector (H1), the Blocked
// tab loader (H2), and the profile menu / preview ids used by the feature switches and R7.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    FOLLOW_ACTIONS,
    ACTIVITY_MENU_ITEM_SELECTOR,
    isFollowAction,
    restoreFollowButtons,
    blockedListFrom,
    profileMenuItems,
    profilePreviewId,
    isProfilePreviewId,
    PROFILE_FOLLOW_LISTS,
    OWN_ONLY_PROFILE_TABS,
    isFollowListType,
} from '../js/modules/profile/profile.helpers.js';

test('H3: follow, unfollow and cancel are follow actions; others are not', () => {
    for (const action of ['followUser', 'unfollowUser', 'cancelFollowRequest']) assert.equal(isFollowAction(action), true);
    for (const action of ['getComments', 'approveFollowUser', 'blockUser', undefined, null]) {
        assert.equal(isFollowAction(action), false, String(action));
    }
    assert.equal(FOLLOW_ACTIONS.length, 3);
});

test('H3: a failed follow re-enables every button of that member, and only those', () => {
    const buttons = [
        { member: '42', disabled: true },
        { member: '42', disabled: true },
        { member: '7', disabled: true },
    ];
    const root = {
        querySelectorAll: (selector) => {
            const match = selector.match(/^\.follow-button\[data-member-id="(.*)"\]$/);
            return match ? buttons.filter((b) => b.member === match[1]) : [];
        },
    };
    assert.equal(restoreFollowButtons(root, 42), 2);
    assert.deepEqual(buttons.map((b) => b.disabled), [false, false, true]);
    assert.equal(restoreFollowButtons(root, '42'), 0, 'already enabled');
    assert.equal(restoreFollowButtons(root, undefined), 0);
    assert.equal(restoreFollowButtons(null, '7'), 0);
});

test('H3: a member id cannot break out of the attribute selector', () => {
    let seen = '';
    restoreFollowButtons({ querySelectorAll: (s) => { seen = s; return []; } }, 'a"] , .x[y="');
    assert.equal(seen, '.follow-button[data-member-id="a\\"] , .x[y=\\""]');
});

test('H1: the activity selector matches the entry the profile menu builds', () => {
    const item = profileMenuItems({ followers: true }).find((i) => i.action === 'activity');
    assert.ok(item, 'the menu has an activity entry');
    // createProfileDropupUI renders each entry as <li class="ql-profile-dropup__item" data-action="<action>">.
    assert.equal(ACTIVITY_MENU_ITEM_SELECTOR, `.ql-profile-dropup__item[data-action="${item.action}"]`);
    assert.ok(!ACTIVITY_MENU_ITEM_SELECTOR.includes('ql-dropup-menu'), 'not the old selector nothing renders');
});

test('profile menu: "Pending requests" and "Search accounts" only while following is on', () => {
    const on = profileMenuItems({ followers: true }).map((i) => i.action || '-');
    const absent = profileMenuItems({}).map((i) => i.action || '-');
    const off = profileMenuItems({ followers: false }).map((i) => i.action || '-');
    assert.deepEqual(on, ['view-profile', 'settings', 'activity', '-', 'follow-request', 'followers', '-', 'logout']);
    assert.deepEqual(absent, on);
    assert.deepEqual(off, ['view-profile', 'settings', 'activity', '-', 'logout']);
});

test('H2: the Blocked tab accepts an array or an object holding the list', () => {
    const list = [{ author: 'a' }, { blocked_author: 'b' }];
    assert.equal(blockedListFrom(list), list);
    assert.equal(blockedListFrom({ result: list }), list);
    assert.equal(blockedListFrom({ blocked: list }), list);
    assert.equal(blockedListFrom({ result: { blocked: list } }), list);
    assert.deepEqual(blockedListFrom(null), []);
    assert.deepEqual(blockedListFrom({}), []);
    assert.deepEqual(blockedListFrom('x'), []);
});

test('R7: profile preview ids never look like thread comment ids', () => {
    const id = profilePreviewId(3);
    assert.equal(isProfilePreviewId(id), true);
    assert.equal(isProfilePreviewId('5f1e2d3c4b5a69788796a5b4'), false);
    assert.equal(isProfilePreviewId(undefined), false);
    assert.notEqual(profilePreviewId(1), profilePreviewId(2));
});

test('H4: the follow list ids are the API search types', () => {
    assert.deepEqual({ ...PROFILE_FOLLOW_LISTS }, { FOLLOWERS: 'follower', FOLLOWING: 'followed' });
    assert.equal(isFollowListType('follower'), true);
    assert.equal(isFollowListType('followed'), true);
    for (const other of ['followers', 'following', 'follow', 'blocked', undefined]) assert.equal(isFollowListType(other), false, String(other));
});

test('H4: owner-only tabs are named as the tabs are, and leave the public follow lists alone', () => {
    assert.deepEqual([...OWN_ONLY_PROFILE_TABS].sort(), ['blocked', 'bookmarks', 'follow-request']);
    for (const type of Object.values(PROFILE_FOLLOW_LISTS)) assert.equal(OWN_ONLY_PROFILE_TABS.includes(type), false, type);
    assert.equal(OWN_ONLY_PROFILE_TABS.includes('followers'), false, 'no tab is called "followers"');
});
