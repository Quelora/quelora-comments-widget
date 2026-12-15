/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */
/**
 * @module Services/SSE
 * @description Server-Sent Events handler with Reference Counting (Intent-based).
 * Decouples the Transport Layer from the User Session, enabling Anonymous/Public streams.
 * Refactored to expose the register() entry point for the Dynamic Plugin Registry.
 * @version 3.3.0 (Plugin Registry Ready)
 */

import CoreModule from '../../core/core.js';
import ConfModule from '../../core/conf.js';
import SessionModule from '../../core/session.js';
import { eventBus } from '../../core/event.js';
import handleLog from '../../core/logs.js'; 

handleLog('Module Parsed & Loaded into Memory.', 'SSE-FILE', 'log', '🔌');

let _isInitialized = false;
let _isNetworkApproved = typeof navigator !== 'undefined' ? navigator.onLine : true;
let _connectionState = 'disconnected'; 
const _activeIntents = new Set();

const SSEModule = {
    init: () => {
        if (_isInitialized) return;
        _isInitialized = true;

        handleLog(`Init() called. Network: ${_isNetworkApproved ? 'ONLINE' : 'OFFLINE'}`, 'SSE-CORE', 'log', '🔌');

        eventBus.on('OFFLINE_MODE', () => {
            handleLog("Event: OFFLINE_MODE.", 'SSE-CORE', 'log', '🔌');
            _isNetworkApproved = false;
            SSEModule._physicalDisconnect();
        });

        eventBus.on('ONLINE_MODE', () => {
            handleLog("Event: ONLINE_MODE.", 'SSE-CORE', 'log', '🔌');
            _isNetworkApproved = true;
            if (_activeIntents.size > 0) {
                handleLog(`Auto-Resume for intents: [${Array.from(_activeIntents)}]`, 'SSE-CORE', 'log', '🔌');
                SSEModule._negotiateConnection();
            }
        });

        eventBus.on('REQUEST_REALTIME_CONNECTION', (payload) => {
            const source = payload?.source || 'unknown';
            handleLog(`Event: REQUEST_REALTIME from '${source}'`, 'SSE-CORE', 'log', '🔌');
            SSEModule.addIntent(source);
        });

        eventBus.on('RELEASE_REALTIME_CONNECTION', (payload) => {
            const source = payload?.source || 'unknown';
            handleLog(`Event: RELEASE_REALTIME from '${source}'`, 'SSE-CORE', 'log', '🔌');
            SSEModule.removeIntent(source);
        });

        eventBus.on('SESSION_ESTABLISHED', () => {
            handleLog("Event: SESSION_ESTABLISHED.", 'SSE-CORE', 'log', '🔌');
            SSEModule.addIntent('session');
        });

        eventBus.on('SESSION_CLEARED', () => {
            handleLog("Event: SESSION_CLEARED.", 'SSE-CORE', 'log', '🔌');
            SSEModule.removeIntent('session');
        });

        eventBus.on('sseConnected', async () => {
            handleLog("Connected Established", 'SSE-CORE', 'info', '🔌');
            _connectionState = 'connected';
            const { default: NotificationModule } = await import('../../modules/notifications/notifications.js');
            if (NotificationModule) NotificationModule.setRealtimeActive(true);
        });

        eventBus.on('sseError', async (payload) => {
            const msg = payload.payload || payload;
            if (_connectionState !== 'disconnected') {
                handleLog(`Signal: ${msg?.readyState}`, 'SSE-CORE', 'log', '🔌');
            }
            if (msg && msg.readyState === 2) { 
                _connectionState = 'disconnected';
                const { default: NotificationModule } = await import('../../modules/notifications/notifications.js');
                NotificationModule.setRealtimeActive(false);
            }
        });

        eventBus.on('sseDisconnected', async () => {
            handleLog('Disconnected confirmed by Worker.', 'SSE-CORE', 'log', '🔌');
            _connectionState = 'disconnected';
            const { default: NotificationModule } = await import('../../modules/notifications/notifications.js');
            NotificationModule.setRealtimeActive(false);
        });

        eventBus.on('sseTicketFetched', (payload) => {
            const msg = payload.payload || payload;
            if (msg && msg.ticket) {
                handleLog('Ticket received. Opening tunnel...', 'SSE-CORE', 'log', '🔌');
                SSEModule._finalizeConnection(msg.ticket);
            } else {
                handleLog('Failed to fetch ticket.', 'SSE-CORE', 'warn', '🔌');
                _connectionState = 'disconnected';
            }
        });
    },

    addIntent: (source) => {
        if (!_isInitialized) SSEModule.init();
        _isNetworkApproved = navigator.onLine;

        if (_activeIntents.has(source)) {
            if (_isNetworkApproved && _connectionState === 'disconnected') {
                handleLog(`Intent '${source}' exists but disconnected. Retrying...`, 'SSE-CORE', 'log', '🔌');
                SSEModule._negotiateConnection();
            }
            return;
        }

        _activeIntents.add(source);
        handleLog(`(+) Intent Added: '${source}'. Active: [${Array.from(_activeIntents)}]`, 'SSE-CORE', 'log', '🔌');

        if (_activeIntents.size >= 1) {
            SSEModule._negotiateConnection();
        }
    },

    removeIntent: (source) => {
        if (!_activeIntents.has(source)) return;

        _activeIntents.delete(source);
        handleLog(`(-) Intent Removed: '${source}'. Remaining: [${Array.from(_activeIntents)}]`, 'SSE-CORE', 'log', '🔌');

        if (_activeIntents.size === 0) {
            handleLog("Zero intents. Closing...", 'SSE-CORE', 'log', '🔌');
            SSEModule._physicalDisconnect();
        }
    },

    _negotiateConnection: () => {
        if (!_isNetworkApproved) {
            handleLog("Network offline. Stalling negotiation.", 'SSE-CORE', 'warn', '🔌');
            return;
        }

        if (_connectionState === 'negotiating' || _connectionState === 'connected') return;

        _connectionState = 'negotiating';
        const endpoint = ConfModule.get('sse.ticketEndpoint', '/notifications/ticket');
        const token = SessionModule.getTokenIfAvailable(); 
        
        handleLog(`Negotiating Ticket. Auth Mode: ${token ? 'Authenticated' : 'Anonymous'}`, 'SSE-CORE', 'log', '🔌');

        CoreModule.postWorkerMessage({
            action: 'fetchProxy',
            payload: {
                endpoint: endpoint,
                method: 'POST',
                responseAction: 'sseTicketFetched',
                token: token 
            }
        });
    },

    _finalizeConnection: (ticket) => {
        if (!_isNetworkApproved) return;
        const streamEndpoint = ConfModule.get('sse.streamEndpoint', '/notifications/stream');
        
        CoreModule.postWorkerMessage({
            action: 'initSSE',
            payload: {
                endpoint: streamEndpoint,
                ticket: ticket,
                cid: ConfModule.get('cid') 
            }
        });
    },

    _physicalDisconnect: async () => {
        if (_connectionState === 'disconnected') return;
        CoreModule.postWorkerMessage({ action: 'closeSSE' });
        _connectionState = 'disconnected';
        try {
            const { default: NotificationModule } = await import('../../modules/notifications/notifications.js');
            NotificationModule.setRealtimeActive(false);
        } catch (e) {}
    }
};

export default SSEModule;

/**
 * Entry point for the new Dynamic Plugin Registry architecture.
 * This is detected and executed by `loadPlugins` in `quelora-app.js`.
 * * @param {object} context - The application context injected by the loader.
 */
export async function register(context) {
    SSEModule.init();

    // Make the module globally available as expected by the new architecture
    if (window.QueloraApp && window.QueloraApp.Modules) {
        window.QueloraApp.Modules.SSEService = SSEModule;
    }
}