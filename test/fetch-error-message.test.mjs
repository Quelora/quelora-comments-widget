/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// parseFetchError: the message shown to the reader is always a string, whatever the error body's shape.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Utils } from '../js/worker/utilsWorker.js';

const answer = (status, body) => new Response(body, { status, statusText: 'Internal Server Error' });

test('{message} gives the message', async () => {
    const info = await Utils.parseFetchError(answer(404, JSON.stringify({ message: 'Comment not found or not visible' })));
    assert.equal(info.message, 'Comment not found or not visible');
});

test('{error: {message}} gives the nested message, not an object', async () => {
    const info = await Utils.parseFetchError(answer(500, JSON.stringify({ error: { message: 'Comment not found or not visible', status: 500 } })));
    assert.equal(info.message, 'Comment not found or not visible');
    assert.deepEqual(info.details, { error: { message: 'Comment not found or not visible', status: 500 } });
});

test('{error: "text"} gives the text', async () => {
    const info = await Utils.parseFetchError(answer(503, JSON.stringify({ error: 'GIF service unavailable' })));
    assert.equal(info.message, 'GIF service unavailable');
});

test('a body without a message falls back to the status text', async () => {
    const info = await Utils.parseFetchError(answer(500, JSON.stringify({ error: { status: 500 } })));
    assert.equal(info.message, 'Internal Server Error');
    assert.equal(typeof info.message, 'string');
});

test('a plain-text body is the message', async () => {
    const info = await Utils.parseFetchError(answer(502, 'Bad gateway'));
    assert.equal(info.message, 'Bad gateway');
});
