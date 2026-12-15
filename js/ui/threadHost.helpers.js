/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/ui/threadHost.helpers.js */
/**
 * @module UI/ThreadHostHelpers
 * @description The decisions of the thread host (`threadHost.js`) that need no DOM, kept apart so they can be tested
 * in Node: whether the thread is shown in the page or in the drawer, and which page container receives it.
 */
import { DESKTOP_BREAKPOINT } from './drawer.helpers.js';

/** Attribute that marks the page container the host offers for the thread; its value is the entity reference. */
export const INLINE_ATTR = 'data-quelora-inline-thread';

/** Selector of the page container. */
export const INLINE_SELECTOR = `[${INLINE_ATTR}]`;

/** `/config` key of the switch. Absent or anything but `true`: the drawer, as before. */
export const INLINE_CONFIG_KEY = 'thread.inlineDesktop';

/** Where a thread is shown. */
export const MODE = Object.freeze({ INLINE: 'inline', DRAWER: 'drawer' });

/**
 * Entity references the container may carry: the same references the deterministic markers carry (`post-123`), or an
 * entity id (24 hex characters). Anything else is ignored, so a malformed container never reaches a selector or the API.
 */
const ENTITY_REF = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/;

/**
 * Whether the configuration turns the thread in the page on. Only an explicit boolean `true` does: a server that does
 * not know the key (the cloud before it offers the option) keeps the drawer.
 *
 * @param {(keyPath: string, defaultValue?: unknown) => unknown} read - Configuration reader (`ConfModule.get`).
 * @returns {boolean}
 */
export const inlineDesktopEnabled = (read) => {
    try {
        return read(INLINE_CONFIG_KEY, false) === true;
    } catch (_) {
        return false;
    }
};

/**
 * Whether a viewport width is a desktop width, with the drawer's own breakpoint.
 *
 * @param {number} width - `window.innerWidth`.
 * @param {number} [breakpoint=DESKTOP_BREAKPOINT]
 * @returns {boolean}
 */
export const isDesktopWidth = (width, breakpoint = DESKTOP_BREAKPOINT) =>
    typeof width === 'number' && Number.isFinite(width) && width >= breakpoint;

/**
 * Whether a value is a usable entity reference for the page container.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export const isEntityRef = (value) => typeof value === 'string' && ENTITY_REF.test(value);

/**
 * Picks the page container: the first element, in document order, that carries a valid entity reference. A page
 * holds one thread in the page; later containers are ignored.
 *
 * @param {ArrayLike<{ getAttribute: (name: string) => string|null }>} nodes - Matches of {@link INLINE_SELECTOR}.
 * @returns {{ node: object, ref: string }|null}
 */
export const pickContainer = (nodes) => {
    if (!nodes) return null;
    for (const node of Array.from(nodes)) {
        const ref = node?.getAttribute?.(INLINE_ATTR);
        if (isEntityRef(ref)) return { node, ref };
    }
    return null;
};

/**
 * The page mode: the thread goes in the page only when the switch is on, the viewport is at desktop width and the page
 * offers a container. In every other case the drawer is used, exactly as before.
 *
 * @param {{ enabled: boolean, width: number, hasContainer: boolean }} state
 * @returns {'inline'|'drawer'}
 */
export const resolveMode = ({ enabled, width, hasContainer }) =>
    (enabled === true && hasContainer === true && isDesktopWidth(width)) ? MODE.INLINE : MODE.DRAWER;

/**
 * Where one thread opens. Only the container's own entity opens in the page, live or not (a live thread shows the
 * box's live view); the thread of any other entity on the page (a listing, a related post) opens in the drawer.
 * Callers may pass `live`; it does not change the answer.
 *
 * @param {{ mode: string, inlineEntity: string|null, entityId: string|null, live?: boolean }} request
 * @returns {'inline'|'drawer'}
 */
export const targetFor = ({ mode, inlineEntity, entityId }) =>
    (mode === MODE.INLINE && Boolean(entityId) && entityId === inlineEntity) ? MODE.INLINE : MODE.DRAWER;

/**
 * The height the page container keeps while the thread takes over its server-rendered comments: never less than what
 * the page showed, so nothing below the container moves up (no layout shift).
 *
 * @param {number} renderedHeight - Height of the container before the takeover, in CSS pixels.
 * @returns {string} A `min-height` value, or `''` when there is nothing to keep.
 */
export const reservedMinHeight = (renderedHeight) =>
    (typeof renderedHeight === 'number' && Number.isFinite(renderedHeight) && renderedHeight > 0)
        ? `${Math.ceil(renderedHeight)}px`
        : '';

/**
 * The color scheme of the box in the page, from the page's background behind it: a native box takes the page's
 * light or dark look, whatever scheme the widget's drawer follows (the reader's system or setting), so its text
 * always keeps its contrast with the page. Dark when the background's relative luminance is below 0.18 (the middle
 * of the contrast range between black and white text); light otherwise, and for a color it cannot read.
 *
 * @param {string|null|undefined} color - A computed `background-color` (`rgb(...)` or `rgba(...)`).
 * @returns {'light'|'dark'}
 */
export const schemeOfBackground = (color) => {
    const match = typeof color === 'string'
        ? color.match(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)/i)
        : null;
    if (!match) return 'light';
    const channel = (value) => {
        const c = Math.min(255, Math.max(0, Number(value))) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    const luminance = 0.2126 * channel(match[1]) + 0.7152 * channel(match[2]) + 0.0722 * channel(match[3]);
    return luminance < 0.18 ? 'dark' : 'light';
};

/**
 * Whether a computed `background-color` paints anything (not `transparent`, alpha above 0).
 *
 * @param {string|null|undefined} color
 * @returns {boolean}
 */
export const paintsBackground = (color) => {
    if (typeof color !== 'string' || !color || color === 'transparent') return false;
    const alpha = color.match(/rgba?\([^)]*?[\s,/]+([\d.]+)(%?)\s*\)$/i);
    if (!alpha || !/rgba|\//i.test(color)) return true;
    const value = Number(alpha[1]) / (alpha[2] ? 100 : 1);
    return value > 0;
};
