/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/worker/utilsWorker.js */
/**
 * @module Worker/Utils
 * @description Utility helper functions for the Service Worker.
 * @version 7.3.0
 */

const getHeader = (headers, key) => {
    if (!headers) return null;
    if (typeof headers.get === 'function') {
        return headers.get(key);
    }
    const lowerKey = key.toLowerCase();
    for (const k in headers) {
        if (k.toLowerCase() === lowerKey) return headers[k];
    }
    return null;
};

export const Utils = {
    
    /**
     * Generates standard Authorization headers.
     */
    authHeaders(token) {
        const headers = {
            'Content-Type': 'application/json',
            'Accept': 'application/json'
        };
        if (token) {
            headers['Authorization'] = `Bearer ${token}`;
        }
        return headers;
    },

    /**
     * Safely extracts GeoIP headers from a response object.
     */
    extractGeoHeadersFromResponse(headers) {
        if (!headers) return null;
        const ip = getHeader(headers, 'X-IP') || getHeader(headers, 'x-ip');
        if (!ip) return null;

        return {
            ip: ip,
            country: getHeader(headers, 'X-Country'),
            countryCode: getHeader(headers, 'X-Country-Code'),
            region: getHeader(headers, 'X-Region'),
            city: getHeader(headers, 'X-City'),
            lat: getHeader(headers, 'X-Lat'),
            lon: getHeader(headers, 'X-Lon')
        };
    },

    extractServerHeaders(headers) {
        const country = getHeader(headers, 'X-Server-Country');
        const region = getHeader(headers, 'X-Server-Region');
        if (country) {
            return { country, region };
        }
        return null;
    },

    /**
     * Extracts Geo headers from internal state to inject into outgoing requests.
     */
    extractGeoHeaders(sharedIp, sharedLocation) {
        if (!sharedIp) return {};
        const headers = { 'X-IP': sharedIp };
        if (sharedLocation) {
            if (sharedLocation.country) headers['X-Country'] = sharedLocation.country;
            if (sharedLocation.countryCode) headers['X-Country-Code'] = sharedLocation.countryCode;
            if (sharedLocation.region) headers['X-Region'] = sharedLocation.region;
            if (sharedLocation.city) headers['X-City'] = sharedLocation.city;
            if (sharedLocation.lat) headers['X-Lat'] = sharedLocation.lat;
            if (sharedLocation.lon) headers['X-Lon'] = sharedLocation.lon;
        }
        return headers;
    },

    /**
     * Builds an API URL from the base, a path and query parameters (W9).
     *
     * For a normal base the result is exactly `${apiUrl}${path}?${query}`. A
     * WordPress site with plain permalinks exposes the API as
     * `https://site/?rest_route=/quelora/v1`: there the path is appended to the
     * `rest_route` parameter and the query parameters are added with `&`, since
     * a second `?` would end up inside `rest_route` and corrupt the route.
     *
     * @param {string} apiUrl - API base URL, without trailing slash.
     * @param {string} path   - Path starting with '/'.
     * @param {Object|URLSearchParams|string} [params] - Query parameters; a string is used as is.
     * @returns {string}
     */
    buildUrl(apiUrl, path, params) {
        const query = typeof params === 'string' ? params : new URLSearchParams(params || {}).toString();
        if (!apiUrl.includes('?')) return query ? `${apiUrl}${path}?${query}` : `${apiUrl}${path}`;

        const url = new URL(apiUrl);
        const route = url.searchParams.get('rest_route');
        if (route !== null) {
            url.searchParams.set('rest_route', `${route.replace(/\/+$/, '')}${path}`);
        } else {
            url.pathname = `${url.pathname.replace(/\/+$/, '')}${path}`;
        }
        new URLSearchParams(query).forEach((value, key) => url.searchParams.append(key, value));
        return url.toString();
    },

    /**
     * Number of network attempts allowed for a request (W10).
     *
     * Retries happen on a thrown error, which includes the client-side timeout,
     * so the server may already have processed the request. Only GET and HEAD
     * are safe to repeat; any other method gets a single attempt, otherwise a
     * slow POST (e.g. createComment) could be stored up to three times.
     *
     * @param {string} [method='GET'] - HTTP method of the request.
     * @param {number} maxAttempts    - Attempts allowed for idempotent requests.
     * @returns {number}
     */
    networkAttempts(method, maxAttempts) {
        const verb = String(method || 'GET').toUpperCase();
        return (verb === 'GET' || verb === 'HEAD') ? maxAttempts : 1;
    },

    /**
     * The per-attempt timeout and the attempts of idempotent requests, from the
     * `network` section of the configuration (`network.timeoutMs`,
     * `network.attempts`). A missing or out-of-range value keeps the default,
     * so a configuration without the section behaves as before. A host whose
     * API answers slowly (a PHP site booting per request) can ask for a longer
     * timeout and fewer attempts: a request that timed out may still be
     * running on the server, and repeating it only adds load.
     *
     * @param {Object|null|undefined} network - The `network` configuration.
     * @param {{timeoutMs: number, attempts: number}} defaults
     * @returns {{timeoutMs: number, attempts: number}}
     */
    networkSettings(network, defaults) {
        const pick = (value, min, max, fallback) => {
            const number = Number(value);
            return Number.isInteger(number) && number >= min && number <= max ? number : fallback;
        };
        const source = network && typeof network === 'object' ? network : {};
        return {
            timeoutMs: pick(source.timeoutMs, 1000, 60000, defaults.timeoutMs),
            attempts: pick(source.attempts, 1, 5, defaults.attempts),
        };
    },

    /**
     * Refuses an answer that is not JSON in a way that says why. A cloud tenant with the resilience layer on answers
     * with signed binary artifacts (`application/octet-stream`), which only the experimental resilience extension
     * reads; a site connected to the community widget must keep that layer off.
     *
     * @param {{ headers: { get: (name: string) => string|null } }} response
     * @returns {void}
     * @throws {Error} `SignedBinaryAnswer` for a binary artifact.
     */
    assertJsonAnswer(response) {
        const type = response?.headers?.get('content-type') || '';
        if (type.includes('octet-stream') || type.includes('resilience+bin')) throw new Error('SignedBinaryAnswer');
    },

    /**
     * Decides whether `fetchProxy` may send a request to `url` (W8).
     *
     * The proxy attaches the bearer token and X-Client-ID, so it may only reach
     * one of the configured bases (the API and the login endpoint). A target is
     * allowed when its origin equals the base origin exactly (scheme, host and
     * port; a string prefix test would let `https://api.example.com.evil.tld`
     * through for `https://api.example.com`) and its normalised path is the
     * base path or below it on a segment boundary (`/v1` allows `/v1/x`, not
     * `/v1x`; `..` segments are resolved by the URL parser before comparing).
     *
     * @param {string}   url          - Absolute target URL.
     * @param {string[]} allowedBases - Absolute base URLs; empty or invalid entries are ignored.
     * @returns {boolean}
     */
    isAllowedProxyUrl(url, allowedBases) {
        let target;
        try { target = new URL(url); } catch { return false; }
        if (target.protocol !== 'https:' && target.protocol !== 'http:') return false;

        return (allowedBases || []).some((base) => {
            if (typeof base !== 'string' || !base) return false;
            let allowed;
            try { allowed = new URL(base); } catch { return false; }
            if (allowed.origin !== target.origin) return false;
            const basePath = allowed.pathname.replace(/\/+$/, '');
            return basePath === '' || target.pathname === basePath || target.pathname.startsWith(`${basePath}/`);
        });
    },

    /**
     * Whether an answer says the site's cloud tenant is suspended: the public
     * API refuses every route of a suspended tenant with
     * `403 {"success": false, "code": "tenant_suspended", "message": "…"}` and
     * no data. Any other status or code is not a suspension.
     *
     * @param {number}  status - HTTP status.
     * @param {unknown} body   - The parsed body (anything).
     * @returns {boolean}
     */
    isTenantSuspended(status, body) {
        return status === 403 && !!body && typeof body === 'object' && body.code === 'tenant_suspended';
    },

    /**
     * Whether an answer says the site's cloud tenant is read-only (its plan
     * ended): the public API refuses only the
     * creation of comments and replies, with
     * `403 {"success": false, "code": "tenant_read_only", "message": "…"}`.
     * Any other status or code is not.
     *
     * @param {number}  status - HTTP status.
     * @param {unknown} body   - The parsed body (anything).
     * @returns {boolean}
     */
    isTenantReadOnly(status, body) {
        return status === 403 && !!body && typeof body === 'object' && body.code === 'tenant_read_only';
    },

    /**
     * What the page is told of a comment the API did not accept: `commentsClosed`
     * when the creation of a comment or a reply met a read-only tenant (the
     * thread then shows its closed state, without an error or a retry), and
     * `commentBlocked` for anything else, edits included (a read-only tenant
     * keeps them open).
     *
     * @param {number}  status - HTTP status.
     * @param {unknown} body   - The parsed body (anything).
     * @param {boolean} isEdit - Whether the request was an edit.
     * @returns {'commentsClosed'|'commentBlocked'}
     */
    commentRefusalAction(status, body, isEdit) {
        return !isEdit && this.isTenantReadOnly(status, body) ? 'commentsClosed' : 'commentBlocked';
    },

    /**
     * Whether a fetch Response is the suspended tenant's refusal. Reads a clone
     * of the body, and only for a 403, so the caller can still read the
     * response; never throws.
     *
     * @param {Response} response
     * @returns {Promise<boolean>}
     */
    async tenantSuspendedResponse(response) {
        if (!response || response.status !== 403) return false;
        try {
            const source = typeof response.clone === 'function' ? response.clone() : response;
            const text = await source.text();
            return this.isTenantSuspended(response.status, text ? JSON.parse(text) : null);
        } catch {
            return false;
        }
    },

    hashPayload(payload) {
        if (!payload) return 'void';
        try {
            return JSON.stringify(payload).split('').reduce((a, b) => {
                a = ((a << 5) - a) + b.charCodeAt(0);
                return a & a;
            }, 0);
        } catch (e) {
            return 'error';
        }
    },

    async parseFetchError(response) {
        const errorInfo = {
            status: response.status,
            statusText: response.statusText,
            url: response.url
        };
        try {
            const text = await response.text();
            if (text) {
                try {
                    const json = JSON.parse(text);
                    // Error bodies come as {message}, {error: "text"} or {error: {message}}; a message must stay a string.
                    const nested = json && typeof json.error === 'object' && json.error !== null ? json.error.message : null;
                    const plain = json && typeof json.error === 'string' ? json.error : null;
                    errorInfo.message = (json && typeof json.message === 'string' && json.message) || nested || plain || response.statusText;
                    errorInfo.details = json;
                } catch {
                    errorInfo.message = text;
                }
            } else {
                errorInfo.message = response.statusText;
            }
        } catch (e) {
            errorInfo.message = 'Network error or unable to read response';
        }
        return errorInfo;
    },

    /**
     * Deserializes optimized/compressed data using a dictionary RECURSIVELY.
     * Transforms keys like "1", "2" into "entityId", "views", etc.
     * Handles deep nesting (e.g. comments -> list -> items -> profile).
     */
    deserializeData(data, dictionary) {
        // Base validation
        if (typeof data !== 'object' || data === null) {
            return data;
        }
        
        if (!dictionary) return data;

        if (Array.isArray(data)) {
            return data.map(item => this.deserializeData(item, dictionary));
        } 

        else {
            const decompressed = {};
            for (const key in data) {
                if (Object.prototype.hasOwnProperty.call(data, key)) {
                    const translatedKey = dictionary[String(key)] || key;

                    decompressed[translatedKey] = this.deserializeData(data[key], dictionary);
                }
            }
            return decompressed;
        }
    }
};