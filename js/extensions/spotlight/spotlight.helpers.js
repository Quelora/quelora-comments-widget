/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/**
 * @module Extensions/Spotlight/Helpers
 * @description Pure helpers of the sponsored content extension: no DOM, no network, so the Node tests can run them.
 *
 * Names here and in the stylesheet avoid the words ad blockers match (`ad`, `ads`, `sponsor`, `banner`, `promo`):
 * a site's own sponsored comments are part of its page, and a generic filter would hide them with the thread.
 */

/** The placements the cloud serves, by their server keys. */
export const PLACEMENT = Object.freeze({
    OVERLAY: 'thread-overlay',
    OVERLAY_LIVE: 'thread-overlay-live',
    TOP: 'comment-sponsored-top',
    IN_FEED: 'comment-in-feed',
});

/** At most this many sponsored comments between the comments of one page. */
export const MAX_IN_FEED = 3;

/** Where the cloud keeps the files the portal uploads, before and after the move to a neutral folder name. */
const LEGACY_MEDIA_PATH = /\/assets\/ads\//;
const MEDIA_PATH = '/assets/media/';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", nbsp: ' ' };

/**
 * The text of a sponsored comment: the creative's text with any HTML of older editors turned into plain text (line
 * breaks kept, tags dropped, the common entities decoded). The result is inserted as text, never as HTML.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function plainText(value) {
    if (typeof value !== 'string' || value === '') return '';
    return value
        .replace(/<\s*br\s*\/?>/gi, '\n')
        .replace(/<\/\s*(p|div|li)\s*>/gi, '\n')
        .replace(/<[^>]*>/g, '')
        .replace(/&(amp|lt|gt|quot|apos|#39|nbsp);/g, (_, name) => ENTITIES[name])
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

/**
 * Lower case without diacritics, so `CAFÉ` matches `cafe` and `Café`.
 *
 * @param {string} text
 * @returns {string}
 */
export function foldText(text) {
    return String(text ?? '').normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase();
}

/**
 * Whether a text mentions one of the keywords as a whole word (`LIKE` matches "I like it", not "likely"). With no
 * keyword every text matches: a sponsored comment without context words goes next to any comment.
 *
 * @param {string} text
 * @param {unknown} keywords
 * @returns {boolean}
 */
export function mentionsAny(text, keywords) {
    const words = (Array.isArray(keywords) ? keywords : [])
        .filter((keyword) => typeof keyword === 'string' && keyword.trim() !== '')
        .map((keyword) => foldText(keyword.trim()));
    if (words.length === 0) return true;
    const folded = foldText(text);
    return words.some((word) => {
        const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'u').test(folded);
    });
}

/**
 * The address of a creative's image, video or advertiser picture: an absolute `https:` address as it is, a path of
 * the cloud's files against `assetBaseUrl`; anything else (another scheme, `http:`) is refused. Files under the
 * cloud's former `/assets/ads/` folder are asked at `/assets/media/`, where the cloud keeps them now, because ad
 * blockers refuse the former path.
 *
 * @param {unknown} url
 * @param {string} assetBaseUrl
 * @returns {string|null}
 */
export function mediaUrl(url, assetBaseUrl) {
    if (typeof url !== 'string' || url.trim() === '') return null;
    const trimmed = url.trim().replace(LEGACY_MEDIA_PATH, MEDIA_PATH);
    if (/^https:\/\//i.test(trimmed)) return trimmed;
    if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null;
    const base = String(assetBaseUrl ?? '').replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(base)) return null;
    return `${base}${trimmed}`;
}

/**
 * Whether a destination may be opened: `https:` or `http:` only.
 *
 * @param {unknown} url
 * @returns {boolean}
 */
export function isOpenableUrl(url) {
    if (typeof url !== 'string') return false;
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
        return false;
    }
}

/**
 * Whether an answer item is a creative the widget can show: an id, a known placement and a campaign.
 *
 * @param {unknown} item
 * @returns {boolean}
 */
export function isShowable(item) {
    const creative = item?.creative;
    return Boolean(creative)
        && typeof creative._id === 'string' && creative._id !== ''
        && Object.values(PLACEMENT).includes(creative.placementKey)
        && typeof item?.campaign?._id === 'string';
}

/**
 * The answer of `/spotlight/request`, split by where each creative goes.
 *
 * @param {unknown} items
 * @returns {{ overlay: object[], top: object[], inFeed: object[] }}
 */
export function byPlacement(items) {
    const groups = { overlay: [], top: [], inFeed: [] };
    for (const item of Array.isArray(items) ? items : []) {
        if (!isShowable(item)) continue;
        const key = item.creative.placementKey;
        if (key === PLACEMENT.OVERLAY || key === PLACEMENT.OVERLAY_LIVE) groups.overlay.push(item);
        else if (key === PLACEMENT.TOP) groups.top.push(item);
        else groups.inFeed.push(item);
    }
    return groups;
}

/**
 * Which comment each in-feed creative follows: the first comment, in order, that mentions one of its context words
 * (any comment without words), that no sponsored comment already follows and that no other creative took. At most
 * `limit` creatives are placed.
 *
 * @param {Array<{ text: string, taken: boolean }>} comments - The page's comments in order; `taken` when a sponsored
 *        comment already follows it.
 * @param {Array<{ creative: { contextualKeywords?: string[] } }>} creatives
 * @param {number} [limit]
 * @returns {Array<{ creative: object, index: number }>}
 */
export function inFeedSlots(comments, creatives, limit = MAX_IN_FEED) {
    const used = new Set();
    (Array.isArray(comments) ? comments : []).forEach((comment, index) => { if (comment?.taken) used.add(index); });
    const slots = [];
    for (const item of Array.isArray(creatives) ? creatives : []) {
        if (slots.length >= limit) break;
        const keywords = item?.creative?.contextualKeywords;
        const index = comments.findIndex((comment, i) => !used.has(i) && mentionsAny(comment?.text ?? '', keywords));
        if (index === -1) continue;
        used.add(index);
        slots.push({ creative: item, index });
    }
    return slots;
}
