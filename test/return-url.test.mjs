import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// A tiny DOM: elements with attributes, classes, a parent, a box on screen; enough for returnUrl.js.
const el = (attrs = {}, classes = [], rect = null) => ({
    attrs, classes, parentElement: null, children: [], rect,
    getAttribute(name) { return name in this.attrs ? this.attrs[name] : null; },
    getBoundingClientRect() { return this.rect || { top: 0, bottom: 0, width: 0, height: 0 }; },
    getClientRects() { return this.rect ? [this.rect] : []; },
    matches(selector) {
        return selector.split(',').map((part) => part.trim()).some((part) => {
            if (part.startsWith('.')) return this.classes.includes(part.slice(1));
            const attr = part.match(/^\[([a-z-]+)\]$/);
            return attr ? this.getAttribute(attr[1]) !== null : false;
        });
    },
    closest(selector) {
        for (let node = this; node; node = node.parentElement) if (node.matches(selector)) return node;
        return null;
    },
    descendants() { return this.children.flatMap((child) => [child, ...child.descendants()]); },
    querySelectorAll(selector) {
        const attr = selector.match(/^\[([a-z-]+)\]$/);
        return this.descendants().filter((node) => attr && node.getAttribute(attr[1]) !== null);
    },
    querySelector() { return null; },
    append(...nodes) { for (const node of nodes) { node.parentElement = this; this.children.push(node); } return this; },
});

const onScreen = { top: 100, bottom: 160, width: 300, height: 60 };
const above = { top: -400, bottom: -340, width: 300, height: 60 };

let threads;
beforeEach(() => {
    threads = el({ 'data-threads-entity': 'e1' }, [], onScreen);
    const root = el({}, []);
    root.append(threads);
    globalThis.window = { location: { href: 'https://site.test/post/?a=1#old' }, innerHeight: 800 };
    globalThis.document = {
        documentElement: { clientHeight: 800 },
        querySelector: () => null,
        querySelectorAll: (selector) => (selector === '[data-threads-entity]' ? [threads] : []),
    };
});

const { resolveReturnUrl } = await import('../js/core/returnUrl.js');
const entity = { anchor: { type: 'entity', ids: { entity: 'e1' } } };

test('an open thread returns to the comment in view, not just the thread', () => {
    threads.append(el({ 'data-comment-id': 'c1' }, [], above), el({ 'data-comment-id': 'c2' }, [], onScreen));
    assert.equal(resolveReturnUrl(entity), 'https://site.test/post/?a=1#QUELORA-Q-e1-c2');
});

test('a reply in view gives the comment and the reply', () => {
    const comment = el({ 'data-comment-id': 'c1' }, ['ql-box__comment'], above);
    const replies = el({}, ['ql-box__replies'], onScreen);
    comment.append(replies);
    replies.append(el({ 'data-comment-id': 'r9' }, ['ql-box__comment'], onScreen));
    threads.append(comment);
    assert.equal(resolveReturnUrl(entity), 'https://site.test/post/?a=1#QUELORA-Q-e1-c1-r9');
});

test('a thread scrolled past its comments returns to the last one loaded', () => {
    threads.append(el({ 'data-comment-id': 'c1' }, [], above), el({ 'data-comment-id': 'c2' }, [], above));
    assert.equal(resolveReturnUrl(entity), 'https://site.test/post/?a=1#QUELORA-Q-e1-c2');
});

test('a thread without comments returns to the thread', () => {
    assert.equal(resolveReturnUrl(entity), 'https://site.test/post/?a=1#QUELORA-E-e1');
});

test('a thread that is not shown keeps the explicit anchor', () => {
    threads.rect = null;
    assert.equal(resolveReturnUrl(entity), 'https://site.test/post/?a=1#QUELORA-E-e1');
});
