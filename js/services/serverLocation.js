/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/**
 * @module Services/ServerLocation
 * @description Stores the location the API reports in its response headers (relayed by the worker as
 * `updateGeolocation`) under the key the comment list reads for its latency margins. No network request: the
 * widget never asks a GeoIP service; the location always comes from the API.
 */
import StorageModule from '../core/storage.js';

/** localStorage key of the cached location, read by comments.js. */
export const STORAGE_KEY = 'ql_user_location';

/**
 * Persists server-provided location data.
 *
 * @param {object} serverData - Location fields from the API's response headers; ignored without `ip`.
 * @returns {object|undefined} The stored location, or `undefined` when `serverData` has no IP.
 */
export function saveServerLocation(serverData) {
    if (!serverData?.ip) return;

    const location = {
        country:     serverData.country     ?? null,
        region:      serverData.region      ?? null,
        city:        serverData.city        ?? null,
        ip:          serverData.ip,
        countryCode: serverData.countryCode ?? null,
        lat:         serverData.lat         ?? null,
        lon:         serverData.lon         ?? null,
        timestamp:   Date.now(),
        provider:    serverData.provider    ?? 'server'
    };

    StorageModule.setLocalItem(STORAGE_KEY, JSON.stringify(location));
    return location;
}
