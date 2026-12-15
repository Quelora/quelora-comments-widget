/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/**
 * Moderation from the thread (js/modules/comments/moderation.js): who sees the controls, which controls a comment
 * gets, the optimistic state, the confirmation of destructive actions, the requests and the failure text.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Moderation, {
    viewerModerates,
    moderationState,
    drawnInPlace,
    badgeKey,
    moderatorControls,
    stateAfter,
    confirmStep,
    moderationRequest,
    moderationSucceeded,
    failureText,
    ICONS,
} from '../js/modules/comments/moderation.js';
import { ApiEndpoints } from '../js/worker/endpointsWorker.js';

const actions = (controls) => controls.map((control) => control.action);

test('the viewer moderates only when the site offers it and the answer marks them', () => {
    assert.equal(viewerModerates({ moderator: true }, true), true);
    assert.equal(viewerModerates({ moderator: true }, false), false, 'switch absent: drawer unchanged');
    assert.equal(viewerModerates({}, true), false);
    assert.equal(viewerModerates({ moderator: 'true' }, true), false);
    assert.equal(viewerModerates({ moderator: 1 }, true), false);
    assert.equal(viewerModerates(null, true), false);
    assert.equal(viewerModerates('moderator', true), false);
});

test('a comment state is read only from the moderation key and only from the known states', () => {
    assert.equal(moderationState({ moderation: { state: 'pending' } }), 'pending');
    assert.equal(moderationState({ moderation: { state: 'hidden' } }), 'hidden');
    assert.equal(moderationState({ moderation: { state: 'visible' } }), 'visible');
    assert.equal(moderationState({ moderation: { state: 'deleted' } }), null);
    assert.equal(moderationState({ visible: false }), null, 'a placeholder has no state');
    assert.equal(moderationState(null), null);
});

test('hidden and pending comments are drawn in place for a moderator only', () => {
    const pending = { visible: false, moderation: { state: 'pending' } };
    const hidden = { visible: false, moderation: { state: 'hidden' } };
    const visible = { visible: true, moderation: { state: 'visible' } };
    assert.equal(drawnInPlace(pending, true), true);
    assert.equal(drawnInPlace(hidden, true), true);
    assert.equal(drawnInPlace(visible, true), false);
    assert.equal(drawnInPlace(pending, false), false);
    assert.equal(drawnInPlace({ visible: false }, true), false, 'an author-deleted placeholder stays a placeholder');
});

test('badges: pending and hidden only', () => {
    assert.equal(badgeKey('pending'), 'modPending');
    assert.equal(badgeKey('hidden'), 'modHidden');
    assert.equal(badgeKey('visible'), null);
    assert.equal(badgeKey(null), null);
});

test('controls follow the comment state', () => {
    assert.deepEqual(actions(moderatorControls({ state: 'pending' }, true)), ['approve', 'hide', 'ban']);
    assert.deepEqual(actions(moderatorControls({ state: 'visible' }, true)), ['hide', 'ban']);
    assert.deepEqual(actions(moderatorControls({ state: 'hidden' }, true)), ['show', 'ban']);
    assert.deepEqual(actions(moderatorControls({ state: 'visible', authorBanned: true }, true)), ['hide', 'unban']);
});

test('a moderator never gets a ban control on their own comment', () => {
    assert.deepEqual(actions(moderatorControls({ state: 'visible', ownComment: true }, true)), ['hide']);
});

test('no controls without the moderator flag or a known state', () => {
    assert.deepEqual(moderatorControls({ state: 'visible' }, false), []);
    assert.deepEqual(moderatorControls({ state: null }, true), []);
    assert.deepEqual(moderatorControls({ state: 'deleted' }, true), []);
});

test('hide and ban ask for confirmation; approve, show and unban do not', () => {
    const all = [
        ...moderatorControls({ state: 'pending' }, true),
        ...moderatorControls({ state: 'hidden', authorBanned: true }, true),
    ];
    const confirm = Object.fromEntries(all.map((control) => [control.action, control.confirm]));
    assert.deepEqual(confirm, { approve: false, hide: true, ban: true, show: false, unban: false });
    for (const control of all) {
        assert.equal(control.target, control.action === 'ban' || control.action === 'unban' ? 'author' : 'comment');
        assert.match(control.label, /^mod[A-Z]/);
        assert.equal(typeof ICONS[control.action], 'string');
    }
});

test('the optimistic state of each comment action', () => {
    assert.equal(stateAfter('visible', 'hide'), 'hidden');
    assert.equal(stateAfter('pending', 'hide'), 'hidden');
    assert.equal(stateAfter('hidden', 'show'), 'visible');
    assert.equal(stateAfter('pending', 'approve'), 'visible');
    assert.equal(stateAfter('visible', 'ban'), 'visible');
});

test('a destructive button sends on the second click only', () => {
    let step = confirmStep(true, false);
    assert.deepEqual(step, { send: false, armed: true });
    step = confirmStep(true, step.armed);
    assert.deepEqual(step, { send: true, armed: false });
    assert.deepEqual(confirmStep(false, false), { send: true, armed: false });
});

test('requests: the comment route and the author route, identifiers encoded', () => {
    const [hide] = moderatorControls({ state: 'visible' }, true);
    assert.deepEqual(moderationRequest('post-1', 'c1', hide), {
        path: '/comments/post-1/comment/c1/moderation',
        body: { action: 'hide' },
    });
    const ban = moderatorControls({ state: 'visible' }, true).find((control) => control.action === 'ban');
    assert.deepEqual(moderationRequest('a/b', 'c?1', ban), {
        path: '/comments/a%2Fb/comment/c%3F1/moderation/author',
        body: { action: 'ban' },
    });
});

test('the worker endpoints post the action to the same routes', () => {
    const calls = [];
    const ctx = { apiUrl: 'https://example.test/wp-json/quelora/v1', fetch: (...args) => calls.push(args) };
    ApiEndpoints.moderateComment(ctx, { entityId: 'a/b', commentId: 'c1', action: 'approve' });
    ApiEndpoints.moderateAuthor(ctx, { entityId: 'e1', commentId: 'c1', action: 'unban' });
    assert.equal(calls[0][0], 'moderateComment');
    assert.equal(calls[0][1], `${ctx.apiUrl}/comments/a%2Fb/comment/c1/moderation`);
    assert.deepEqual(calls[0][2], { method: 'POST', body: { action: 'approve' } });
    assert.equal(calls[0][3], 'commentModerated');
    assert.equal(calls[1][1], `${ctx.apiUrl}/comments/e1/comment/c1/moderation/author`);
    assert.deepEqual(calls[1][2], { method: 'POST', body: { action: 'unban' } });
    assert.equal(calls[1][3], 'authorModerated');
});

test('only a success answer counts; null (never reached the server) and errors roll back', () => {
    assert.equal(moderationSucceeded({ success: true, comment: { state: 'hidden' } }), true);
    assert.equal(moderationSucceeded(null), false);
    assert.equal(moderationSucceeded({ success: false }), false);
    assert.equal(moderationSucceeded({ status: 403, message: 'You are not allowed to moderate comments.' }), false);
});

test('the failure text adds the server message as plain text', () => {
    const translate = (key) => ({ modFailed: 'The moderation action failed.' })[key];
    assert.equal(failureText(null, translate), 'The moderation action failed.');
    assert.equal(failureText({ message: '  ' }, translate), 'The moderation action failed.');
    assert.equal(
        failureText({ message: '<img src=x onerror=alert(1)>' }, translate),
        'The moderation action failed. <img src=x onerror=alert(1)>',
        'returned as text: the toast sets it with textContent'
    );
});

test('the default export carries the rules', () => {
    assert.equal(Moderation.moderatorControls, moderatorControls);
    assert.equal(Moderation.failureText, failureText);
});

test('every locale has the moderation strings', () => {
    const keys = ['moderation', 'modApprove', 'modHide', 'modShow', 'modBan', 'modUnban', 'modConfirm', 'modPending',
        'modHidden', 'modFailed'];
    for (const lang of ['ar', 'de', 'en', 'es', 'fr', 'he', 'hi', 'it', 'ja', 'pt', 'ru', 'zh']) {
        const strings = JSON.parse(readFileSync(new URL(`../js/locales/${lang}/common.json`, import.meta.url), 'utf8'));
        for (const key of keys) {
            assert.equal(typeof strings[key], 'string', `${lang}.${key}`);
            assert.notEqual(strings[key].trim(), '', `${lang}.${key}`);
        }
    }
});
