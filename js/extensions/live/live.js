/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/**
 * @module Extensions/Live
 * @description Live mode as an optional UI module of the community build (`extensions/live.js`).
 *
 * The app imports this chunk only when `/config` lists it in `plugins.ui`; a host lists it when its server runs the
 * live WebSocket (`/ws/live`), as Quelora Cloud does for a site whose plan includes live mode. The chunk registers the
 * WebSocket client as `Modules.LiveService` (read by `CoreModule.checkLiveCapability`, which also needs
 * `features.sse`), puts the live UI functions on `UiModule` (the comments module calls them there) and adds its
 * stylesheet, `extensions/live.css`. Nothing of it is requested otherwise.
 */

import handleLog from '../../core/logs.js';
import UiModule from '../../ui/ui.js';
import LiveChatClient from './live.client.js';
import * as LiveUI from './live.ui.js';

const STYLESHEET_ID = 'ql-live-css';

/** The live UI functions the comments module calls on `UiModule`. */
const LiveUIModule = Object.freeze({
    setLiveModeUI: LiveUI.setLiveModeUI,
    renderLiveStats: LiveUI.renderLiveStats,
    createLiveReactionBar: LiveUI.createLiveReactionBar,
    removeLiveReactionBar: LiveUI.removeLiveReactionBar,
    showReactionAnimation: LiveUI.showReactionAnimation,
});

/**
 * Adds the chunk's stylesheet (`extensions/live.css` next to this file, with this file's `?ver=`).
 */
function addStylesheet() {
    if (document.getElementById(STYLESHEET_ID)) return;
    try {
        const own = new URL(import.meta.url);
        const href = new URL('./live.css', own);
        href.search = own.search;
        const link = document.createElement('link');
        link.id = STYLESHEET_ID;
        link.rel = 'stylesheet';
        link.href = href.href;
        document.head.appendChild(link);
    } catch (error) {
        handleLog(error, 'Live.addStylesheet', 'error', '🔴');
    }
}

/**
 * The plugin contract of `core/quelora-app.js` (`loadPlugins`): called once with the app's context.
 */
export async function register() {
    addStylesheet();
    Object.assign(UiModule, LiveUIModule);
    if (window.QueloraApp?.Modules) {
        window.QueloraApp.Modules.LiveService = LiveChatClient;
        window.QueloraApp.Modules.LiveUI = LiveUIModule;
    }
}
