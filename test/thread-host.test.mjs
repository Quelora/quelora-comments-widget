/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// The comments box in the page on desktop (`thread.inlineDesktop`, D146): the switch, the container, the breakpoint, and
// that without the switch the thread opens in the drawer exactly as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    INLINE_ATTR,
    INLINE_SELECTOR,
    INLINE_CONFIG_KEY,
    MODE,
    inlineDesktopEnabled,
    isDesktopWidth,
    isEntityRef,
    pickContainer,
    resolveMode,
    targetFor,
    reservedMinHeight
} from '../js/ui/threadHost.helpers.js';
import { DESKTOP_BREAKPOINT } from '../js/ui/drawer.helpers.js';
import { hidesOnDrawerChange } from '../js/modules/features/quote.helpers.js';

/** A ConfModule.get-like reader over a plain object. */
const reader = (config) => (keyPath, defaultValue) => {
    let value = config;
    for (const key of keyPath.split('.')) {
        if (value === null || typeof value !== 'object' || !(key in value)) return defaultValue;
        value = value[key];
    }
    return value === undefined ? defaultValue : value;
};

// ---------------------------------------------------------------------------
// Helpers (no DOM)
// ---------------------------------------------------------------------------

test('the switch is thread.inlineDesktop and only an explicit true turns it on', () => {
    assert.equal(INLINE_CONFIG_KEY, 'thread.inlineDesktop');
    assert.equal(inlineDesktopEnabled(reader({})), false, 'absent: the drawer (the cloud today)');
    assert.equal(inlineDesktopEnabled(reader({ thread: {} })), false);
    assert.equal(inlineDesktopEnabled(reader({ thread: { inlineDesktop: false } })), false);
    assert.equal(inlineDesktopEnabled(reader({ thread: { inlineDesktop: 'true' } })), false, 'a string is not true');
    assert.equal(inlineDesktopEnabled(reader({ thread: { inlineDesktop: 1 } })), false);
    assert.equal(inlineDesktopEnabled(reader({ thread: { inlineDesktop: true } })), true);
    assert.equal(inlineDesktopEnabled(() => { throw new Error('broken'); }), false, 'a failing reader keeps the drawer');
});

test('the breakpoint is the drawer\'s own', () => {
    assert.equal(DESKTOP_BREAKPOINT, 769);
    assert.equal(isDesktopWidth(768), false);
    assert.equal(isDesktopWidth(769), true);
    assert.equal(isDesktopWidth(1280), true);
    assert.equal(isDesktopWidth(NaN), false);
    assert.equal(isDesktopWidth(undefined), false);
});

test('entity references: deterministic references and ids, nothing else', () => {
    assert.equal(isEntityRef('post-123'), true);
    assert.equal(isEntityRef('0123456789abcdef01234567'), true);
    assert.equal(isEntityRef(''), false);
    assert.equal(isEntityRef('-post'), false);
    assert.equal(isEntityRef('post 1'), false);
    assert.equal(isEntityRef('a"]{}'), false);
    assert.equal(isEntityRef('<img src=x>'), false);
    assert.equal(isEntityRef('p'.repeat(101)), false);
    assert.equal(isEntityRef(null), false);
});

test('the container: the first one with a valid reference', () => {
    const node = (ref) => ({ getAttribute: (name) => (name === INLINE_ATTR ? ref : null) });
    assert.equal(INLINE_SELECTOR, '[data-quelora-inline-thread]');
    assert.equal(pickContainer([]), null);
    assert.equal(pickContainer(null), null);
    const bad = node('x y');
    const first = node('post-1');
    const second = node('post-2');
    assert.deepEqual(pickContainer([bad, first, second]), { node: first, ref: 'post-1' });
    assert.equal(pickContainer([node('')]), null);
});

test('the page mode needs the switch, a desktop width and a container', () => {
    assert.equal(resolveMode({ enabled: true, width: 1280, hasContainer: true }), MODE.INLINE);
    assert.equal(resolveMode({ enabled: false, width: 1280, hasContainer: true }), MODE.DRAWER);
    assert.equal(resolveMode({ enabled: true, width: 768, hasContainer: true }), MODE.DRAWER, 'mobile widths');
    assert.equal(resolveMode({ enabled: true, width: 1280, hasContainer: false }), MODE.DRAWER, 'listings');
    assert.equal(resolveMode({}), MODE.DRAWER);
});

test('only the container\'s entity opens in the page, live or not', () => {
    const inlineEntity = 'a'.repeat(24);
    assert.equal(targetFor({ mode: MODE.INLINE, inlineEntity, entityId: inlineEntity }), MODE.INLINE);
    assert.equal(targetFor({ mode: MODE.INLINE, inlineEntity, entityId: 'b'.repeat(24) }), MODE.DRAWER);
    assert.equal(targetFor({ mode: MODE.INLINE, inlineEntity, entityId: inlineEntity, live: true }), MODE.INLINE);
    assert.equal(targetFor({ mode: MODE.DRAWER, inlineEntity, entityId: inlineEntity }), MODE.DRAWER);
    assert.equal(targetFor({ mode: MODE.INLINE, inlineEntity: null, entityId: null }), MODE.DRAWER);
});

test('the container keeps at least the height it showed', () => {
    assert.equal(reservedMinHeight(412.2), '413px');
    assert.equal(reservedMinHeight(0), '');
    assert.equal(reservedMinHeight(-1), '');
    assert.equal(reservedMinHeight(NaN), '');
});

test('the quote tool on a comment in the page closes with the drawer that holds it, not with another drawer', () => {
    const source = { id: 'body' };
    const holds = (node) => ({ contains: (n) => n === node });
    const inPage = holds(null); // a drawer (profile, notifications, the comments drawer) that does not hold the comment
    assert.equal(hidesOnDrawerChange({ id: 'ql-member-profile-drawer', state: 'closed' }, inPage, source), false);
    assert.equal(hidesOnDrawerChange({ id: 'ql-comments', state: 'hide' }, inPage, source), false);
    assert.equal(hidesOnDrawerChange({ id: 'ql-comments', state: 'closed' }, holds(source), source), true);
});

// ---------------------------------------------------------------------------
// The host, on a minimal DOM
// ---------------------------------------------------------------------------

class FakeElement {
    constructor(tag, { id = '', className = '', attrs = {}, height = 0 } = {}) {
        this.tagName = tag.toUpperCase();
        this.id = id;
        this.className = className;
        this.attrs = { ...attrs };
        this.children = [];
        this.parentElement = null;
        this.hidden = false;
        this.style = { minHeight: '', backgroundColor: '' };
        this.nodeType = 1;
        this.textContent = '';
        this.tabIndex = 0;
        this.height = height;
        this.scrolledTo = 0;
        const classes = () => new Set(this.className.split(/\s+/).filter(Boolean));
        this.classList = {
            contains: (name) => classes().has(name),
            remove: (...names) => { const set = classes(); names.forEach((n) => set.delete(n)); this.className = [...set].join(' '); },
            add: (...names) => { const set = classes(); names.forEach((n) => set.add(n)); this.className = [...set].join(' '); }
        };
    }
    get isConnected() {
        let node = this;
        while (node.parentElement) node = node.parentElement;
        return node === globalThis.document?.body;
    }
    get firstChild() { return this.children[0] || null; }
    setAttribute(name, value) { this.attrs[name] = String(value); }
    getAttribute(name) { return name in this.attrs ? this.attrs[name] : null; }
    removeAttribute(name) { delete this.attrs[name]; }
    hasAttribute(name) { return name in this.attrs; }
    appendChild(child) { return this.insertBefore(child, null); }
    insertBefore(child, ref) {
        child.remove();
        const index = ref ? this.children.indexOf(ref) : -1;
        if (index === -1) this.children.push(child);
        else this.children.splice(index, 0, child);
        child.parentElement = this;
        return child;
    }
    remove() {
        if (!this.parentElement) return;
        const siblings = this.parentElement.children;
        siblings.splice(siblings.indexOf(this), 1);
        this.parentElement = null;
    }
    contains(node) {
        for (let current = node; current; current = current.parentElement) if (current === this) return true;
        return false;
    }
    *descendants() {
        for (const child of this.children) {
            yield child;
            yield* child.descendants();
        }
    }
    matches(selector) {
        if (selector.startsWith('#')) return this.id === selector.slice(1);
        if (selector.startsWith('.')) return this.classList.contains(selector.slice(1).split('[')[0]);
        if (selector === INLINE_SELECTOR) return this.hasAttribute(INLINE_ATTR);
        return false;
    }
    querySelector(selector) {
        for (const node of this.descendants()) if (node.matches(selector)) return node;
        return null;
    }
    querySelectorAll(selector) { return [...this.descendants()].filter((node) => node.matches(selector)); }
    getBoundingClientRect() { return { height: this.height }; }
    scrollIntoView() { this.scrolledTo += 1; }
    focus(options) { this.focusOptions = options; globalThis.document.activeElement = this; }
}

/** A page: the drawer with its view, and optionally the host's container with its server-rendered list. */
const buildPage = ({ container = true, width = 1280 } = {}) => {
    const body = new FakeElement('body');
    const themeRoot = new FakeElement('div', { id: 'ql-theme-root', attrs: { 'data-theme': 'light', lang: 'es', dir: 'ltr' } });
    const drawerEl = new FakeElement('div', { id: 'ql-comments', className: 'drawer ql-comments' });
    const slot = new FakeElement('div', { className: 'drawer-content' });
    const view = new FakeElement('div', { id: 'ql-thread-view', className: 'ql-thread-view' });
    const threads = new FakeElement('div', { className: 'ql-community-threads' });
    const bar = new FakeElement('div', { className: 'ql-comment-bar' });
    view.appendChild(threads);
    view.appendChild(bar);
    slot.appendChild(view);
    drawerEl.appendChild(slot);
    themeRoot.appendChild(drawerEl);
    body.appendChild(themeRoot);

    let host = null;
    let ssr = null;
    if (container) {
        const anchor = new FakeElement('div', { className: 'quelora-interaction-node' });
        host = new FakeElement('div', { className: 'quelora-inline-thread', attrs: { [INLINE_ATTR]: 'post-7' }, height: 420 });
        ssr = new FakeElement('section', { className: 'quelora-recent-comments' });
        host.appendChild(ssr);
        anchor.appendChild(host);
        body.appendChild(anchor);
    }

    const opened = [];
    const drawer = {
        element: drawerEl,
        open() { opened.push('open'); drawerEl.classList.add('active'); },
        close() { opened.push('close'); drawerEl.classList.remove('active'); }
    };

    globalThis.document = {
        body,
        activeElement: null,
        getElementById: (id) => body.querySelector(`#${id}`),
        querySelectorAll: (selector) => body.querySelectorAll(selector),
        createElement: (tag) => new FakeElement(tag)
    };
    // The page's background behind the container (the box takes its scheme from it).
    globalThis.getComputedStyle = (node) => ({ backgroundColor: node.style.backgroundColor || 'rgba(0, 0, 0, 0)' });
    globalThis.window = {
        innerWidth: width,
        matchMedia: () => ({ matches: false, addEventListener() {} })
    };
    // Preloading waits for the container to come near the viewport; the tests say when it does.
    const observers = [];
    globalThis.IntersectionObserver = class {
        constructor(callback, options) { this.callback = callback; this.options = options; this.targets = []; observers.push(this); }
        observe(target) { this.targets.push(target); }
        disconnect() { this.targets = []; }
    };
    const scrollNear = () => observers.forEach((o) => o.targets.length && o.callback(o.targets.map(() => ({ isIntersecting: true }))));
    return { body, drawer, opened, view, threads, slot, host, ssr, observers, scrollNear };
};

let fresh = 0;
/** A fresh instance of the module (its state is a singleton). */
const loadHost = async () => (await import(`../js/ui/threadHost.js?case=${++fresh}`)).default;

const ENTITY = 'c'.repeat(24);

/** A stand-in for the comments box: records what the host asks of it. */
const fakeBox = () => {
    const calls = [];
    let mounted = false;
    let onFirstRender = null;
    return {
        calls,
        isMounted: () => mounted,
        mount(options) {
            mounted = true;
            onFirstRender = options.onFirstRender;
            calls.push(['mount', options.entity, options.titleId, options.root.id]);
        },
        load() { calls.push(['load']); },
        reveal(target) { calls.push(['reveal', target]); },
        setLive(live) { calls.push(['setLive', live]); },
        unmount() { mounted = false; calls.push(['unmount']); },
        /** The box's first page rendered. */
        render() { onFirstRender?.(); }
    };
};

const tick = () => new Promise((resolve) => setImmediate(resolve));

test('switch absent: init does nothing and the thread opens in the drawer, as before', async () => {
    const page = buildPage();
    const ThreadHost = await loadHost();
    ThreadHost.registerDrawer(page.drawer);
    const box = fakeBox();

    const on = await ThreadHost.init({ box, read: reader({}), resolveEntityId: async () => ENTITY });

    assert.equal(on, false);
    assert.equal(ThreadHost.takes(ENTITY), false);
    assert.equal(ThreadHost.present(ENTITY), MODE.DRAWER);
    await tick();
    assert.deepEqual(page.opened, ['open'], 'the drawer opens once');
    assert.equal(page.view.parentElement, page.slot, 'the view stays in the drawer');
    assert.equal(page.host.children.length, 1, 'the page container is untouched');
    assert.equal(page.ssr.hidden, false);
    assert.equal(page.observers.length, 0, 'no observer');
    assert.deepEqual(box.calls, [], 'no box');
    assert.equal(ThreadHost.isInline(), false);
    assert.equal(ThreadHost.hostElement(), null);
    assert.equal(ThreadHost.scrollRoot(page.threads), page.threads, 'the drawer list stays the scroll root');
    assert.equal(ThreadHost.blurSelector(), '#ql-comments');
});

test('switch on but no container (a listing): the drawer', async () => {
    const page = buildPage({ container: false });
    const ThreadHost = await loadHost();
    ThreadHost.registerDrawer(page.drawer);

    const on = await ThreadHost.init({ box: fakeBox(), read: reader({ thread: { inlineDesktop: true } }), resolveEntityId: async () => ENTITY });
    assert.equal(on, false);
    assert.equal(ThreadHost.present(ENTITY), MODE.DRAWER);
    assert.deepEqual(page.opened, ['open']);
});

test('switch on, mobile width: the drawer, and the container keeps its server-rendered list', async () => {
    const page = buildPage({ width: 375 });
    const ThreadHost = await loadHost();
    ThreadHost.registerDrawer(page.drawer);
    const box = fakeBox();

    const on = await ThreadHost.init({ box, read: reader({ thread: { inlineDesktop: true } }), resolveEntityId: async () => ENTITY });
    assert.equal(on, true);
    assert.equal(ThreadHost.takes(ENTITY), false);
    assert.equal(ThreadHost.present(ENTITY), MODE.DRAWER);
    await tick();
    assert.deepEqual(page.opened, ['open']);
    assert.equal(page.ssr.hidden, false);
    assert.equal(page.host.querySelector('#ql-inline-root'), null);
    assert.equal(page.observers.length, 0, 'nothing preloads below the breakpoint');
    assert.deepEqual(box.calls, []);
});

test('switch on, desktop: the box loads in the page and replaces the list on its first render', async () => {
    const page = buildPage();
    const ThreadHost = await loadHost();
    ThreadHost.registerDrawer(page.drawer);
    const box = fakeBox();

    const prepared = [];
    const on = await ThreadHost.init({
        box,
        read: reader({ thread: { inlineDesktop: true } }),
        resolveEntityId: async (ref) => (ref === 'post-7' ? ENTITY : null),
        prepareRoot: (root) => prepared.push(root.id)
    });
    assert.equal(on, true);
    assert.equal(ThreadHost.takes(ENTITY), true);
    assert.equal(ThreadHost.takes(ENTITY, { live: true }), true);
    assert.equal(ThreadHost.takes('d'.repeat(24)), false);

    // Loaded ahead of the reader: in the page, hidden until the first render.
    assert.equal(ThreadHost.present(ENTITY, { reveal: false }), MODE.INLINE);
    await tick();
    assert.deepEqual(page.opened, [], 'no drawer');
    const root = page.host.querySelector('#ql-inline-root');
    assert.ok(root, 'the root is in the container');
    assert.equal(page.host.firstChild, root);
    assert.equal(root.tagName, 'SECTION');
    assert.equal(root.getAttribute('aria-labelledby'), 'ql-inline-title');
    assert.equal(root.getAttribute('data-theme'), 'light', 'a page without a background: light');
    assert.equal(root.getAttribute('lang'), 'es');
    assert.equal(root.getAttribute('dir'), 'ltr');
    assert.deepEqual(prepared, ['ql-inline-root']);
    assert.deepEqual(box.calls, [['mount', ENTITY, 'ql-inline-title', 'ql-inline-root'], ['load']]);
    assert.equal(page.view.parentElement, page.slot, 'the drawer\'s view never leaves the drawer');
    assert.equal(root.hidden, true);
    assert.equal(page.ssr.hidden, false, 'the list stays until the box has rendered');

    box.render();
    assert.equal(root.hidden, false);
    assert.equal(page.ssr.hidden, true);
    assert.equal(page.host.style.minHeight, '', 'the box has its own height: no band below it');
    assert.equal(page.host.getAttribute('data-quelora-inline-state'), 'active');
});

test('the box takes the scheme of the page behind it, not the drawer\'s', async () => {
    const page = buildPage();
    page.body.style.backgroundColor = 'rgb(18, 18, 18)';
    const ThreadHost = await loadHost();
    ThreadHost.registerDrawer(page.drawer);
    await ThreadHost.init({ box: fakeBox(), read: reader({ thread: { inlineDesktop: true } }), resolveEntityId: async () => ENTITY });

    ThreadHost.present(ENTITY, { reveal: false });
    await tick();
    assert.equal(page.host.querySelector('#ql-inline-root').getAttribute('data-theme'), 'dark');
});

test('the box loads when the container comes within one viewport, not before', async () => {
    const page = buildPage();
    const ThreadHost = await loadHost();
    ThreadHost.registerDrawer(page.drawer);
    const box = fakeBox();
    let appReady = 0;
    await ThreadHost.init({
        box,
        read: reader({ thread: { inlineDesktop: true } }),
        resolveEntityId: async () => ENTITY,
        whenAppReady: async () => { appReady += 1; }
    });

    assert.equal(page.observers.length, 1);
    assert.equal(page.observers[0].options.root, null);
    assert.equal(page.observers[0].options.rootMargin, '0px 0px 100% 0px');
    assert.deepEqual(page.observers[0].targets, [page.host]);
    assert.deepEqual(box.calls, [], 'nothing loads before');

    page.scrollNear();
    await tick();
    assert.equal(appReady, 1, 'the app bundle is loaded first');
    assert.deepEqual(box.calls.map(([name]) => name), ['mount', 'load'], 'loaded without scrolling the reader');
    assert.deepEqual(page.observers[0].targets, [], 'and only once');
});

test('an explicit open or a link scrolls the page to the box and hands it the target', async () => {
    const page = buildPage();
    const ThreadHost = await loadHost();
    ThreadHost.registerDrawer(page.drawer);
    const box = fakeBox();
    await ThreadHost.init({ box, read: reader({ thread: { inlineDesktop: true } }), resolveEntityId: async () => ENTITY });

    assert.equal(ThreadHost.present(ENTITY), MODE.INLINE);
    await tick();
    const root = page.host.querySelector('#ql-inline-root');
    assert.equal(root.hidden, false, 'shown at once, with its loading state');
    assert.equal(page.ssr.hidden, true);
    assert.equal(root.scrolledTo, 1);
    assert.deepEqual(box.calls.at(-1), ['reveal', { commentId: null, replyId: null }]);
    assert.equal(page.host.style.minHeight, '420px', 'while the box loads, the container keeps the list\'s height');
    box.render();
    assert.equal(page.host.style.minHeight, '', 'and gives it up once the box rendered');

    ThreadHost.present(ENTITY, { commentId: 'a'.repeat(24), replyId: 'b'.repeat(24) });
    await tick();
    assert.equal(root.scrolledTo, 2);
    assert.deepEqual(box.calls.at(-1), ['reveal', { commentId: 'a'.repeat(24), replyId: 'b'.repeat(24) }]);
    assert.equal(box.calls.filter(([name]) => name === 'mount').length, 1, 'mounted once');
    assert.deepEqual(page.opened, []);
});

test('another entity opens in the drawer and the box stays in the page', async () => {
    const page = buildPage();
    const ThreadHost = await loadHost();
    ThreadHost.registerDrawer(page.drawer);
    const box = fakeBox();
    await ThreadHost.init({ box, read: reader({ thread: { inlineDesktop: true } }), resolveEntityId: async () => ENTITY });

    ThreadHost.present(ENTITY, { reveal: false });
    await tick();
    box.render();
    const root = page.host.querySelector('#ql-inline-root');

    const other = 'e'.repeat(24);
    assert.equal(ThreadHost.present(other), MODE.DRAWER);
    assert.deepEqual(page.opened, ['open']);
    assert.equal(page.view.parentElement, page.slot);
    assert.equal(root.hidden, false, 'the page keeps the box');
    assert.ok(!box.calls.some(([name]) => name === 'unmount'));

    // The container's own entity closes the drawer and goes to the box.
    assert.equal(ThreadHost.present(ENTITY), MODE.INLINE);
    assert.deepEqual(page.opened, ['open', 'close']);
});

test('a live thread of the container\'s entity shows in the box, in its live view', async () => {
    const page = buildPage();
    const ThreadHost = await loadHost();
    ThreadHost.registerDrawer(page.drawer);
    const box = fakeBox();
    await ThreadHost.init({ box, read: reader({ thread: { inlineDesktop: true } }), resolveEntityId: async () => ENTITY });

    assert.equal(ThreadHost.present(ENTITY, { live: true }), MODE.INLINE);
    await tick();
    assert.deepEqual(page.opened, []);
    assert.ok(box.calls.some(([name, live]) => name === 'setLive' && live === true), 'the box turns live');
});

test('a background load never opens the drawer', async () => {
    const page = buildPage({ width: 375 });
    const ThreadHost = await loadHost();
    ThreadHost.registerDrawer(page.drawer);
    await ThreadHost.init({ box: fakeBox(), read: reader({ thread: { inlineDesktop: true } }), resolveEntityId: async () => ENTITY });

    assert.equal(ThreadHost.present(ENTITY, { reveal: false, background: true }), null);
    assert.deepEqual(page.opened, []);
    // The reader's own open, in the same state, does.
    assert.equal(ThreadHost.present(ENTITY, { reveal: false }), MODE.DRAWER);
    assert.deepEqual(page.opened, ['open']);
});

test('an invalid container reference keeps the drawer', async () => {
    const page = buildPage();
    page.host.setAttribute(INLINE_ATTR, '"><script>');
    const ThreadHost = await loadHost();
    ThreadHost.registerDrawer(page.drawer);
    const on = await ThreadHost.init({ box: fakeBox(), read: reader({ thread: { inlineDesktop: true } }), resolveEntityId: async () => ENTITY });
    assert.equal(on, false);
    assert.equal(ThreadHost.present(ENTITY), MODE.DRAWER);
});

test('without the box module the switch has no effect', async () => {
    const page = buildPage();
    const ThreadHost = await loadHost();
    ThreadHost.registerDrawer(page.drawer);
    const on = await ThreadHost.init({ read: reader({ thread: { inlineDesktop: true } }), resolveEntityId: async () => ENTITY });
    assert.equal(on, false);
    assert.equal(ThreadHost.present(ENTITY), MODE.DRAWER);
});
