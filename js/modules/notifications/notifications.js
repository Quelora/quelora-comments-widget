/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/modules/notifications/notifications.js */
/**
 * @module Modules/Notifications
 * @description Client-side controller for Notifications and Push Subscriptions.
 * Handles activity synchronization, push notification life cycle, and SSE intent management.
 * * * SECURITY ARCHITECTURE (v7.3.0):
 * - Encryption Key: Derived from profile._id (Private/Immutable).
 * - Indexing Key: Derived from profile.author (Public/Mutable).
 * This ensures multi-user segregation in shared environments while protecting
 * data persistence beyond session expiration.
 * * * ARCHITECTURE UPDATE:
 * Decoupled from physical file paths. Uses the Plugin Registry contract via
 * the global `QueloraApp.Modules` namespace for extension feature detection.
 * * @version 7.7.0
 */
import handleLog from '../../core/logs.js'; 
import I18n from '../../core/i18n.js';
import SessionModule from '../../core/session.js';
import CoreModule from '../../core/core.js';
import UtilsModule from '../../core/utils.js';
import StorageModule from '../../core/storage.js';
import NotificationRouter from './notificationRouter.js';
import { mergeActivities } from './activityList.js';
import UiModule from '../../ui/ui.js';
import { eventBus } from '../../core/event.js';
import ProfileModule from '../profile/profile.js';
import ConfModule from '../../core/conf.js';
import { isVapidKeyConfigured } from '../../core/featureGates.js';
import { shouldSendSubscription, subscriptionUsesKey } from './pushKey.js';
import { ownRegistration } from '../../core/swRegistration.js';

const CONFIG = {
    LOG_ICON: '🛎️',
    KEYS: {
        OPT_OUT: 'ql_push_opt_out',
        LAST_SYNC: 'ql_push_last_sync',
        POSTPONED: 'ql_push_session_postponed',
        // The member (`author`) whose subscription was sent to the site in this browser session.
        SENT: 'ql_push_session_sent'
    },
    SYNC_INTERVAL_MS: 24 * 60 * 60 * 1000
};

/**
 * Returns `true` only when a real VAPID public key has been supplied via
 * `window.QUELORA_CONFIG.vapid.publicKey`.
 *
 * Reads the key lazily at call-time so that `updateConfig()` calls made
 * after module load are always reflected without a page reload.
 *
 * @returns {boolean}
 */
function _isVapidConfigured() {
    return isVapidKeyConfigured(ConfModule.get('vapid.publicKey', ''));
}

/**
 * Whether the worker can persist activities: the ActivitiesWorkerDB plugin
 * must be listed in `plugins.worker`. Without it the worker answers every
 * `fetchActivitiesFromDB` with `[]`, which would wipe the activities fetched
 * from the network (W12).
 *
 * @returns {boolean}
 */
function _hasActivitiesDB() {
    const plugins = ConfModule.get('plugins.worker', []);
    return Array.isArray(plugins) && plugins.some((p) => p && p.name === 'ActivitiesWorkerDB');
}

let _state = {
    activities: [], 
    lastActivityTime: null,
    isNotificationRunning: false,
    hasSSESupport: false,
    currentUser: null,
    realtimeActive: false,
    activityInterval: null,
    serviceWorkerRegistration: null,
    pendingPushHash: null,
    isCheckingStatus: false,
    networkPollTimer: null
};

// ============================================================
// EVENT BUS LISTENERS
// ============================================================

eventBus.on('SESSION_ESTABLISHED', async () => {
    const profile = await ProfileModule.getOwnProfile();
    
    if (profile && profile._id && profile.author) {
        _state.currentUser = {
            id: profile._id,
            author: profile.author
        };

        CoreModule.postWorkerMessage({ 
            action: 'setSessionUser', 
            payload: { user: _state.currentUser } 
        });
    }

    await NotificationModule.init();
    await NotificationModule.startService();
    
    if (_isVapidConfigured() && profile?.settings?.notifications?.push !== false) {
        NotificationModule.checkServerSubscription();
    } else if (!_isVapidConfigured()) {
        handleLog('Push notifications skipped: VAPID public key not configured.', 'Notifications', 'info', CONFIG.LOG_ICON);
    } else {
        handleLog('Push notifications disabled in user profile settings.', 'Notifications', 'info', CONFIG.LOG_ICON);
    }
});

eventBus.on('SESSION_CLEARED', () => {
    NotificationModule.stopService();
    CoreModule.postWorkerMessage({ action: 'setSessionUser', payload: { user: null } });
    _state.activities = [];
    _state.currentUser = null;
    _state.lastActivityTime = null;
    _state.pendingPushHash = null;
    StorageModule.removeSessionItem(CONFIG.KEYS.POSTPONED); 
    StorageModule.removeSessionItem(CONFIG.KEYS.SENT);
    UiModule.renderActivitiesUI([]);
});

eventBus.on('SSE_MESSAGE', (rawData) => {
    const payload = rawData.payload || rawData;
    if (payload.type === 'resilience_handshake' || payload.type === 'keepalive') return; 
    
    NotificationRouter.dispatch(rawData, 'sse');
    
    const activity = NotificationRouter.normalize(rawData, 'sse');
    if (activity) {
        _state.activities.unshift(activity);
        if (_state.activities.length > 50) _state.activities.pop();
        UiModule.renderActivitiesUI(_state.activities);
        _state.lastActivityTime = activity.created_at;
    }
});

eventBus.on('PUSH_SUBSCRIPTION_STATUS', (payload) => {
    NotificationModule.handleServerStatus(payload);
});

eventBus.on('LOCAL_ACTIVITY_DETECTED', (payload) => {
    if (!payload || !payload.type) return;
    handleLog(`Persisting local event: ${payload.type}`, 'Notifications', 'log', CONFIG.LOG_ICON);
    NotificationModule.saveLocalActivity(payload);
});

// ============================================================
// PRIVATE SERVICES
// ============================================================

const _PrivateServices = {
    getSW: async () => {
        if (_state.serviceWorkerRegistration) return _state.serviceWorkerRegistration;
        if (!('serviceWorker' in navigator)) return null;
        if (ConfModule.get('serviceWorker.enabled', true) === false) return null;

        const scriptPath = UtilsModule.getCurrentScriptPath() + 'sw.js';
        const scope = UtilsModule.getCurrentScriptPath();

        // Service Workers must be same-origin — return null when widget is cross-origin.
        try {
            if (new URL(scope, window.location.href).origin !== window.location.origin) return null;
        } catch (_) { return null; }

        try {
            // Only the widget's own registration: never a wider-scoped worker of another service (swRegistration.js).
            const reg = await ownRegistration(navigator.serviceWorker, scriptPath, scope, window.location.href);
            _state.serviceWorkerRegistration = reg;
            return reg;
        } catch (e) {
            handleLog(e, 'Notifications', 'error', CONFIG.LOG_ICON, { action: 'getSW' });
            return null;
        }
    },

    generateSubscriptionHash: async (subscription) => {
        if (!subscription?.endpoint) return null;
        
        try {
            const authKey = subscription.getKey('auth');
            const p256dhKey = subscription.getKey('p256dh');
            
            if (!authKey || !p256dhKey) return null;

            const dataToHash = subscription.endpoint + 
                               UtilsModule.arrayBufferToBase64(authKey) + 
                               UtilsModule.arrayBufferToBase64(p256dhKey);
                               
            const encoder = new TextEncoder();
            const hashBuffer = await crypto.subtle.digest('SHA-256', encoder.encode(dataToHash));
            
            return Array.from(new Uint8Array(hashBuffer))
                .map(b => b.toString(16).padStart(2, '0'))
                .join('');
        } catch (e) {
            handleLog(e, 'Notifications', 'error', CONFIG.LOG_ICON, { action: 'generateSubscriptionHash' });
            return null;
        }
    },

    /**
     * The value of the SENT marker for the current member.
     *
     * @returns {string}
     */
    sentMarker: () => String(_state.currentUser?.author || ''),

    /**
     * Whether the current member's subscription was already sent to the site in this browser session.
     *
     * @returns {boolean}
     */
    sentThisSession: () => StorageModule.getSessionItem(CONFIG.KEYS.SENT) === _PrivateServices.sentMarker(),

    /**
     * Records that the current member's subscription was sent in this browser session. Without session storage the
     * subscription is sent again on the next page view, which the site accepts.
     */
    markSent: () => {
        try {
            StorageModule.setSessionItem(CONFIG.KEYS.SENT, _PrivateServices.sentMarker());
        } catch (_) {
            // Logged by StorageModule.
        }
    },

    isLocallyBlocked: () => {
        if (StorageModule.getLocalItem(CONFIG.KEYS.OPT_OUT) === 'true') return true;
        if (StorageModule.getSessionItem(CONFIG.KEYS.POSTPONED) === 'true') return true;
        if (Notification.permission === 'denied') return true;
        return false;
    },

    fetchData: () => {
        if (!_state.currentUser) return;
    }
};

// ============================================================
// PUBLIC API
// ============================================================

const NotificationModule = {
    
    init: async () => {
        await I18n.loadModuleTranslations('notifications');
        if (_hasActivitiesDB()) CoreModule.postWorkerMessage({ action: 'fetchActivitiesFromDB' });
    },

    saveLocalActivity: (activityPayload) => {
        if (!activityPayload) return;
        const payload = { ...activityPayload };
        if (!payload.created_at) payload.created_at = new Date().toISOString();
        
        CoreModule.postWorkerMessage({ action: 'saveActivity', payload: payload });
        
        const normalized = NotificationRouter.normalize(payload, 'local');
        if (normalized) {
            _state.activities.unshift(normalized);
            if (_state.activities.length > 50) _state.activities.pop();
            UiModule.renderActivitiesUI(_state.activities);
        }
    },

    startService: async () => {
        if (_state.isNotificationRunning) return;
        _state.isNotificationRunning = true;

        if (ConfModule.get('features.sse', false)) {
            const SSEModule = window.QueloraApp?.Modules?.SSEService;

            if (SSEModule) {
                _state.hasSSESupport = true; 
                if (typeof SSEModule.addIntent === 'function') {
                    SSEModule.addIntent('notifications_module');
                } else if (typeof SSEModule.connect === 'function') {
                    SSEModule.connect(); 
                }
            } else {
                _state.hasSSESupport = false;
                handleLog('SSE service not present in Registry (Community Edition). Degrading to Polling.', 'Notifications', 'info', CONFIG.LOG_ICON);
                NotificationModule._startPollingLoop(); 
            }
        } else {
            _state.hasSSESupport = false;
            handleLog('SSE service disabled via config (Community Edition). Degrading to Polling.', 'Notifications', 'info', CONFIG.LOG_ICON);
            NotificationModule._startPollingLoop(); 
        }
    },

    stopService: () => {
        _state.isNotificationRunning = false;
        if (_state.activityInterval) {
            clearTimeout(_state.activityInterval);
            _state.activityInterval = null;
        }
        if (_state.networkPollTimer) {
            clearInterval(_state.networkPollTimer);
            _state.networkPollTimer = null;
        }
        
        if (_state.hasSSESupport && ConfModule.get('features.sse', false)) {
            const SSEModule = window.QueloraApp?.Modules?.SSEService;
            if (SSEModule) {
                if (typeof SSEModule.removeIntent === 'function') {
                    SSEModule.removeIntent('notifications_module');
                } else if (typeof SSEModule.disconnect === 'function') {
                    SSEModule.disconnect();
                }
            }
        }
    },

    checkServerSubscription: () => {
        if (_state.isCheckingStatus) return;
        _state.isCheckingStatus = true;
        CoreModule.postWorkerMessage({ action: 'checkPushSubscription' });
    },

    handleServerStatus: (payload) => {
        _state.isCheckingStatus = false;
        if (payload && payload.isValid) {
            StorageModule.setLocalItem(CONFIG.KEYS.LAST_SYNC, Date.now().toString());
            NotificationModule.resubscribeAfterKeyChange();
        } else {
            NotificationModule.checkAndSubscribePush();
        }
    },

    /**
     * A subscription made with a VAPID key the site no longer sends (the site rotated its keys) receives nothing:
     * subscribe again with the current key. So does a member whose browser lost its subscription while push stays
     * on for them (the page dropped it when nobody was logged in, so a shared browser stops receiving the previous
     * member's notifications). A subscription made with the current key is sent to the site again once per browser
     * session: a site that moved and imported its own keys (D153) starts with no subscription stored, and only the
     * browser still has it (shouldSendSubscription). Runs only when the member already allowed notifications and has
     * push on, so it never asks anything.
     */
    resubscribeAfterKeyChange: async () => {
        if (!_isVapidConfigured() || _PrivateServices.isLocallyBlocked()) return;
        if (Notification.permission !== 'granted') return;
        try {
            const reg = await _PrivateServices.getSW();
            const sub = reg ? await reg.pushManager.getSubscription() : null;
            const key = ConfModule.get('vapid.publicKey');
            if (reg && shouldSendSubscription(sub, key, _PrivateServices.sentThisSession())) {
                await NotificationModule.subscribeToPushNotifications(false);
            }
        } catch (e) {
            handleLog(e, 'Notifications', 'error', CONFIG.LOG_ICON, { action: 'resubscribeAfterKeyChange' });
        }
    },

    checkAndSubscribePush: () => {
        if (_PrivateServices.isLocallyBlocked()) return;

        if (Notification.permission === 'granted') {
             NotificationModule.subscribeToPushNotifications(false);
             return;
        }

        if (Notification.permission === 'default') {
             NotificationModule.subscribeToPushNotifications(true); 
        }
    },

    subscribeToPushNotifications: async (requiresInteraction = true) => {
        if (!_isVapidConfigured()) {
            handleLog('Push subscription aborted: VAPID public key is not configured.', 'Notifications', 'error', CONFIG.LOG_ICON);
            return;
        }

        if (Notification.permission === 'granted') {
            requiresInteraction = false;
        } else if (Notification.permission === 'denied') {
            return;
        }

        if (requiresInteraction) {
            const uiResult = await UiModule.showPermissionModalUI();
            if (!uiResult) {
                StorageModule.setSessionItem(CONFIG.KEYS.POSTPONED, 'true');
                return;
            }
        }

        if (Notification.permission === 'default') {
            const permission = await Notification.requestPermission();
            if (permission !== 'granted') return;
        }

        try {
            const reg = await _PrivateServices.getSW();
            if (!reg) return;

            if (!reg.active && reg.installing) {
                await new Promise(resolve => {
                    const worker = reg.installing;
                    worker.addEventListener('statechange', () => {
                        if (worker.state === 'activated') resolve();
                    });
                });
            }

            let sub = await reg.pushManager.getSubscription();
            // Made with keys the site rotated since: useless, replaced by one with the current key.
            if (sub && !subscriptionUsesKey(sub, ConfModule.get('vapid.publicKey'))) {
                await sub.unsubscribe();
                sub = null;
            }
            if (!sub) {
                 sub = await reg.pushManager.subscribe({
                    userVisibleOnly: true,
                    applicationServerKey: UtilsModule.urlBase64ToUint8Array(ConfModule.get('vapid.publicKey'))
                });
            }
            
            const hash = await _PrivateServices.generateSubscriptionHash(sub);
            if (!hash) return;

            _state.pendingPushHash = hash;
            const token = SessionModule.getTokenIfAvailable();
            
            CoreModule.postWorkerMessage({
                action: 'subscribePush',
                payload: {
                    subscriptionData: {
                        subscriptionId: hash, 
                        platform: 'web',
                        endpoint: sub.endpoint,
                        keys: {
                            p256dh: UtilsModule.arrayBufferToBase64(sub.getKey('p256dh')),
                            auth: UtilsModule.arrayBufferToBase64(sub.getKey('auth'))
                        }
                    },
                    token,
                    clientHash: hash 
                }
            });
            _PrivateServices.markSent();

            StorageModule.removeLocalItem(CONFIG.KEYS.OPT_OUT);
            StorageModule.removeSessionItem(CONFIG.KEYS.POSTPONED);
        } catch (e) {
            handleLog(e, 'Notifications', 'error', CONFIG.LOG_ICON, { action: 'subscribePush' });
        }
    },
    
    pushSubscriptionConfirmed: (payload) => {
        const confirmedHash = payload?.hash || _state.pendingPushHash;
        if (confirmedHash) {
            CoreModule.postWorkerMessage({ 
                action: 'registerPushSuccess', 
                payload: { hash: confirmedHash } 
            });
            _state.pendingPushHash = null;
            StorageModule.setLocalItem(CONFIG.KEYS.LAST_SYNC, Date.now().toString());
        }
    },

    unsubscribeFromPushNotifications: async () => {
        try {
            StorageModule.setLocalItem(CONFIG.KEYS.OPT_OUT, 'true');
            StorageModule.removeLocalItem(CONFIG.KEYS.LAST_SYNC);
            
            const token = SessionModule.getTokenIfAvailable(null, true);
            const reg = await _PrivateServices.getSW();

            if (!reg) return true;

            const sub = await reg.pushManager.getSubscription();
            if (sub) {
                const hash = await _PrivateServices.generateSubscriptionHash(sub);
                if (hash && token) {
                    CoreModule.postWorkerMessage({
                        action: 'unsubscribePush',
                        payload: { subscriptionId: hash, token } 
                    });
                }
                await sub.unsubscribe();
            }
            return true;
        } catch (e) {
            handleLog(e, 'Notifications', 'error', CONFIG.LOG_ICON);
            return false;
        }
    },

    handleNetworkRecovery: async () => {
        if (_state.hasSSESupport && ConfModule.get('features.sse', false)) {
             const SSEModule = window.QueloraApp?.Modules?.SSEService;
             if (SSEModule && typeof SSEModule.addIntent === 'function') {
                 SSEModule.addIntent('notifications_module');
             }
        } else {
             handleLog('Network recovered. Resuming polling.', 'Notifications', 'info', CONFIG.LOG_ICON);
        }
    },

    setRealtimeActive: (isActive) => {
        _state.realtimeActive = isActive;
        if (isActive) {
            if (_state.activityInterval) clearTimeout(_state.activityInterval);
        } else {
            if (_state.isNotificationRunning) NotificationModule._startPollingLoop();
        }
    },

    handleActivitiesFromWorker: (payload) => {
        const list = Array.isArray(payload) ? payload : [];
        const stored = list.map(a => NotificationRouter.normalize(a, 'db')).filter(Boolean);
        // Keep what the network brought that the store does not hold yet: the worker stores activities only once
        // the session user is set, so an early answer is not in the store.
        _state.activities = mergeActivities(stored, _state.activities);
        if (_state.activities.length > 0) {
            _state.lastActivityTime = _state.activities[0].created_at;
            requestAnimationFrame(() => {
                UiModule.renderActivitiesUI(_state.activities);
            });
        } else {
            UiModule.renderActivitiesUI([]);
        }
    },

    handleActivitiesFetched: (payload) => {
        if (payload && payload.activities) {
            const normalized = payload.activities.map(a => NotificationRouter.normalize(a, 'polling')).filter(Boolean);
            if (normalized.length > 0) {
                _state.activities = mergeActivities(normalized, _state.activities);
                UiModule.renderActivitiesUI(_state.activities);
                _state.lastActivityTime = normalized[0].created_at;
            }
        }
    },

    _startPollingLoop: () => {
        if (_state.activityInterval) clearTimeout(_state.activityInterval);
        if (_state.realtimeActive) return;

        const loop = () => {
            if (!_state.isNotificationRunning || _state.realtimeActive) return;
            const notificationDrawer = document.getElementById('ql-notification-list');
            const isDrawerOpen = notificationDrawer && notificationDrawer.classList.contains('active');
            const delay = isDrawerOpen ? 15000 : 60000;

            _state.activityInterval = setTimeout(() => {
                if (!_state.isNotificationRunning || _state.realtimeActive) return;
                if (_hasActivitiesDB()) CoreModule.postWorkerMessage({ action: 'fetchActivitiesFromDB' });
                loop();
            }, delay);
        };
        loop();

        // Optional network poll (W12, off by default): fetches new activities
        // from the API every `notifications.pollNetworkMs` (30 s minimum) while
        // the tab is visible.
        const pollNetworkMs = Number(ConfModule.get('notifications.pollNetworkMs', 0));
        if (pollNetworkMs > 0 && !_state.networkPollTimer) {
            _state.networkPollTimer = setInterval(() => {
                if (!_state.isNotificationRunning || _state.realtimeActive) return;
                if (document.visibilityState !== 'visible') return;
                ProfileModule.fetchFollowingActivities(true);
            }, Math.max(pollNetworkMs, 30000));
        }
    }
};

export default NotificationModule;