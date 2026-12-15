/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */
/**
 * @module Worker/SSE
 * @description Manages Server-Sent Events connections with automatic
 * exponential-backoff reconnection.
 *
 * Design decisions:
 * - This module is intentionally self-contained with no external imports.
 *   It runs deep inside the worker module tree and cannot safely resolve
 *   shared core paths at load time.
 * - Reconnection is attempted automatically when the `EventSource` closes
 *   unexpectedly (readyState 2), provided the service is not paused.
 * - {@link SSEService.pause} suppresses reconnection while the API server
 *   is offline. {@link SSEService.resume} resets the backoff counter and
 *   reconnects immediately. Both are called from queloraWorker.js in
 *   response to `pauseSSE` / `resumeSSE` actions.
 * - `online/offline` refers exclusively to API server availability,
 *   not `navigator.onLine`.
 * - The backoff sequence is capped at the last value in {@link BACKOFF_INTERVALS}
 *   to avoid flooding a recovering server.
 *
 * @version 2.0.0
 */

// =============================================================================
// CONSTANTS
// =============================================================================

/**
 * Successive delay values (ms) for reconnection attempts.
 * The last value is reused once the sequence is exhausted.
 *
 * @type {number[]}
 */
const BACKOFF_INTERVALS = [1000, 2000, 5000, 10000, 30000];

// =============================================================================
// SERVICE
// =============================================================================

export const SSEService = {

    /** @type {EventSource|null} */
    source: null,

    /** @type {ReturnType<typeof setTimeout>|null} */
    _reconnectTimer: null,

    /** @type {number} Current index into {@link BACKOFF_INTERVALS}. */
    _attempt: 0,

    /**
     * When true, all reconnection attempts are suppressed until
     * {@link resume} is called.
     *
     * @type {boolean}
     */
    _paused: false,

    /** @type {string|null} */
    _apiUrl: null,

    /** @type {Object|null} */
    _payload: null,

    /** @type {Object|null} */
    _callbacks: null,

    // =========================================================================
    // PUBLIC API
    // =========================================================================

    /**
     * Opens a new `EventSource` connection.
     *
     * Stores all arguments internally so that the service can reconnect
     * autonomously without requiring the caller to re-supply them.
     * Any existing connection is closed before opening a new one.
     *
     * @param {string}   apiUrl              - API base URL.
     * @param {Object}   payload             - Connection parameters.
     * @param {string}   payload.endpoint    - SSE stream path.
     * @param {string}   [payload.ticket]    - Authentication ticket.
     * @param {string}   [payload.cid]       - Client identifier.
     * @param {Object}   callbacks                   - Event handlers.
     * @param {Function} callbacks.onOpen             - Called when the connection opens.
     * @param {Function} callbacks.onMessage          - Called for each incoming message.
     * @param {Function} callbacks.onError            - Called on connection error, receives readyState.
     * @param {Function} callbacks.onInitError        - Called when URL construction fails.
     */
    init(apiUrl, payload, callbacks) {
        this._apiUrl    = apiUrl;
        this._payload   = payload;
        this._callbacks = callbacks;
        this._attempt   = 0;
        this._paused    = false;

        this._clearReconnectTimer();
        this._connect();
    },

    /**
     * Pauses the service, cancelling any pending reconnection timer.
     *
     * Called when the worker signals that the API server is offline.
     * Any open connection is left untouched — the server will close it
     * naturally. Reconnection only resumes after {@link resume} is called.
     */
    pause() {
        this._paused = true;
        this._clearReconnectTimer();
    },

    /**
     * Resumes the service after a pause, resets the backoff counter,
     * and triggers an immediate reconnection attempt.
     *
     * Safe to call when already connected — exits early if the
     * `EventSource` is open or connecting.
     */
    resume() {
        this._paused  = false;
        this._attempt = 0;

        if (this.source && this.source.readyState <= 1) return;
        this._connect();
    },

    /**
     * Permanently closes the connection and cancels all reconnection timers.
     *
     * After this call the service will not reconnect automatically.
     * Call {@link init} to re-establish a connection.
     *
     * @param {Object}   [callbacks]         - Optional lifecycle callbacks.
     * @param {Function} [callbacks.onClose] - Called after the connection closes.
     */
    close(callbacks) {
        this._paused = true;
        this._clearReconnectTimer();

        if (this.source) {
            this.source.close();
            this.source = null;
        }

        if (callbacks && callbacks.onClose) callbacks.onClose();
    },

    // =========================================================================
    // PRIVATE
    // =========================================================================

    /**
     * Opens a new `EventSource` using the stored connection parameters.
     * Wires open, message, and error handlers.
     */
    _connect() {
        if (this._paused || !this._apiUrl || !this._payload || !this._callbacks) return;

        if (this.source) {
            this.source.close();
            this.source = null;
        }

        try {
            const sseUrl = new URL(`${this._apiUrl}${this._payload.endpoint}`);
            if (this._payload.ticket) sseUrl.searchParams.append('ticket', this._payload.ticket);
            if (this._payload.cid)    sseUrl.searchParams.append('cid',    this._payload.cid);

            this.source = new EventSource(sseUrl.toString());

            this.source.onopen = () => {
                this._attempt = 0;
                this._callbacks.onOpen();
            };

            this.source.onmessage = (e) => {
                this._callbacks.onMessage(e);
            };

            this.source.onerror = () => {
                const readyState = this.source ? this.source.readyState : 2;
                this._callbacks.onError(readyState);

                if (readyState === 2) {
                    this._scheduleReconnect();
                }
            };

        } catch (e) {
            this._callbacks.onInitError(e);
        }
    },

    /**
     * Schedules the next reconnection attempt using the backoff sequence.
     * No-op when paused or when a timer is already pending.
     */
    _scheduleReconnect() {
        if (this._paused || this._reconnectTimer) return;

        const delay = BACKOFF_INTERVALS[Math.min(this._attempt, BACKOFF_INTERVALS.length - 1)];
        this._attempt++;

        this._reconnectTimer = setTimeout(() => {
            this._reconnectTimer = null;
            this._connect();
        }, delay);
    },

    /**
     * Cancels a pending reconnection timer.
     */
    _clearReconnectTimer() {
        if (this._reconnectTimer) {
            clearTimeout(this._reconnectTimer);
            this._reconnectTimer = null;
        }
    }
};