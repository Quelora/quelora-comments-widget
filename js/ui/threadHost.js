/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/ui/threadHost.js */
/**
 * @module UI/ThreadHost
 * @description Decides where a post's comments are shown: in the comments drawer (the default, everywhere) or, on
 * desktop widths, in a comments box in the page, below the post (`/config` switch `thread.inlineDesktop`, D146).
 *
 * The box (`inlineBox/inlineBox.js`) is its own component, built for the page; the drawer's thread view never leaves
 * the drawer. Without the switch, or without a page container, `init()` returns at once, no box is built, and
 * `present()` only opens the drawer: the behaviour is exactly the drawer's.
 *
 * With both, at desktop width:
 *  - a `#ql-inline-root` section is added, hidden, at the start of the page container; when the container comes near
 *    the viewport the box loads its first page, and on that first render it replaces the container's server-rendered
 *    comments in place (the container keeps their height only while the box is still loading);
 *  - opening that entity's comments (its comment button, a `#QUELORA-*` link) scrolls the page to the box instead of
 *    opening the drawer; any other entity still opens in the drawer. A thread in live mode is the box's too: the
 *    box turns into its live view (`inlineBox/inlineBox.live.js`);
 *  - crossing the breakpoint takes the box down below it (the page shows its own comments again, the drawer serves
 *    the post) and builds it again above it.
 *
 * The methods about the drawer's view (`isInline`, `hostElement`, `scrollRoot`, `blurSelector`, `onMove`,
 * `onThreadRendered`, `onDrawerClosed`) keep their drawer answers: the view is always in the drawer.
 *
 * @version 2.0.0
 */
import ConfModule from '../core/conf.js';
import handleLog from '../core/logs.js';
import { DESKTOP_BREAKPOINT } from './drawer.helpers.js';
import {
    INLINE_SELECTOR,
    MODE,
    inlineDesktopEnabled,
    isDesktopWidth,
    pickContainer,
    resolveMode,
    targetFor,
    reservedMinHeight,
    paintsBackground,
    schemeOfBackground
} from './threadHost.helpers.js';

const IDS = {
    ROOT: 'ql-inline-root',
    TITLE: 'ql-inline-title',
    THEME_ROOT: 'ql-theme-root'
};

/** State attribute on the page container, for the host's CSS and tests: `active` while the box shows there. */
const STATE_ATTR = 'data-quelora-inline-state';

/** Attributes of `#ql-theme-root` mirrored on the inline root, so language and direction match. */
const MIRRORED_ATTRS = ['lang', 'dir'];

/** How far ahead of the viewport the box starts loading: one viewport height below it. */
const PRELOAD_MARGIN = '0px 0px 100% 0px';

const LOG_ICON = '🧵';

/** @typedef {import('./inlineBox/inlineBox.js').default} InlineBoxModule */

const _state = {
    /** @type {import('./drawer.js').default|null} */
    drawer: null,

    enabled: false,
    /** @type {HTMLElement|null} The page container the host offers. */
    container: null,
    /** @type {string|null} The container's entity id (24 hex). */
    entity: null,
    /** @type {HTMLElement|null} `#ql-inline-root`. */
    root: null,
    /** @type {{ node: HTMLElement, hidden: boolean }[]} The container's own children, hidden while the box shows. */
    hostNodes: [],
    /** The container's `min-height` before the takeover, restored when the box leaves the page. */
    previousMinHeight: '',
    /** The box replaced the server-rendered comments. */
    takenOver: false,
    /** @type {IntersectionObserver|null} */
    preload: null,
    /** @type {MediaQueryList|null} */
    media: null,
    /** @type {MutationObserver|null} */
    themeObserver: null,
    /** @type {InlineBoxModule|null} */
    box: null,

    deps: {
        whenAppReady: () => Promise.resolve(),
        isLive: () => false,
        prepareRoot: () => {},
        read: (k, d) => ConfModule.get(k, d)
    }
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const _isDesktop = () => isDesktopWidth(window.innerWidth);

const _mode = () => resolveMode({
    enabled: _state.enabled,
    width: window.innerWidth,
    hasContainer: Boolean(_state.container && _state.container.isConnected && _state.entity)
});

const _drawerIsOpen = () => Boolean(_state.drawer?.element?.classList.contains('active'));

const _reducedMotion = () => {
    try {
        return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (_) {
        return false;
    }
};

/**
 * The page's background behind the container: the first ancestor that paints one, else the canvas (white).
 *
 * @returns {string}
 */
const _pageBackground = () => {
    for (let node = _state.container; node && node.nodeType === 1; node = node.parentElement) {
        const color = getComputedStyle(node).backgroundColor;
        if (paintsBackground(color)) return color;
    }
    return 'rgb(255, 255, 255)';
};

const _mirrorThemeAttributes = () => {
    if (!_state.root) return;
    const themeRoot = document.getElementById(IDS.THEME_ROOT);
    MIRRORED_ATTRS.forEach((name) => {
        const value = themeRoot?.getAttribute(name) ?? null;
        if (value === null) _state.root.removeAttribute(name);
        else _state.root.setAttribute(name, value);
    });
    // The box takes the page's look (light or dark), not the drawer's: its text keeps its contrast with the page.
    _state.root.setAttribute('data-theme', schemeOfBackground(_pageBackground()));
};

/**
 * Builds `#ql-inline-root`: a labelled section (a region landmark, named by the box's heading), mirroring the theme
 * root's theme, language and direction. Inserted hidden at the start of the page container: it takes no space until
 * the box replaces the server-rendered comments.
 */
const _createRoot = () => {
    const root = document.createElement('section');
    root.id = IDS.ROOT;
    root.className = 'ql-root ql-inline-root';
    root.setAttribute('aria-labelledby', IDS.TITLE);
    root.hidden = true;

    _state.root = root;
    _mirrorThemeAttributes();

    const themeRoot = document.getElementById(IDS.THEME_ROOT);
    // A site whose own colors follow the system's scheme changes its background with it.
    try {
        window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', _mirrorThemeAttributes);
    } catch (_) { /* no matchMedia */ }
    if (themeRoot && typeof MutationObserver === 'function') {
        _state.themeObserver = new MutationObserver(_mirrorThemeAttributes);
        _state.themeObserver.observe(themeRoot, { attributes: true, attributeFilter: MIRRORED_ATTRS });
    }

    // Translated like #ql-root (comments as they are added), and embeds load from it too.
    try {
        _state.deps.prepareRoot(root);
    } catch (error) {
        handleLog(error, 'ThreadHost.prepareRoot', 'warn', LOG_ICON);
    }
};

/** Puts the (hidden) root in the container and builds the box in it. */
const _mount = () => {
    if (!_state.root) _createRoot();
    const { container, root, box } = _state;
    if (root.parentElement !== container) container.insertBefore(root, container.firstChild);
    if (box && !box.isMounted()) {
        box.mount({
            root,
            entity: _state.entity,
            titleId: IDS.TITLE,
            read: _state.deps.read,
            onFirstRender: _settle
        });
    }
};

/**
 * Shows the box in place of the container's own content (the server-rendered latest comments). Until the box's first
 * page renders (a link or the comment button show it at once, with its loading state), the container keeps at least
 * the height it had, so nothing below it moves up meanwhile.
 */
const _takeOver = () => {
    const { container, root } = _state;
    if (!container || !root || _state.takenOver) return;

    _state.previousMinHeight = container.style.minHeight;
    const reserved = reservedMinHeight(container.getBoundingClientRect().height);
    if (reserved) container.style.minHeight = reserved;

    _state.hostNodes = Array.from(container.children)
        .filter((node) => node !== root)
        .map((node) => ({ node, hidden: node.hidden }));
    _state.hostNodes.forEach(({ node }) => { node.hidden = true; });

    root.hidden = false;
    container.setAttribute(STATE_ATTR, 'active');
    _state.takenOver = true;
};

/**
 * The box rendered its first page: it shows in place of the container's content, and the container no longer keeps
 * that content's height. The box's list is bounded (`thread.inlineMaxHeight`), so a long server-rendered list would
 * otherwise leave an empty band below it; the box already has its height for good (its next pages load inside it).
 */
const _settle = () => {
    _takeOver();
    if (_state.container) _state.container.style.minHeight = _state.previousMinHeight;
};

/** Gives the container back its own content: the box is no longer in the page. */
const _release = () => {
    const { container, root } = _state;
    _state.box?.unmount();
    if (root) {
        root.hidden = true;
        root.remove();
    }
    if (!container) return;
    _state.hostNodes.forEach(({ node, hidden }) => { node.hidden = hidden; });
    _state.hostNodes = [];
    if (_state.takenOver) container.style.minHeight = _state.previousMinHeight;
    container.removeAttribute(STATE_ATTR);
    _state.takenOver = false;
};

/**
 * Scrolls the page to the box and hands the reader's target to it (its heading, or a linked comment).
 *
 * @param {{ commentId: string|null, replyId: string|null }} target
 */
const _reveal = (target) => {
    const { root, box } = _state;
    if (!root || !box) return;
    _takeOver();
    root.scrollIntoView({ block: 'start', behavior: _reducedMotion() ? 'auto' : 'smooth' });
    box.reveal(target);
};

const _stopPreload = () => {
    if (_state.preload) {
        _state.preload.disconnect();
        _state.preload = null;
    }
};

/** Loads the box's first page (it shows on its first render). */
const _activate = async () => {
    _stopPreload();
    try {
        if (_mode() !== MODE.INLINE) return;
        await _state.deps.whenAppReady();
        if (_mode() !== MODE.INLINE) return;
        _mount();
        _state.box?.load();
    } catch (error) {
        handleLog(error, 'ThreadHost.activate', 'warn', LOG_ICON);
    }
};

/** Loads the box when the container comes within one viewport height, or at once without IntersectionObserver. */
const _armPreload = () => {
    _stopPreload();
    if (typeof IntersectionObserver !== 'function') {
        _activate();
        return;
    }
    _state.preload = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) _activate();
    }, { root: null, rootMargin: PRELOAD_MARGIN, threshold: 0 });
    _state.preload.observe(_state.container);
};

/**
 * The viewport crossed the breakpoint.
 *
 * @param {boolean} desktop
 */
const _onBreakpoint = (desktop) => {
    if (!_state.enabled) return;
    if (desktop) {
        if (_drawerIsOpen()) {
            const threads = _state.drawer?.element?.querySelector('.ql-community-threads');
            // The drawer shows the container's own thread: it closes and the box shows it. Another entity's thread
            // stays in the drawer, now a side panel.
            if (threads?.getAttribute('data-threads-entity') === _state.entity && !_state.deps.isLive(_state.entity)) {
                _state.drawer.close();
                ThreadHost.present(_state.entity, { reveal: true });
                return;
            }
        }
        _armPreload();
        return;
    }
    _stopPreload();
    _release();
};

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

const ThreadHost = {
    /**
     * Registers the comments drawer (closed when the box takes its place).
     *
     * @param {import('./drawer.js').default} drawer
     */
    registerDrawer(drawer) {
        _state.drawer = drawer || null;
    },

    /**
     * Turns the comments box in the page on when the configuration and the page allow it. Called once the
     * configuration is applied. Does nothing at all (no listener, no DOM change) when `thread.inlineDesktop` is not
     * `true` or the page has no container.
     *
     * @param {Object}   deps
     * @param {InlineBoxModule} deps.box             - The comments box.
     * @param {() => Promise<void>} deps.whenAppReady - Resolves once the full app is loaded (no spinner).
     * @param {(ref: string) => Promise<string|null>} deps.resolveEntityId - Resolves the container's entity reference.
     * @param {(entityId: string) => boolean} [deps.isLive] - Whether an entity's thread is in live mode.
     * @param {(root: HTMLElement) => void} [deps.prepareRoot] - Wires `#ql-inline-root` like `#ql-root` once built
     *        (translations of added nodes, click-to-load embeds).
     * @param {(keyPath: string, defaultValue?: unknown) => unknown} [deps.read] - Configuration reader.
     * @returns {Promise<boolean>} Whether the box in the page is on.
     */
    async init({ box, whenAppReady, resolveEntityId, isLive, prepareRoot, read = (k, d) => ConfModule.get(k, d) } = {}) {
        try {
            if (!inlineDesktopEnabled(read)) return false;
            if (!box) return false;
            const picked = pickContainer(document.querySelectorAll(INLINE_SELECTOR));
            if (!picked) return false;
            const entity = await resolveEntityId(picked.ref);
            if (!entity) return false;

            _state.container = picked.node;
            _state.entity = entity;
            _state.box = box;
            _state.deps = {
                whenAppReady: whenAppReady || (() => Promise.resolve()),
                isLive: isLive || (() => false),
                prepareRoot: prepareRoot || (() => {}),
                read
            };
            _state.enabled = true;

            if (typeof window.matchMedia === 'function') {
                _state.media = window.matchMedia(`(min-width: ${DESKTOP_BREAKPOINT}px)`);
                const onChange = (event) => _onBreakpoint(event.matches);
                if (typeof _state.media.addEventListener === 'function') _state.media.addEventListener('change', onChange);
                else if (typeof _state.media.addListener === 'function') _state.media.addListener(onChange);
            }

            if (_isDesktop()) _armPreload();
            return true;
        } catch (error) {
            handleLog(error, 'ThreadHost.init', 'warn', LOG_ICON);
            return false;
        }
    },

    /**
     * Whether an entity's comments go to the box in the page now (its own entity, the page mode on, live or not).
     *
     * @param {string} entityId
     * @param {{ live?: boolean }} [options]
     * @returns {boolean}
     */
    takes(entityId, { live = false } = {}) {
        return targetFor({ mode: _mode(), inlineEntity: _state.entity, entityId, live }) === MODE.INLINE;
    },

    /**
     * Shows a post's comments: in the box when it is the container's entity and the page mode is on, otherwise in the
     * drawer (which is opened exactly as before). Called by `PostsModule.loadThread` and the anchor handler.
     *
     * @param {string} entityId
     * @param {Object}  [options]
     * @param {boolean} [options.reveal=true]     - Scroll the page to the box (a user action or a link).
     * @param {string|null} [options.commentId]   - A linked comment to reach in the box (a `#QUELORA-Q-*` link).
     * @param {string|null} [options.replyId]     - A linked reply of that comment.
     * @param {boolean} [options.live=false]      - The thread is in live mode: the box shows its live view.
     * @param {boolean} [options.background=false] - A load the host started itself: it never opens the drawer.
     * @returns {'inline'|'drawer'|null} Where the comments are shown; `null` for a background load not shown.
     */
    present(entityId, { reveal = true, commentId = null, replyId = null, live = false, background = false } = {}) {
        const mode = _mode();
        const target = targetFor({ mode, inlineEntity: _state.entity, entityId, live });

        if (target === MODE.INLINE) {
            _stopPreload();
            if (reveal) {
                // Another drawer open over the page (notifications, a profile) gives way to the page, without bringing
                // back the comments drawer it was stacked on.
                const DrawerClass = _state.drawer?.constructor;
                const stack = DrawerClass?.drawerStack;
                if (Array.isArray(stack) && stack.includes(_state.drawer)) stack.splice(stack.indexOf(_state.drawer), 1);
                const active = DrawerClass?.activeDrawer;
                if (active && active !== _state.drawer && typeof active.close === 'function') {
                    if (active.temporaryBackDrawer === _state.drawer) active.temporaryBackDrawer = null;
                    active.close();
                }
            }
            if (_drawerIsOpen()) _state.drawer.close();
            _state.deps.whenAppReady().then(() => {
                if (_mode() !== MODE.INLINE) return;
                _mount();
                if (live) _state.box?.setLive?.(true);
                if (reveal) _reveal({ commentId, replyId });
                else _state.box?.load();
            }).catch((error) => handleLog(error, 'ThreadHost.present', 'warn', LOG_ICON));
            return MODE.INLINE;
        }

        if (background) return null;
        _state.drawer?.open();
        return MODE.DRAWER;
    },

    /** The comments drawer closed: nothing to do, the box never left the page. */
    onDrawerClosed() {},

    /** A first page of the drawer's thread was rendered: nothing to do here. */
    onThreadRendered() {},

    /** The drawer's view never moves: the listener is never called. */
    onMove() {},

    /** @returns {boolean} Whether the drawer's thread view is in the page: never. */
    isInline: () => false,

    /** @returns {null} The drawer's view has no host in the page. */
    hostElement: () => null,

    /**
     * The root of the drawer thread's IntersectionObservers and the target of its scroll listener: its threads
     * container, which scrolls itself.
     *
     * @param {HTMLElement|null} threadsContainer
     * @returns {HTMLElement|null}
     */
    scrollRoot: (threadsContainer) => threadsContainer,

    /** @returns {string} Selector of what a modal over the drawer's thread blurs. */
    blurSelector: () => '#ql-comments'
};

export default ThreadHost;
