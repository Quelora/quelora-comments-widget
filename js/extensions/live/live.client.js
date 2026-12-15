/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/**
 * @module Service/Live
 * @description WebSocket Client for Live Chat features.
 * Refactored for Dynamic Plugin Registry.
 * @version 2.5.0
 */

import SessionModule from '../../core/session.js';
import UtilsModule from '../../core/utils.js';
import CommentsModule from '../../modules/comments/comments.js';
import UiModule from '../../ui/ui.js';
import I18n from '../../core/i18n.js';
import CoreModule from '../../core/core.js';
import { eventBus } from '../../core/event.js';
import handleLog from '../../core/logs.js'; 

const RECONNECT_BASE_INTERVAL = 1000;
const MAX_RECONNECT_INTERVAL = 30000;
const MAX_RECONNECT_ATTEMPTS = 10;
const CONNECTION_TIMEOUT = 10000;
const LOADING_SCREEN_SIMULATION_DURATION = 5000;

class LiveChatClient {
    constructor(dependencies) {
        this.cid = dependencies.cid;
        this.wsUrl = dependencies.wsUrl;
        this.socket = null;
        this.entityMap = new Map();
        this.typingTimeout = null;
        this.isConnected = false;
        this.isAuthenticated = false; 
        this.isConnecting = false;
        this.connectionPromise = null;
        this.activeEntityId = null;
        this.reconnectAttempts = 0;
        this.reconnectTimeout = null;
        this.isExplicitlyClosed = false;
        
        this.liveModalCountdownInterval = null;
        this.liveModalCloseTimeout = null;
        
        this.loadingTextTimeouts = [];
        this.loadingScreenElement = null;
        this.messageQueue = [];

        /** A view of one entity's live thread other than the drawer (the comments box in the page), or null. */
        this.view = null;
        /** That view's state: 'loading', 'error', 'countdown' or 'hidden' (live, nothing in front). */
        this.viewState = 'hidden';
        
        if (typeof dependencies.initialOfflineState === 'boolean') {
            this.isDegraded = dependencies.initialOfflineState;
        } else {
            this.isDegraded = !navigator.onLine;
        }

        this._handleOfflineMode = () => this.updateNetworkState(true);
        this._handleOnlineMode = () => this.updateNetworkState(false);

        this._bindToEventBus();

        this.onStatusChange = dependencies.onConnectionStatusChange || ((status) => handleLog(`Connection status: ${status ? 'OPEN' : 'CLOSED'}`, 'LiveChatClient.onStatusChange', 'info'));
        this.onLiveEnd = dependencies.onLiveEnd || ((entityId) => handleLog(`Live session for entity ${entityId} ended.`, 'LiveChatClient.onLiveEnd', 'info'));
    }

    updateNetworkState(isOffline) {
        this.isDegraded = isOffline;
        if (isOffline) {
            if (this.reconnectTimeout) {
                UtilsModule.cancelTimeout(this.reconnectTimeout);
                this.reconnectTimeout = null;
            }
            if (this.isConnecting || (this.loadingScreenElement && this.loadingScreenElement.dataset.overlayState === 'loading')) {
                this._clearLoadingTimeouts();
                this._showLiveLoadingScreen('error');
                this._updateLiveLoadingText(null, I18n.getTranslation('serviceUnavailableOffline') || "Offline Mode");
            }
        }
    }

    _bindToEventBus() {
        eventBus.on('OFFLINE_MODE', this._handleOfflineMode);
        eventBus.on('ONLINE_MODE', this._handleOnlineMode);
    }

    destroy() {
        this.close();

        eventBus.off('OFFLINE_MODE', this._handleOfflineMode);
        eventBus.off('ONLINE_MODE', this._handleOnlineMode);

        if (this.loadingScreenElement) {
            this.loadingScreenElement.remove();
            this.loadingScreenElement = null;
        }
        
        this.entityMap.clear();
        this.messageQueue = [];
        this._clearLoadingTimeouts();
    }

    /**
     * Shows one entity's live thread in a view of its own instead of the drawer: the comments box in the page
     * (`ui/inlineBox/inlineBox.live.js`). While it is attached, its entity's states (connecting, an error, the
     * countdown), messages, statistics and end go to it, and the drawer's loading screen is not used.
     *
     * @param {{ entityId: string, status: Function, statusText: Function, countdown: Function, message: Function,
     *           stats: Function, ended: Function, refused?: Function }} view
     */
    attachView(view) {
        this.view = view || null;
        this.viewState = 'hidden';
    }

    /** Detaches a view (only that one, when given). */
    detachView(view = null) {
        if (!view || this.view === view) {
            this.view = null;
            this.viewState = 'hidden';
        }
    }

    /** The attached view when it shows the entity (the active one by default), else null: the drawer. */
    _view(entityId = this.activeEntityId) {
        return this.view && entityId && this.view.entityId === entityId ? this.view : null;
    }

    _clearLoadingTimeouts() {
        this.loadingTextTimeouts.forEach(t => UtilsModule.cancelTimeout(t));
        this.loadingTextTimeouts = [];
    }

    _createLoadingScreen() {
        const existingOverlay = document.getElementById('ql-live-loading-overlay');
        if (existingOverlay) {
            existingOverlay.remove();
        }

        const drawerElement = UiModule.commentsDrawerUI.element;
        if (!drawerElement) return;

        this.loadingScreenElement = UiModule.createElementUI({
            tag: 'div',
            attributes: { id: 'ql-live-loading-overlay', 'data-overlay-state': 'loading' },
            innerHTML: `
                <button class="ql-live-overlay-close ql-btn">
                    <span class="ql-icons-outlined">close</span>
                </button>
                <div class="bg"></div>
                <div class="bg bg2"></div>
                <div class="bg bg3"></div>
                <div class="ql-live-loading-content">
                    <div class="ql-live-loading-spinner" style="display: none;"></div><div id="ql-live-loading-text" class="t"></div><div id="ql-live-countdown-display"></div>
                </div>
                <div class="ql-live-loading-footer">Quelora Live</div>
            `
        });

        const closeButton = this.loadingScreenElement.querySelector('.ql-live-overlay-close');
        if (closeButton) {
            closeButton.addEventListener('click', () => {
                this._hideLiveLoadingScreen();
                UiModule.commentsDrawerUI.close();
                if (this.liveModalCountdownInterval) {
                    clearInterval(this.liveModalCountdownInterval);
                    this.liveModalCountdownInterval = null;
                }
            });
        }

        const drawerContent = drawerElement.querySelector('.drawer-content');
        if (drawerContent) {
            drawerContent.prepend(this.loadingScreenElement);
        }
    }

    _showLiveLoadingScreen(state = 'loading') {
        const view = this._view();
        if (view) {
            this.viewState = state;
            view.status(state);
            return;
        }
        if (!this.loadingScreenElement) {
            this._createLoadingScreen();
        }
        if (!this.loadingScreenElement) return;

        this.loadingScreenElement.dataset.overlayState = state;

        const spinner = this.loadingScreenElement.querySelector('.ql-live-loading-spinner');
        const closeButton = this.loadingScreenElement.querySelector('.ql-live-overlay-close');
        const countdownDisplay = this.loadingScreenElement.querySelector('#ql-live-countdown-display');

        this.loadingScreenElement.style.display = 'flex';
        this.loadingScreenElement.style.opacity = '1';

        if (state === 'loading') {
            if (spinner) spinner.style.display = 'inline-block';
            if (closeButton) closeButton.style.display = 'none';
            if (countdownDisplay) countdownDisplay.style.display = 'none';
        } else if (state === 'error' || state === 'countdown') {
            if (spinner) spinner.style.display = 'none';
            if (closeButton) closeButton.style.display = 'block';
            if (countdownDisplay) countdownDisplay.style.display = (state === 'countdown') ? 'block' : 'none';
        }
    }

    _hideLiveLoadingScreen() {
        const view = this._view();
        if (view) {
            this._clearLoadingTimeouts();
            if (this.liveModalCountdownInterval) {
                clearInterval(this.liveModalCountdownInterval);
                this.liveModalCountdownInterval = null;
            }
            this.viewState = 'hidden';
            view.status('live');
            return;
        }
        if (!this.loadingScreenElement) return;
        this._clearLoadingTimeouts();
        this.loadingScreenElement.style.opacity = '0';
        UtilsModule.startTimeout(() => {
            if (this.loadingScreenElement) {
                this.loadingScreenElement.remove();
                this.loadingScreenElement = null;
            }
            if (this.liveModalCountdownInterval) {
                clearInterval(this.liveModalCountdownInterval);
                this.liveModalCountdownInterval = null;
            }
        }, 500);
    }

    _updateLiveLoadingText(messageKey, messageText = null) {
        const view = this._view();
        if (view) {
            view.statusText(messageText ? messageText : I18n.getTranslation(messageKey));
            return;
        }
        if (!this.loadingScreenElement) {
            this._createLoadingScreen();
        }
        if (!this.loadingScreenElement) return;

        const textElement = this.loadingScreenElement.querySelector('#ql-live-loading-text');
        if (textElement) {
            textElement.textContent = messageText ? messageText : I18n.getTranslation(messageKey);
        }
    }

    _formatCountdown(timeRemaining) {
        const format = (n) => String(n).padStart(2, '0');
        const seconds = Math.floor((timeRemaining / 1000) % 60);
        const minutes = Math.floor((timeRemaining / (1000 * 60)) % 60);
        const hours = Math.floor((timeRemaining / (1000 * 60 * 60)) % 24);
        const days = Math.floor(timeRemaining / (1000 * 60 * 60 * 24));

        if (days > 0) {
            return `${days}d ${format(hours)}:${format(minutes)}:${format(seconds)}`;
        } else {
            return `${format(hours)}:${format(minutes)}:${format(seconds)}`;
        }
    }

    _handleErrorState(message, code, entityId) {
        if (this.liveModalCountdownInterval) clearInterval(this.liveModalCountdownInterval);
        if (this.liveModalCloseTimeout) clearTimeout(this.liveModalCloseTimeout);
        this._clearLoadingTimeouts();

        const postConfig = UtilsModule.getConfig(entityId);
        const startTime = postConfig?.liveMode?.startTime;

        if (code === 'NOT_STARTED' && startTime) {
            this._showLiveLoadingScreen('countdown');
            this._updateLiveLoadingText('liveNotStartedTitle');
            
            const view = this._view(entityId);
            const countdownDisplay = view
                ? { set textContent(value) { view.countdown(value); } }
                : this.loadingScreenElement.querySelector('#ql-live-countdown-display');
            const startTimeMs = new Date(startTime).getTime();

            const updateCountdown = () => {
                const timeRemaining = startTimeMs - Date.now();
                if (timeRemaining <= 0) {
                    if (this.liveModalCountdownInterval) clearInterval(this.liveModalCountdownInterval);
                    countdownDisplay.textContent = I18n.getTranslation('liveNowStarting');
                    
                    this.liveModalCloseTimeout = UtilsModule.startTimeout(() => {
                        this._hideLiveLoadingScreen();
                        this.subscribe(entityId);
                    }, 2000);
                    return;
                }
                countdownDisplay.textContent = this._formatCountdown(timeRemaining);
            };

            updateCountdown();
            this.liveModalCountdownInterval = setInterval(updateCountdown, 1000);

        } else {
            let titleKey = 'liveConnectionErrorTitle';
            if (code === 'LIVE_FULL' || code === 'SUBSCRIPTION_REJECTED') {
                titleKey = 'liveChatFullTitle';
            } else if (code === 'MAX_RECONNECT' || code === 'GENERIC_ERROR' || code === 'AUTH_REQUIRED' || code === 'OFFLINE') {
                titleKey = 'liveConnectionErrorTitle';
            }
            
            this._showLiveLoadingScreen('error');
            
            if (code === 'OFFLINE') {
                this._updateLiveLoadingText(null, I18n.getTranslation('serviceUnavailableOffline') || "Offline Mode");
            } else {
                this._updateLiveLoadingText(titleKey);
            }
            
            if (code === 'SUBSCRIPTION_REJECTED' || code === 'LIVE_FULL') {
                this.unsubscribe(entityId);
            }
        }
    }

    connect() {
        if (this.isDegraded) {
            handleLog("Connection aborted: System is Offline.", "LiveChatClient.connect", "warn");
            return Promise.reject(new Error("Offline Mode"));
        }

        if (this.isConnected || this.isConnecting) {
            return this.connectionPromise || Promise.resolve();
        }
        if (this.isExplicitlyClosed) {
            return Promise.reject(new Error("Connection explicitly closed"));
        }
        this.isConnecting = true;
        this.connectionPromise = new Promise((resolve, reject) => {
            const secureProtocol = this.wsUrl.startsWith('https') ? 'wss' : 'ws';
            const url = this.wsUrl.replace(/^(http|https)/, secureProtocol);
            handleLog("Attempting WebSocket connection...", 'LiveChatClient.connect', 'info');
            try {
                this.socket = new WebSocket(url);
                const connectTimeout = UtilsModule.startTimeout(() => {
                    if (this.socket && this.socket.readyState !== WebSocket.OPEN) {
                        this.socket.close();
                        handleLog("WebSocket connection timed out.", 'LiveChatClient.connect.timeout', 'error');
                        this.isConnecting = false;
                        this.scheduleReconnect(this.activeEntityId);
                        reject(new Error("Connection timeout"));
                    }
                }, CONNECTION_TIMEOUT);
                this.socket.onopen = () => {
                    UtilsModule.cancelTimeout(connectTimeout);
                    this.socket.onopen = null;
                    this.handleOpen();
                    resolve();
                };
                this.socket.onmessage = this.handleMessage.bind(this);
                this.socket.onclose = (event) => {
                    UtilsModule.cancelTimeout(connectTimeout);
                    this.handleClose(event);
                    if (!this.isConnected) reject(new Error(`WebSocket closed during connection attempt: Code ${event.code}`));
                };
                this.socket.onerror = (error) => {
                    UtilsModule.cancelTimeout(connectTimeout);
                    this.handleError(error);
                    reject(error);
                };
            } catch (error) {
                handleLog(error, 'LiveChatClient.connect.catch', 'error');
                this.isConnecting = false;
                this.scheduleReconnect(this.activeEntityId);
                reject(error);
            }
        });
        return this.connectionPromise;
    }

    close() {
        this.isExplicitlyClosed = true;
        this.isConnected = false;
        this.isAuthenticated = false;
        this.isConnecting = false;
        this.connectionPromise = null;
        this.messageQueue = [];
        this.onStatusChange(false);
        this._clearLoadingTimeouts();
        if (this.liveModalCountdownInterval) {
            clearInterval(this.liveModalCountdownInterval);
        }
        if (this.liveModalCloseTimeout) {
            clearTimeout(this.liveModalCloseTimeout);
        }
        if (this.reconnectTimeout) {
            UtilsModule.cancelTimeout(this.reconnectTimeout);
            this.reconnectTimeout = null;
        }
        if (this.socket && this.socket.readyState !== WebSocket.CLOSED) {
            this.socket.close();
        }
        this.socket = null;
        this.entityMap.clear();
        this._hideLiveLoadingScreen();
        handleLog('Connection explicitly closed.', 'LiveChatClient.close', 'info');
    }

    scheduleReconnect(entityId) {
        this._hideLiveLoadingScreen();
        this.isConnecting = false;
        this.connectionPromise = null;
        
        if (this.isDegraded) {
            handleLog("Reconnection loop halted: System is Offline.", 'LiveChatClient.scheduleReconnect', 'warn');
            return;
        }

        if (this.isExplicitlyClosed || this.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
            this._handleErrorState('Max reconnection attempts reached. Chat unavailable.', 'MAX_RECONNECT', entityId);
            handleLog('Max reconnection attempts reached.', 'LiveChatClient.scheduleReconnect', 'warn');
            return;
        }
        let delay = RECONNECT_BASE_INTERVAL * (Math.pow(2, this.reconnectAttempts));
        delay = Math.min(delay, MAX_RECONNECT_INTERVAL);
        handleLog(`Reconnecting in ${delay / 1000}s (Attempt #${this.reconnectAttempts + 1})`, 'LiveChatClient.scheduleReconnect', 'info');
        this.reconnectAttempts++;
        this.onStatusChange(false);
        this.reconnectTimeout = UtilsModule.startTimeout(() => {
            this.connect().catch(err => handleLog(err, "LiveChatClient.scheduleReconnect.connect", 'error'));
        }, delay);
    }

    handleOpen() {
        handleLog('WebSocket connected.', 'LiveChatClient.handleOpen', 'info');
        this._updateLiveLoadingText('connectionEstablished');
        this.isConnected = true;
        this.isConnecting = false;
        this.reconnectAttempts = 0;
        this.onStatusChange(true);
        this.entityMap.forEach((_, entityId) => {
            this.sendSubscribeMessage(entityId);
        });
        
        UtilsModule.startTimeout(() => {
            if (this.loadingScreenElement && this.loadingScreenElement.dataset.overlayState === 'loading') {
                this._hideLiveLoadingScreen();
            }
        }, 3000);
    }

    async handleMessage(event) {
        try {
            const data = JSON.parse(event.data);
            const { action, entityId, comment, watchers, typingUsers, message, error, code } = data;

            if (error) {
                if (error === "Authentication required") {
                    this.isAuthenticated = false;
                    this._handleErrorState('Authentication required', 'AUTH_REQUIRED', entityId);
                    return;
                }
                this._handleErrorState(message || error || 'Unknown server error', code || 'GENERIC_ERROR', entityId);
                return;
            }

            if (!action) {
                return;
            }

            const view = this._view(entityId);
            const isOverlayVisible = view
                ? this.viewState !== 'hidden'
                : this.loadingScreenElement && this.loadingScreenElement.style.display === 'flex';
            const overlayState = view
                ? this.viewState
                : (this.loadingScreenElement ? this.loadingScreenElement.dataset.overlayState : 'hidden');

            switch (action) {
                case 'AUTH_SUCCESS':
                    this.isAuthenticated = true;
                    this.processMessageQueue();
                    break;
                case 'AUTH_REQUIRED':
                    this._handleErrorState('Authentication failed or expired. Please re-login.', 'AUTH_REQUIRED', entityId);
                    this.close();
                    break;
                case 'NEW_MESSAGE':
                    if (isOverlayVisible && overlayState === 'loading') {
                        this._hideLiveLoadingScreen();
                    }
                    if (view) view.message(comment);
                    else CommentsModule.renderNewLiveMessage(comment);
                    break;
                case 'LIVE_STATS':
                    if (isOverlayVisible && overlayState === 'loading') {
                        const watchersText = watchers === 1 
                            ? I18n.getTranslation('oneWatcherActive') 
                            : `${watchers} ${I18n.getTranslation('watchersActive')}`;
                        this._updateLiveLoadingText(null, watchersText);
                        if (!view) await UtilsModule.wait(1000);
                        this._hideLiveLoadingScreen();
                    }
                    this.updateEntityStats(entityId, { watchers, typingUsers });
                break;
                case 'LIVE_END':
                    handleLog(`Received LIVE_END for entity ${entityId}`, 'LiveChatClient.handleMessage', 'info');
                    this._hideLiveLoadingScreen();
                    if (view) view.ended(entityId);
                    else CommentsModule.reloadThreadToNormal(entityId);
                    this.onLiveEnd(entityId);
                    break;
                case 'ERROR':
                    // A site whose plan ended (`TENANT_READ_ONLY`) keeps its live thread open for reading: the
                    // comments module closes it as "comments closed" instead of the live error screen (D154).
                    if (view ? view.refused?.(data) : CommentsModule.handleLiveRefusal?.(data)) break;
                    this._handleErrorState(message || error || 'Unknown server error', code || 'GENERIC_ERROR', entityId);
                    break;
                default:
                    handleLog(`Unknown action: ${action}`, 'LiveChatClient.handleMessage', 'warn');
            }
        } catch (error) {
            handleLog(error, 'LiveChatClient.handleMessage.catch', 'error');
            this._hideLiveLoadingScreen();
        }
    }

    handleClose(event) {
        this._hideLiveLoadingScreen();
        const wasConnected = this.isConnected;
        this.isConnected = false;
        this.isAuthenticated = false;
        this.isConnecting = false;
        this.connectionPromise = null;
        if (this.isExplicitlyClosed) {
            handleLog('Connection closed by client.', 'LiveChatClient.handleClose', 'info');
            return;
        }
        if (wasConnected) {
            handleLog(`Connection closed (Code: ${event.code}). Attempting reconnection...`, 'LiveChatClient.handleClose', 'warn');
            this.scheduleReconnect(this.activeEntityId);
        } else {
            handleLog(`Connection failed to open or closed prematurely (Code: ${event.code}).`, 'LiveChatClient.handleClose', 'warn');
        }
    }

    handleError(error) {
        this._hideLiveLoadingScreen();
        handleLog(error, 'LiveChatClient.handleError', 'error');
        this.isConnecting = false;
        this.connectionPromise = null;
        if (!this.isConnected) {
            this.scheduleReconnect(this.activeEntityId);
        } else {
            this._handleErrorState('Connection to the live server failed. Checking connection.', 'GENERIC_ERROR', this.activeEntityId);
            if (this.socket && this.socket.readyState === WebSocket.OPEN) {
                this.socket.close();
            }
        }
    }

    sendMessage(message) {
        if (!this.isConnected || !this.socket || this.socket.readyState !== WebSocket.OPEN) {
            handleLog('Cannot send message, socket not open or connected.', 'LiveChatClient.sendMessage', 'warn');
            return false;
        }
        try {
            this.socket.send(JSON.stringify(message));
            return true;
        } catch (e) {
            handleLog(e, 'LiveChatClient.sendMessage.catch', 'error');
            return false;
        }
    }

    processMessageQueue() {
        while (this.messageQueue.length > 0) {
            const payload = this.messageQueue.shift();
            this.sendMessage(payload);
        }
    }

    async sendSubscribeMessage(entityId, silent = false) {
        this.isAuthenticated = false; 
        
        if (!silent) {
            this._updateLiveLoadingText('subscribingToChannel');
        }
        
        const token = SessionModule.getTokenIfAvailable();
        
        const subscribeMessage = {
            action: 'SUBSCRIBE',
            entityId,
            auth: token || 'anonymous',
            cid: this.cid,
            // No browser-side IP lookup in the community build: the server places the reader itself.
            geoData: null,
        };
        
        this.sendMessage(subscribeMessage);
    }

    async subscribe(entityId) {
        await I18n.loadModuleTranslations('live');

        this.activeEntityId = entityId;
        let entityData = this.entityMap.get(entityId) || { isLive: false, isTyping: false };
        entityData.isLive = true;
        this.entityMap.set(entityId, entityData);

        this.isExplicitlyClosed = false;

        if (this.isDegraded) {
            handleLog("Live requested in Offline Mode. Aborting.", 'LiveChatClient.subscribe', 'warn');
            this._showLiveLoadingScreen('error');
            this._handleErrorState(null, 'OFFLINE', entityId);
            return;
        }

        const postConfig = UtilsModule.getConfig(entityId);
        const startTime = postConfig?.liveMode?.startTime;

        if (postConfig?.liveMode?.isLiveActive && startTime && new Date(startTime).getTime() > Date.now()) {
            handleLog("Live not started yet. Showing countdown.", 'LiveChatClient.subscribe', 'info');
            this._showLiveLoadingScreen('loading');
            this._updateLiveLoadingText('liveNotStartedTitle');
            this._handleErrorState(I18n.getTranslation('liveNotStartedModalMessage'), 'NOT_STARTED', entityId);
            return;
        }

        this._showLiveLoadingScreen('loading');
        this._updateLiveLoadingText('connectingToLive');

        this._clearLoadingTimeouts();
        
        const t1 = UtilsModule.startTimeout(() => {
            if (this.loadingScreenElement && this.loadingScreenElement.dataset.overlayState === 'loading') {
                this._updateLiveLoadingText('loginRequiredToSendLiveMessage');
            }
        }, 1500);
        this.loadingTextTimeouts.push(t1);
        
        const t2 = UtilsModule.startTimeout(() => {
             if (this.loadingScreenElement && this.loadingScreenElement.dataset.overlayState === 'loading') {
                 this._updateLiveLoadingText('connectingToLive');
             }
        }, 3500);
        this.loadingTextTimeouts.push(t2);

        // The drawer's loading screen stays up a moment; a view of its own shows its state at once.
        if (!this._view(entityId)) await UtilsModule.wait(LOADING_SCREEN_SIMULATION_DURATION);

        if (this.isDegraded) {
            handleLog("Network lost during initialization wait.", 'LiveChatClient.subscribe', 'warn');
            this._clearLoadingTimeouts();
            this._showLiveLoadingScreen('error');
            this._handleErrorState(null, 'OFFLINE', entityId);
            return;
        }

        if (this.isExplicitlyClosed) {
            handleLog("Client closed during subscription wait. Aborting connection.", "LiveChatClient.subscribe", "info");
            return;
        }

        try {
            // A socket that opens now subscribes every entity of the map (handleOpen); only one already open is told here.
            const wasOpen = this.isConnected && this.socket?.readyState === WebSocket.OPEN;
            await this.connect();
            if (wasOpen && this.isConnected && this.socket.readyState === WebSocket.OPEN) {
                this.sendSubscribeMessage(entityId);
            }
        } catch (error) {
            handleLog(error, `LiveChatClient.subscribe.connectFailed`, 'error');
            if (!this.isDegraded && (this.loadingScreenElement || this._view(entityId))) {
                 this._handleErrorState('Connection Failed', 'GENERIC_ERROR', entityId);
            }
            return;
        }
    }

    refreshSession() {
        if (this.isConnected && this.activeEntityId) {
            handleLog("Refreshing Live session with new credentials...", "LiveChatClient.refreshSession", "info");
            this.sendSubscribeMessage(this.activeEntityId, true);
        }
    }

    unsubscribe(entityId) {
        if (this.activeEntityId === entityId) {
            this.activeEntityId = null;
        }
        if (this.entityMap.has(entityId)) {
            this.entityMap.delete(entityId);
            handleLog(`Unsubscribed from ${entityId}`, 'LiveChatClient.unsubscribe', 'info');
            if (this.isConnected) {
                const unsubscribeMessage = {
                    action: 'UNSUBSCRIBE',
                    entityId,
                };
                this.sendMessage(unsubscribeMessage);
            }
            if (this.entityMap.size === 0) {
                handleLog("No more active subscriptions. Requesting disconnection.", 'LiveChatClient.unsubscribe', 'info');
                CoreModule.disconnectWebSocket();
            }
        }
    }

    sendNewMessage(text) {
        const targetEntityId = this.activeEntityId;
        if (!targetEntityId) return false;

        const sendMessagePayload = {
            action: 'NEW_MESSAGE',
            entityId: targetEntityId,
            text,
        };

        if (!this.isAuthenticated) {
            this.messageQueue.push(sendMessagePayload);
            return true;
        }

        return this.sendMessage(sendMessagePayload);
    }

    sendTypingStatus(entityId, isTyping) {
        const targetEntityId = entityId || this.activeEntityId;
        if (!targetEntityId || !this.isConnected) return false;
        let entityData = this.entityMap.get(targetEntityId);
        if (entityData && entityData.isTyping === isTyping) return true;
        if (entityData) {
            entityData.isTyping = isTyping;
            this.entityMap.set(targetEntityId, entityData);
        }
        const typingMessage = {
            action: 'TYPING',
            entityId: targetEntityId,
            isTyping,
        };
        return this.sendMessage(typingMessage);
    }

    disconnectEntity(entityId) {
        const view = this._view(entityId);
        if (view) view.ended(entityId);
        else CommentsModule.reloadThreadToNormal(entityId);
        this.unsubscribe(entityId);
    }

    updateEntityStats(entityId, stats) {
        let entityData = this.entityMap.get(entityId);
        if (!entityData) return;
        entityData.stats = stats;
        this.entityMap.set(entityId, entityData);
        if (entityId === this.activeEntityId) {
            const view = this._view(entityId);
            if (view) view.stats(stats);
            else if (UiModule.renderLiveStats) UiModule.renderLiveStats(stats);
        }
    }
}

export default LiveChatClient;
