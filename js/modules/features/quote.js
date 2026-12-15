/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: quelora/js/modules/features/quote.js */
/**
 * Quote tool: "Quote" on a comment marks its whole body, the member narrows the range with two handles, and the
 * popup's Quote button hands the text (and author) to the callback, which writes it into the comment box.
 *
 * - The range is painted with a CSS Custom Highlight (`::highlight(ql-quote)`), so it shows inside the drawer, whose
 *   text is not selectable, and no native selection (with its own handles and callout menu) appears. Browsers
 *   without the API get the native selection, with the source comment made selectable while the tool is open.
 * - The handles are a caret line beside each boundary, never over a selected glyph, with a round knob above the
 *   start and below the end, and an invisible touch target around the knob.
 * - Dragging a handle asks the browser for the caret under the line (not under the finger), clamps it to the source
 *   comment and keeps at least one visible character in the range.
 * - The tool hides on scroll, resize, when the drawer that holds the comment closes, and when the comment leaves the
 *   page.
 */
import UiModule from '../../ui/ui.js';
import I18n from '../../core/i18n.js';
import { eventBus } from '../../core/event.js';
import {
    HIGHLIGHT_NAME,
    paintMode,
    eventPoint,
    handleBox,
    grabOffset,
    dragTarget,
    clampSide,
    clampSideByHeight,
    isQuotable,
    popupPosition,
    labelOr,
    hidesOnDrawerChange
} from './quote.helpers.js';

const CONSTANTS = {
    CLASSES: {
        HANDLE: 'ql-quote-handle',
        HANDLE_START: 'ql-quote-handle--start',
        HANDLE_END: 'ql-quote-handle--end',
        KNOB: 'ql-quote-handle__knob',
        HIT: 'ql-quote-handle__hit',
        POPUP: 'ql-quote-popup',
        BTN_ACTION: 'ql-btn-action',
        BTN_CLOSE: 'ql-btn-close',
        TEXT_SOURCE: 'ql-thread__body',
        // Native selection fallback: the source comment is selectable (and paints its selection) while quoting.
        SOURCE_SELECTABLE: 'ql-quote-source',
        // While a handle is dragged: the source is selectable, so caretRangeFromPoint() resolves inside it (WebKit
        // skips user-select: none text), and the handles and popup are left out of hit testing.
        SOURCE_DRAGGING: 'ql-quote-source--dragging',
        DRAGGING: 'is-dragging'
    },
    SELECTORS: {
        AUTHOR: '.ql-thread__author',
        THREAD_ITEM: '.ql-thread'
    },
    IDS: {
        // Inside the theme root the handles and popup get the theme's variables (light or dark, host overrides).
        THEME_ROOT: 'ql-theme-root'
    },
    EVENTS: {
        DRAWER_STATE_CHANGE: 'DRAWER_STATE_CHANGE'
    },
    OFFSETS: {
        POPUP_MARGIN: 10,
        SCROLL_PADDING: 50
    }
};

const STATE = {
    initialized: false,
    mode: null,
    elements: {
        startHandle: null,
        endHandle: null,
        popup: null,
        quoteBtn: null,
        closeBtn: null
    },
    active: {
        range: null,
        sourceElement: null,
        scrollParent: null,
        observer: null,
        callback: null
    },
    flags: {
        isDragging: false
    }
};

const DomHelper = {
    createHandle: (isStart) => {
        const handle = UiModule.createElementUI({
            tag: 'div',
            classes: [CONSTANTS.CLASSES.HANDLE, isStart ? CONSTANTS.CLASSES.HANDLE_START : CONSTANTS.CLASSES.HANDLE_END],
            attributes: { 'aria-hidden': 'true' }
        });
        const knob = UiModule.createElementUI({ tag: 'span', classes: [CONSTANTS.CLASSES.KNOB] });
        const hit = UiModule.createElementUI({ tag: 'span', classes: [CONSTANTS.CLASSES.HIT] });
        handle.append(knob, hit);
        return handle;
    },

    createUI: () => {
        if (STATE.initialized) return;

        STATE.elements.startHandle = DomHelper.createHandle(true);
        STATE.elements.endHandle = DomHelper.createHandle(false);
        STATE.elements.popup = UiModule.createElementUI({ tag: 'div', classes: [CONSTANTS.CLASSES.POPUP] });

        const quoteBtn = UiModule.createElementUI({
            tag: 'button',
            classes: [CONSTANTS.CLASSES.BTN_ACTION],
            attributes: { type: 'button' }
        });

        const closeBtn = UiModule.createElementUI({
            tag: 'button',
            classes: [CONSTANTS.CLASSES.BTN_CLOSE],
            attributes: { type: 'button' }
        });
        const closeGlyph = UiModule.createElementUI({ tag: 'span', attributes: { 'aria-hidden': 'true' } });
        closeGlyph.textContent = '×';
        closeBtn.append(closeGlyph);

        STATE.elements.quoteBtn = quoteBtn;
        STATE.elements.closeBtn = closeBtn;
        DomHelper.applyLabels();

        STATE.elements.popup.append(quoteBtn, closeBtn);
        const host = document.getElementById(CONSTANTS.IDS.THEME_ROOT) || document.body;
        host.append(STATE.elements.startHandle, STATE.elements.endHandle, STATE.elements.popup);

        quoteBtn.addEventListener('click', EventHandlers.handleQuoteAction);

        closeBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            QuoteModule.hideAndDeselect();
        });

        EventHandlers.attachDragListeners(STATE.elements.startHandle, true);
        EventHandlers.attachDragListeners(STATE.elements.endHandle, false);

        eventBus.on(CONSTANTS.EVENTS.DRAWER_STATE_CHANGE, EventHandlers.handleDrawerChange);

        STATE.initialized = true;
    },

    /** Labels from the widget's locale (common: `quote`, `close`); set on every activation, so a language switch
     *  made since the popup was built shows too. */
    applyLabels: () => {
        const { quoteBtn, closeBtn } = STATE.elements;
        if (!quoteBtn || !closeBtn) return;
        quoteBtn.textContent = labelOr(I18n.getTranslation('quote'), 'Quote');
        const closeLabel = labelOr(I18n.getTranslation('close'), 'Close');
        closeBtn.setAttribute('aria-label', closeLabel);
        closeBtn.setAttribute('title', closeLabel);
    },

    getScrollParent: (node) => {
        if (!node) return null;
        if (node.scrollHeight > node.clientHeight) {
            const overflowY = window.getComputedStyle(node).overflowY;
            if (overflowY === 'scroll' || overflowY === 'auto') return node;
        }
        return DomHelper.getScrollParent(node.parentElement) || document.body;
    }
};

const ScrollService = {
    attach: (element) => {
        const scrollParent = DomHelper.getScrollParent(element);

        if (scrollParent && scrollParent !== STATE.active.scrollParent) {
            ScrollService.detach();

            STATE.active.scrollParent = scrollParent;
            STATE.active.scrollParent.addEventListener('scroll', QuoteModule.hideAndDeselect, { passive: true, capture: true });
        }
        // The window too: the drawer's list is not always the element that scrolls.
        window.addEventListener('scroll', QuoteModule.hideAndDeselect, { passive: true, capture: true });
        window.addEventListener('resize', QuoteModule.hideAndDeselect, { passive: true });
    },

    detach: () => {
        if (STATE.active.scrollParent) {
            STATE.active.scrollParent.removeEventListener('scroll', QuoteModule.hideAndDeselect, { capture: true });
            STATE.active.scrollParent = null;
        }
        window.removeEventListener('scroll', QuoteModule.hideAndDeselect, { capture: true });
        window.removeEventListener('resize', QuoteModule.hideAndDeselect);
    }
};

/** Paints the quoted range: a CSS Custom Highlight, or the native selection where the API is missing. */
const Painter = {
    mode: () => {
        if (!STATE.mode) STATE.mode = paintMode(globalThis);
        return STATE.mode;
    },

    paint: (range, source) => {
        if (Painter.mode() === 'highlight') {
            CSS.highlights.set(HIGHLIGHT_NAME, new Highlight(range));
            return;
        }
        source?.classList.add(CONSTANTS.CLASSES.SOURCE_SELECTABLE);
        const sel = window.getSelection();
        if (!sel) return;
        sel.removeAllRanges();
        sel.addRange(range);
    },

    clear: (source) => {
        if (Painter.mode() === 'highlight') {
            CSS.highlights.delete(HIGHLIGHT_NAME);
        } else {
            window.getSelection()?.removeAllRanges();
        }
        source?.classList.remove(CONSTANTS.CLASSES.SOURCE_SELECTABLE, CONSTANTS.CLASSES.SOURCE_DRAGGING);
    },

    /** Native selection fallback: a selection the member made inside the source with the browser's own handles
     *  replaces the tool's range (as before, when the tool always read the selection back). */
    adoptSelection: () => {
        if (Painter.mode() !== 'selection') return;
        const sel = window.getSelection();
        const source = STATE.active.sourceElement;
        if (!sel || !sel.rangeCount || sel.isCollapsed || !source) return;
        const range = sel.getRangeAt(0);
        if (source.contains(range.startContainer) && source.contains(range.endContainer) && isQuotable(range.toString())) {
            STATE.active.range = range.cloneRange();
        }
    }
};

/** Viewport geometry of the range's boundaries, measured on the first and last selected characters. */
const Geometry = {
    textNodes: (range, source) => {
        const nodes = [];
        const walker = document.createTreeWalker(source, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (range.intersectsNode(node)) nodes.push(node);
        }
        return nodes;
    },

    charRect: (node, index) => {
        const r = document.createRange();
        r.setStart(node, index);
        r.setEnd(node, index + 1);
        const rects = Array.from(r.getClientRects()).filter((rect) => rect.width > 0 && rect.height > 0);
        return rects[0] || null;
    },

    isRtl: (node) => {
        const el = node.parentElement;
        return el ? window.getComputedStyle(el).direction === 'rtl' : false;
    },

    /**
     * The caret of a boundary: the visible edge of the first selected character (start) or of the last one (end).
     * Element boxes and collapsed white space between paragraphs are skipped, unlike range.getClientRects(), whose
     * first rect can be a whole paragraph.
     */
    boundaryCaret: (range, source, isStart) => {
        const nodes = Geometry.textNodes(range, source);
        if (!isStart) nodes.reverse();
        for (const node of nodes) {
            const from = node === range.startContainer ? range.startOffset : 0;
            const to = node === range.endContainer ? range.endOffset : node.data.length;
            for (let step = 0; step < to - from; step++) {
                const index = isStart ? from + step : to - 1 - step;
                const rect = Geometry.charRect(node, index);
                if (!rect) continue;
                const rtl = Geometry.isRtl(node);
                const x = isStart === rtl ? rect.right : rect.left;
                return { x, top: rect.top, bottom: rect.bottom, rtl, rect };
            }
        }
        return null;
    },

    /** Range rects, for a range without measurable characters (an image, an embed): the old geometry. */
    fallbackCarets: (range) => {
        const rects = range.getClientRects();
        if (!rects.length) return null;
        const first = rects[0];
        const last = rects[rects.length - 1];
        return {
            start: { x: first.left, top: first.top, bottom: first.bottom, rtl: false, rect: first },
            end: { x: last.right, top: last.top, bottom: last.bottom, rtl: false, rect: last }
        };
    },

    carets: (range, source) => {
        const start = Geometry.boundaryCaret(range, source, true);
        const end = Geometry.boundaryCaret(range, source, false);
        if (start && end) return { start, end };
        return Geometry.fallbackCarets(range);
    }
};

const SelectionService = {
    caretFromPoint: (x, y) => {
        if (document.caretRangeFromPoint) {
            const range = document.caretRangeFromPoint(x, y);
            return range ? { node: range.startContainer, offset: range.startOffset } : null;
        }
        if (document.caretPositionFromPoint) {
            const pos = document.caretPositionFromPoint(x, y);
            return pos ? { node: pos.offsetNode, offset: pos.offset } : null;
        }
        return null;
    },

    /** A caret inside the source as is; one before or after it (another comment, the header) on the source's edge;
     *  no caret at all (a margin) by the point's height. */
    clampToSource: (caret, target, source) => {
        const edge = (side) => (side === 'start'
            ? { node: source, offset: 0 }
            : { node: source, offset: source.childNodes.length });

        if (caret) {
            const contents = document.createRange();
            contents.selectNodeContents(source);
            let cmp = null;
            try {
                cmp = contents.comparePoint(caret.node, caret.offset);
            } catch (e) {
                cmp = null; // A node of another tree (a doctype, a frame): treat as no caret.
            }
            if (cmp !== null) {
                const side = clampSide(cmp);
                return side === 'inside' ? caret : edge(side);
            }
        }
        const side = clampSideByHeight(target.y, source.getBoundingClientRect());
        return side ? edge(side) : null;
    },

    /** Moves one boundary to the caret under a viewport point. Returns whether the range changed. */
    moveBoundary: (target, isStart) => {
        const { range, sourceElement: source } = STATE.active;
        if (!range || !source) return false;

        const point = SelectionService.clampToSource(SelectionService.caretFromPoint(target.x, target.y), target, source);
        if (!point) return false;

        const candidate = range.cloneRange();
        try {
            if (isStart) candidate.setStart(point.node, point.offset);
            else candidate.setEnd(point.node, point.offset);
        } catch (e) {
            return false;
        }
        // Past the other boundary the candidate collapses (empty text): keep the last valid range.
        if (!isQuotable(candidate.toString())) return false;
        if (candidate.compareBoundaryPoints(Range.START_TO_START, range) === 0
            && candidate.compareBoundaryPoints(Range.END_TO_END, range) === 0) return false;

        STATE.active.range = candidate;
        Painter.paint(candidate, source);
        return true;
    },

    extractAuthor: () => {
        if (!STATE.active.sourceElement) return undefined;
        const container = STATE.active.sourceElement.closest(CONSTANTS.SELECTORS.THREAD_ITEM);
        const authorEl = container?.querySelector(CONSTANTS.SELECTORS.AUTHOR);
        return authorEl ? authorEl.textContent.trim() : undefined;
    }
};

const UiService = {
    placeHandle: (handle, caret, isStart, scroll) => {
        const box = handleBox(caret, isStart, scroll);
        handle.style.left = `${box.left}px`;
        handle.style.top = `${box.top}px`;
        handle.style.height = `${box.height}px`;
        handle.style.display = 'block';
    },

    updatePosition: () => {
        Painter.adoptSelection();

        const { range, sourceElement: source } = STATE.active;
        if (!range || range.collapsed || !source) return QuoteModule.hideUI();

        if (!source.contains(range.startContainer) || !source.contains(range.endContainer)) {
            return QuoteModule.hideAndDeselect();
        }

        const carets = Geometry.carets(range, source);
        if (!carets) return;

        const scroll = { x: window.scrollX, y: window.scrollY };
        const { startHandle, endHandle, popup } = STATE.elements;

        UiService.placeHandle(startHandle, carets.start, true, scroll);
        UiService.placeHandle(endHandle, carets.end, false, scroll);

        // Shown before it is measured: a hidden popup has no size.
        popup.style.display = 'flex';
        const position = popupPosition({
            start: carets.start.rect,
            end: carets.end.rect,
            width: popup.offsetWidth || 100,
            height: popup.offsetHeight || 36,
            viewportWidth: window.innerWidth,
            scroll,
            margin: CONSTANTS.OFFSETS.POPUP_MARGIN,
            topPadding: CONSTANTS.OFFSETS.SCROLL_PADDING
        });
        popup.style.left = `${position.left}px`;
        popup.style.top = `${position.top}px`;
    },

    setDragging: (on) => {
        const { startHandle, endHandle, popup } = STATE.elements;
        [startHandle, endHandle, popup].forEach((el) => el?.classList.toggle(CONSTANTS.CLASSES.DRAGGING, on));
        STATE.active.sourceElement?.classList.toggle(CONSTANTS.CLASSES.SOURCE_DRAGGING, on);
    }
};

const EventHandlers = {
    handleQuoteAction: (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (STATE.active.range && STATE.active.callback) {
            const text = STATE.active.range.toString();
            const author = SelectionService.extractAuthor();
            STATE.active.callback(text, author);
            QuoteModule.hideAndDeselect();
        }
    },

    handleDragStart: (e, isStartHandle) => {
        if (e.type === 'mousedown' && e.button !== 0) return;
        if (!STATE.active.range || !STATE.active.sourceElement || STATE.flags.isDragging) return;
        const pointer = eventPoint(e);
        if (!pointer) return;

        e.preventDefault();
        e.stopPropagation();

        const handle = isStartHandle ? STATE.elements.startHandle : STATE.elements.endHandle;
        const line = handle.getBoundingClientRect();
        const offset = grabOffset(pointer, { left: line.left, top: line.top, height: line.height });

        STATE.flags.isDragging = true;
        UiService.setDragging(true);

        const onMove = (ev) => {
            if (ev.type === 'touchmove' && ev.cancelable) ev.preventDefault();
            const point = eventPoint(ev);
            if (!point) return;
            if (SelectionService.moveBoundary(dragTarget(point, offset), isStartHandle)) UiService.updatePosition();
        };

        const listeners = {
            mousemove: onMove,
            touchmove: onMove,
            mouseup: () => onUp(),
            touchend: () => onUp(),
            touchcancel: () => onUp()
        };

        const onUp = () => {
            Object.entries(listeners).forEach(([evt, fn]) => document.removeEventListener(evt, fn));
            STATE.flags.isDragging = false;
            UiService.setDragging(false);
            // The comment may have been removed or the drawer closed while the handle was held.
            if (!STATE.active.sourceElement || !STATE.active.sourceElement.isConnected) QuoteModule.hideAndDeselect();
            else UiService.updatePosition();
        };

        Object.entries(listeners).forEach(([evt, fn]) => document.addEventListener(evt, fn, { passive: false }));
    },

    attachDragListeners: (element, isStart) => {
        ['mousedown', 'touchstart'].forEach(evt =>
            element.addEventListener(evt, (e) => EventHandlers.handleDragStart(e, isStart), { passive: false })
        );
    },

    handleDrawerChange: (payload) => {
        const source = STATE.active.sourceElement;
        const drawerEl = payload?.id ? document.getElementById(payload.id) : null;
        if (hidesOnDrawerChange(payload, drawerEl, source)) QuoteModule.hideAndDeselect();
    }
};

export class QuoteSelector {
    constructor(callback) {
        DomHelper.createUI();
        STATE.active.callback = callback;
    }

    activateWithElement(element) {
        if (!element || !element.classList.contains(CONSTANTS.CLASSES.TEXT_SOURCE)) return;

        if (STATE.active.sourceElement && STATE.active.sourceElement !== element) {
            Painter.clear(STATE.active.sourceElement);
        }
        STATE.active.sourceElement = element;

        const range = document.createRange();
        range.selectNodeContents(element);
        STATE.active.range = range;
        Painter.paint(range, element);

        DomHelper.applyLabels();

        // 1. Show the handles and the popup.
        UiService.updatePosition();

        // 2. Listen to the scroll of the container that actually scrolls, right away.
        ScrollService.attach(element);

        // 3. The comment can be removed (re-rendered, deleted) or its text replaced (translated) while quoting.
        if (STATE.active.observer) STATE.active.observer.disconnect();
        STATE.active.observer = new MutationObserver(() => {
            if (!document.body.contains(element) || !STATE.active.range || STATE.active.range.collapsed) {
                QuoteModule.hideAndDeselect();
            }
        });
        STATE.active.observer.observe(document.body, { childList: true, subtree: true });
    }
}

const QuoteModule = {
    hideUI: () => {
        if (!STATE.initialized) return;
        STATE.elements.startHandle.style.display = 'none';
        STATE.elements.endHandle.style.display = 'none';
        STATE.elements.popup.style.display = 'none';
    },

    hideAndDeselect: () => {
        // Scroll and resize events fired while a handle is dragged are the tool's own doing: ignore them.
        if (STATE.flags.isDragging) return;

        Painter.clear(STATE.active.sourceElement);

        QuoteModule.hideUI();
        ScrollService.detach();

        if (STATE.active.observer) {
            STATE.active.observer.disconnect();
            STATE.active.observer = null;
        }
        STATE.active.sourceElement = null;
        STATE.active.range = null;
    }
};

export default QuoteModule;
