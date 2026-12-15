/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/worker/queloraWorker.js */
/**
 * @file queloraWorker.js
 * @module Worker/Main
 * @description Central network and data processing worker.
 *
 * Responsibilities:
 * - Sends every API action (retries for idempotent requests, per-action timeouts, a short in-memory cache).
 * - Fetches the posts' statistics in one batch.
 * - Persists the reader's activities to IndexedDB and runs the SSE connection when a plugin provides it.
 * - Processes WASM-based image and Markdown transformations off the main thread.
 *
 * The cloud's P2P chat (with its calls) and its resilience layer (signed artifacts, offline replica, peer swarm)
 * are not part of the community widget: they are to ship as experimental extensions outside WordPress.org, with
 * their own worker code.
 *
 * Plugin Loading Strategy:
 * Worker-side plugins are no longer resolved via hardcoded `import()` paths.
 * On `init`, the main thread forwards `payload.plugins` — the `PluginManifest[]`
 * array from `conf.plugins.worker` — into `_state.plugins`.  The PluginRegistry
 * uses this manifest to resolve the correct path for each named module, making
 * every worker plugin path configurable from a single source of truth (`conf.js`).
 *
 * @version 14.3.2
 */

import handleLog from '../core/logs.js';
import initImageWasm, { process_image, resize_to_max_width } from './pkg/quelora_image_processor.js';
import initMarkdownWasm, { parse_markdown, render_markdown, render_features } from './pkg/quelora_markdown_parser.js';
import { markdownRenderer } from '../core/richContent.js';
import { ApiEndpoints } from './endpointsWorker.js';
import { Utils } from './utilsWorker.js';

// =============================================================================
// DYNAMIC PLUGIN REGISTRY
// =============================================================================

/**
 * @typedef {Object} WorkerPluginManifest
 * @property {string} name - Logical plugin identifier matching the keys used by `ensure*` accessors.
 * @property {string} path - Module path forwarded from `conf.plugins.worker` via the `init` message.
 */

/**
 * Centralized registry for all lazily-loaded Worker-side plugin modules.
 *
 * Design:
 * - `_instances`  — holds the resolved module export once the import settles.
 * - `_promises`   — deduplicates concurrent import attempts (one in-flight promise per name).
 * - `_manifest`   — populated on `init` from `payload.plugins`; maps logical name to file path.
 *
 * All `ensure*` accessor functions are thin wrappers around PluginRegistry.load so
 * that adding a new Worker plugin requires only a conf entry, not a code change here.
 *
 * @namespace PluginRegistry
 */
const PluginRegistry = {
    /** @type {Record<string, object>} */
    _instances: {},

    /** @type {Record<string, Promise<object|null>>} */
    _promises: {},

    /** @type {Record<string, string>} */
    _manifest: {},

    /**
     * Registers the plugin path manifest received from the main thread.
     * Must be called once, during the `init` message handler, before any
     * `ensure*` accessor is invoked.
     *
     * @param {WorkerPluginManifest[]} plugins - Array of `{ name, path }` entries from `conf.plugins.worker`.
     */
    register(plugins) {
        if (!Array.isArray(plugins)) return;
        for (const entry of plugins) {
            if (entry && typeof entry.name === 'string' && typeof entry.path === 'string') {
                this._manifest[entry.name] = entry.path;
            }
        }
        handleLog(
            `PluginRegistry: registered ${Object.keys(this._manifest).length} worker plugin(s).`,
            'Worker',
            'info',
            CONSTANTS.LOG_ICON
        );
    },

    /**
     * Lazily imports a named plugin module.
     *
     * Resolution order:
     * 1. Return the cached instance if already loaded.
     * 2. Look up the path from `_manifest[name]`; return `null` if absent.
     * 3. Deduplicate concurrent callers with a single shared promise.
     * 4. On success, store the resolved export in `_instances[name]`.
     * 5. On failure, log and return `null` for graceful degradation.
     *
     * @param {string}                     name      - Logical plugin name (e.g. `'SSEWorker'`).
     * @param {(module: object) => object} extractor - Extracts the desired export from the raw module.
     * @param {'info'|'warn'|'error'}      [logLevel='info'] - Level used when the file is absent.
     * @returns {Promise<object|null>} The extracted export, or `null` if unavailable.
     */
    load(name, extractor, logLevel = 'info') {
        if (this._instances[name]) return Promise.resolve(this._instances[name]);

        const path = this._manifest[name];
        if (!path) {
            handleLog(
                `PluginRegistry: no path registered for plugin "${name}". Skipping.`,
                'Worker',
                logLevel,
                CONSTANTS.LOG_ICON
            );
            return Promise.resolve(null);
        }

        if (!this._promises[name]) {
            this._promises[name] = (async () => {
                try {
                    const module = await import(path);
                    const resolved = extractor(module);
                    if (resolved) {
                        this._instances[name] = resolved;
                    }
                    return resolved || null;
                } catch (e) {
                    handleLog(
                        `PluginRegistry: failed to load plugin "${name}" from "${path}". ${e.message}`,
                        'Worker',
                        logLevel,
                        CONSTANTS.LOG_ICON
                    );
                    delete this._promises[name];
                    return null;
                }
            })();
        }

        return this._promises[name];
    }
};

// =============================================================================
// CONVENIENCE ACCESSORS (backed by PluginRegistry)
// =============================================================================

/**
 * Convenience getter: exposes the resolved SSEService instance or `null`.
 *
 * @returns {object|null}
 */
const _getSSEService = () => PluginRegistry._instances['SSEWorker'] || null;

/**
 * Convenience getter: exposes the resolved ActivitiesWorkerDB instance or `null`.
 *
 * @returns {object|null}
 */
const _getActivitiesDB = () => PluginRegistry._instances['ActivitiesWorkerDB'] || null;

/**
 * Worker-wide configuration constants.
 *
 * @property {string}   LOG_ICON             - Emoji prefix used in all worker log entries.
 * @property {Object}   CACHE_CONFIG         - Per-action in-memory cache TTL values in milliseconds.
 * @property {number}   CACHE_LIMIT          - Maximum number of entries in the in-memory request cache.
 * @property {Object}   NETWORK              - Default network retry and timeout parameters.
 * @property {number}   NETWORK.MAX_RETRIES  - Number of network attempts before giving up.
 * @property {number}   NETWORK.TIMEOUT_MS   - Per-attempt fetch timeout in milliseconds.
 * @property {number}   NETWORK.RETRY_DELAY_MS - Delay between retry attempts in milliseconds.
 * @property {Object}   TIMEOUT_OVERRIDES    - Per-action timeout overrides that supersede NETWORK.TIMEOUT_MS.
 * @property {Set<string>} REPORTED_NETWORK_FAILURES - Actions whose network failure is reported as an error; any
 *                                                     other action fails silently (`_silent_fail`).
 */
const CONSTANTS = {
    LOG_ICON: '👷',
    CACHE_CONFIG: {
        'fetchStats': 5000,
        'getComments': 15000,
        'getReplies': 15000,
        'getProfile': 5000,
        'getMention': 60000,
        'trendingGif': 60000 * 10,
    },
    CACHE_LIMIT: 50,
    /** Writes after which the cached thread pages are dropped, so the next read shows the change. */
    THREAD_WRITES: new Set(['moderateComment', 'moderateAuthor']),
    NETWORK: {
        MAX_RETRIES: 3,
        TIMEOUT_MS: 5000,
        RETRY_DELAY_MS: 500
    },
    TIMEOUT_OVERRIDES: {
        'searchMention': 30000,
        'searchAccounts': 30000,
        // Single attempt (W10): leave room for server-side moderation.
        'createComment': 15000,
    },
    REPORTED_NETWORK_FAILURES: new Set([
        'fetchStats', 'getComments', 'getReplies', 'getMyProfile', 'getProfile', 'fetchProxy'
    ])
};

/**
 * Mutable worker runtime state. All fields are initialized to safe defaults
 * and populated progressively as the worker receives `init` and network responses.
 *
 * @property {string|null}  sharedIp              - Client IP from the API's response headers (`X-IP`).
 * @property {object|null}  sharedLocation        - Location from the same headers (country, region, city, lat/lon).
 * @property {string|null}  apiUrl                - Base API URL, normalized (no trailing slash).
 * @property {string|null}  cid                   - Client identifier injected into every request header.
 * @property {string|null}  token                 - Current session bearer token, or null for anonymous.
 * @property {string|null}  currentUser           - Identifier of the authenticated user for activity persistence.
 * @property {Map}          requestCache          - LRU-bounded in-memory response cache keyed by action+payload hash.
 * @property {boolean}      imageWasmInitialized  - True once the image processing WASM module has loaded.
 * @property {boolean}      markdownWasmInitialized - True once the Markdown parser WASM module has loaded.
 * @property {Promise|null} imageWasmPromise      - In-flight WASM init promise (prevents duplicate initializations).
 * @property {Promise|null} markdownWasmPromise   - In-flight WASM init promise (prevents duplicate initializations).
 * @property {Function|null} renderMarkdown       - `(text, flags?) => html`: render_markdown when flags are given and the binary has it, else parse_markdown.
 * @property {boolean}      serverInfoCaptured    - True once server geo headers have been forwarded to the main thread.
 * @property {object}                  features - Feature toggles injected from the main thread config.
 * @property {WorkerPluginManifest[]}  plugins  - Worker plugin manifest forwarded from `conf.plugins.worker`.
 */
let _state = {
    /** Per-attempt timeout and attempts of idempotent requests (Utils.networkSettings), set by `init`. */
    network: null,
    sharedIp: null,
    sharedLocation: null,
    apiUrl: null,
    loginBaseUrl: '',
    cid: null,
    token: null,
    currentUser: null,
    requestCache: new Map(),
    imageWasmInitialized: false,
    markdownWasmInitialized: false,
    imageWasmPromise: null,
    markdownWasmPromise: null,
    renderMarkdown: null,
    serverInfoCaptured: false,
    features: {},
    plugins: [],
    /**
     * Set by the first answer that says the site's cloud tenant is suspended (or by `init` when the page's remote
     * config said so): from then on this page view sends no more API requests (no retry storm).
     */
    tenantSuspended: false
};

/**
 * Records that the cloud tenant is suspended and tells the page, which shows one neutral message in the thread
 * instead of an error (no toast). Sent for every request the suspension stops, so the page can drop its loading
 * placeholders; the page renders the message once.
 *
 * @param {string} actionName - The action the suspension stopped.
 * @param {object} payload    - Its payload.
 * @returns {void}
 */
const noteTenantSuspended = (actionName, payload) => {
    _state.tenantSuspended = true;
    self.postMessage({ action: 'tenantSuspended', payload: { action: actionName }, originalPayload: payload });
};

handleLog('Script loaded. Waiting for init...', 'Worker', 'log', CONSTANTS.LOG_ICON);

// =============================================================================
// PLUGIN ACCESSOR FUNCTIONS
// =============================================================================

/**
 * Lazily loads and returns the SSEService plugin via PluginRegistry.
 * Guarded by the `sse` feature toggle.
 *
 * @returns {Promise<object|null>} The SSEService export, or `null` if unavailable.
 */
async function ensureSSEService() {
    if (!_state.features.sse) return null;
    return PluginRegistry.load('SSEWorker', (m) => m.SSEService, 'warn');
}

/**
 * Lazily loads and returns the ActivitiesWorkerDB plugin via PluginRegistry.
 * Not guarded by a feature toggle — activities DB is always available when present.
 *
 * @returns {Promise<object|null>} The ActivitiesWorkerDB export, or `null` if unavailable.
 */
async function ensureActivitiesDB() {
    return PluginRegistry.load('ActivitiesWorkerDB', (m) => m.ActivitiesWorkerDB, 'info');
}

const Core = {
    /**
     * Extracts meaningful error messages from API response objects safely.
     * Prevents raw JSON strings from bleeding into the UI layer.
     * @param {any} input - The error object, Error instance, or primitive to stringify.
     * @returns {string} - A safe, user-facing error string.
     */
    toSafeString(input) {
        if (!input) return 'Unknown Error';
        if (input instanceof Error) return `${input.name}: ${input.message}`;
        try {
            if (typeof input === 'object') {
                if (input.details && input.details.data) {
                    return Object.values(input.details.data).join(' - ');
                }
                if (input.message) {
                    return String(input.message);
                }
                if (input.statusText) {
                    return String(input.statusText);
                }
                return JSON.stringify(input);
            }
            return String(input);
        } catch {
            return String(input);
        }
    },

    /**
     * Resolves a WebAssembly binary next to the worker with the worker's own query string (the plugin's `?ver=`),
     * so that a new build never pairs its JavaScript glue with a cached older binary (R12, W24).
     * @param {string} path - Path relative to the worker.
     * @returns {string}
     */
    wasmUrl(path) {
        return new URL(path + new URL(import.meta.url).search, import.meta.url).href;
    },

    /**
     * Ensures the image processing WASM module is initialized before use.
     * Uses a shared promise to prevent concurrent duplicate initializations.
     * Resets the promise on failure so the next caller can retry.
     * @returns {Promise<void>}
     */
    async ensureImageWasm() {
        if (_state.imageWasmInitialized) return;
        if (!_state.imageWasmPromise) {
            const wasmUrl = Core.wasmUrl('./pkg/quelora_image_processor_bg.wasm');
            _state.imageWasmPromise = initImageWasm(wasmUrl)
                .then(() => {
                    _state.imageWasmInitialized = true;
                })
                .catch(e => {
                    handleLog(e, 'Worker', 'error', CONSTANTS.LOG_ICON);
                    _state.imageWasmPromise = null;
                    throw e;
                });
        }
        await _state.imageWasmPromise;
    },

    /**
     * Ensures the Markdown parser WASM module is initialized before use.
     * Uses a shared promise to prevent concurrent duplicate initializations.
     * Resets the promise on failure so the next caller can retry.
     * Silently suppresses deprecation warnings emitted by the WASM runtime.
     * @returns {Promise<void>}
     */
    async ensureMarkdownWasm() {
        if (_state.markdownWasmInitialized) return;
        if (!_state.markdownWasmPromise) {
            const wasmUrl = Core.wasmUrl('./pkg/quelora_markdown_parser_bg.wasm');
            _state.markdownWasmPromise = initMarkdownWasm({ module_or_path: wasmUrl })
                .then((exports) => {
                    // render_markdown only when this binary exports it (a cached older binary does not, R12).
                    _state.renderMarkdown = markdownRenderer(exports, { parse_markdown, render_markdown, render_features });
                    _state.markdownWasmInitialized = true;
                })
                .catch(e => {
                    if (!e.message?.includes('deprecated parameters')) {
                        handleLog(e, 'Worker', 'error', CONSTANTS.LOG_ICON);
                    }
                    _state.markdownWasmPromise = null;
                    throw e;
                });
        }
        await _state.markdownWasmPromise;
    }
};

/**
 * Intercepts an incoming payload and persists any embedded notification activities
 * to IndexedDB for the currently authenticated user. Called from both the SSE
 * message handler (real-time) and the `getFollowingActivities` polling response.
 *
 * Supports three payload shapes:
 * - A plain array of activity objects.
 * - An object with an `activities` array property.
 * - A single activity object identified by `isNotification` or `type`+`actor` fields.
 *
 * @param {object|Array} payload - The incoming SSE or HTTP response payload.
 * @param {string}       source  - Label for the origin of the data ('sse' | 'polling').
 * @returns {Promise<void>}
 */
async function interceptAndPersistActivities(payload, source) {
    if (!_state.currentUser) return;

    const db = await ensureActivitiesDB();
    if (!db) return;

    let activities = [];
    if (Array.isArray(payload)) activities = payload;
    else if (payload.activities) activities = payload.activities;
    else if (payload.isNotification || (payload.type && payload.actor)) activities = [payload];

    if (activities.length > 0) {
        try {
            await db.addActivities(activities, _state.currentUser);
        } catch (e) {
            handleLog(`Activity Persist Error: ${e.message}`, 'Worker', 'error', CONSTANTS.LOG_ICON);
        }
    }
}

/**
 * Executes a fetch request with automatic retry and per-attempt timeout.
 * Only GET/HEAD requests are retried (W10, see Utils.networkAttempts).
 * Throws `NetworkTimeout` if all attempts are aborted; re-throws the last network error otherwise.
 *
 * @param {string} url                                     - The fully-qualified request URL.
 * @param {RequestInit} options                            - Standard Fetch API options (method, headers, body).
 * @param {number} [maxRetries=CONSTANTS.NETWORK.MAX_RETRIES] - Maximum number of attempts.
 * @param {number} [timeoutMs=CONSTANTS.NETWORK.TIMEOUT_MS]   - Per-attempt timeout in milliseconds.
 * @returns {Promise<Response>} The successful response.
 * @throws {Error} `NetworkTimeout` on abort, or the last fetch error after all retries are exhausted.
 */
async function executeNetworkRequest(url, options, maxRetries = CONSTANTS.NETWORK.MAX_RETRIES, timeoutMs = CONSTANTS.NETWORK.TIMEOUT_MS) {
    let lastError = null;
    maxRetries = Utils.networkAttempts(options?.method, maxRetries);
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
            
            const response = await fetch(url, { ...options, signal: controller.signal });
            clearTimeout(timeoutId);
            return response;
        } catch (err) {
            lastError = err;
            if (attempt < maxRetries) await new Promise(r => setTimeout(r, CONSTANTS.NETWORK.RETRY_DELAY_MS));
        }
    }
    if (lastError.name === 'AbortError') throw new Error('NetworkTimeout');
    throw lastError || new Error('Network Request Failed after retries');
}

/**
 * Fetches the statistics of a batch of entity IDs in one request; an entity the answer lacks is posted as
 * `{ entity, _missing: true }`.
 *
 * @param {object}   ctx           - Execution context.
 * @param {string|null} ctx.token  - Session bearer token, or null for anonymous.
 * @param {string}   ctx.apiUrl    - Base API URL.
 * @param {string}   ctx.cid       - Client identifier.
 * @param {object}   payload       - The `fetchStats` action payload.
 * @param {string[]} payload.entities - Array of entity IDs to fetch stats for.
 * @param {object}   [payload.mapping] - Optional display mapping forwarded to the server.
 * @param {string}   successAction - Redux action name to dispatch with results.
 * @returns {Promise<void>}
 */
async function handleStatsOrchestration(ctx, payload, successAction) {
    const { entities: rawEntities } = payload;
    if (!rawEntities || !Array.isArray(rawEntities) || rawEntities.length === 0) {
        return self.postMessage({ action: successAction, payload: { posts: [] }, originalPayload: payload });
    }

    const entities = rawEntities.map(String);

    const aggregatedResults = new Map();
    const missingEntities   = new Set(entities);

    if (missingEntities.size > 0 && !_state.tenantSuspended) {
        try {
            const remainingIds = Array.from(missingEntities);
            const params = new URLSearchParams({ entities: JSON.stringify(remainingIds) });
            if (payload.mapping) params.append('mapping', JSON.stringify(payload.mapping));
            const url = Utils.buildUrl(ctx.apiUrl, '/posts/stats', params);

            const headers = Utils.authHeaders(ctx.token);
            if (ctx.cid) headers['X-Client-ID'] = ctx.cid;
            Object.assign(headers, Utils.extractGeoHeaders(_state.sharedIp, _state.sharedLocation));

            const response = await executeNetworkRequest(url, { method: 'GET', headers });

            if (await Utils.tenantSuspendedResponse(response)) {
                noteTenantSuspended('fetchStats', payload);
                throw new Error('TenantSuspended');
            }

            if (response.status === 401) {
                self.postMessage({ action: 'invalidToken', payload: { message: 'Session expired' }, originalPayload: payload });
                return;
            }

            if (response.ok) {
                Utils.assertJsonAnswer(response);
                const text = await response.text();
                let data = text ? JSON.parse(text) : {};

                if (data && data.dictionary) {
                    const targetKey = data.posts ? 'posts' : 'data';
                    if (data[targetKey]) {
                        data[targetKey] = Utils.deserializeData(data[targetKey], data.dictionary);
                    }
                }

                if (data && data.data && typeof data.data === 'object' && !data.posts) {
                    data = data.data;
                }

                const newItems = data.posts || data.data || (Array.isArray(data) ? data : []);

                if (Array.isArray(newItems)) {
                    newItems.forEach(item => {
                        const id = item.entity || item.entityId || item._id;
                        if (id) {
                            if (!item.entity) item.entity = id;
                            aggregatedResults.set(id.toString(), item);
                            missingEntities.delete(id.toString());
                        }
                    });
                }
            }
        } catch (err) {
            handleLog(err, 'Worker', 'error', CONSTANTS.LOG_ICON);
        }
    }

    const posts = entities.map(id => aggregatedResults.get(id) || { entity: id, _missing: true });

    self.postMessage({ action: successAction, payload: { posts, status: 'ok' }, originalPayload: payload });
}

/**
 * Central network request handler for all API endpoint actions: in-memory caching, JSON parsing and error routing.
 *
 * Special-cases:
 * - `fetchStats` is delegated entirely to `handleStatsOrchestration`.
 * - `checkHealth` reports nothing on failure.
 *
 * @param {string}        actionName      - The logical action name (used for caching and routing).
 * @param {string}        url             - Fully-qualified request URL.
 * @param {RequestInit}   options         - Fetch options (method, body, headers, isFormData).
 * @param {string}        successAction   - Redux action to dispatch on success.
 * @param {Function|null} responseHandler - Optional custom response handler; receives `(response, successAction, payload)`.
 * @param {object}        [payload={}]    - Full action payload (used for auth injection, caching, and error routing).
 * @returns {Promise<void>}
 */
const handleFetch = async (actionName, url, options = {}, successAction, responseHandler = null, payload = {}) => {

    // A suspended tenant: the public API refuses everything, so nothing more is asked of it in this page view.
    if (_state.tenantSuspended && actionName !== 'fetchStats') {
        return noteTenantSuspended(actionName, payload);
    }
    
    if (actionName === 'fetchStats') {
        const orchestrationCtx = { 
            postMessage: (msg) => self.postMessage(msg), 
            apiUrl: _state.apiUrl, 
            token: payload.token || _state.token, 
            cid: payload.cid || _state.cid, 
            sharedIp: _state.sharedIp,
            sharedLocation: _state.sharedLocation
        };
        return handleStatsOrchestration(orchestrationCtx, payload, successAction);
    }

    const cacheKey = `${actionName}[${Utils.hashPayload(payload)}]`;
    const cacheDur = CONSTANTS.CACHE_CONFIG[actionName];
    

    const ctx = { 
        postMessage: (msg) => self.postMessage(msg), 
        apiUrl: _state.apiUrl, 
        token: payload.token || _state.token, 
        cid: payload.cid || _state.cid, 
        sharedIp: _state.sharedIp,
        sharedLocation: _state.sharedLocation,
        fetch: handleFetch 
    };
    if (payload.token) _state.token = payload.token;
    if (payload.cid) _state.cid = payload.cid;

    if (!payload.forceRefresh && cacheDur && _state.requestCache.has(cacheKey)) {
        const entry = _state.requestCache.get(cacheKey);
        if (Date.now() - entry.timestamp < cacheDur) {
            return self.postMessage({ action: successAction, payload: entry.data, originalPayload: payload });
        }
    }

    try {
        let headers = Utils.authHeaders(ctx.token);
        if (options.isFormData) delete headers['Content-Type'];
        let requestBody = options.body;
        if (requestBody && typeof requestBody === 'object' && !options.isFormData && headers['Content-Type'] === 'application/json') {
            requestBody = JSON.stringify(requestBody);
        }
        const geoHeaders = Utils.extractGeoHeaders(_state.sharedIp, _state.sharedLocation);
        let mergedOptions = { 
            ...options, 
            body: requestBody, 
            headers: { 
                ...headers, 
                ...geoHeaders, 
                ...(ctx.cid && { 'X-Client-ID': ctx.cid }), 
                ...(payload.captchaToken && { 'X-Captcha-Token': payload.captchaToken }), 
                ...options.headers 
            } 
        };

        if (mergedOptions.method === 'GET' || mergedOptions.method === 'HEAD') delete mergedOptions.body;

        // `network` from the configuration (Utils.networkSettings); a per-action override only ever lengthens it.
        const network = _state.network || { timeoutMs: CONSTANTS.NETWORK.TIMEOUT_MS, attempts: CONSTANTS.NETWORK.MAX_RETRIES };
        const retries = payload.skipRetries ? 1 : network.attempts;
        const requestTimeout = Math.max(network.timeoutMs, (CONSTANTS.TIMEOUT_OVERRIDES && CONSTANTS.TIMEOUT_OVERRIDES[actionName]) || 0);

        const response = await executeNetworkRequest(url, mergedOptions, retries, requestTimeout);

        if (await Utils.tenantSuspendedResponse(response)) {
            noteTenantSuspended(actionName, payload);
            return;
        }

        if (response.status === 401) {
            // When the caller declared an errorAction (e.g. login / SSO verify flows),
            // a 401 means bad credentials — NOT an expired session. Routing through
            // invalidToken would tear down any existing session unnecessarily and leave
            // the login Promise permanently pending. Fall through to parseFetchError so
            // the full response body is forwarded to the errorAction handler instead.
            if (!payload.errorAction) {
                self.postMessage({
                    action: 'invalidToken',
                    payload: { message: 'Invalid token/Session Expired' },
                    originalPayload: payload,
                    originalAction: successAction
                });
                throw new Error('InvalidToken');
            }
        }

        const newGeo = Utils.extractGeoHeadersFromResponse(response.headers);
        if (newGeo) {
            const hasIpChanged = _state.sharedIp !== newGeo.ip;
            const hasCountryChanged = _state.sharedLocation?.country !== newGeo.country;
            if (hasIpChanged || hasCountryChanged) {
                _state.sharedIp = newGeo.ip;
                _state.sharedLocation = newGeo;
                self.postMessage({ action: 'updateGeolocation', payload: newGeo });
            }
        }
        if (!_state.serverInfoCaptured) { 
            const serverGeoHeaders = Utils.extractServerHeaders(response.headers);
            if (serverGeoHeaders) {
                _state.serverInfoCaptured = true;
                self.postMessage({ action: 'updateServerInfo', payload: serverGeoHeaders });
            }
        }

        if (responseHandler) return responseHandler(response, successAction, payload);
        if (!response.ok) throw await Utils.parseFetchError(response);
        if (response.status === 204) return self.postMessage({ action: successAction, payload: {}, originalPayload: payload });

        Utils.assertJsonAnswer(response);
        const text = await response.text();
        let data = text ? JSON.parse(text) : {};
        if (data && data.dictionary) {
            const targetKey = data.posts ? 'posts' : 'data';
            if (data[targetKey]) data[targetKey] = Utils.deserializeData(data[targetKey], data.dictionary);
            delete data.dictionary;
        }
        if (data && data.data && typeof data.data === 'object' && !data.posts) data = data.data;

        if (cacheDur) {
            if (_state.requestCache.size >= CONSTANTS.CACHE_LIMIT) {
                const oldest = _state.requestCache.keys().next().value;
                _state.requestCache.delete(oldest);
            }
            _state.requestCache.set(cacheKey, { data, timestamp: Date.now() });
        }

        if (CONSTANTS.THREAD_WRITES.has(actionName)) {
            for (const key of Array.from(_state.requestCache.keys())) {
                if (/^(getComments|getReplies|getNested)\[/.test(key)) _state.requestCache.delete(key);
            }
        }

        if (actionName === 'getFollowingActivities' && data) {
            try {
                await interceptAndPersistActivities(data, 'polling');
            } catch (err) {
                handleLog(`Polling DB Persist Error: ${err.message}`, 'Worker', 'error', CONSTANTS.LOG_ICON);
            }
        }

        self.postMessage({ action: successAction, payload: data, originalPayload: payload });

    } catch (error) {
        const errorMsg = Core.toSafeString(error);
        if (error.message === 'InvalidToken') return;

        const isNetworkError = errorMsg.includes('Failed to fetch') || errorMsg.includes('NetworkRequestFailed') || errorMsg.includes('NetworkTimeout') || error.name === 'AbortError';
        
        if (actionName === 'checkHealth') return;
        
        if (isNetworkError && !CONSTANTS.REPORTED_NETWORK_FAILURES.has(actionName)) {
            return self.postMessage({ action: successAction, payload: null, originalPayload: payload, _silent_fail: true });
        }
        
        if (payload.errorAction) {
            // Prefer the parsed response body (error.details) over a plain message string.
            // This preserves structured fields like status, error_code, and message so that
            // the main-thread responseHandler can pattern-match the backend's error envelope
            // rather than receiving an opaque string that it cannot recognise as an error.
            const errorPayload = (error && error.details) ? error.details : { message: errorMsg };
            self.postMessage({ action: payload.errorAction, payload: errorPayload, originalPayload: payload });
        } else {
            self.postMessage({ action: 'error', payload: { action: actionName, message: errorMsg }, originalPayload: payload });
        }
    }
};

/**
 * Primary message dispatch loop for the Service Worker.
 *
 * Receives all `postMessage` calls from the main thread and routes them to the
 * appropriate handler. Actions are processed in priority order:
 *
 * 1. `init`                    — Stores the configuration and registers the worker plugins.
 * 2. `fetchProxy`              — Proxies an arbitrary same-origin request through `handleFetch`.
 * 3. `subscribePush` / `unsubscribePush` — Push subscription management via ApiEndpoints.
 * 4. `setSessionUser`          — Stores the authenticated user for activity persistence.
 * 5. `fetchActivitiesFromDB`   — Returns persisted activities for the current user.
 * 6. `saveActivity`            — Persists one or more activity items to IndexedDB.
 * 7. `checkPushSubscription`   — Checks whether a valid push subscription hash exists.
 * 8. `registerPushSuccess`     — Stores a new push subscription hash after registration.
 * 9. `clearSessionData`        — Resets session-scoped state.
 * 10. `initSSE`                — Initialises the SSE connection and registers message handlers.
 * 11. `closeSSE`               — Gracefully closes the SSE connection.
 * 12. `processAvatar`          — Crops and converts an avatar image via WASM.
 * 13. `parseMarkdown`          — Converts a Markdown string to HTML via WASM.
 * 14. `ApiEndpoints[action]`   — Falls through to the generic ApiEndpoints dispatcher.
 *
 * @listens MessageEvent
 */
self.addEventListener('message', async (event) => {
    try {
        const { action, payload, originalAction } = event.data;

        if (action === 'init') {
            let cleanUrl = payload.apiUrl;
            if (cleanUrl && cleanUrl.endsWith('/')) cleanUrl = cleanUrl.slice(0, -1);
            _state.apiUrl         = cleanUrl;
            _state.cid            = payload.cid;
            _state.loginBaseUrl   = payload.loginBaseUrl || '';
            _state.token          = payload.token;
            _state.features       = payload.features || {};
            _state.plugins        = payload.plugins  || [];
            if (payload.tenantSuspended === true) _state.tenantSuspended = true;
            _state.network        = Utils.networkSettings(payload.network, {
                timeoutMs: CONSTANTS.NETWORK.TIMEOUT_MS,
                attempts: CONSTANTS.NETWORK.MAX_RETRIES
            });

            // Register the plugin manifest before any ensure* call so that
            // every subsequent lazy-load resolves the path from conf, not from
            // a hardcoded string.
            PluginRegistry.register(_state.plugins);
            ensureActivitiesDB();
            return;
        }

        if (action === 'fetchProxy') {
            const { endpoint, method, headers, body, responseAction } = payload;
            let fullUrl = '';
            if (typeof endpoint === 'string' && endpoint.startsWith('http')) {
                fullUrl = endpoint;
            } else if (typeof endpoint === 'string' && _state.apiUrl) {
                // Relative endpoints may carry their own query string (W9).
                const [path, ...query] = (endpoint.startsWith('/') ? endpoint : `/${endpoint}`).split('?');
                fullUrl = Utils.buildUrl(_state.apiUrl, path, query.join('?'));
            }

            // W8: the proxy sends the bearer token and X-Client-ID, so the final
            // URL (absolute or resolved from a relative endpoint) must stay on the
            // API or the configured login endpoint. See Utils.isAllowedProxyUrl.
            if (!Utils.isAllowedProxyUrl(fullUrl, [_state.apiUrl, _state.loginBaseUrl])) {
                handleLog(`fetchProxy blocked a request outside the API: ${fullUrl}`, 'Worker', 'error', CONSTANTS.LOG_ICON);
                self.postMessage({
                    action: payload.errorAction || responseAction || 'error',
                    payload: { error: true, message: 'Request blocked: origin not allowed.' },
                    originalPayload: payload
                });
                return;
            }

            const opts = { method, headers };
            if (method !== 'GET' && method !== 'HEAD' && body) opts.body = typeof body === 'object' ? JSON.stringify(body) : body;
            handleFetch('fetchProxy', fullUrl, opts, responseAction || 'proxySuccess', null, payload);
            return;
        }

        if (action === 'subscribePush' || action === 'unsubscribePush') {
            const ctx = {
                postMessage: (msg) => self.postMessage(msg),
                apiUrl: _state.apiUrl,
                token: payload.token || _state.token,
                cid: payload.cid || _state.cid,
                fetch: handleFetch
            };
            
            if (ApiEndpoints[action]) {
                handleLog(`Worker executing push action: ${action}`, 'Worker', 'info', '👷🛎️');
                ApiEndpoints[action](ctx, payload);
            } else {
                handleLog(`Push action ${action} not found in ApiEndpoints`, 'Worker', 'error', '👷🛎️');
            }
            return;
        }

        if (action === 'setSessionUser') {
            _state.currentUser = payload.user || null;
            return;
        }

        if (action === 'fetchActivitiesFromDB') {
            if (!_state.currentUser) {
                self.postMessage({ action: 'activitiesReturned', payload: [] });
                return;
            }
            try {
                const db = await ensureActivitiesDB();
                const data = db ? await db.getActivities(_state.currentUser) : [];
                self.postMessage({ action: 'activitiesReturned', payload: data });
            } catch (e) {
                handleLog(`DB Read Error: ${e.message}`, 'Worker', 'error', CONSTANTS.LOG_ICON);
                self.postMessage({ action: 'activitiesReturned', payload: [] });
            }
            return;
        }

        if (action === 'saveActivity') {
            if (_state.currentUser && payload) {
                ensureActivitiesDB().then(db => {
                    if (db) {
                        const items = Array.isArray(payload) ? payload : [payload];
                        db.addActivities(items, _state.currentUser)
                            .catch(e => handleLog(`Save Activity Error: ${e.message}`, 'Worker', 'error', CONSTANTS.LOG_ICON));
                    }
                });
            }
            return;
        }

        if (action === 'checkPushSubscription') {
            const db = await ensureActivitiesDB();
            const hash = (db && _state.currentUser) ? await db.getPushHash(_state.currentUser) : null;
            self.postMessage({ action: 'pushSubscriptionStatus', payload: { isValid: !!hash, hash } });
            return;
        }

        if (action === 'registerPushSuccess') {
            const db = await ensureActivitiesDB();
            if (db && _state.currentUser && payload.hash) {
                await db.savePushHash(_state.currentUser, payload.hash);
            }
            return;
        }

        if (action === 'clearSessionData') {
            // Drop the bearer kept since init; otherwise requests sent after a
            // logout fall back to it (payload.token || _state.token).
            _state.token = null;
            _state.currentUser = null;

            self.postMessage({ action: 'sessionCleared' });
            return;
        }

        if (action === 'initSSE') {
            // No live connection for a suspended tenant: the public API refuses it, and reconnecting would loop.
            if (_state.tenantSuspended) return;
            await ensureSSEService();
            if (!_getSSEService()) return;

            const ctx = { 
                token: payload.token || _state.token, 
                cid: payload.cid || _state.cid, 
                apiUrl: _state.apiUrl,
                sse: {
                    init: (p) => {
                         _getSSEService().init(_state.apiUrl, p, {
                            onOpen: () => self.postMessage({ action: 'sseConnected', payload: { status: 'open' } }),
                            onMessage: async (e) => {
                                try {
                                    const d = JSON.parse(e.data);
                                    // A cloud tenant with the resilience layer on also sends its handshake here; the
                                    // community widget has no use for it (the page drops it too).
                                    if (d.type !== 'resilience_handshake') await interceptAndPersistActivities(d, 'sse');

                                    self.postMessage({ action: 'SSE_MESSAGE', payload: d });
                                } catch (err) { 
                                    handleLog(`SSE Worker Error: ${err.message}`, 'Worker', 'error', CONSTANTS.LOG_ICON);
                                    self.postMessage({ action: 'SSE_MESSAGE', payload: { raw: e.data, error: err.message } }); 
                                }
                            },
                            onError: (rs) => self.postMessage({ action: 'sseError', payload: { readyState: rs } }),
                            onInitError: (e) => self.postMessage({ action: 'error', payload: { message: 'SSE Init Error', details: e.message } })
                        });
                    },
                    close: () => _getSSEService().close({ onClose: () => self.postMessage({ action: 'sseDisconnected' }) })
                }
            };
            ctx.sse.init(payload);
            return;
        }
        
        if (action === 'closeSSE') {
            await ensureSSEService();
            if (_getSSEService()) _getSSEService().close({ onClose: () => self.postMessage({ action: 'sseDisconnected' }) });
            return;
        }

        if (action === 'processAvatar') {
            try {
                await Core.ensureImageWasm();
                const resultCropBytes = process_image(payload.fileBytes, Math.floor(payload.cropData.x), Math.floor(payload.cropData.y), Math.floor(payload.cropData.width), Math.floor(payload.cropData.height), 'webp');
                const resultBytes = resize_to_max_width(resultCropBytes, payload.cropData.targetWidth);

                self.postMessage({ action: 'avatarProcessed', payload: { blob: new Blob([resultBytes], { type: 'image/webp' }), imageType: payload.imageType }, originalAction });
            } catch (e) { self.postMessage({ action: 'error', payload: { message: 'Image processing failed: ' + e.message } }); }
            return;
        }

        if (action === 'parseMarkdown') {
            try {
                await Core.ensureMarkdownWasm();
                // `flags` comes from the site's `richContent` (/config); without it the output is parse_markdown's.
                const html = _state.renderMarkdown(payload.text, payload.flags);
                self.postMessage({ action: 'markdownParsed', payload: { id: payload.id, html }, originalAction });
            } catch (e) { self.postMessage({ action: 'error', payload: { message: 'Markdown processing failed: ' + e.message } }); }
            return;
        }

        if (ApiEndpoints[action]) {
            const ctx = {
                postMessage: (msg) => self.postMessage(msg),
                apiUrl: _state.apiUrl,
                token: payload.token || _state.token,
                cid: payload.cid || _state.cid,
                fetch: handleFetch,
                handlers: {
                    commentResponse: async (response, successAction, originalPayload) => {
                        if (response.status === 401) {
                            return self.postMessage({ 
                                action: 'invalidToken', 
                                payload: { message: 'Invalid token' }, 
                                originalPayload, 
                                originalAction: successAction 
                            });
                        }
                        if (!response.ok) {
                            // A refused comment (validation, moderation, captcha, rate limit) must not be
                            // rendered or counted as created: report the server's message instead.
                            let body = {};
                            try { body = await response.json(); } catch (e) { body = {}; }
                            // A read-only cloud tenant refuses new comments and replies: the
                            // page closes its threads instead of showing an error.
                            if (Utils.commentRefusalAction(response.status, body, originalPayload.isEdit) === 'commentsClosed') {
                                return self.postMessage({
                                    action: 'commentsClosed',
                                    payload: {
                                        entityId: originalPayload.entityId,
                                        replyId: originalPayload.replyId,
                                        ...(originalPayload.view && { view: originalPayload.view })
                                    }
                                });
                            }
                            const message = body && typeof body.message === 'string' ? body.message : '';
                            return self.postMessage({
                                action: 'commentBlocked',
                                payload: {
                                    message,
                                    status: response.status,
                                    captcha: /captcha/i.test(message),
                                    entityId: originalPayload.entityId,
                                    replyId: originalPayload.replyId,
                                    isEdit: originalPayload.isEdit,
                                    text: originalPayload.isEdit ? undefined : originalPayload.comment,
                                    // The comments box in the page tags its requests; its answers go back to it.
                                    ...(originalPayload.view && { view: originalPayload.view })
                                }
                            });
                        }
                        const data = await response.json();
                        self.postMessage({ 
                            action: successAction, 
                            payload: { 
                                ...data, 
                                entityId: originalPayload.entityId,
                                replyId: originalPayload.replyId,
                                isEdit: originalPayload.isEdit,
                                ...(originalPayload.view && { view: originalPayload.view })
                            } 
                        });
                    }
                }
            };
            try {
                ApiEndpoints[action](ctx, payload);
            } catch (e) {
                self.postMessage({ action: 'error', payload: { message: 'Action Error', details: Core.toSafeString(e) } });
            }
        }
    } catch (globalError) {
        handleLog(globalError, 'Worker', 'error', CONSTANTS.LOG_ICON);
    }
});