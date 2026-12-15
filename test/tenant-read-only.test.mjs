/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// A read-only cloud tenant (its plan ended): the public API serves everything, says
// every post is closed (`comment_status: "closed"`), and refuses only new comments and replies with
// 403 {"success": false, "code": "tenant_read_only", "message"}. A page loaded before the change meets that refusal:
// the thread then shows the closed state, without an error toast or a retry. The live socket refuses a new live
// message with {"action": "ERROR", "code": "TENANT_READ_ONLY"} and stays open; the thread closes the same way.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Utils } from '../js/worker/utilsWorker.js';
import {
    markTenantReadOnly,
    isTenantReadOnly,
    isTenantSuspended,
    commentsClosed,
    isTenantReadOnlyLiveEvent,
    resetTenantState,
} from '../js/core/tenantState.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The cloud's answers, as its public API and its live socket send them.
const READ_ONLY = { success: false, code: 'tenant_read_only', message: 'This site does not accept new comments' };
const LIVE_READ_ONLY = { action: 'ERROR', code: 'TENANT_READ_ONLY', message: 'This site does not accept new comments' };

const source = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8');

beforeEach(() => resetTenantState());
afterEach(() => resetTenantState());

test('only a 403 with the tenant_read_only code is a read-only refusal', () => {
    assert.equal(Utils.isTenantReadOnly(403, READ_ONLY), true);
    assert.equal(Utils.isTenantReadOnly(403, { code: 'tenant_suspended' }), false);
    assert.equal(Utils.isTenantReadOnly(403, { message: 'Forbidden' }), false);
    assert.equal(Utils.isTenantReadOnly(401, READ_ONLY), false);
    assert.equal(Utils.isTenantReadOnly(422, READ_ONLY), false);
    for (const body of [null, undefined, 'tenant_read_only', 403, ['tenant_read_only']]) {
        assert.equal(Utils.isTenantReadOnly(403, body), false, String(body));
    }
    assert.equal(Utils.isTenantSuspended(403, READ_ONLY), false, 'read-only is not a suspension');
});

test('a new comment or reply refused as read-only closes the thread; anything else stays a refusal', () => {
    assert.equal(Utils.commentRefusalAction(403, READ_ONLY, false), 'commentsClosed');
    assert.equal(Utils.commentRefusalAction(403, READ_ONLY, undefined), 'commentsClosed');
    assert.equal(Utils.commentRefusalAction(403, READ_ONLY, true), 'commentBlocked', 'edits stay open');
    assert.equal(Utils.commentRefusalAction(403, { code: 'comments_closed' }, false), 'commentBlocked');
    assert.equal(Utils.commentRefusalAction(429, { message: 'Slow down' }, false), 'commentBlocked');
    assert.equal(Utils.commentRefusalAction(403, {}, false), 'commentBlocked');
});

test('the read-only state is set once, stays for the page view and is not a suspension', () => {
    assert.equal(isTenantReadOnly(), false);
    assert.equal(markTenantReadOnly(), true);
    assert.equal(markTenantReadOnly(), false, 'the second mark changes nothing');
    assert.equal(isTenantReadOnly(), true);
    assert.equal(isTenantSuspended(), false);
    resetTenantState();
    assert.equal(isTenantReadOnly(), false);
});

test('a thread is closed by its post, or by a read-only tenant, which closes live threads too', () => {
    assert.equal(commentsClosed({ comment_status: 'closed' }), true);
    assert.equal(commentsClosed({ comment_status: 'open' }), false);
    assert.equal(commentsClosed(null), false);
    assert.equal(commentsClosed({ comment_status: 'closed' }, true), false, 'a closed post\'s live thread is the live mode\'s');
    markTenantReadOnly();
    assert.equal(commentsClosed({ comment_status: 'open' }), true);
    assert.equal(commentsClosed(null), true);
    assert.equal(commentsClosed({ comment_status: 'open' }, true), true, 'the live socket refuses new messages too');
});

test('only the live ERROR with the TENANT_READ_ONLY code is a read-only refusal', () => {
    assert.equal(isTenantReadOnlyLiveEvent(LIVE_READ_ONLY), true);
    assert.equal(isTenantReadOnlyLiveEvent({ ...LIVE_READ_ONLY, entityId: 'entity-1' }), true);
    assert.equal(isTenantReadOnlyLiveEvent({ action: 'ERROR', code: 'TENANT_SUSPENDED' }), false);
    assert.equal(isTenantReadOnlyLiveEvent({ action: 'ERROR', code: 'LIVE_FULL' }), false);
    assert.equal(isTenantReadOnlyLiveEvent({ action: 'NEW_MESSAGE', code: 'TENANT_READ_ONLY' }), false);
    for (const event of [null, undefined, 'TENANT_READ_ONLY', 403, []]) {
        assert.equal(isTenantReadOnlyLiveEvent(event), false, String(event));
    }
});

test('the live refusal closes the thread through the same path as the 403, and nothing else', () => {
    const comments = source('js', 'modules', 'comments', 'comments.js');
    const handler = comments.match(/handleLiveRefusal: \(event\) => \{[\s\S]*?\n {4}\},/);
    assert.ok(handler, 'handleLiveRefusal exists');
    assert.match(handler[0], /if \(!isTenantReadOnlyLiveEvent\(event\)\) return false;/, 'other live errors stay the live client\'s');
    assert.match(handler[0], /CommentsModule\.handleCommentsClosed\(/);
    assert.match(handler[0], /return true;/);
    assert.doesNotMatch(handler[0], /Toast|renderErrorMessageUI|connect|subscribe/, 'no error, no reconnection');
});

test('the worker tells the page, which closes the thread without a toast', () => {
    // No DOM under node --test: the wiring is checked in the source (the plugin's end-to-end test renders it).
    const worker = source('js', 'worker', 'queloraWorker.js');
    assert.match(worker, /Utils\.commentRefusalAction\(response\.status, body, originalPayload\.isEdit\) === 'commentsClosed'[\s\S]*?action: 'commentsClosed'/);
    const app = source('js', 'core', 'quelora-app.js');
    assert.match(app, /commentsClosed: \(payload\) => CommentsModule\.handleCommentsClosed\(payload\)/);
    const comments = source('js', 'modules', 'comments', 'comments.js');
    const handler = comments.match(/handleCommentsClosed: \(payload = \{\}\) => \{[\s\S]*?\n {4}\},/);
    assert.ok(handler, 'handleCommentsClosed exists');
    assert.match(handler[0], /markTenantReadOnly\(\)/);
    assert.match(handler[0], /comment_status: 'closed'/);
    assert.match(handler[0], /attachCommentInputListener\(/);
    assert.doesNotMatch(handler[0], /Toast|renderErrorMessageUI|payload\.text/, 'no toast, no error, no text back');
});

test('the closed state hides the thread view\'s composer and shows its closed line', () => {
    const comments = source('js', 'modules', 'comments', 'comments.js');
    assert.match(comments, /querySelector\('\.ql-comment-bar'\)/);
    assert.match(comments, /querySelector\('\.ql-comment-disabled'\)/);
    assert.match(comments, /if \(commentsClosed\(config, live\)\) \{\s*if \(disabled\) disabled\.style\.display = 'block';\s*if \(bar\) bar\.style\.display = 'none';/);
    const drawer = source('js', 'ui', 'drawers.js');
    assert.match(drawer, /class="ql-comment-bar" id="ql-comment-bar"/);
    assert.match(drawer, /class="ql-comment-disabled t">\{\{comments_disabled\}\}/);
});
