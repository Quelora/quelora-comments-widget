/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/core/remoteConfig.js */
/**
 * @module Core/RemoteConfig
 * @description Fetches, caches, and restores widget configuration from the public API.
 *
 * Strategy:
 *  1. Read from localStorage (encrypted with AES-GCM keyed by CID).
 *     - If fresh (< FRESHNESS_MS): apply immediately. Past REVALIDATE_MS, fetch
 *       again in the background and store the answer for the next boot (W20),
 *       so a change made where the page cannot see it (the cloud portal)
 *       reaches the visitor within minutes, whatever page cache serves the page.
 *     - If stale: attempt network refresh in the foreground.
 *       - On success: persist new config, apply.
 *       - On failure: apply stale config (resilience — system still boots).
 *  2. No localStorage entry: fetch is mandatory.
 *     - On success: persist and apply.
 *     - On failure: throw — init() is blocked (no reasonable fallback exists).
 *
 * Host hints (W5, all optional, read from the inline `window.QUELORA_CONFIG`):
 *  - `bootstrapConfig`: a complete config object printed by the host. It is
 *    applied as is, without the network and without storing it (the host
 *    prints it on every page, so a stored copy would never be read).
 *  - `configVersion`: when it differs from the cached `config.configVersion`,
 *    the cache is treated as stale, so admin changes apply on the next load
 *    instead of up to one hour later. A fetched config without a
 *    `configVersion` of its own (the cloud `/config`) is stored with the
 *    page's value (W19), so the next boot with the same value uses the cache
 *    for its hour instead of fetching `/config` again.
 *  - `overrides` is applied by the entry module after this function returns.
 *
 * The CID is used as the encryption secret. It is always available as the
 * minimum required field in window.QUELORA_CONFIG, so no auth token is needed.
 * SecurityModule (AES-GCM + PBKDF2) provides authenticated encryption, which
 * prevents both reading and tampering of the stored payload.
 *
 * @version 1.0.0
 */
import handleLog from './logs.js';

const STORAGE_KEY    = 'ql_widget_config';
const FRESHNESS_MS   = 60 * 60 * 1000; // 1 hour
const REVALIDATE_MS  = 5 * 60 * 1000;  // 5 minutes (W20)
const FETCH_TIMEOUT  = 5000;            // 5 seconds
const LOG_ICON       = '⚙️';
const LOG_CONTEXT    = 'RemoteConfig';

/** What `_fetch` returns when the public API refuses the site's suspended cloud tenant. */
const TENANT_SUSPENDED = Object.freeze({ tenantSuspended: true });

// =============================================================================
// PRIVATE HELPERS
// =============================================================================

/**
 * Fetches the widget configuration from the public API.
 *
 * @param {string} cid    - Client identifier, sent as X-Client-Id header.
 * @param {string} apiUrl - Base URL of the public API.
 * @returns {Promise<Object|null>} Config object, TENANT_SUSPENDED when the public API answered
 *          `403 {"code": "tenant_suspended"}`, or null on any other failure.
 */
const _fetch = async (cid, apiUrl) => {
    try {
        const controller = new AbortController();
        const timeoutId  = setTimeout(() => controller.abort(), FETCH_TIMEOUT);

        const response = await fetch(`${apiUrl}/config`, {
            headers: { 'X-Client-Id': cid },
            signal:  controller.signal
        });

        clearTimeout(timeoutId);

        if (!response.ok) {
            handleLog(`/config returned ${response.status}`, LOG_CONTEXT, 'warn', LOG_ICON);
            if (response.status === 403) {
                try {
                    const body = await response.json();
                    if (body && typeof body === 'object' && body.code === 'tenant_suspended') return TENANT_SUSPENDED;
                } catch {
                    // Not JSON: an ordinary failure.
                }
            }
            return null;
        }

        return await response.json();
    } catch (error) {
        handleLog(error, `${LOG_CONTEXT}._fetch`, 'warn', LOG_ICON);
        return null;
    }
};

/**
 * Encrypts and persists the config payload in localStorage.
 * Stored without a StorageModule TTL — freshness is managed via the
 * embedded `fetchedAt` timestamp so stale entries survive for resilience.
 *
 * @param {Object}        config          - The raw config object from the API.
 * @param {string}        cid             - Used as the AES-GCM encryption secret.
 * @param {object}        StorageModule
 * @param {object}        SecurityModule
 */
const _persist = async (config, cid, StorageModule, SecurityModule) => {
    try {
        const payload   = JSON.stringify({ config, fetchedAt: Date.now() });
        const encrypted = await SecurityModule.encrypt(payload, cid);
        if (encrypted) {
            StorageModule.setLocalItem(STORAGE_KEY, encrypted);
            handleLog('Widget config persisted.', LOG_CONTEXT, 'log', LOG_ICON);
        }
    } catch (error) {
        // Non-fatal: if storage fails the config is still applied in-memory.
        handleLog(error, `${LOG_CONTEXT}._persist`, 'warn', LOG_ICON);
    }
};

/**
 * The fetched config as it is stored and applied: when it carries no
 * `configVersion` of its own and the page sent one, the page's value is added
 * (W19). Without it, the cached copy never matches the page's value and every
 * boot fetches `/config` again. A config with its own version is unchanged.
 *
 * @param {Object}             config        - The config fetched from the API.
 * @param {string|number|null} configVersion - The page's `configVersion`, if any.
 * @returns {Object}
 */
const _withPageVersion = (config, configVersion) => {
    const pageHasVersion = configVersion != null && configVersion !== '';
    const configHasVersion = config.configVersion != null && config.configVersion !== '';
    if (!pageHasVersion || configHasVersion) return config;
    return { ...config, configVersion };
};

/**
 * Reads and decrypts the stored config entry.
 *
 * @param {string} cid            - Decryption secret.
 * @param {object} StorageModule
 * @param {object} SecurityModule
 * @returns {Promise<{ config: Object, fetchedAt: number }|null>}
 */
const _readCache = async (cid, StorageModule, SecurityModule) => {
    try {
        const raw = StorageModule.getLocalItem(STORAGE_KEY);
        if (!raw) return null;

        const decrypted = await SecurityModule.decrypt(raw, cid);
        if (!decrypted) {
            handleLog('Cache decryption failed. Purging.', LOG_CONTEXT, 'warn', LOG_ICON);
            StorageModule.removeLocalItem(STORAGE_KEY);
            return null;
        }

        return JSON.parse(decrypted);
    } catch (error) {
        handleLog(error, `${LOG_CONTEXT}._readCache`, 'warn', LOG_ICON);
        StorageModule.removeLocalItem(STORAGE_KEY);
        return null;
    }
};

/**
 * Fetches `/config` in the background and stores the answer for the next boot
 * (W20); the config of this boot is not changed. A failure or a suspended
 * tenant keeps the cached copy: the next foreground fetch handles them.
 *
 * @param {string}             cid
 * @param {string}             apiUrl
 * @param {string|number|null} configVersion - The page's `configVersion`, if any.
 * @param {object}             StorageModule
 * @param {object}             SecurityModule
 * @returns {Promise<void>} Never rejects.
 */
const _revalidate = async (cid, apiUrl, configVersion, StorageModule, SecurityModule) => {
    const fetched = await _fetch(cid, apiUrl);
    if (!fetched || fetched === TENANT_SUSPENDED) return;
    await _persist(_withPageVersion(fetched, configVersion), cid, StorageModule, SecurityModule);
};

// =============================================================================
// PUBLIC API
// =============================================================================

/**
 * Bootstraps the remote configuration before the widget initialises.
 * Must be awaited as the first step inside `Quelora.init()`, after CID and
 * apiUrl are read from the minimal local window.QUELORA_CONFIG.
 *
 * On success, `ConfModule.updateConfig(remoteConfig)` is called so that
 * every subsequent `ConfModule.get()` call in the rest of `init()` reflects
 * the full server-side configuration.
 *
 * On irrecoverable failure (no cache + unreachable server), throws so that
 * `init()` halts and the widget does not boot with default/incomplete config.
 *
 * A suspended cloud tenant (the public API answers `403 {"code":
 * "tenant_suspended"}`) is not such a failure: the widget boots with the
 * cached config, or with none, stores nothing, and the result says so, so the
 * page shows one neutral message in the thread and sends nothing more.
 *
 * @param {string} cid           - Client identifier (from minimal local config).
 * @param {string} apiUrl        - API base URL (from minimal local config).
 * @param {object} StorageModule - Widget storage abstraction.
 * @param {object} ConfModule    - Widget configuration module.
 * @param {object} SecurityModule- Widget cryptography module.
 * @param {object} [hostConfig={}] - The inline `window.QUELORA_CONFIG` (host hints above).
 * @returns {Promise<{tenantSuspended: boolean}>}
 * @throws {Error} When no config is available from either cache or network.
 */
const bootstrapRemoteConfig = async (cid, apiUrl, StorageModule, ConfModule, SecurityModule, hostConfig = {}) => {
    const { bootstrapConfig, configVersion } = hostConfig || {};

    if (bootstrapConfig && typeof bootstrapConfig === 'object' && !Array.isArray(bootstrapConfig)) {
        // Not stored: every page of such a host prints the body again, so a stored copy is never read, and
        // encrypting it costs every boot a key derivation. An older copy is dropped, so a later boot without
        // the hint (a host switched to the remote config) cannot fall back to this host's body.
        handleLog('Using host bootstrap config.', LOG_CONTEXT, 'log', LOG_ICON);
        StorageModule.removeLocalItem(STORAGE_KEY);
        ConfModule.updateConfig(bootstrapConfig);
        return { tenantSuspended: false };
    }

    const cached = await _readCache(cid, StorageModule, SecurityModule);

    if (cached) {
        const versionChanged = configVersion != null && configVersion !== '' && cached.config?.configVersion !== configVersion;
        const isFresh = !versionChanged && (Date.now() - cached.fetchedAt) < FRESHNESS_MS;

        if (isFresh) {
            handleLog('Using fresh cached config.', LOG_CONTEXT, 'log', LOG_ICON);
            ConfModule.updateConfig(cached.config);
            if ((Date.now() - cached.fetchedAt) >= REVALIDATE_MS) {
                void _revalidate(cid, apiUrl, configVersion, StorageModule, SecurityModule);
            }
            return { tenantSuspended: false };
        }

        // Stale: attempt a foreground refresh.
        handleLog('Cached config is stale. Refreshing.', LOG_CONTEXT, 'log', LOG_ICON);
        const fetched = await _fetch(cid, apiUrl);

        if (fetched === TENANT_SUSPENDED) {
            handleLog('Tenant suspended. Booting with the cached config.', LOG_CONTEXT, 'warn', LOG_ICON);
            ConfModule.updateConfig(cached.config);
            return { tenantSuspended: true };
        }

        if (fetched) {
            const versioned = _withPageVersion(fetched, configVersion);
            await _persist(versioned, cid, StorageModule, SecurityModule);
            ConfModule.updateConfig(versioned);
            return { tenantSuspended: false };
        }

        // Refresh failed — boot with stale config (resilience).
        handleLog('Refresh failed. Booting with stale config.', LOG_CONTEXT, 'warn', LOG_ICON);
        ConfModule.updateConfig(cached.config);
        return { tenantSuspended: false };
    }

    // No cache: fetch is mandatory.
    handleLog('No cached config. Fetching from API.', LOG_CONTEXT, 'log', LOG_ICON);
    const fetched = await _fetch(cid, apiUrl);

    if (fetched === TENANT_SUSPENDED) {
        // No config to apply: the widget boots on its defaults only to say that comments are unavailable.
        handleLog('Tenant suspended. Booting without a config.', LOG_CONTEXT, 'warn', LOG_ICON);
        ConfModule.updateConfig({});
        return { tenantSuspended: true };
    }

    if (fetched) {
        const versioned = _withPageVersion(fetched, configVersion);
        await _persist(versioned, cid, StorageModule, SecurityModule);
        ConfModule.updateConfig(versioned);
        return { tenantSuspended: false };
    }

    throw new Error(
        'Widget configuration unavailable: server unreachable and no local cache found. ' +
        'Ensure the API is accessible on first load.'
    );
};

export default bootstrapRemoteConfig;
