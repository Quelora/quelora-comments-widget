/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/extensions/gamification/gamification.ui.js */
/**
 * @module Extensions/Gamification/UI
 * @description The DOM side of the gamification panel and of the profile badges, adapted from the Quelora Cloud
 * widget's gamification UI (relicensed MIT by its copyright holder).
 *
 * Differences from the cloud UI:
 * - the panel is the cloud's side panel (from the left, the right in right-to-left languages, 85 % of the screen up to
 *   480 px, over a backdrop) with the same swipes: from the screen's edge while the comments drawer is on top to open
 *   it, outward to close it, following the finger. It is also a labelled modal dialog with a close button in its
 *   header: Escape, the button and a click on the backdrop close it, Tab stays inside, and focus moves into it and
 *   back to what opened it. A swipe is only taken once it is horizontal and goes the panel's way, so the drawers'
 *   own swipes and vertical scrolling keep working; no slide when the reader asks for less motion;
 * - the HTML comes from `gamification.templates.js`, which escapes every API value (G27) and joins asset paths with
 *   one `/` (G26);
 * - the Status, Shop and Bag tabs are an ARIA tablist (arrow keys, Home and End, mirrored in right-to-left
 *   languages) over one tab panel, and the categories toggle buttons; a re-render keeps the focus on the same control;
 * - the purchase confirmation is an alert dialog inside the panel with a focus trap (`ui/dialog.helpers.js`); Escape
 *   cancels it without closing the panel, and the focus goes back to the Buy button. Its text is set as text;
 * - the frame preview is a toggle button (pressed while the header avatar wears the frame), announced, and undone when
 *   the tab changes or the panel closes;
 * - no XP toasts from notifications (spec §1.4) and confetti only when the reader allows motion.
 */

import ConfModule from '../../core/conf.js';
import I18n from '../../core/i18n.js';
import queloraRootElement from '../../core/scaffold.js';
import Drawer from '../../ui/drawer.js';
import IconsModule from '../../ui/icons.js';
import { createBackdropDismiss, createDialogFocus, focusableWithin, nextTrapTarget } from '../../ui/dialog.helpers.js';
import Templates from './gamification.templates.js';
import {
    atStartEdge, hiddenWidth, inward, lockDirection, movesPanel, offsetTransform, settle,
} from './gamification.swipe.js';

const CONSTANTS = {
    PANEL_ID: 'ql-gamification',
    TITLE_ID: 'ql-gamification-title',
    /** The drawer an edge swipe opens the panel from (the cloud's `MAIN_DRAWER_ID`). */
    COMMENTS_DRAWER_ID: 'ql-comments',
    BADGES_CLASS: 'ql-gamification-badges',
    CONFETTI_PIECES: 48,
    CONFETTI_MS: 3500,
    WALLET_ANIMATION_MS: 900,
};

/**
 * Icons the panel uses that the widget's set lacks: SVG paths of Google's Material Icons (outlined), Apache-2.0,
 * like the widget's own (`ui/icons.js`).
 */
const ICONS = {
    emoji_events: '<path d="M19 5h-2V3H7v2H5c-1.1 0-2 .9-2 2v1c0 2.55 1.92 4.63 4.39 4.94.63 1.5 1.98 2.63 3.61 2.96V19H7v2h10v-2h-4v-3.1c1.63-.33 2.98-1.46 3.61-2.96C19.08 12.63 21 10.55 21 8V7c0-1.1-.9-2-2-2M5 8V7h2v3.82C5.84 10.4 5 9.3 5 8m7 6c-1.65 0-3-1.35-3-3V5h6v6c0 1.65-1.35 3-3 3m7-6c0 1.3-.84 2.4-2 2.82V7h2z"/>',
    leaderboard: '<path d="M16 11V3H8v6H2v12h20V11zm-6-6h4v14h-4zm-6 6h4v8H4zm16 8h-4v-6h4z"/>',
    assignment: '<path d="M7 15h7v2H7zm0-4h10v2H7zm0-4h10v2H7zm12-4h-4.18C14.4 1.84 13.3 1 12 1s-2.4.84-2.82 2H5c-.14 0-.27.01-.4.04-.39.08-.74.28-1.01.55-.18.18-.33.4-.43.64-.1.23-.16.49-.16.77v14c0 .27.06.54.16.78s.25.45.43.64c.27.27.62.47 1.01.55.13.02.26.03.4.03h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2m-7-.25c.41 0 .75.34.75.75s-.34.75-.75.75-.75-.34-.75-.75.34-.75.75-.75M19 19H5V5h14z"/>',
};

/**
 * The reader's language for numbers (the widget's root carries it, `i18n.js`).
 *
 * @returns {string}
 */
const readerLanguage = () => document.getElementById('ql-theme-root')?.lang || document.documentElement.lang || 'en';

/**
 * Whether the reader asked for less motion.
 *
 * @returns {boolean}
 */
const prefersReducedMotion = () => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

export default class GamificationUI {
    /**
     * @param {Object}   callbacks
     * @param {Function} callbacks.onOpen          - The panel opened (refresh its data).
     * @param {Function} callbacks.canOpen         - Whether the panel can open now (a member, gamification on).
     * @param {Function} callbacks.onSwipeOpen     - An edge swipe asked to open the panel.
     * @param {Function} callbacks.onClaim         - `(type, questId)`: a claim button was pressed.
     * @param {Function} callbacks.onProfileClick  - `(author)`: a leaderboard row was pressed.
     * @param {Function} callbacks.onTab           - `(tab)`: a tab was opened (load its data).
     * @param {Function} callbacks.onBuy           - `(item)`: a purchase was confirmed.
     * @param {Function} callbacks.onEquip         - `('equip'|'unequip', inventoryId)`.
     * @param {Function} callbacks.onUse           - `(inventoryId)`.
     */
    constructor(callbacks) {
        this.callbacks = callbacks;
        this.dom = { root: null, backdrop: null, panel: null, summary: null, tabs: null, body: null, live: null, confirm: null };
        /** The touch gesture being followed (see `_attachSwipe`). */
        this._swipe = null;
        /** What the panel shows: the open tab, the category filter and the frame being previewed. */
        this.view = { tab: 'home', category: 'all', preview: null };
        /** The data drawn last (the controller's), so a tab or a filter can be drawn again without it. */
        this.data = { state: null, member: null, leaderboard: null, shop: null, inventory: null, busy: new Set() };
        /** @type {{item: Object, currency: Object|null}|null} The purchase being confirmed. */
        this._pendingBuy = null;
        this._confirmFocus = createDialogFocus({
            getDialog: () => this.dom.confirm?.querySelector('[role="alertdialog"]') || null,
            doc: typeof document !== 'undefined' ? document : null,
        });
        this._returnFocus = null;
        this._numberFormat = null;
        this._numberLang = '';
        IconsModule.register(ICONS);
        this._attachSwipe();
    }

    // -------------------------------------------------------------------------
    // CONTEXT FOR THE TEMPLATES
    // -------------------------------------------------------------------------

    /**
     * A translated text with its `{{name}}` placeholders filled. Plain text: the templates escape it.
     *
     * @param {string} key
     * @param {Object} [vars]
     * @returns {string}
     */
    t(key, vars = {}) {
        const text = I18n.getTranslation(key);
        return Object.entries(vars).reduce((out, [name, value]) => out.split(`{{${name}}}`).join(String(value)), text);
    }

    /**
     * A number formatted for the reader's language.
     *
     * @param {number} value
     * @returns {string}
     */
    num(value) {
        const lang = readerLanguage();
        if (!this._numberFormat || this._numberLang !== lang) {
            try {
                this._numberFormat = new Intl.NumberFormat(lang, { notation: 'compact', maximumFractionDigits: 1 });
            } catch {
                this._numberFormat = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
            }
            this._numberLang = lang;
        }
        return this._numberFormat.format(Number(value) || 0);
    }

    /** @returns {import('./gamification.templates.js').TemplateContext} */
    ctx() {
        return {
            t: (key, vars) => this.t(key, vars),
            num: (value) => this.num(value),
            assetBase: ConfModule.get('assetBaseUrl') || '',
            hasIcon: (name) => Boolean(IconsModule.getIconSvg(name)),
        };
    }

    // -------------------------------------------------------------------------
    // PANEL
    // -------------------------------------------------------------------------

    /**
     * Builds the panel on first use: a side panel over a backdrop, outside the widget's drawers.
     *
     * @returns {boolean} Whether the panel exists.
     */
    ensurePanel() {
        if (this.dom.root) return true;
        const host = queloraRootElement || document.getElementById('ql-root');
        if (!host) return false;

        const backdrop = document.createElement('div');
        backdrop.className = 'ql-gamification-backdrop';
        backdrop.setAttribute('aria-hidden', 'true');

        const root = document.createElement('div');
        root.id = CONSTANTS.PANEL_ID;
        root.className = 'ql-gamification-panel';
        root.setAttribute('role', 'dialog');
        root.setAttribute('aria-modal', 'true');
        root.setAttribute('aria-labelledby', CONSTANTS.TITLE_ID);
        root.inert = true;
        root.innerHTML = `
            <div class="ql-gamification-panel__header">
                <h2 class="ql-gamification-panel__title t" id="${CONSTANTS.TITLE_ID}">{{gamification}}</h2>
                <button type="button" class="ql-gamification-panel__close" data-panel-close>
                    <span aria-hidden="true">&times;</span><span class="ql-visually-hidden t">{{close}}</span>
                </button>
            </div>
            <div class="ql-gamification-panel__content">
                <div class="ql-gamification" tabindex="-1">
                    <div class="ql-gamification__head"></div>
                    <div class="ql-gamification__nav"></div>
                    <div class="ql-gamification__body" role="tabpanel" id="${Templates.TABPANEL_ID}"
                         aria-labelledby="${Templates.tabId('home')}"></div>
                    <div class="ql-visually-hidden" role="status" aria-live="polite"></div>
                    <div class="ql-gamification__confirm" hidden>
                        <div class="ql-gamification__confirm-card" role="alertdialog" aria-modal="true" tabindex="-1"
                             aria-labelledby="ql-gamification-confirm-title" aria-describedby="ql-gamification-confirm-text">
                            <h3 class="ql-gamification__confirm-title" id="ql-gamification-confirm-title"></h3>
                            <p class="ql-gamification__confirm-text" id="ql-gamification-confirm-text" dir="auto"></p>
                            <div class="ql-gamification__confirm-actions">
                                <button type="button" class="ql-gamification__btn ql-gamification__btn--secondary" data-confirm="cancel"></button>
                                <button type="button" class="ql-gamification__btn ql-gamification__btn--primary" data-confirm="buy"></button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>`;
        host.appendChild(backdrop);
        host.appendChild(root);

        this.dom.root = root;
        this.dom.backdrop = backdrop;
        this.dom.panel = root.querySelector('.ql-gamification');
        this.dom.summary = root.querySelector('.ql-gamification__head');
        this.dom.tabs = root.querySelector('.ql-gamification__nav');
        this.dom.body = root.querySelector('.ql-gamification__body');
        this.dom.live = root.querySelector('[role="status"]');
        this.dom.confirm = root.querySelector('.ql-gamification__confirm');

        root.querySelector('[data-panel-close]').addEventListener('click', () => this.close());
        this.dom.panel.addEventListener('click', (e) => this._handleClick(e));
        this.dom.tabs.addEventListener('keydown', (e) => this._handleTabKey(e));
        root.addEventListener('keydown', (e) => this._handlePanelKey(e));
        // A click on the backdrop closes the panel, when the press started there too.
        const dismiss = createBackdropDismiss({ isBackdrop: (target) => target === backdrop, close: () => this.close() });
        backdrop.addEventListener('pointerdown', (e) => dismiss.pointerDown(e));
        backdrop.addEventListener('click', (e) => dismiss.click(e));
        I18n.translateElement(root);
        return true;
    }

    /**
     * Escape closes the purchase confirmation, then the panel; Tab stays inside the open one (both are modal).
     *
     * @param {KeyboardEvent} e
     */
    _handlePanelKey(e) {
        if (this._confirmFocus.isOpen()) {
            if (e.key === 'Escape') {
                e.stopPropagation();
                e.preventDefault();
                this._closeConfirm();
            } else {
                this._confirmFocus.handleKeydown(e);
            }
            return;
        }
        if (e.key === 'Escape' && this.isOpen()) {
            e.stopPropagation();
            e.preventDefault();
            this.close();
            return;
        }
        if (e.key === 'Tab' && this.isOpen()) {
            const target = nextTrapTarget(focusableWithin(this.dom.root), document.activeElement, e.shiftKey, this.dom.panel);
            if (target) {
                e.preventDefault();
                target.focus({ preventScroll: true });
            }
        }
    }

    /**
     * Opens the panel and moves focus into it.
     *
     * @param {Object|null} state       - The last `/me` body, shown while the new one loads.
     * @param {Object|null} member      - The member's own profile.
     * @param {Object|null} leaderboard - The last leaderboard.
     */
    open(state, member, leaderboard) {
        if (!this.ensurePanel()) return;
        if (!this.isOpen()) {
            // Back to what opened the panel; for a menu entry (hidden once picked), the menu's button.
            const active = document.activeElement;
            const opener = active?.closest?.('.ql-profile-dropup')?.parentElement || active;
            this._returnFocus = opener && opener !== document.body && !this.dom.root.contains(opener) ? opener : null;
        }
        // Every opening starts on the Status tab, with nothing previewed.
        this.view = { tab: 'home', category: 'all', preview: null };
        this.render(state, member, leaderboard);
        this._show(true);
        requestAnimationFrame(() => this.dom.panel?.focus({ preventScroll: true }));
        this.callbacks.onOpen?.();
    }

    close() {
        if (!this.isOpen()) return;
        this._closeConfirm(false);
        this._show(false);
        this.view.preview = null;
        this._restoreFocus();
    }

    /** @returns {boolean} */
    isOpen() {
        return Boolean(this.dom.root?.classList.contains('active'));
    }

    /**
     * Slides the panel in or out (the stylesheet animates it, unless the reader asks for less motion).
     *
     * @param {boolean} open
     */
    _show(open) {
        const { root, backdrop } = this.dom;
        root.classList.toggle('active', open);
        backdrop.classList.toggle('active', open);
        root.inert = !open;
        // The drawers' swipe indicator sits above everything but toasts; it has nothing to show over the panel.
        if (open) Drawer.Indicator?.hideImmediate?.();
        root.style.transform = '';
        backdrop.style.opacity = '';
    }

    /** Whether the widget reads right to left (the panel then sits on the right). */
    _isRtl() {
        const themeRoot = document.getElementById('ql-theme-root');
        return (themeRoot ? getComputedStyle(themeRoot).direction : document.dir) === 'rtl';
    }

    // -------------------------------------------------------------------------
    // SWIPE
    // -------------------------------------------------------------------------

    /**
     * Listens to touches on the whole page, in the capture phase: a swipe from the screen's start edge while the
     * comments drawer is on top opens the panel, a swipe outward on the open panel or its backdrop closes it, and the
     * panel follows the finger (as the cloud panel did). A gesture is only taken once it is clearly horizontal and
     * goes the panel's way; from then on its moves stop here, so the drawer underneath does not also swipe to its
     * neighbour. A vertical one is left alone, so lists still scroll.
     */
    _attachSwipe() {
        if (typeof document === 'undefined') return;
        document.addEventListener('touchstart', (e) => this._swipeStart(e), { capture: true, passive: true });
        document.addEventListener('touchmove', (e) => this._swipeMove(e), { capture: true, passive: false });
        document.addEventListener('touchend', (e) => this._swipeEnd(e, false), { capture: true });
        document.addEventListener('touchcancel', (e) => this._swipeEnd(e, true), { capture: true });
    }

    /** @param {TouchEvent} e */
    _swipeStart(e) {
        this._swipe = null;
        if (e.touches.length !== 1) return;
        const touch = e.touches[0];
        const rtl = this._isRtl();
        if (this.isOpen()) {
            const target = e.target;
            const inPanel = this.dom.root.contains(target) || this.dom.backdrop.contains(target);
            // The category chips scroll across; the confirmation stays where it is.
            if (!inPanel || target.closest?.('.ql-gamification__chips, .ql-gamification__confirm')) return;
            this._swipe = { opening: false, x: touch.clientX, y: touch.clientY, rtl, taken: false, width: 0 };
            return;
        }
        if (!this.callbacks.canOpen?.()) return;
        if (Drawer.activeDrawer?.id !== CONSTANTS.COMMENTS_DRAWER_ID) return;
        if (!atStartEdge(touch.clientX, window.innerWidth, rtl)) return;
        this._swipe = { opening: true, x: touch.clientX, y: touch.clientY, rtl, taken: false, width: 0 };
    }

    /** @param {TouchEvent} e */
    _swipeMove(e) {
        const swipe = this._swipe;
        if (!swipe || e.touches.length !== 1) return;
        const touch = e.touches[0];
        const travel = inward(touch.clientX - swipe.x, swipe.rtl);
        if (!swipe.taken) {
            const direction = lockDirection(touch.clientX - swipe.x, touch.clientY - swipe.y);
            if (!direction) return;
            if (direction === 'vertical' || !movesPanel(swipe.opening, travel) || !this._beginDrag(swipe)) {
                this._swipe = null;
                return;
            }
        }
        e.stopPropagation();
        if (e.cancelable) e.preventDefault();
        const hidden = hiddenWidth(swipe.opening, travel, swipe.width);
        this.dom.root.style.transform = offsetTransform(hidden, swipe.rtl);
        this.dom.backdrop.style.opacity = String(1 - hidden / swipe.width);
    }

    /**
     * The gesture is the panel's: it shows the panel where the finger is, without the slide animation.
     *
     * @param {Object} swipe
     * @returns {boolean} Whether the panel can be dragged.
     */
    _beginDrag(swipe) {
        if (!this.ensurePanel()) return false;
        if (swipe.opening) {
            this.view = { tab: 'home', category: 'all', preview: null };
            this.render(this.data.state, this.data.member, this.data.leaderboard);
        }
        swipe.taken = true;
        Drawer.Indicator?.hideImmediate?.();
        swipe.width = this.dom.root.offsetWidth || 1;
        this.dom.root.classList.add('ql-gamification-panel--dragging');
        this.dom.backdrop.classList.add('ql-gamification-backdrop--dragging');
        return true;
    }

    /**
     * The finger lifted: the panel opens or closes past 30 % of its width, else goes back.
     *
     * @param {TouchEvent} e
     * @param {boolean}    cancelled
     */
    _swipeEnd(e, cancelled) {
        const swipe = this._swipe;
        this._swipe = null;
        if (!swipe?.taken) return;
        const touch = e.changedTouches[0];
        const travel = touch ? inward(touch.clientX - swipe.x, swipe.rtl) : 0;
        const result = cancelled ? (swipe.opening ? 'closed' : 'open') : settle(swipe.opening, travel, swipe.width);
        this.dom.root.classList.remove('ql-gamification-panel--dragging');
        this.dom.backdrop.classList.remove('ql-gamification-backdrop--dragging');
        if (swipe.opening && result === 'open') {
            // Through the module, which checks the session and loads the data, as the menu entry does.
            this.callbacks.onSwipeOpen?.();
        } else if (!swipe.opening && result === 'closed') {
            this.close();
        }
        // Wherever it goes, the stylesheet takes it from the finger's position.
        this.dom.root.style.transform = '';
        this.dom.backdrop.style.opacity = '';
    }

    _restoreFocus() {
        const target = this._returnFocus;
        this._returnFocus = null;
        if (target && document.contains(target) && typeof target.focus === 'function') target.focus({ preventScroll: true });
    }

    /**
     * Draws the panel: the summary, then the streak, the quests, the leaderboard and the points. While `/me` has not
     * answered yet, a loader.
     *
     * @param {Object|null} state
     * @param {Object|null} member
     * @param {Object|null} leaderboard
     */
    render(state, member, leaderboard) {
        if (!this.dom.panel) return;
        Object.assign(this.data, { state, member, leaderboard });
        if (!state) {
            this.dom.summary.innerHTML = '';
            this.dom.tabs.innerHTML = '';
            this.dom.body.innerHTML = '<div class="ql-gamification__loader" role="presentation"></div>';
            this.dom.panel.setAttribute('aria-busy', 'true');
            return;
        }
        this.dom.panel.setAttribute('aria-busy', 'false');
        const previous = this.dom.summary.querySelector('.ql-gamification__wallet');
        const previousBalance = previous ? Number(previous.dataset.balance) : null;
        this._renderSummary();
        if (this.dom.tabs.querySelector('[aria-selected="true"]')?.dataset.tab !== this.view.tab) this._renderTabs();
        this._renderBody();
        const balance = Templates.count(state.walletBalance);
        if (previousBalance !== null && previousBalance !== balance) this._animateWallet(previousBalance, balance);
    }

    /**
     * Takes the shop's items (`/gamification/shop`) and draws them when the Shop tab is open.
     *
     * @param {{items: Object[], currency: Object|null}|null} shop
     */
    setShop(shop) {
        this.data.shop = shop;
        if (this.isOpen() && this.view.tab === 'shop' && this.data.state) this._renderBody();
    }

    /**
     * Takes the member's items (`/gamification/inventory`) and draws them when the Shop or the Bag tab is open (the
     * shop marks what is owned).
     *
     * @param {Object[]|null} inventory
     */
    setInventory(inventory) {
        this.data.inventory = inventory;
        if (this.isOpen() && this.view.tab !== 'home' && this.data.state) this._renderBody();
    }

    /**
     * Marks the rows whose purchase or action is on its way (their buttons disabled), and draws them again.
     *
     * @param {Set<string>} busy - Item ids (purchases) and inventory row ids (equip, unequip, use).
     */
    setBusy(busy) {
        this.data.busy = busy;
        if (this.isOpen() && this.view.tab !== 'home' && this.data.state) this._renderBody();
    }

    /** @returns {string} The open tab. */
    currentTab() {
        return this.view.tab;
    }

    _renderSummary() {
        this.dom.summary.innerHTML = Templates.summaryHtml(this.data.state, this.data.member, this.ctx(), this.view.preview);
    }

    _renderTabs() {
        this.dom.tabs.innerHTML = Templates.tabsHtml(this.view.tab, this.ctx());
        this.dom.body.setAttribute('aria-labelledby', Templates.tabId(this.view.tab));
    }

    /**
     * Draws the open tab's content, keeping the focus on the same control when it was inside (a button drawn again
     * is a new element).
     */
    _renderBody() {
        const { state, member, leaderboard, shop, inventory, busy } = this.data;
        if (!state) return;
        const ctx = this.ctx();
        const active = document.activeElement;
        const focusKey = active && this.dom.body.contains(active) ? active.getAttribute('data-focus-key') : null;
        const hadFocus = Boolean(active && this.dom.body.contains(active));
        let html;
        if (this.view.tab === 'shop') {
            html = Templates.shopHtml(shop, {
                category: this.view.category,
                inventory,
                state,
                previewId: this.view.preview?.id || null,
                busy,
            }, ctx);
        } else if (this.view.tab === 'inventory') {
            html = Templates.inventoryHtml(inventory, { category: this.view.category, busy }, ctx);
        } else {
            html = Templates.streakHtml(state, ctx)
                + Templates.questsHtml(state, ctx)
                + Templates.leaderboardHtml(leaderboard, member?.author || '', ctx)
                + Templates.pointsHtml(state, ctx);
        }
        this.dom.body.innerHTML = html;
        if (!hadFocus) return;
        const again = focusKey
            ? Array.from(this.dom.body.querySelectorAll('[data-focus-key]')).find((el) => el.getAttribute('data-focus-key') === focusKey)
            : null;
        if (again && !again.disabled) again.focus({ preventScroll: true });
        else this.focusPanel();
    }

    /**
     * Opens a tab: draws it and tells the controller (which loads its data).
     *
     * @param {string} tab
     * @param {boolean} [focus] - Move the focus to the tab (keyboard navigation).
     */
    selectTab(tab, focus = false) {
        if (!Templates.TABS.includes(tab) || !this.dom.panel) return;
        if (tab !== this.view.tab) {
            this.view.tab = tab;
            this.view.category = 'all';
            if (this.view.preview) {
                this.view.preview = null;
                if (this.data.state) this._renderSummary();
            }
            this._renderTabs();
            this._renderBody();
            this.callbacks.onTab?.(tab);
        }
        if (focus) this.dom.tabs.querySelector(`[data-tab="${tab}"]`)?.focus({ preventScroll: true });
    }

    /**
     * Arrow keys, Home and End move between the tabs (selection follows focus); left and right swap in right-to-left
     * languages.
     *
     * @param {KeyboardEvent} e
     */
    _handleTabKey(e) {
        const tab = e.target.closest?.('[role="tab"]');
        if (!tab) return;
        const tabs = Templates.TABS;
        const at = tabs.indexOf(tab.dataset.tab);
        const rtl = getComputedStyle(this.dom.panel).direction === 'rtl';
        let next = null;
        if (e.key === 'ArrowRight') next = at + (rtl ? -1 : 1);
        else if (e.key === 'ArrowLeft') next = at + (rtl ? 1 : -1);
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = tabs.length - 1;
        if (next === null) return;
        e.preventDefault();
        this.selectTab(tabs[(next + tabs.length) % tabs.length], true);
    }

    /**
     * Previews a frame on the header avatar, or stops when it is the one previewed.
     *
     * @param {HTMLElement} button - The card's preview toggle.
     */
    _togglePreview(button) {
        const id = button.dataset.preview;
        const name = button.closest('.ql-gamification__item')?.querySelector('.ql-gamification__item-name')?.textContent || '';
        if (this.view.preview?.id === id) {
            this.view.preview = null;
            this.announce(this.t('previewHidden'));
        } else {
            this.view.preview = { id, path: button.dataset.previewPath || '', squared: button.dataset.previewShape === 'SQUARED' };
            this.announce(this.t('previewShown', { item: name }));
        }
        this._renderSummary();
        this._renderBody();
    }

    /**
     * Asks before a purchase: an alert dialog over the panel, focus on Cancel (spending is the action to confirm).
     *
     * @param {Object} item - The shop item.
     * @param {Object|null} currency
     */
    askBuy(item, currency) {
        if (!this.dom.confirm) return;
        this._pendingBuy = { item, currency };
        this.dom.confirm.querySelector('.ql-gamification__confirm-title').textContent = this.t('confirmBuyTitle');
        this.dom.confirm.querySelector('.ql-gamification__confirm-text').textContent = Templates.confirmBuyText(item, currency, this.ctx());
        this.dom.confirm.querySelector('[data-confirm="cancel"]').textContent = this.t('buyCancel');
        this.dom.confirm.querySelector('[data-confirm="buy"]').textContent = this.t('buy');
        this.dom.confirm.hidden = false;
        this._confirmFocus.open(this.dom.confirm.querySelector('[data-confirm="cancel"]'));
    }

    /**
     * Hides the purchase confirmation.
     *
     * @param {boolean} [restore] - Give the focus back to the Buy button.
     */
    _closeConfirm(restore = true) {
        if (!this.dom.confirm || this.dom.confirm.hidden) return;
        const buyId = this._pendingBuy?.item?._id;
        this.dom.confirm.hidden = true;
        this._pendingBuy = null;
        if (restore) {
            this._confirmFocus.close();
            // The card may have been drawn again meanwhile: its Buy button is then a new element.
            const button = buyId
                ? Array.from(this.dom.body.querySelectorAll('[data-buy]')).find((el) => el.dataset.buy === buyId)
                : null;
            if (button && document.activeElement !== button) {
                if (button.disabled) this.focusPanel();
                else button.focus({ preventScroll: true });
            }
        } else {
            this._confirmFocus.close();
        }
    }

    /**
     * Draws only the leaderboard card (its answer arrives on its own).
     *
     * @param {Object|null} leaderboard
     * @param {Object|null} member
     */
    renderLeaderboard(leaderboard, member) {
        this.data.leaderboard = leaderboard;
        this.data.member = member;
        const card = this.dom.body?.querySelector('[aria-labelledby="ql-gamification-lb-title"]');
        if (!card) return;
        const holder = document.createElement('div');
        holder.innerHTML = Templates.leaderboardHtml(leaderboard, member?.author || '', this.ctx());
        card.replaceWith(holder.firstElementChild);
    }

    /**
     * Shows the panel's error state (the API could not be reached or refused).
     */
    renderUnavailable() {
        if (!this.dom.panel) return;
        this.dom.panel.setAttribute('aria-busy', 'false');
        this.dom.summary.innerHTML = '';
        this.dom.tabs.innerHTML = '';
        this.dom.body.innerHTML = `<p class="ql-gamification__empty ql-gamification__unavailable">
            <span class="ql-icons-outlined" aria-hidden="true">cloud_off</span><span></span></p>`;
        this.dom.body.querySelector('.ql-gamification__unavailable span:last-child').textContent = this.t('gamificationUnavailable');
    }

    /**
     * Says in the open tab that its data could not be loaded (the Shop or the Bag).
     *
     * @param {string} tab
     */
    renderTabUnavailable(tab) {
        if (!this.dom.body || this.view.tab !== tab) return;
        this.dom.body.innerHTML = `<p class="ql-gamification__empty ql-gamification__unavailable">
            <span class="ql-icons-outlined" aria-hidden="true">cloud_off</span><span></span></p>`;
        this.dom.body.querySelector('.ql-gamification__unavailable span:last-child').textContent = this.t('gamificationUnavailable');
    }

    /**
     * Marks a claim button as sent (or ready again after a refusal).
     *
     * @param {string} type
     * @param {string|null} questId
     * @param {boolean} busy
     */
    setClaimBusy(type, questId, busy) {
        const selector = type === 'quest'
            ? `[data-claim="quest"][data-quest-id="${CSS.escape(questId || '')}"]`
            : '[data-claim="streak"]';
        const button = this.dom.panel?.querySelector(selector);
        if (!button) return;
        button.disabled = busy;
        button.setAttribute('aria-busy', busy ? 'true' : 'false');
    }

    /**
     * Says something to screen readers through the panel's live region.
     *
     * @param {string} text
     */
    announce(text) {
        if (!this.dom.live) return;
        this.dom.live.textContent = '';
        requestAnimationFrame(() => { if (this.dom.live) this.dom.live.textContent = text; });
    }

    /**
     * Moves focus to a stable place after a re-render took the focused button away.
     */
    focusPanel() {
        this.dom.panel?.focus({ preventScroll: true });
    }

    _handleClick(e) {
        const confirm = e.target.closest('[data-confirm]');
        if (confirm) {
            const pending = this._pendingBuy;
            if (confirm.dataset.confirm === 'buy' && pending) {
                // The focus goes to the Buy button, which shows the purchase is on its way.
                this._closeConfirm();
                this.callbacks.onBuy?.(pending.item);
            } else {
                this._closeConfirm();
            }
            return;
        }
        if (this.dom.confirm && !this.dom.confirm.hidden) {
            // A press on the backdrop cancels; nothing under the dialog reacts while it is open.
            if (e.target === this.dom.confirm) this._closeConfirm();
            return;
        }
        const tab = e.target.closest('[role="tab"]');
        if (tab) {
            this.selectTab(tab.dataset.tab, true);
            return;
        }
        const chip = e.target.closest('[data-category]');
        if (chip) {
            if (chip.dataset.category !== this.view.category) {
                this.view.category = chip.dataset.category;
                this._renderBody();
            }
            return;
        }
        const preview = e.target.closest('[data-preview]');
        if (preview) {
            this._togglePreview(preview);
            return;
        }
        const buy = e.target.closest('[data-buy]');
        if (buy && !buy.disabled) {
            const item = this.data.shop?.items.find((entry) => entry._id === buy.dataset.buy);
            if (item) this.askBuy(item, this.data.shop.currency || this.data.state?.currency || null);
            return;
        }
        const equip = e.target.closest('[data-equip]');
        if (equip && !equip.disabled) {
            this.callbacks.onEquip?.(equip.dataset.action === 'unequip' ? 'unequip' : 'equip', equip.dataset.equip);
            return;
        }
        const use = e.target.closest('[data-use]');
        if (use && !use.disabled) {
            this.callbacks.onUse?.(use.dataset.use);
            return;
        }
        const claim = e.target.closest('[data-claim]');
        if (claim && !claim.disabled) {
            this.callbacks.onClaim?.(claim.dataset.claim, claim.dataset.questId || null);
            return;
        }
        const row = e.target.closest('.ql-gamification__lb-row');
        if (row && row.dataset.memberId) {
            this.callbacks.onProfileClick?.(row.dataset.memberId);
        }
    }

    _animateWallet(from, to) {
        const el = this.dom.summary.querySelector('.ql-gamification__wallet-value');
        if (!el || prefersReducedMotion()) return;
        const wallet = el.closest('.ql-gamification__wallet');
        wallet?.classList.add('ql-gamification__wallet--changed');
        const started = performance.now();
        const step = (now) => {
            const progress = Math.min((now - started) / CONSTANTS.WALLET_ANIMATION_MS, 1);
            const value = Math.round(from + (to - from) * (1 - Math.pow(1 - progress, 2)));
            el.textContent = this.num(value);
            if (progress < 1) requestAnimationFrame(step);
            else wallet?.classList.remove('ql-gamification__wallet--changed');
        };
        requestAnimationFrame(step);
    }

    /**
     * A short burst of confetti after a claim, a purchase or a use (none when the reader asked for less motion).
     */
    celebrate() {
        if (prefersReducedMotion()) return;
        const root = document.getElementById('ql-root') || document.body;
        const burst = document.createElement('div');
        burst.className = 'ql-gamification-confetti';
        burst.setAttribute('aria-hidden', 'true');
        burst.innerHTML = '<span></span>'.repeat(CONSTANTS.CONFETTI_PIECES);
        root.appendChild(burst);
        setTimeout(() => burst.remove(), CONSTANTS.CONFETTI_MS);
    }

    // -------------------------------------------------------------------------
    // PROFILE BADGES
    // -------------------------------------------------------------------------

    /**
     * Puts the badges container under a profile's header (once) and returns it.
     *
     * @param {HTMLElement} container - `#ql-profile` or `#ql-member-profile-container`.
     * @returns {HTMLElement|null}
     */
    badgesSlot(container) {
        const header = container?.querySelector('.ql-profile__header');
        if (!header) return null;
        let slot = header.nextElementSibling;
        if (!slot || !slot.classList.contains(CONSTANTS.BADGES_CLASS)) {
            slot = document.createElement('div');
            slot.className = CONSTANTS.BADGES_CLASS;
            header.after(slot);
        }
        return slot;
    }

    /**
     * Fills a profile's badges.
     *
     * @param {HTMLElement} slot
     * @param {Object} stats - The public stats.
     * @param {boolean} isOwn
     * @param {Function} onOpen - Opens the panel (the own profile's button).
     */
    renderBadges(slot, stats, isOwn, onOpen) {
        slot.innerHTML = Templates.badgesHtml(stats, isOwn, this.ctx());
        slot.hidden = !slot.childElementCount;
        slot.querySelector('[data-gamification-open]')?.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            onOpen();
        });
    }
}
