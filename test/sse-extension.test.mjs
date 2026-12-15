/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// The worker side of the real-time notification stream (extensions/sse.js): it opens the server's stream with the
// ticket and the cid, reconnects with a growing delay when the stream closes, and stops for good on close().
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { SSEService } from '../js/worker/modules/sse/sseWorker.js';

let opened;
const RealEventSource = globalThis.EventSource;

class FakeEventSource {
    constructor(url) {
        this.url = url;
        this.readyState = 0;
        this.closed = false;
        opened.push(this);
    }

    close() {
        this.closed = true;
        this.readyState = 2;
    }
}

const callbacks = () => {
    const seen = { open: 0, messages: [], errors: [] };
    return {
        seen,
        onOpen: () => { seen.open += 1; },
        onMessage: (event) => { seen.messages.push(event.data); },
        onError: (state) => { seen.errors.push(state); },
        onInitError: (error) => { throw error; },
    };
};

beforeEach(() => {
    opened = [];
    globalThis.EventSource = FakeEventSource;
});

afterEach(() => {
    SSEService.close();
    globalThis.EventSource = RealEventSource;
});

test('the stream opens at the endpoint with the ticket and the cid', () => {
    const handlers = callbacks();
    SSEService.init('https://api.example.test', { endpoint: '/notifications/stream', ticket: 't-1', cid: 'QU-1' }, handlers);

    const url = new URL(opened[0].url);
    assert.equal(url.origin + url.pathname, 'https://api.example.test/notifications/stream');
    assert.equal(url.searchParams.get('ticket'), 't-1');
    assert.equal(url.searchParams.get('cid'), 'QU-1');

    opened[0].onopen();
    opened[0].onmessage({ data: '{"type":"ping"}' });
    assert.equal(handlers.seen.open, 1);
    assert.deepEqual(handlers.seen.messages, ['{"type":"ping"}']);
});

test('a closed stream reconnects after a delay, and close() stops it for good', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const handlers = callbacks();
    SSEService.init('https://api.example.test', { endpoint: '/notifications/stream' }, handlers);

    opened[0].readyState = 2;
    opened[0].onerror();
    assert.deepEqual(handlers.seen.errors, [2]);
    assert.equal(opened.length, 1, 'no reconnection before the delay');
    t.mock.timers.tick(1000);
    assert.equal(opened.length, 2, 'reconnected after the first delay');

    SSEService.close();
    opened[1].readyState = 2;
    opened[1].onerror();
    t.mock.timers.tick(30000);
    assert.equal(opened.length, 2, 'no reconnection after close()');
});
