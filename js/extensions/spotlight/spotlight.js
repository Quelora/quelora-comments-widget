/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/**
 * @module Extensions/Spotlight
 * @description A site's sponsored content as an optional UI module of the community build (`extensions/spotlight.js`).
 *
 * The app imports this chunk only when `/config` lists it in `plugins.ui`; a host lists it when its server answers
 * `POST /spotlight/request` and `POST /spotlight/track/{impression,click}`, as Quelora Cloud does for a site whose
 * plan includes advertising. The comments module asks the chunk (registered as `Modules.AdsModule`, the name the
 * comments module calls) for the creatives of a thread when it draws a page of comments; the chunk shows them:
 * - `thread-overlay` / `thread-overlay-live`: an image or video over the comments drawer, closable after its seconds;
 * - `comment-sponsored-top`: a sponsored comment, first in the thread on the first page;
 * - `comment-in-feed`: up to three sponsored comments between the comments.
 * Each page of comments is weighed on its own, the ones a scroll loads too: the chunk asks the server for every page
 * (the server's frequency cap decides how often a reader sees a campaign) and places what it answers among that
 * page's comments only. A sponsored comment with context words goes after a comment of the page that mentions one of
 * them (whole words, case and accents ignored), the first-place one first in the thread when that comment is near the
 * top of the first page; a page without such a comment shows none. Without words, any comment will do.
 *
 * Ported from the cloud widget's ads module, relicensed MIT by its copyright holder like live mode (D159), with these
 * changes: every server value is inserted as text (the cloud module put the creative's HTML and the advertiser's name
 * into the page as HTML); media load only from `https:` addresses or the cloud's files; the routes, class names and
 * data attributes avoid the words ad blockers match, so a site's own sponsored comments are not hidden with its
 * thread; the context words are honoured.
 */

import handleLog from '../../core/logs.js';
import ConfModule from '../../core/conf.js';
import UiModule from '../../ui/ui.js';
import CoreModule from '../../core/core.js';
import UtilsModule from '../../core/utils.js';
import I18n from '../../core/i18n.js';
import ThreadHost from '../../ui/threadHost.js';
import { commentsDrawerUI } from '../../ui/drawers.js';
import { eventBus } from '../../core/event.js';
import { cssUrl } from '../../core/assets.js';
import {
    PLACEMENT, plainText, mentionsAny, mediaUrl, isOpenableUrl, byPlacement, inFeedSlots,
} from './spotlight.helpers.js';

const STYLESHEET_ID = 'ql-spotlight-css';
const LOG_ICON = '✨';
const OVERLAY_SECONDS = 5;
const RETRY_MS = 500;
/** A first-place creative whose words one of the first page's first comments mentions goes first in the thread. */
const FIRST_PAGE = 10;
/** The drawer fills a comment's text once the worker has parsed it: a page with empty texts is weighed a bit later. */
const PARSE_GRACE_MS = 500;
const PARSE_TRIES = 6;

const _state = {
    observer: null,
    shown: new Set(),
    pending: new Set(),
    suspended: false,
    entityId: null,
    /** The server's placement key of each shown node: the page itself carries only a neutral slot name. */
    placements: new WeakMap(),
    /** The comments already given to a page, and each asked page's comments until its answer arrives. */
    paged: new WeakSet(),
    pages: new Map(),
};

/** The slot name a node carries in `data-spot-slot`, free of the words ad blockers match. */
const SLOT = Object.freeze({
    [PLACEMENT.OVERLAY]: 'cover',
    [PLACEMENT.OVERLAY_LIVE]: 'cover',
    [PLACEMENT.TOP]: 'first',
    [PLACEMENT.IN_FEED]: 'between',
});

const t = (key, fallback) => I18n.getTranslation(key) || fallback;
const el = (spec) => UiModule.createElementUI(spec);

// ------------------------------------------------------------------------------------------------------------------
// Tracking
// ------------------------------------------------------------------------------------------------------------------

function track(type, node) {
    if (_state.suspended || !node) return;
    CoreModule.postWorkerMessage({
        action: 'fetchProxy',
        payload: {
            endpoint: `/spotlight/track/${type}`,
            method: 'POST',
            body: {
                creativeId: node.dataset.spotCreative,
                campaignId: node.dataset.spotCampaign,
                placementKey: _state.placements.get(node),
                entityId: _state.entityId,
            },
            responseAction: 'spotlightTracked',
        },
    });
}

function onVisible(entries, observer) {
    for (const entry of entries) {
        if (!entry.isIntersecting || _state.suspended) continue;
        const node = entry.target;
        observer.unobserve(node);
        if (node.dataset.spotSeen === 'true') continue;
        node.dataset.spotSeen = 'true';
        track('impression', node);
    }
}

function observe(node) {
    _state.observer?.observe(node);
}

function open(event) {
    const node = event.currentTarget.closest('[data-spot-creative]');
    const destination = node?.dataset.spotDestination;
    if (!isOpenableUrl(destination)) return;
    event.preventDefault();
    event.stopPropagation();
    track('click', node);
    window.open(destination, '_blank', 'noopener,noreferrer');
}

function markNode(node, { creative, campaign }) {
    node.dataset.spotCreative = creative._id;
    node.dataset.spotCampaign = campaign._id;
    node.dataset.spotSlot = SLOT[creative.placementKey];
    _state.placements.set(node, creative.placementKey);
    if (isOpenableUrl(creative.destinationUrl)) node.dataset.spotDestination = creative.destinationUrl;
}

// ------------------------------------------------------------------------------------------------------------------
// Media
// ------------------------------------------------------------------------------------------------------------------

/**
 * The creative's image or video, or null without an allowed address. `onReady` runs once it can be seen.
 */
function mediaElement(creative, className, onReady, onFail) {
    const src = mediaUrl(creative.media?.url, ConfModule.get('assetBaseUrl', ''));
    if (!src) return null;
    const isVideo = creative.media?.type === 'video';
    const media = document.createElement(isVideo ? 'video' : 'img');
    media.className = className;
    if (isVideo) {
        media.muted = true;
        media.autoplay = true;
        media.playsInline = true;
        media.addEventListener('canplay', onReady, { once: true });
    } else {
        media.alt = String(creative.title || '');
        media.decoding = 'async';
        media.addEventListener('load', onReady, { once: true });
    }
    media.addEventListener('error', () => {
        handleLog(`Sponsored media failed: ${src}`, 'Spotlight', 'warn', LOG_ICON);
        onFail(media);
    }, { once: true });
    media.src = src;
    return media;
}

// ------------------------------------------------------------------------------------------------------------------
// Sponsored comments (top and in-feed)
// ------------------------------------------------------------------------------------------------------------------

function sponsoredComment(item) {
    const { creative } = item;
    const advertiser = creative.advertiser || {};
    const name = String(advertiser.name || t('sponsored', 'Sponsored'));

    const node = el({ tag: 'article', classes: 'ql-spot-card' });
    markNode(node, item);

    const picture = mediaUrl(advertiser.avatarUrl, ConfModule.get('assetBaseUrl', ''));
    const avatar = el({ tag: 'div', classes: ['ql-avatar__image', picture ? 'has-picture' : 'ql-spot-initial'] });
    if (picture) avatar.style.backgroundImage = cssUrl(picture);
    else avatar.textContent = name.charAt(0).toUpperCase();

    node.appendChild(el({
        tag: 'div',
        classes: 'ql-thread__header',
        children: [
            el({ tag: 'div', classes: 'ql-avatar', children: [avatar] }),
            el({
                tag: 'div',
                classes: 'ql-thread__info',
                children: [
                    el({ tag: 'span', classes: 'ql-thread__author', content: name }),
                    el({ tag: 'span', classes: ['ql-thread__date', 'ql-spot-label'], content: t('sponsored', 'Sponsored') }),
                ],
            }),
        ],
    }));
    node.appendChild(el({ tag: 'div', classes: ['ql-thread__body', 'ql-spot-text'], content: plainText(creative.nativeText) }));

    const media = mediaElement(creative, 'ql-spot-media', () => observe(node), (failed) => {
        failed.remove();
        observe(node);
    });
    if (media) node.appendChild(media);
    else observe(node);

    if (node.dataset.spotDestination) {
        node.tabIndex = 0;
        node.setAttribute('role', 'link');
        node.addEventListener('click', open);
        node.addEventListener('keydown', (event) => { if (event.key === 'Enter') open(event); });
    }
    return node;
}

const pageKey = (entityId, lastCommentId) => `${entityId}|${lastCommentId || ''}`;

/**
 * Gives the comments drawn since the last request to the page being asked, so its answer is placed among them even
 * when later pages are drawn before it arrives (a survey or the live loading screen may hold it).
 */
function claimPage(entityId, lastCommentId) {
    const container = UiModule.getCommunityThreadsUI();
    if (!container) return;
    const nodes = Array.from(container.querySelectorAll(':scope > .ql-thread')).filter((node) => !_state.paged.has(node));
    nodes.forEach((node) => _state.paged.add(node));
    const key = pageKey(entityId, lastCommentId);
    if (nodes.length > 0 || !_state.pages.has(key)) _state.pages.set(key, { nodes, first: !lastCommentId });
}

/**
 * Places an answer's sponsored comments among its page's comments. A page with no comment that mentions a creative's
 * words gets none of it.
 *
 * @param {Element} container - The thread's comments.
 * @param {{ nodes: Element[], first: boolean }} page
 * @param {object|null} top - The first-place creative, if the server answered one.
 * @param {object[]} inFeed - The in-feed creatives.
 * @param {number} [tries]
 */
function placePage(container, page, top, inFeed, tries = 0) {
    if (_state.suspended) return;
    const comments = page.nodes.filter((node) => node.isConnected && node.parentElement === container).map((node) => ({
        node,
        text: node.querySelector('.ql-thread__body')?.textContent || '',
        taken: Boolean(node.nextElementSibling?.classList.contains('ql-spot-card')),
    }));
    if (comments.length === 0) return;
    if (tries < PARSE_TRIES && comments.some((comment) => comment.text.trim() === '')) {
        setTimeout(() => placePage(container, page, top, inFeed, tries + 1), PARSE_GRACE_MS);
        return;
    }

    if (top) {
        const index = comments.findIndex((comment) => !comment.taken && mentionsAny(comment.text, top.creative.contextualKeywords));
        if (index !== -1) {
            const card = sponsoredComment(top);
            if (page.first && index < FIRST_PAGE) container.prepend(card);
            else comments[index].node.after(card);
            comments[index].taken = true;
        }
    }
    for (const { creative: item, index } of inFeedSlots(comments, inFeed)) {
        comments[index].node.after(sponsoredComment(item));
    }
}

// ------------------------------------------------------------------------------------------------------------------
// Overlay over the comments drawer
// ------------------------------------------------------------------------------------------------------------------

function showOverlay(item) {
    if (_state.suspended || _state.shown.has(item.creative._id)) return;
    if (ThreadHost.hostElement?.()) return; // The thread is in the page: there is no drawer to cover.
    const drawer = commentsDrawerUI?.element;
    if (!drawer) return;
    drawer.querySelector(':scope > .ql-spot-overlay')?.remove();

    const overlay = el({ tag: 'div', classes: 'ql-spot-overlay' });
    markNode(overlay, item);
    const content = el({ tag: 'div', classes: 'ql-spot-overlay__content' });
    const timer = el({ tag: 'span', classes: 'ql-spot-overlay__timer', attributes: { 'aria-live': 'polite' } });
    const close = el({
        tag: 'button',
        classes: 'ql-spot-overlay__close',
        attributes: { type: 'button', 'aria-label': t('close', 'Close') },
        children: [el({ tag: 'span', classes: 'ql-icons-outlined', content: 'close' })],
    });
    let interval = null;
    const remove = () => {
        if (interval) clearInterval(interval);
        overlay.remove();
    };
    const enableClose = () => {
        if (interval) clearInterval(interval);
        timer.hidden = true;
        close.classList.add('ql-spot-overlay__close--on');
        close.focus({ preventScroll: true });
    };

    const media = mediaElement(item.creative, 'ql-spot-overlay__media', () => observe(overlay), remove);
    if (!media) return;
    if (media.tagName === 'VIDEO') media.addEventListener('ended', enableClose, { once: true });

    content.append(media, el({ tag: 'span', classes: 'ql-spot-overlay__label', content: t('sponsored', 'Sponsored') }), close, timer);
    overlay.appendChild(content);
    if (overlay.dataset.spotDestination) content.addEventListener('click', open);
    close.addEventListener('click', (event) => {
        event.stopPropagation();
        remove();
    });
    drawer.prepend(overlay);
    _state.shown.add(item.creative._id);

    let seconds = Number(item.creative.mandatoryViewSeconds) > 0 ? Number(item.creative.mandatoryViewSeconds) : OVERLAY_SECONDS;
    const tick = () => {
        if (_state.suspended) return remove();
        if (seconds < 0) return enableClose();
        timer.textContent = t('closingIn', 'Closing in %s s...').replace('%s', String(seconds));
        seconds -= 1;
        return undefined;
    };
    tick();
    interval = setInterval(tick, 1000);
}

/** Runs `show` once neither a survey nor the live loading screen is in the way. */
function whenFree(show) {
    const survey = window.QueloraApp?.Modules?.SurveyModule;
    const surveyOpen = typeof survey?.isSurveyOpen === 'function' && survey.isSurveyOpen();
    const live = document.getElementById('ql-live-loading-overlay');
    const liveLoading = live && live.style.display !== 'none' && live.dataset.overlayState !== 'hidden';
    if (_state.suspended) return;
    if (surveyOpen || liveLoading) {
        setTimeout(() => whenFree(show), RETRY_MS);
        return;
    }
    show();
}

// ------------------------------------------------------------------------------------------------------------------
// Public API
// ------------------------------------------------------------------------------------------------------------------

/**
 * Asks the server for the creatives of a page of a thread (`lastCommentId`: the comment a later page follows).
 *
 * @param {string} entityId
 * @param {string|null} [lastCommentId]
 * @param {string[]|null} [placementKeys]
 */
function requestAds(entityId, lastCommentId = null, placementKeys = null) {
    if (_state.suspended || !entityId) return;
    _state.entityId = entityId;
    const asked = Array.isArray(placementKeys) && placementKeys.length > 0
        ? placementKeys
        : [PLACEMENT.OVERLAY, PLACEMENT.TOP, PLACEMENT.IN_FEED];
    // Every page is weighed on its own, so a later page asks for the first-place creative as well.
    const keys = asked.includes(PLACEMENT.TOP) ? asked : [...asked, PLACEMENT.TOP];

    const requestKey = `${entityId}|${lastCommentId || ''}|${[...keys].sort().join(',')}`;
    if (_state.pending.has(requestKey)) return;
    _state.pending.add(requestKey);
    setTimeout(() => _state.pending.delete(requestKey), 1000);
    claimPage(entityId, lastCommentId);

    CoreModule.postWorkerMessage({
        action: 'fetchProxy',
        payload: {
            endpoint: '/spotlight/request',
            method: 'POST',
            body: { entityId, lastCommentId, placementKeys: keys, isMobile: Boolean(UtilsModule.isMobile) },
            responseAction: 'spotlightFetched',
        },
    });
}

/**
 * Shows the creatives of an answer of `/spotlight/request`, among the comments of the page it was asked for.
 *
 * @param {unknown} items
 * @param {{ body?: { entityId?: string, lastCommentId?: string|null } }} [request] - The request it answers.
 */
function handleAdsResponse(items, request) {
    const key = pageKey(request?.body?.entityId ?? _state.entityId, request?.body?.lastCommentId);
    const page = _state.pages.get(key);
    _state.pages.delete(key);
    if (_state.suspended) return;
    const { overlay, top, inFeed } = byPlacement(items);
    const container = UiModule.getCommunityThreadsUI();

    if (overlay.length > 0) whenFree(() => showOverlay(overlay[0]));
    if (!container || !page) return;
    whenFree(() => placePage(container, page, top[0] || null, inFeed));
}

const AdsModule = Object.freeze({ requestAds, handleAdsResponse });

export default AdsModule;

function addStylesheet() {
    if (document.getElementById(STYLESHEET_ID)) return;
    try {
        const own = new URL(import.meta.url);
        const href = new URL('./spotlight.css', own);
        href.search = own.search;
        const link = document.createElement('link');
        link.id = STYLESHEET_ID;
        link.rel = 'stylesheet';
        link.href = href.href;
        document.head.appendChild(link);
    } catch (error) {
        handleLog(error, 'Spotlight.addStylesheet', 'error', LOG_ICON);
    }
}

/**
 * The plugin contract of `core/quelora-app.js` (`loadPlugins`): called once with the app's context.
 *
 * @param {{ registerHandler?: Function, worker?: { registerHandler?: Function } }} context
 */
export async function register(context) {
    addStylesheet();
    try {
        _state.observer = new IntersectionObserver(onVisible, { threshold: 0.5 });
    } catch (error) {
        handleLog(error, 'Spotlight.observer', 'warn', LOG_ICON);
    }

    const registerHandler = context?.registerHandler || context?.worker?.registerHandler;
    if (typeof registerHandler === 'function') {
        registerHandler('spotlightFetched', (payload, request) => handleAdsResponse(payload, request));
        registerHandler('spotlightTracked', () => {});
    }

    eventBus.on('OFFLINE_MODE', () => {
        _state.suspended = true;
        _state.pending.clear();
        _state.observer?.disconnect();
    });
    eventBus.on('ONLINE_MODE', () => {
        _state.suspended = false;
        document.querySelectorAll('[data-spot-creative]:not([data-spot-seen])').forEach((node) => observe(node));
    });

    if (window.QueloraApp?.Modules) window.QueloraApp.Modules.AdsModule = AdsModule;
}
