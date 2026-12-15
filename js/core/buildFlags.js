/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/**
 * @module Core/BuildFlags
 * @description Build-time switches, replaced by @rollup/plugin-replace.
 *
 * `__QUELORA_THIRD_PARTY__` is `false` in the community build (`npm run build:community`, js/rollup.community.config.js)
 * and `true` in the CDN build (`npm run build:cdn`, the same configuration with `QUELORA_WITH_THIRD_PARTY=1`), the
 * files Quelora Cloud hosts for sites without WordPress. When it is `false`, the minifier drops the code that loads
 * scripts from, or calls, third-party hosts the self-hosted integrations never use: the social sign-in SDKs (Google,
 * Facebook, Apple) and the default hosts in the configuration (api.quelora.org, Emoji Mart on jsDelivr). Unbundled
 * source (the Node tests) has no replacement and keeps everything, as the CDN build does.
 */

/** @type {boolean} Whether the build keeps the third-party loaders and default hosts. */
export const THIRD_PARTY = typeof __QUELORA_THIRD_PARTY__ === 'undefined' || __QUELORA_THIRD_PARTY__ === true;
