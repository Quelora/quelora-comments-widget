/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/extensions/gamification/gamification.js */
/**
 * @module Extensions/Gamification
 * @description The gamification chunk: what a signed-in member sees of points, levels, streaks, quests and the
 * leaderboard. Adapted from the Quelora Cloud widget's gamification module (relicensed MIT by its
 * copyright holder).
 *
 * Loading (§8.2): the server lists the chunk in `/config` → `plugins.ui` only while gamification is on, and the app
 * calls {@link register}. Nothing of it is requested otherwise: no script, no stylesheet, no translations, no API call.
 *
 * What it adds:
 * - a "Karma" entry in the profile menu that opens the panel (`gamification.ui.js`): level, progress to the next
 *   level and wallet over three tabs: Status (streak with its claim, quests with their claims, this month's
 *   leaderboard, monthly and lifetime points), Shop (items by category, bought after a confirmation, frames previewed
 *   on the avatar) and Bag (the member's items, equipped, unequipped or used);
 * - level and streak badges under profile headers, and on the member's own profile a button to the panel;
 * - the input limit bonus (`comment_text_limit` / `reply_text_limit` modifiers, WG2) and the GIF permission
 *   (`gif_enabled`, WG4) from the member's active effects.
 *
 * Differences from the cloud module: no "network line" gate (the cloud waited for its resilience layer), no XP toasts
 * from notifications (§1.4), `/me` refreshed when the panel opens and after a claim, a purchase, an equip, an unequip
 * or a use (so the effects and the wallet follow), the shop and the bag read again when their tab opens and after
 * each of those, a second press while a purchase or an action is on its way sends nothing, effects cached for the
 * browser session per member, and every API error shown instead of ignored.
 */

import handleLog from '../../core/logs.js';
import CoreModule from '../../core/core.js';
import ConfModule from '../../core/conf.js';
import I18n from '../../core/i18n.js';
import StorageModule from '../../core/storage.js';
import UtilsModule from '../../core/utils.js';
import { eventBus } from '../../core/event.js';
import ToastModule from '../../ui/toast.js';
import GifPickerModule from '../../ui/components/gif.js';
import ProfileModule from '../../modules/profile/profile.js';
import ProfileUiModule from '../../modules/profile/profile.ui.js';
import GamificationUI from './gamification.ui.js';
import Templates from './gamification.templates.js';

const CONSTANTS = {
    LOG: ['Gamification', '🏆'],
    /** Active effects of the member, for the browser session (the modifiers need them before the panel opens). */
    EFFECTS_KEY: 'ql_gamification_effects',
    STYLESHEET_ID: 'ql-gamification-css',
    MENU_ACTION: 'gamification',
    PUBLIC_STATS_TTL_MS: 60 * 1000,
    LEADERBOARD_LIMIT: 5,
    TOAST_MS: 3500,
    ACTIONS: {
        STATUS: 'gamificationStatusReceived',
        LEADERBOARD: 'gamificationLeaderboardReceived',
        CLAIMED: 'gamificationRewardClaimed',
        PUBLIC: 'gamificationPublicStatsReceived',
        SHOP: 'gamificationShopReceived',
        INVENTORY: 'gamificationInventoryReceived',
        BOUGHT: 'gamificationItemBought',
        EQUIPPED: 'gamificationItemEquipped',
        UNEQUIPPED: 'gamificationItemUnequipped',
        USED: 'gamificationItemUsed',
        FAILED: 'gamificationRequestFailed',
    },
    /** The requests that change the member's items, and the toast of each when it succeeds. */
    ITEM_REQUESTS: { buy: 'itemBought', equip: 'itemEquipped', unequip: 'itemUnequipped', use: 'itemUsed' },
};

const _state = {
    registered: false,
    /** False once the API answered that gamification is not there (turned off since the page loaded). */
    available: true,
    /** @type {Object|null} The member's own profile. */
    member: null,
    /** @type {Object|null} The last `/gamification/me` body. */
    status: null,
    /** @type {Object|null} The last leaderboard body. */
    leaderboard: null,
    /** @type {Object} The member's active effects (from `/me`, or the session cache until it answers). */
    effects: {},
    /** Whether `effects` came from `/me` in this page. */
    effectsFresh: false,
    /** @type {Map<string, {data: Object, at: number}>} Public stats per author, for a minute. */
    publicStats: new Map(),
    /** @type {Set<string>} Authors whose public stats are on the way. */
    publicPending: new Set(),
    /** @type {Set<string>} Claims on the way (`streak`, `quest:<id>`). */
    claiming: new Set(),
    /** @type {{items: Object[], currency: Object|null}|null} The shop, once read. */
    shop: null,
    /** @type {Object[]|null} The member's items, once read. */
    inventory: null,
    /** @type {Set<string>} Purchases (item ids) and actions (inventory row ids) on their way. */
    busy: new Set(),
};

/** @type {GamificationUI|null} */
let _ui = null;

// =============================================================================
// API
// =============================================================================

/**
 * Sends a request to the API through the worker (same origin, the member's token). The answer comes back to the
 * `responseAction` handler; any failure (non-2xx, network) to {@link CONSTANTS.ACTIONS.FAILED} with `request`.
 *
 * @param {string} request - What it is (`status`, `leaderboard`, `claim`, `public`), echoed to the handlers.
 * @param {string} endpoint
 * @param {string} method
 * @param {string} responseAction
 * @param {Object|null} [body]
 * @param {Object} [extra] - More fields echoed to the handlers.
 */
function _fetch(request, endpoint, method, responseAction, body = null, extra = {}) {
    CoreModule.postWorkerMessage({
        action: 'fetchProxy',
        payload: { endpoint, method, responseAction, errorAction: CONSTANTS.ACTIONS.FAILED, body, gamification: request, ...extra },
    });
}

// =============================================================================
// EFFECTS AND MODIFIERS (WG2, WG4)
// =============================================================================

/** @returns {number} The member's comment and reply length bonus (`CHAR_LIMIT_INCREASE`, spec §9.2). */
const _lengthBonus = () => {
    const value = Number(_state.effects?.CHAR_LIMIT_INCREASE?.value);
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
};

/**
 * Whether the member may use GIFs as far as gamification goes (spec §9.4): always, unless the site requires the GIF
 * unlock (`gamification.gifRequiresItem` in `/config`), then only with an active `UNLOCK_MEDIA_GIF`.
 *
 * @returns {boolean}
 */
const _gifAllowed = () => ConfModule.get('gamification.gifRequiresItem', false) !== true
    || Boolean(_state.effects?.UNLOCK_MEDIA_GIF);

function _registerModifiers() {
    CoreModule.registerModifier('comment_text_limit', (limit) => limit + _lengthBonus());
    CoreModule.registerModifier('reply_text_limit', (limit) => limit + _lengthBonus());
    CoreModule.registerModifier('gif_enabled', (allowed) => allowed && _gifAllowed());
}

/** The session cache key of the member's effects. */
const _effectsKey = () => (_state.member?.author ? `${CONSTANTS.EFFECTS_KEY}_${_state.member.author}` : null);

/**
 * Takes new effects and applies them to what is on screen: the open comment input's limit and the GIF button.
 *
 * @param {Object} effects
 * @param {boolean} fresh - From `/me` (else from the session cache).
 */
function _setEffects(effects, fresh) {
    _state.effects = effects && typeof effects === 'object' && !Array.isArray(effects) ? effects : {};
    _state.effectsFresh = _state.effectsFresh || fresh;
    const key = _effectsKey();
    if (fresh && key) {
        try { StorageModule.setSessionItem(key, JSON.stringify(_state.effects)); } catch { /* cache only */ }
    }
    const input = document.getElementById('ql-input');
    if (input) UtilsModule.setInputLimit(null, input.getAttribute('data-reply-id') ? 'reply' : 'comment');
    GifPickerModule.refreshAvailability();
}

function _loadCachedEffects() {
    const key = _effectsKey();
    if (!key) return false;
    try {
        const cached = StorageModule.getSessionItem(key);
        if (cached) {
            _setEffects(JSON.parse(cached), false);
            return true;
        }
    } catch { /* a broken cache is refetched */ }
    return false;
}

// =============================================================================
// HANDLERS
// =============================================================================

function _handleStatus(payload) {
    if (!payload || typeof payload !== 'object' || payload.isGuest) return;
    _state.status = payload;
    _setEffects(payload.activeEffects, true);
    if (_ui?.isOpen()) _ui.render(_state.status, _state.member, _state.leaderboard);
}

function _handleLeaderboard(payload) {
    if (!payload || typeof payload !== 'object') return;
    _state.leaderboard = payload;
    if (_ui?.isOpen() && _state.status) _ui.renderLeaderboard(_state.leaderboard, _state.member);
}

function _handleClaimed(payload, original) {
    const key = original?.claimKey;
    if (key) _state.claiming.delete(key);
    if (!payload || payload.success === false || !payload.newState) {
        _handleFailed(payload, { ...original, gamification: 'claim' });
        return;
    }
    _handleStatus(payload.newState);
    const parts = [];
    const coins = Number(payload.rewardAmount) || 0;
    const xp = Number(payload.rewardXp) || 0;
    if (coins) parts.push(`+${_ui.num(coins)} ${_state.status?.currency?.symbol || ''}`.trim());
    if (xp) parts.push(`+${_ui.num(xp)} ${_ui.t('xp')}`);
    const title = I18n.getTranslation('rewardClaimed');
    ToastModule.success('check', title, parts.join(' · '), null, CONSTANTS.TOAST_MS);
    _ui.announce([title, ...parts].join(' '));
    _ui.focusPanel();
    _ui.celebrate();
    // The claim's points move the member up the board.
    _fetch('leaderboard', `/gamification/leaderboard?period=monthly&limit=${CONSTANTS.LEADERBOARD_LIMIT}`, 'GET', CONSTANTS.ACTIONS.LEADERBOARD);
}

function _handlePublicStats(payload, original) {
    const author = original?.author;
    if (author) _state.publicPending.delete(author);
    if (!payload || typeof payload !== 'object' || !author) return;
    _state.publicStats.set(author, { data: payload, at: Date.now() });
    _renderBadgesFor(author);
}

function _handleShop(payload) {
    _state.shop = Templates.shopOf(payload);
    _ui?.setShop(_state.shop);
}

function _handleInventory(payload) {
    _state.inventory = Templates.inventoryOf(payload);
    _ui?.setInventory(_state.inventory);
}

/**
 * The name of the item of an inventory row, for the toast.
 *
 * @param {string} inventoryId
 * @returns {string}
 */
const _itemNameOf = (inventoryId) => String((_state.inventory || []).find((row) => row._id === inventoryId)?.item_id?.name ?? '');

/** Reads the shop again. */
const _loadShop = () => _fetch('shop', '/gamification/shop', 'GET', CONSTANTS.ACTIONS.SHOP);

/** Reads the member's items again. */
const _loadInventory = () => _fetch('inventory', '/gamification/inventory', 'GET', CONSTANTS.ACTIONS.INVENTORY);

/**
 * What changed after a purchase, an equip, an unequip or a use, or a refusal of one: the state (wallet, effects and
 * their modifiers), the member's items and, after a purchase, the shop.
 *
 * @param {string} request
 */
function _reloadAfter(request) {
    _fetch('status', '/gamification/me', 'GET', CONSTANTS.ACTIONS.STATUS);
    _loadInventory();
    if (request === 'buy') _loadShop();
}

/**
 * A purchase, an equip, an unequip or a use answered. A `success: false` body is a refusal.
 *
 * @param {string} request - `buy`, `equip`, `unequip` or `use`.
 * @param {Object|null} payload
 * @param {Object} original - The request's payload (`busyKey`, `itemName`).
 */
function _handleItemDone(request, payload, original) {
    if (!payload || payload.success === false) {
        _handleFailed(payload, { ...original, gamification: request });
        return;
    }
    _state.busy.delete(original?.busyKey);
    _ui?.setBusy(_state.busy);
    // The new balance at once (the wallet counts to it); `/me` follows with the rest.
    if (request === 'buy' && Number.isFinite(Number(payload.balance)) && _state.status) {
        _state.status = { ..._state.status, walletBalance: Number(payload.balance) };
        if (_ui?.isOpen()) _ui.render(_state.status, _state.member, _state.leaderboard);
    }
    const title = I18n.getTranslation(CONSTANTS.ITEM_REQUESTS[request]);
    const name = typeof original?.itemName === 'string' ? original.itemName : '';
    ToastModule.success('check', title, name, null, CONSTANTS.TOAST_MS);
    _ui?.announce([title, name].filter(Boolean).join(' '));
    if (request === 'buy' || request === 'use') _ui?.celebrate();
    _reloadAfter(request);
    // The own profile carries the worn frame (`avatarFrameUrl`, `avatarFrameType`), and its cache lasts as long as a
    // host session, across page loads: read it again, so the member's own comments wear what they equipped.
    if (request !== 'buy') eventBus.emit('USER_PROFILE_REFRESH');
}

/**
 * A request failed: a refusal (`{success: false, message}`, 400), a missing route (gamification turned off since
 * the page loaded), or no network. Claims and panel loads tell the member; badges simply stay empty.
 *
 * @param {Object|null} payload - The error body (or `{message}`).
 * @param {Object} original - The request's payload, with `gamification` naming it.
 */
function _handleFailed(payload, original) {
    const request = original?.gamification;
    if (original?.claimKey) _state.claiming.delete(original.claimKey);
    if (request === 'public') {
        if (original.author) _state.publicPending.delete(original.author);
        return;
    }
    if (payload?.code === 'rest_no_route' || payload?.data?.status === 404) {
        _setUnavailable();
        return;
    }
    const message = typeof payload?.message === 'string' && payload.message ? payload.message : _ui?.t('gamificationUnavailable');
    if (CONSTANTS.ITEM_REQUESTS[request]) {
        _state.busy.delete(original?.busyKey);
        _ui?.setBusy(_state.busy);
        ToastModule.error('error', I18n.getTranslation('gamification'), message, null, CONSTANTS.TOAST_MS);
        _ui?.announce(message);
        // What the member saw may be stale (spent in another tab): show the server's state.
        _reloadAfter('buy');
        return;
    }
    if (request === 'shop' || request === 'inventory') {
        if (request === 'shop' ? !_state.shop : !_state.inventory) _ui?.renderTabUnavailable(request === 'shop' ? 'shop' : 'inventory');
        handleLog(`Request ${request} failed: ${message}`, CONSTANTS.LOG[0], 'warn', CONSTANTS.LOG[1]);
        return;
    }
    if (request === 'claim') {
        _ui?.setClaimBusy(original.claimType, original.questId || null, false);
        ToastModule.error('error', I18n.getTranslation('gamification'), message, null, CONSTANTS.TOAST_MS);
        _ui?.announce(message);
        // What the member saw may be stale (claimed in another tab): show the server's state.
        _fetch('status', '/gamification/me', 'GET', CONSTANTS.ACTIONS.STATUS);
        return;
    }
    if (request === 'status' && _ui?.isOpen() && !_state.status) _ui.renderUnavailable();
    handleLog(`Request ${request} failed: ${message}`, CONSTANTS.LOG[0], 'warn', CONSTANTS.LOG[1]);
}

/** Gamification is gone (turned off): hide every trace of it until the next page. */
function _setUnavailable() {
    _state.available = false;
    _ui?.close();
    document.querySelectorAll(`.ql-profile-dropup__item[data-action="${CONSTANTS.MENU_ACTION}"], .ql-gamification-badges`)
        .forEach((el) => { el.hidden = true; });
    _setEffects({}, false);
}

// =============================================================================
// PROFILE BADGES
// =============================================================================

/**
 * Draws the badges of every rendered profile of this author.
 *
 * @param {string} author
 */
function _renderBadgesFor(author) {
    const cached = _state.publicStats.get(author);
    if (!cached || !_ui) return;
    document.querySelectorAll('.ql-profile[data-profile-member-id]').forEach((container) => {
        if (container.dataset.profileMemberId !== author) return;
        const slot = _ui.badgesSlot(container);
        if (slot) _ui.renderBadges(slot, cached.data, author === _state.member?.author, () => GamificationModule.open());
    });
}

/**
 * A profile was drawn: add its badges (from the page's cache for a minute, then from the API).
 *
 * @param {{container: HTMLElement, author: string}} event
 */
function _onProfileRendered({ container, author } = {}) {
    if (!_state.available || !author || !ProfileModule.isLogin() || !_ui) return;
    const slot = _ui.badgesSlot(container);
    if (slot) slot.hidden = true;
    const cached = _state.publicStats.get(author);
    if (cached && Date.now() - cached.at < CONSTANTS.PUBLIC_STATS_TTL_MS) {
        _renderBadgesFor(author);
        return;
    }
    if (_state.publicPending.has(author)) return;
    _state.publicPending.add(author);
    _fetch('public', `/gamification/user/${encodeURIComponent(author)}/public`, 'GET', CONSTANTS.ACTIONS.PUBLIC, null, { author });
}

// =============================================================================
// SESSION
// =============================================================================

async function _startSession() {
    if (!ProfileModule.isLogin()) return;
    try {
        _state.member = await ProfileModule.getOwnProfile();
    } catch (error) {
        handleLog(error, CONSTANTS.LOG[0], 'error', CONSTANTS.LOG[1]);
    }
    // The modifiers need the effects before the panel is ever opened: once per browser session.
    if (!_loadCachedEffects() && _state.available) {
        _fetch('status', '/gamification/me', 'GET', CONSTANTS.ACTIONS.STATUS);
    }
}

function _endSession() {
    const key = _effectsKey();
    if (key) StorageModule.removeSessionItem?.(key);
    _ui?.close();
    _state.member = null;
    _state.status = null;
    _state.leaderboard = null;
    _state.effectsFresh = false;
    _state.publicStats.clear();
    _state.publicPending.clear();
    _state.claiming.clear();
    _state.shop = null;
    _state.inventory = null;
    _state.busy.clear();
    _setEffects({}, false);
    document.querySelectorAll('.ql-gamification-badges').forEach((el) => el.remove());
}

// =============================================================================
// STYLESHEET
// =============================================================================

/**
 * Adds the chunk's stylesheet (`extensions/gamification.css` next to this file, with this file's `?ver=`).
 */
function _addStylesheet() {
    if (document.getElementById(CONSTANTS.STYLESHEET_ID)) return;
    try {
        const own = new URL(import.meta.url);
        const href = new URL('./gamification.css', own);
        href.search = own.search;
        const link = document.createElement('link');
        link.id = CONSTANTS.STYLESHEET_ID;
        link.rel = 'stylesheet';
        link.href = href.href;
        document.head.appendChild(link);
    } catch (error) {
        handleLog(error, CONSTANTS.LOG[0], 'error', CONSTANTS.LOG[1]);
    }
}

// =============================================================================
// PUBLIC MODULE
// =============================================================================

const GamificationModule = {
    /**
     * Opens the panel: what is known shows at once, `/me` and the leaderboard are fetched again.
     */
    open() {
        if (!_ui || !_state.available || !ProfileModule.isLogin()) return;
        _ui.open(_state.status, _state.member, _state.leaderboard);
    },

    close() {
        _ui?.close();
    },

    /** Refreshes the panel's data (called when it opens). */
    refresh() {
        _fetch('status', '/gamification/me', 'GET', CONSTANTS.ACTIONS.STATUS);
        _fetch('leaderboard', `/gamification/leaderboard?period=monthly&limit=${CONSTANTS.LEADERBOARD_LIMIT}`, 'GET', CONSTANTS.ACTIONS.LEADERBOARD);
    },

    /**
     * A tab opened: the Shop reads the shop and the member's items (to mark what is owned), the Bag the items.
     * What was read before shows meanwhile.
     *
     * @param {string} tab
     */
    loadTab(tab) {
        if (tab === 'shop') {
            _ui.setShop(_state.shop);
            _ui.setInventory(_state.inventory);
            _loadShop();
            _loadInventory();
        } else if (tab === 'inventory') {
            _ui.setInventory(_state.inventory);
            _loadInventory();
        }
    },

    /**
     * Buys an item (`POST /gamification/buy`, §5.8), after the member confirmed it; nothing while the same purchase
     * is on its way.
     *
     * @param {Object} item - The shop item.
     */
    buy(item) {
        const id = item?._id;
        if (!id || _state.busy.has(id)) return;
        _state.busy.add(id);
        _ui.setBusy(_state.busy);
        _fetch('buy', '/gamification/buy', 'POST', CONSTANTS.ACTIONS.BOUGHT, { itemId: id }, { busyKey: id, itemName: String(item.name ?? '') });
    },

    /**
     * Equips or unequips a permanent item (`POST /gamification/equip` or `/unequip`, §5.9, §5.10).
     *
     * @param {'equip'|'unequip'} action
     * @param {string} inventoryId
     */
    equip(action, inventoryId) {
        if (!inventoryId || _state.busy.has(inventoryId)) return;
        const request = action === 'unequip' ? 'unequip' : 'equip';
        _state.busy.add(inventoryId);
        _ui.setBusy(_state.busy);
        _fetch(request, `/gamification/${request}`, 'POST', request === 'equip' ? CONSTANTS.ACTIONS.EQUIPPED : CONSTANTS.ACTIONS.UNEQUIPPED,
            { inventoryId }, { busyKey: inventoryId, itemName: _itemNameOf(inventoryId) });
    },

    /**
     * Uses one of a consumable item (`POST /gamification/use`, §5.11).
     *
     * @param {string} inventoryId
     */
    use(inventoryId) {
        if (!inventoryId || _state.busy.has(inventoryId)) return;
        _state.busy.add(inventoryId);
        _ui.setBusy(_state.busy);
        _fetch('use', '/gamification/use', 'POST', CONSTANTS.ACTIONS.USED, { inventoryId }, { busyKey: inventoryId, itemName: _itemNameOf(inventoryId) });
    },

    /**
     * Claims the day's streak reward or a completed quest (`POST /gamification/claim`, §5.4); a second press while
     * the first is on its way does nothing.
     *
     * @param {'streak'|'quest'} type
     * @param {string|null} questId
     */
    claim(type, questId) {
        const claimKey = type === 'quest' ? `quest:${questId}` : 'streak';
        if (_state.claiming.has(claimKey) || (type === 'quest' && !questId)) return;
        _state.claiming.add(claimKey);
        _ui.setClaimBusy(type, questId, true);
        const body = type === 'quest' ? { type, id: questId } : { type };
        _fetch('claim', '/gamification/claim', 'POST', CONSTANTS.ACTIONS.CLAIMED, body, { claimKey, claimType: type, questId });
    },

    /**
     * Wires the module into the app.
     *
     * @param {Function} registerHandler - The app's worker message handler registry.
     */
    async setup(registerHandler) {
        if (_state.registered) return;
        _state.registered = true;

        _addStylesheet();
        await I18n.loadModuleTranslations('gamification');

        _ui = new GamificationUI({
            onOpen: () => this.refresh(),
            canOpen: () => Boolean(_state.available && ProfileModule.isLogin()),
            onSwipeOpen: () => this.open(),
            onClaim: (type, questId) => this.claim(type, questId),
            onProfileClick: (author) => {
                this.close();
                ProfileModule.getProfile(author);
            },
            onTab: (tab) => this.loadTab(tab),
            onBuy: (item) => this.buy(item),
            onEquip: (action, inventoryId) => this.equip(action, inventoryId),
            onUse: (inventoryId) => this.use(inventoryId),
        });

        registerHandler(CONSTANTS.ACTIONS.STATUS, (payload) => _handleStatus(payload));
        registerHandler(CONSTANTS.ACTIONS.LEADERBOARD, (payload) => _handleLeaderboard(payload));
        registerHandler(CONSTANTS.ACTIONS.CLAIMED, (payload, original) => _handleClaimed(payload, original));
        registerHandler(CONSTANTS.ACTIONS.PUBLIC, (payload, original) => _handlePublicStats(payload, original));
        registerHandler(CONSTANTS.ACTIONS.SHOP, (payload) => _handleShop(payload));
        registerHandler(CONSTANTS.ACTIONS.INVENTORY, (payload) => _handleInventory(payload));
        registerHandler(CONSTANTS.ACTIONS.BOUGHT, (payload, original) => _handleItemDone('buy', payload, original));
        registerHandler(CONSTANTS.ACTIONS.EQUIPPED, (payload, original) => _handleItemDone('equip', payload, original));
        registerHandler(CONSTANTS.ACTIONS.UNEQUIPPED, (payload, original) => _handleItemDone('unequip', payload, original));
        registerHandler(CONSTANTS.ACTIONS.USED, (payload, original) => _handleItemDone('use', payload, original));
        registerHandler(CONSTANTS.ACTIONS.FAILED, (payload, original) => _handleFailed(payload, original));

        _registerModifiers();

        ProfileUiModule.addProfileMenuItem({
            action: CONSTANTS.MENU_ACTION,
            icon: 'emoji_events',
            text: 'gamification',
            after: 'view-profile',
            onSelect: () => this.open(),
        });

        eventBus.on('SESSION_ESTABLISHED', () => _startSession());
        eventBus.on('SESSION_CLEARED', () => _endSession());
        eventBus.on('USER_PROFILE_UPDATED', (profile) => {
            if (profile?.author && profile.author === _state.member?.author) _state.member = profile;
        });
        eventBus.on('PROFILE_RENDERED', (event) => _onProfileRendered(event));

        if (ProfileModule.isLogin()) await _startSession();
    },
};

export default GamificationModule;

/**
 * The plugin contract of `core/quelora-app.js` (`loadPlugins`): called once with the app's context.
 *
 * @param {Object} context - `registerHandler` and the shared modules.
 */
export async function register(context) {
    const registerHandler = context?.registerHandler || context?.worker?.registerHandler;
    if (typeof registerHandler !== 'function') return;
    await GamificationModule.setup(registerHandler);
    if (window.QueloraApp?.Modules) window.QueloraApp.Modules.GamificationModule = GamificationModule;
}
