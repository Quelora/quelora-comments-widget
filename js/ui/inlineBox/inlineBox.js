/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/ui/inlineBox/inlineBox.js */
/**
 * @module UI/InlineBox
 * @description The comments box in the page on desktop (`thread.inlineDesktop`, D146): a traditional comment section
 * under the post, built for the page and independent of the drawer's thread view.
 *
 *  - A heading with the post's comment count and the order (newest, oldest, most liked: the public API's `sort`).
 *  - The composer on top: the member's avatar and a one-line field that grows when focused, with the drawer's
 *    attachments (GIF, emoji, voice) and mentions; a guest sees "Log in" and, when the site allows it, "Register".
 *  - The list in a box of bounded height (`thread.inlineMaxHeight`) that scrolls itself and loads the next page when
 *    its end comes near inside the box (an IntersectionObserver rooted in the box): scrolling the page never loads
 *    comments, so the footer stays reachable however many there are. "Showing X of N" under the box.
 *  - Replies collapsed under "View N replies", loaded on demand page by page, each "in reply to" its parent; a reply
 *    composer opens under the comment.
 *  - The comment menu: edit and delete for the author, translate, quote, who liked it, report, and the moderator's
 *    controls, with the drawer's rules.
 *
 * It reuses the widget's data path: the worker's endpoints (tagged with {@link BOX_VIEW}, so their answers come back
 * here and never to the drawer), the Markdown parser, the session, the guard, the report modal, the GIF and emoji
 * pickers, mentions and the voice recorder. The thread host (`threadHost.js`) decides when the box is shown.
 * A post in live mode, on a site whose server runs the live WebSocket, shows the box's live view instead
 * (`inlineBox.live.js`): the latest messages oldest first, new ones at the end, the watchers, the reactions and a
 * message field at the bottom.
 */
import ConfModule from '../../core/conf.js';
import CoreModule from '../../core/core.js';
import GuardModule from '../../core/guard.js';
import UtilsModule from '../../core/utils.js';
import I18n from '../../core/i18n.js';
import handleLog from '../../core/logs.js';
import FeatureGates from '../../core/featureGates.js';
import { eventBus } from '../../core/event.js';
import { sanitizeParserHtml } from '../../core/parserHtml.js';
import { richContentFlags, decorateEmbeds, decorateCallouts } from '../../core/richContent.js';
import { isTenantSuspended, tenantSuspendedText, markTenantReadOnly, commentsClosed } from '../../core/tenantState.js';
import AnchorModule from '../anchor.js';
import ToastModule from '../toast.js';
import UiModule from '../ui.js';
import { focusFromCode } from '../dialog.helpers.js';
import GifPickerModule from '../components/gif.js';
import ProfileModule from '../../modules/profile/profile.js';
import MentionModule from '../../modules/features/mention.js';
import CaptchaModule from '../../services/captcha.js';
import { readerLanguage, offersTranslation } from '../../modules/comments/translateOffer.js';
import {
    viewerModerates, moderationState, drawnInPlace, badgeKey, moderatorControls, stateAfter, confirmStep,
    moderationSucceeded, failureText
} from '../../modules/comments/moderation.js';
import { isHeldAnswer, sealInput, sealText } from '../../modules/features/audioSettings.js';
import {
    BOX_VIEW, DEFAULT_SORT, LIVE_HISTORY, MAX_HEIGHT_KEY, commentIdOfParse, fill, followsEnd, isBoxAnswer, isBoxParseId,
    isSort, maxHeightOf, mergeComments, parseIdOf, registrationOf, shownCount, splitGif, withRedirect
} from './inlineBox.helpers.js';
import * as View from './inlineBox.view.js';
import { createLiveView } from './inlineBox.live.js';

const LOG_ICON = '🗨️';

/** Comments per page, as the drawer asks. */
const PAGE_SIZE = 15;

/** How close to the end of the box (in px, inside it) the next page is asked for. */
const LOAD_MARGIN = '0px 0px 240px 0px';

/** How long a comment reached by a link stays highlighted. */
const HIGHLIGHT_MS = 3000;

/** Replies read in the order they were written. */
const REPLIES_SORT = 'oldest';

const _state = {
    /** @type {HTMLElement|null} `#ql-inline-root`. */
    root: null,
    /** @type {ReturnType<typeof View.frame>|null} */
    ui: null,
    entity: null,
    /** @type {(keyPath: string, defaultValue?: unknown) => unknown} */
    read: (key, fallback) => ConfModule.get(key, fallback),
    /** @type {() => void} Called once the first page is on screen (the host replaces the server's comments then). */
    onFirstRender: () => {},
    rendered: false,

    sort: DEFAULT_SORT,
    /** Requests of an older list (another order, a reload) are dropped when they answer. */
    generation: 0,
    total: 0,
    /** @type {object[]} The root comments, in the list's order. */
    roots: [],
    hasMore: false,
    cursor: null,
    loading: false,
    /** The list starts at a linked comment instead of the top (a `#QUELORA-Q-*` link it did not have). */
    anchored: false,
    moderator: false,
    /** @type {{ commentId: string, replyId: string|null }|null} A link to reach once its comment is loaded. */
    pendingTarget: null,

    /**
     * @type {Map<string, { data: object, parts: ReturnType<typeof View.commentNode>, parentId: string|null,
     *        replies: { loaded: boolean, loading: boolean, open: boolean, hasMore: boolean, cursor: string|null },
     *        translated: boolean }>}
     */
    records: new Map(),

    /** @type {IntersectionObserver|null} */
    observer: null,
    /** @type {{ node: HTMLElement, button: HTMLElement, record: object }|null} */
    openMenu: null,
    /** @type {Map<string, object>} Open composers by key (`main`, `reply:{id}`, `edit:{id}`). */
    composers: new Map(),
    listenersBound: false,
    /** @type {ReturnType<typeof createLiveView>|null} The live view while the post is live. */
    live: null,
    /** Whether the box is still finding out if the post is live (before its first page). */
    checkingLive: false
};

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const _config = () => UtilsModule.getConfig(_state.entity) || {};

const _reducedMotion = () => {
    try {
        return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (_) {
        return false;
    }
};

const _assetBaseUrl = () => ConfModule.get('assetBaseUrl') || '';

const _isLogin = () => ProfileModule.isLogin();

const _sessionAuthor = () => ProfileModule.getCurrentProfile()?.author || null;

const _entityAnchor = () => ({ anchor: { type: 'entity', ids: { entity: _state.entity } } });

const _returnUrl = () => `${window.location.href.split('#')[0]}${AnchorModule.generateLink({ type: 'entity', ids: { entity: _state.entity } })}`;

const _escape = (value) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(value) : String(value).replace(/[^a-zA-Z0-9_-]/g, ''));

/**
 * Sends a request of the box to the worker, tagged so that its answer comes back here.
 *
 * @param {string} action
 * @param {object} payload
 * @param {{ auth?: boolean, captcha?: boolean }} [options]
 * @returns {Promise<boolean>} Whether it was sent.
 */
const _send = async (action, payload, { auth = false, captcha = false } = {}) => {
    const body = { ...payload, view: BOX_VIEW, generation: _state.generation };
    if (auth) await CoreModule.getTokenIfNeeded();
    if (captcha && ConfModule.get('captcha.enabled', false)) {
        try {
            body.captchaToken = await CaptchaModule.getToken();
        } catch (error) {
            handleLog(error, 'InlineBox.captcha', 'warn', LOG_ICON);
            _onRefused({ captcha: true, replyId: payload.replyId, text: payload.comment, view: BOX_VIEW });
            return false;
        }
    }
    CoreModule.postWorkerMessage({ action, payload: body });
    return true;
};

const _offline = () => {
    if (!CoreModule.isSystemOffline()) return false;
    ToastModule.show('<span class="ql-icons-outlined">cloud_off</span>', View.t('offline'), View.t('actionUnavailableOffline'), null, 3000, 'warning');
    return true;
};

const _toastError = (message) => {
    ToastModule.show('<span class="ql-icons-outlined">error</span>', View.t('error'), message || View.t('commentNotPublished'), null, 4000, 'error');
};

// ---------------------------------------------------------------------------
// Heading, summary and status
// ---------------------------------------------------------------------------

const _updateCounts = () => {
    const { ui } = _state;
    if (!ui) return;
    if (_state.live) {
        ui.summary.textContent = '';
        ui.summary.hidden = true;
        return;
    }
    ui.title.textContent = _state.rendered ? View.plural('boxComments', _state.total) : View.t('comments');
    if (!_state.rendered || !_state.total) {
        ui.summary.textContent = '';
        ui.summary.hidden = true;
        return;
    }
    ui.summary.hidden = false;
    ui.summary.textContent = fill(View.t('boxShowingOf'), {
        shown: shownCount(_state.roots, _state.total, _state.hasMore || _state.anchored),
        total: _state.total
    });
};

/**
 * @param {'idle'|'loading'|'more'|'error'} kind
 */
const _setStatus = (kind) => {
    const { status } = _state.ui || {};
    if (!status) return;
    status.replaceChildren();
    status.dataset.state = kind;
    if (kind === 'loading' || kind === 'more') {
        status.appendChild(View.el('span', 'ql-box__spinner', { 'aria-hidden': 'true' }));
        status.appendChild(View.el('span', '', {}, kind === 'more' ? View.t('boxLoadingMore') : View.t('loading')));
    } else if (kind === 'error') {
        status.appendChild(View.el('span', '', {}, View.t('boxLoadFailed')));
        status.appendChild(View.button('ql-box__button ql-box__retry', { label: View.t('boxRetry') }));
    }
};

// ---------------------------------------------------------------------------
// Comments
// ---------------------------------------------------------------------------

/**
 * Whether the viewer may edit and delete a comment: the drawer's rules (the time limit, no replies, no audio; the
 * WordPress plugin lets the author delete at any time, D28).
 */
const _ownership = (comment, removed, inPlace) => {
    const own = Boolean(_sessionAuthor()) && _sessionAuthor() === comment.author && !removed && !inPlace;
    const { editing = {} } = _config();
    const minutes = (Date.now() - new Date(comment.timestamp ?? comment.created_at)) / 60000;
    const canEdit = own && minutes < (editing.edit_time_limit || Infinity) && !comment.repliesCount && !comment.hasAudio;
    const canDelete = Boolean(editing.allow_delete)
        && (ConfModule.get('comments.deleteWithReplies', false) === true ? own : canEdit);
    return { own, canEdit, canDelete };
};

const _requestParse = (comment) => {
    const flags = richContentFlags(ConfModule.get('richContent'));
    CoreModule.postWorkerMessage({
        action: 'parseMarkdown',
        payload: { text: comment.text, id: parseIdOf(comment._id), ...(flags !== undefined && { flags }) }
    });
};

/**
 * Builds a comment and records it.
 *
 * @param {object} comment
 * @param {{ parentId: string|null }} options
 * @returns {HTMLElement|null}
 */
const _renderComment = (comment, { parentId }) => {
    try {
        if (!comment?._id || ProfileModule.isBlockedAuthor(comment.author)) return null;
        const session = ProfileModule.getCurrentProfile();
        if (session?.author && session.author === comment.author && comment.visible !== false) {
            comment.profile = { ...(comment.profile || {}), ...session };
        }
        if (comment.author && comment.profile) ProfileModule.memberProfiles?.set?.(comment.author, comment.profile);

        const modState = _state.moderator ? moderationState(comment) : null;
        const inPlace = drawnInPlace(comment, _state.moderator);
        const removed = comment.visible === false && !inPlace;
        const { interaction = {} } = _config();
        const parent = parentId ? _state.records.get(parentId) : null;
        const parentName = parent ? (parent.data.visible === false ? null : parent.data.profile?.name || View.t('user')) : null;

        const parts = View.commentNode(comment, {
            reply: Boolean(parentId),
            parentName,
            removed,
            inPlace,
            badge: badgeKey(inPlace ? modState : null),
            assetBaseUrl: _assetBaseUrl(),
            // A live thread is a chat: no replies.
            canReply: Boolean(interaction.allow_replies) && !commentsClosed(_config()) && !_state.live,
            canShare: Boolean(interaction.allow_shares),
            liked: comment.authorLiked === true
        });
        if (modState) {
            parts.node.dataset.modState = modState;
            parts.node.dataset.authorBanned = comment.moderation?.authorBanned === true ? 'true' : 'false';
        }
        View.setTime(parts.node, UtilsModule.getTimeAgo(comment.timestamp ?? comment.created_at), comment.isEdited === true && !removed);

        const previous = _state.records.get(comment._id);
        _state.records.set(comment._id, {
            data: comment,
            parts,
            parentId: parentId || null,
            replies: previous?.replies || { loaded: false, loading: false, open: false, hasMore: false, cursor: null },
            translated: false
        });

        if (!removed) _requestParse(comment);
        if (comment.hasAudio && !removed) {
            const player = UiModule.audioUI?.(comment.text, null, comment.audioHash, comment._id);
            if (player) parts.audio.appendChild(player);
        }
        return parts.node;
    } catch (error) {
        handleLog(error, 'InlineBox.renderComment', 'error', LOG_ICON);
        return null;
    }
};

/** Draws a comment again (a moderation state, an edit), keeping its replies and whether they are open. */
const _redraw = (commentId) => {
    const record = _state.records.get(commentId);
    if (!record) return;
    const old = record.parts;
    const fresh = _renderComment(record.data, { parentId: record.parentId });
    if (!fresh) return;
    const next = _state.records.get(commentId);
    next.parts.replies.replaceChildren(...old.replies.childNodes);
    next.replies = record.replies;
    _syncToggle(next);
    old.node.replaceWith(fresh);
};

const _syncToggle = (record) => {
    const { parts, data, replies } = record;
    const count = Number(data.repliesCount) || 0;
    if (!parts.toggle && count > 0) {
        parts.toggle = View.button('ql-box__toggle', {
            attributes: { 'aria-expanded': 'false', 'aria-controls': `ql-box-replies-${data._id}` }
        });
        parts.toggle.appendChild(View.el('span', 'ql-box__label'));
        parts.replies.before(parts.toggle);
    }
    if (!parts.toggle) return;
    parts.toggle.hidden = count === 0 && !replies.open;
    parts.toggle.setAttribute('aria-expanded', replies.open ? 'true' : 'false');
    const label = parts.toggle.querySelector('.ql-box__label');
    if (label) label.textContent = replies.open ? View.t('boxHideReplies') : View.plural('boxViewReplies', count);
    parts.replies.hidden = !replies.open;
};

const _emptyNote = () => View.el('p', 'ql-box__empty', {}, View.t('emptyComments'));

const _appendRoots = (comments, where = 'append') => {
    const { items } = _state.ui;
    items.querySelector(':scope > .ql-box__empty')?.remove();
    const fragment = document.createDocumentFragment();
    comments.forEach((comment) => {
        const node = _renderComment(comment, { parentId: null });
        if (node) fragment.appendChild(node);
    });
    if (where === 'prepend') items.prepend(fragment);
    else items.appendChild(fragment);
    if (!items.querySelector('.ql-box__comment')) items.appendChild(_emptyNote());
};

const _appendReplies = (parentId, comments, { replace = false } = {}) => {
    const parent = _state.records.get(parentId);
    if (!parent) return;
    const container = parent.parts.replies;
    container.querySelector(':scope > .ql-box__more-replies')?.remove();
    container.querySelector(':scope > .ql-box__replies-status')?.remove();
    if (replace) container.replaceChildren();
    const fragment = document.createDocumentFragment();
    comments.forEach((comment) => {
        if (container.querySelector(`:scope > .ql-box__comment[data-comment-id="${_escape(comment._id)}"]`)) return;
        const node = _renderComment(comment, { parentId });
        if (node) fragment.appendChild(node);
    });
    container.appendChild(fragment);
    if (parent.replies.hasMore) {
        container.appendChild(View.button('ql-box__toggle ql-box__more-replies', { label: View.t('boxMoreReplies') }));
    }
};

// ---------------------------------------------------------------------------
// Live view (inlineBox.live.js)
// ---------------------------------------------------------------------------

/** Scrolls the list to its end (the newest message). */
const _toEnd = () => {
    const { list } = _state.ui || {};
    if (list) list.scrollTop = list.scrollHeight;
};

/**
 * The history of a live thread: the latest messages, oldest first, ahead of any that arrived meanwhile.
 *
 * @param {object[]} newestFirst
 */
const _onLiveHistory = (newestFirst) => {
    const known = new Set(_state.roots.map((comment) => comment._id));
    const history = newestFirst.filter((comment) => comment?._id && !known.has(comment._id)).reverse();
    _state.roots = history.concat(_state.roots);
    _state.total = _state.roots.length;
    _state.hasMore = false;
    _appendRoots(history, 'prepend');
    _state.ui.list.setAttribute('aria-busy', 'false');
    _setStatus('idle');
    const first = !_state.rendered;
    _state.rendered = true;
    _updateCounts();
    if (first) {
        try { _state.onFirstRender(); } catch (error) { handleLog(error, 'InlineBox.onFirstRender', 'warn', LOG_ICON); }
    }
    requestAnimationFrame(_toEnd);
};

/** A new live message: at the end of the list, followed while the reader is at the end. */
const _onLiveMessage = (comment) => {
    if (!_state.ui || !comment?._id || _state.records.has(comment._id)) return;
    const { list, items } = _state.ui;
    const following = followsEnd(list);
    items.querySelector(':scope > .ql-box__empty')?.remove();
    const node = _renderComment(comment, { parentId: null });
    if (!node) return;
    items.appendChild(node);
    _state.roots.push(comment);
    _state.total = _state.roots.length;
    if (following || comment.author === _sessionAuthor()) requestAnimationFrame(_toEnd);
};

/** The post is live: the box shows its live view, with the latest messages. */
const _enterLive = () => {
    if (!_state.ui || _state.live) return;
    _state.live = createLiveView({
        ui: _state.ui,
        entity: _state.entity,
        onMessage: _onLiveMessage,
        onEnded: _exitLive,
        onClosed: (event) => _onClosed({ entityId: event?.entityId || _state.entity }),
        selfAuthor: _sessionAuthor
    });
    _state.live.start();
    _renderCompose();
    _reload();
};

/** The live ended (or the box is taken down): the ordinary list again. */
const _exitLive = () => {
    if (!_state.live) return;
    const live = _state.live;
    _state.live = null;
    live.stop();
    if (!_state.ui) return;
    _renderCompose();
    _reload();
};

/** Whether the post is live now and the live module is there to show it. */
const _liveNow = async () => {
    if (_config().liveMode?.isLiveActive !== true) return false;
    try {
        return await CoreModule.checkLiveCapability();
    } catch (error) {
        handleLog(error, 'InlineBox.liveNow', 'warn', LOG_ICON);
        return false;
    }
};

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------

/**
 * Starts the list again: the first page in the current order, or the page that starts at a linked comment.
 *
 * @param {{ from?: string|null }} [options]
 */
const _reload = ({ from = null } = {}) => {
    if (!_state.ui) return;
    _state.generation += 1;
    _state.roots = [];
    _state.records.clear();
    _state.hasMore = false;
    _state.cursor = null;
    _state.anchored = Boolean(from);
    _closeMenu();
    _state.ui.items.replaceChildren();
    _state.ui.list.scrollTop = 0;
    _state.ui.list.setAttribute('aria-busy', 'true');
    _renderAnchoredNote();

    if (isTenantSuspended()) {
        _state.ui.items.replaceChildren(View.el('p', 'ql-box__empty', { role: 'status' }, tenantSuspendedText(View.t)));
        _state.ui.compose.replaceChildren();
        _setStatus('idle');
        return;
    }

    _setStatus('loading');
    _state.loading = true;
    // Live: the latest messages, drawn oldest first (_onPage).
    if (_state.live) {
        _send('getComments', { entityId: _state.entity, limit: LIVE_HISTORY, sort: 'newest' });
        return;
    }
    _send('getComments', {
        entityId: _state.entity,
        limit: PAGE_SIZE,
        sort: _state.sort,
        ...(from && { lastCommentId: from, includeLast: true })
    });
};

const _loadMore = () => {
    if (!_state.ui || _state.live || _state.loading || !_state.hasMore || !_state.cursor) return;
    _state.loading = true;
    _setStatus('more');
    _send('getComments', { entityId: _state.entity, limit: PAGE_SIZE, sort: _state.sort, lastCommentId: _state.cursor });
};

/** Asks for the next page when the end of the list is already in view (a short first page). */
const _fillIfShort = () => {
    const { list, sentinel } = _state.ui || {};
    if (!list || !sentinel || !_state.hasMore || _state.loading) return;
    if (sentinel.offsetTop - list.scrollTop <= list.clientHeight + 240) _loadMore();
};

const _observe = () => {
    if (_state.observer || !_state.ui || _state.live || typeof IntersectionObserver !== 'function') return;
    _state.observer = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) _loadMore();
    }, { root: _state.ui.list, rootMargin: LOAD_MARGIN, threshold: 0 });
    _state.observer.observe(_state.ui.sentinel);
};

const _renderAnchoredNote = () => {
    const { list } = _state.ui;
    list.querySelector(':scope > .ql-box__anchored')?.remove();
    if (!_state.anchored) return;
    const note = View.el('div', 'ql-box__anchored');
    note.appendChild(View.el('span', '', {}, View.t('boxLinked')));
    note.appendChild(View.button('ql-box__link ql-box__show-all', { label: View.t('boxShowAll') }));
    list.prepend(note);
};

const _onPage = (payload, original) => {
    if (original.generation !== _state.generation) return;
    _state.loading = false;
    _state.moderator = viewerModerates(payload, FeatureGates.threadModerationEnabled());
    const page = payload?.comments || {};
    const list = Array.isArray(page.list) ? page.list : [];
    if (_state.live) {
        _onLiveHistory(list);
        return;
    }
    const fresh = mergeComments(_state.roots, list).slice(_state.roots.length);
    _state.roots = _state.roots.concat(fresh);
    _state.total = Number.isFinite(page.total) ? page.total : Math.max(_state.total, _state.roots.length);
    _state.hasMore = page.hasMore === true;
    _state.cursor = page.lastCommentId || list[list.length - 1]?._id || _state.cursor;

    _appendRoots(fresh);
    _state.ui.list.setAttribute('aria-busy', 'false');
    _setStatus('idle');

    const first = !_state.rendered;
    _state.rendered = true;
    _updateCounts();
    if (first) {
        try { _state.onFirstRender(); } catch (error) { handleLog(error, 'InlineBox.onFirstRender', 'warn', LOG_ICON); }
    }
    _observe();
    _reachTarget();
    requestAnimationFrame(_fillIfShort);
};

const _onReplies = (payload, original) => {
    const parent = _state.records.get(original.commentId);
    if (!parent) return;
    const page = payload?.comments || {};
    const list = Array.isArray(page.list) ? page.list : [];
    parent.replies.loading = false;
    parent.replies.loaded = true;
    parent.replies.hasMore = page.hasMore === true;
    parent.replies.cursor = page.lastCommentId || list[list.length - 1]?._id || parent.replies.cursor;
    _appendReplies(original.commentId, list);
    _syncToggle(parent);
};

const _loadReplies = (record, { more = false } = {}) => {
    if (record.replies.loading) return;
    record.replies.loading = true;
    if (!more) {
        record.parts.replies.replaceChildren(View.el('p', 'ql-box__replies-status', { role: 'status' }, View.t('loading')));
    }
    _send('getReplies', {
        entityId: _state.entity,
        commentId: record.data._id,
        sort: REPLIES_SORT,
        ...(more && record.replies.cursor && { lastCommentId: record.replies.cursor })
    });
};

const _toggleReplies = (record) => {
    record.replies.open = !record.replies.open;
    if (record.replies.open && !record.replies.loaded) _loadReplies(record);
    _syncToggle(record);
};

// ---------------------------------------------------------------------------
// Links (`#QUELORA-E-*`, `#QUELORA-Q-*`)
// ---------------------------------------------------------------------------

const _highlight = (node) => {
    if (!node || !_state.ui) return;
    const { list } = _state.ui;
    const top = node.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop - 8;
    list.scrollTo({ top: Math.max(0, top), behavior: _reducedMotion() ? 'auto' : 'smooth' });
    node.classList.add('ql-box__comment--target');
    focusFromCode(node);
    UtilsModule.startTimeout(() => node.classList.remove('ql-box__comment--target'), HIGHLIGHT_MS);
};

/** Reaches the comment or reply a link asked for, once the list holds what it needs. */
const _reachTarget = () => {
    const target = _state.pendingTarget;
    if (!target || !_state.rendered) return;
    const root = _state.records.get(target.commentId);
    if (!root) {
        // Not in the first page: the list starts at the linked comment instead.
        if (!_state.anchored) _reload({ from: target.commentId });
        else _state.pendingTarget = null;
        return;
    }
    if (target.replyId) {
        const reply = _state.records.get(target.replyId);
        if (reply) {
            _state.pendingTarget = null;
            _openAncestors(reply);
            _highlight(reply.parts.node);
            return;
        }
        if (!root.replies.loading) {
            root.replies.loading = true;
            root.replies.open = true;
            _syncToggle(root);
            root.parts.replies.replaceChildren(View.el('p', 'ql-box__replies-status', { role: 'status' }, View.t('loading')));
            _send('getNested', { entityId: _state.entity, commentId: target.commentId, replyId: target.replyId, sort: REPLIES_SORT });
        }
        return;
    }
    _state.pendingTarget = null;
    _highlight(root.parts.node);
};

const _openAncestors = (record) => {
    let parent = record.parentId ? _state.records.get(record.parentId) : null;
    while (parent) {
        if (!parent.replies.open) {
            parent.replies.open = true;
            _syncToggle(parent);
        }
        parent = parent.parentId ? _state.records.get(parent.parentId) : null;
    }
};

const _onNested = (payload, original) => {
    const root = _state.records.get(original.commentId);
    if (!root) return;
    _state.moderator = _state.moderator || viewerModerates(payload, FeatureGates.threadModerationEnabled());
    root.replies.loading = false;
    root.replies.loaded = true;
    root.replies.hasMore = false;
    root.replies.open = true;
    const walk = (list, parentId, replace) => {
        _appendReplies(parentId, list, { replace });
        list.forEach((comment) => {
            const children = comment.replies?.list;
            const record = _state.records.get(comment._id);
            if (record && Array.isArray(children) && children.length) {
                record.replies.loaded = true;
                record.replies.open = true;
                walk(children, comment._id, true);
                _syncToggle(record);
            }
        });
    };
    walk(Array.isArray(payload?.list) ? payload.list : [], original.commentId, true);
    _syncToggle(root);
    _reachTarget();
    if (_state.pendingTarget?.replyId === original.replyId) {
        // The reply is not in the tree (removed meanwhile): the comment itself.
        _state.pendingTarget = null;
        _highlight(root.parts.node);
    }
};

// ---------------------------------------------------------------------------
// Composers
// ---------------------------------------------------------------------------

const _maxLength = (reply) => {
    const { limits = {} } = _config();
    const base = reply ? (limits.reply_text || 200) : (limits.comment_text || 200);
    return UtilsModule.textLimit(base, reply ? 'reply' : 'comment');
};

const _emojiAvailable = () => typeof window !== 'undefined' && typeof window.EmojiMart !== 'undefined'
    && ConfModule.get('emoji.enabled', true) !== false;

/**
 * Builds a composer and wires it.
 *
 * @param {{ key: string, reply: boolean, replyId?: string|null, mount: HTMLElement, onDone?: () => void,
 *           submit?: (composer: object) => void, submitLabel?: string }} options
 * @returns {object} The composer's state.
 */
const _createComposer = ({ key, reply, replyId = null, mount, onDone = () => {}, submit = (c) => _publish(c), submitLabel = '' }) => {
    const id = `ql-box-field-${key.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
    const parts = View.composer({
        id,
        profile: ProfileModule.getCurrentProfile(),
        assetBaseUrl: _assetBaseUrl(),
        reply,
        maxLength: _maxLength(reply),
        gif: GifPickerModule.isAllowed(),
        emoji: _emojiAvailable(),
        mic: FeatureGates.micButtonEnabled()
    });
    if (submitLabel) parts.publish.querySelector('.ql-box__label').textContent = submitLabel;
    const composer = { key, reply, replyId, parts, gif: null, audio: null, sending: false, onDone };
    _state.composers.set(key, composer);

    const { field } = parts;
    const sync = () => {
        const empty = !field.value.trim() && !composer.gif;
        parts.publish.disabled = empty || composer.sending;
        field.style.height = 'auto';
        field.style.height = `${Math.min(field.scrollHeight, 320)}px`;
    };
    composer.sync = sync;
    const open = () => {
        parts.node.classList.add('ql-box__composer--open');
        sync();
    };
    composer.open = open;
    field.addEventListener('focus', open);
    field.addEventListener('input', sync);
    field.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            submit(composer);
        } else if (event.key === 'Escape' && !field.value.trim()) {
            _cancel(composer);
        }
    });
    parts.cancel.addEventListener('click', () => _cancel(composer));
    parts.publish.addEventListener('click', () => submit(composer));

    new MentionModule(field, ProfileModule.findMention, { debounceTime: 600 });

    if (parts.gifButton) {
        parts.gifButton.addEventListener('click', () => {
            if (GifPickerModule.isOpen()) {
                GifPickerModule.close();
                return;
            }
            GifPickerModule.openFor(field, {
                mount: parts.panels,
                onPick: (gifId, gifUrl) => {
                    composer.gif = `![GIF](giphy|${gifId})`;
                    const image = View.el('img', 'ql-box__gif', { src: gifUrl, alt: 'GIF' });
                    _setAttachment(composer, 'gif', image, View.t('boxRemoveGif'));
                    sync();
                }
            });
        });
    }

    if (parts.micSlot) {
        import('../../modules/features/audio.js').then(({ default: AudioRecorder }) => AudioRecorder.addVoiceButton({
            iconReferenceElement: parts.micSlot,
            onResult: (transcript, audioBase64, audioHash) => _onRecorded(composer, transcript, audioBase64, audioHash)
        })).catch(() => {});
    }

    mount.replaceChildren(parts.node);
    sync();
    return composer;
};

const _setAttachment = (composer, kind, content, removeLabel) => {
    const { attachments } = composer.parts;
    attachments.querySelector(`[data-kind="${kind}"]`)?.remove();
    if (!content) return;
    const { node, remove } = View.attachment(content, removeLabel);
    node.dataset.kind = kind;
    remove.addEventListener('click', () => {
        node.remove();
        if (kind === 'gif') composer.gif = null;
        if (kind === 'audio') composer.audio = null;
        composer.sync();
        composer.parts.field.focus();
    });
    attachments.appendChild(node);
};

/**
 * A recording from the voice button (W32): with a transcript, the text goes in the field and the recording is kept
 * when the site saves voices; without one, the member writes the text, which is sealed with the recording on publish.
 */
const _onRecorded = (composer, transcript, audioBase64, audioHash) => {
    const { field } = composer.parts;
    composer.open();
    if (transcript) {
        field.value = field.value.trim() ? `${field.value.trim()} ${transcript}` : transcript;
        composer.audio = ConfModule.get('audio.save_comment_audio', false) ? { base64: audioBase64, hash: audioHash, seal: false } : null;
    } else {
        composer.audio = audioBase64 ? { base64: audioBase64, hash: null, seal: true } : null;
    }
    const player = composer.audio ? UiModule.audioUI?.(transcript || '', audioBase64, null) : null;
    _setAttachment(composer, 'audio', player || null, View.t('boxRemoveAudio'));
    composer.sync();
    field.focus();
};

const _resetComposer = (composer) => {
    const { field, attachments, error } = composer.parts;
    field.value = '';
    composer.gif = null;
    composer.audio = null;
    composer.sending = false;
    attachments.replaceChildren();
    error.hidden = true;
    error.textContent = '';
    composer.parts.node.classList.remove('ql-box__composer--open');
    composer.sync();
};

const _cancel = (composer) => {
    if (GifPickerModule.isOpen()) GifPickerModule.close();
    _resetComposer(composer);
    if (composer.key === 'main') {
        composer.parts.field.blur();
        return;
    }
    _state.composers.delete(composer.key);
    composer.parts.node.remove();
    composer.onDone();
};

const _publish = async (composer) => {
    if (composer.sending || _offline()) return;
    const { field } = composer.parts;
    const written = sealText(field.value);
    const text = [written, composer.gif].filter(Boolean).join(' ').trim();
    if (!text) return;
    await GuardModule.protect(async () => {
        composer.sending = true;
        composer.sync();
        composer.parts.error.hidden = true;
        let audioHash = composer.audio?.hash || null;
        if (composer.audio?.seal) {
            const { default: AudioRecorder } = await import('../../modules/features/audio.js');
            audioHash = await AudioRecorder.calculateSHA1(sealInput(composer.audio.base64, text));
        }
        const sent = await _send('createComment', {
            entityId: _state.entity,
            comment: text,
            ...(composer.audio && { audioBase64: composer.audio.base64, audioHash }),
            ...(composer.replyId && { replyId: composer.replyId }),
            composer: composer.key
        }, { auth: true, captcha: true });
        if (!sent) {
            composer.sending = false;
            composer.sync();
        }
    }, _entityAnchor());
};

const _composerOf = (payload) => {
    if (payload?.isEdit) return Array.from(_state.composers.values()).find((composer) => composer.editOf && composer.sending) || null;
    if (payload?.composer && _state.composers.has(payload.composer)) return _state.composers.get(payload.composer);
    if (payload?.replyId && _state.composers.has(`reply:${payload.replyId}`)) return _state.composers.get(`reply:${payload.replyId}`);
    return payload?.replyId ? null : _state.composers.get('main') || null;
};

const _onCreated = (payload) => {
    if (payload?.isEdit) return _onEdited(payload);
    const composer = _composerOf(payload);
    if (isHeldAnswer(payload)) {
        if (composer) composer.key === 'main' ? _resetComposer(composer) : _cancel(composer);
        ToastModule.info('<span class="ql-icons-outlined">hourglass_empty</span>', View.t('voiceComment'), View.t('commentHeld'), null, 6000);
        return;
    }
    const comment = payload?.comment;
    if (!comment?._id) return;
    if (composer) composer.key === 'main' ? _resetComposer(composer) : _cancel(composer);
    _state.total += 1;
    UiModule.updateCommentCountUI?.(_state.entity, true);

    if (payload.replyId) {
        const parent = _state.records.get(payload.replyId);
        if (parent) {
            parent.data.repliesCount = (Number(parent.data.repliesCount) || 0) + 1;
            parent.replies.open = true;
            if (parent.replies.loaded) {
                _appendReplies(payload.replyId, [comment]);
            } else {
                _loadReplies(parent);
            }
            _syncToggle(parent);
            const root = _rootOf(parent);
            if (root) root.data.repliesCount = (Number(root.data.repliesCount) || 0) + (root === parent ? 0 : 1);
            const node = _state.records.get(comment._id)?.parts.node;
            if (node) _highlight(node);
        }
    } else {
        _state.roots = mergeComments(_state.roots, [comment], 'prepend');
        _appendRoots([comment], 'prepend');
        const node = _state.records.get(comment._id)?.parts.node;
        if (node) _highlight(node);
    }
    _updateCounts();
};

const _rootOf = (record) => {
    let current = record;
    while (current?.parentId) current = _state.records.get(current.parentId);
    return current;
};

const _onRefused = (payload) => {
    const composer = _composerOf(payload);
    if (payload?.captcha) {
        try { CaptchaModule.reset(); } catch (_) { /* no captcha widget */ }
    }
    const message = payload?.captcha ? View.t('commentCaptchaFailed') : (payload?.message || View.t('commentNotPublished'));
    if (!composer) {
        _toastError(message);
        return;
    }
    composer.sending = false;
    if (payload?.text && !composer.parts.field.value.trim()) composer.parts.field.value = payload.text;
    composer.open();
    composer.parts.error.textContent = message;
    composer.parts.error.hidden = false;
    composer.sync();
};

/**
 * A new comment or reply refused because the site's cloud tenant is read-only (`403 tenant_read_only`): as in the
 * drawer, the page view is marked read-only and the post closed; the box drops its composer, its reply composers and
 * its Reply buttons and shows the closed line, without an error or the text given back for another try.
 */
const _onClosed = (payload) => {
    markTenantReadOnly();
    const entity = payload?.entityId || _state.entity;
    if (entity) {
        UtilsModule.setStatsCache({ entity, config: { ...(UtilsModule.getConfig(entity) || {}), comment_status: 'closed' } });
    }
    // Edits stay open: a read-only tenant keeps them.
    _state.composers.forEach((composer, key) => {
        if (key.startsWith('edit:')) return;
        composer.parts?.node?.remove();
        _state.composers.delete(key);
    });
    _state.ui.items.querySelectorAll('.ql-box__reply').forEach((node) => node.remove());
    _renderCompose();
};

// ---------------------------------------------------------------------------
// Edit, delete, like, translate, share, report, moderation
// ---------------------------------------------------------------------------

const _startEdit = (record) => {
    const key = `edit:${record.data._id}`;
    if (_state.composers.has(key)) return;
    const { text, gif } = splitGif(record.data.text);
    const holder = View.el('div', 'ql-box__edit');
    record.parts.text.hidden = true;
    record.parts.text.after(holder);
    const composer = _createComposer({
        key,
        reply: record.parentId !== null,
        mount: holder,
        submitLabel: View.t('save'),
        // Saving an edit sends the edit request instead of a new comment.
        submit: (self) => _saveEdit(self, record),
        onDone: () => {
            holder.remove();
            record.parts.text.hidden = false;
            record.parts.node.querySelector('.ql-box__menu-button')?.focus();
        }
    });
    composer.editOf = record.data._id;
    composer.keptGif = gif;
    composer.parts.field.value = text;
    composer.open();
    composer.parts.field.focus();
};

const _saveEdit = (composer, record) => {
    if (composer.sending || _offline()) return;
    const text = [sealText(composer.parts.field.value), composer.keptGif].filter(Boolean).join(' ').trim();
    if (!text) return;
    GuardModule.protect(async () => {
        composer.sending = true;
        composer.sync();
        await _send('editComment', { entityId: _state.entity, commentId: record.data._id, editComment: text, composer: composer.key }, { auth: true });
    }, _entityAnchor());
};

const _onEdited = (payload) => {
    const comment = payload?.comment;
    const record = comment?._id ? _state.records.get(comment._id) : null;
    const composer = comment?._id ? _state.composers.get(`edit:${comment._id}`) : null;
    if (composer) _cancel(composer);
    if (!record) return;
    record.data = { ...record.data, ...comment, profile: comment.profile || record.data.profile };
    _redraw(comment._id);
};

const _confirmDelete = (record) => {
    const { node, confirm, cancel } = View.confirmRow(View.t('boxDeleteConfirm'), View.t('delete'));
    const { actions } = record.parts;
    record.parts.text.after(node);
    actions.hidden = true;
    const done = () => {
        node.remove();
        actions.hidden = false;
    };
    cancel.addEventListener('click', () => {
        done();
        record.parts.node.querySelector('.ql-box__menu-button')?.focus();
    });
    confirm.addEventListener('click', () => {
        if (_offline()) return;
        GuardModule.protect(async () => {
            done();
            const id = record.data._id;
            const parent = record.parentId ? _state.records.get(record.parentId) : null;
            record.parts.node.remove();
            _state.records.delete(id);
            _state.roots = _state.roots.filter((root) => root._id !== id);
            if (parent) {
                parent.data.repliesCount = Math.max(0, (Number(parent.data.repliesCount) || 1) - 1);
                _syncToggle(parent);
            }
            _state.total = Math.max(0, _state.total - 1);
            _updateCounts();
            if (!_state.ui.items.querySelector('.ql-box__comment')) _state.ui.items.appendChild(_emptyNote());
            await _send('delComment', { entityId: _state.entity, commentId: id }, { auth: true });
        }, _entityAnchor());
    });
    confirm.focus();
};

const _toggleLike = (record) => {
    if (_offline()) return;
    GuardModule.protect(async () => {
        const liked = record.parts.like?.getAttribute('aria-pressed') !== 'true';
        const count = (Number(record.data.likes) || 0) + (liked ? 1 : -1);
        record.data.likes = Math.max(0, count);
        record.data.authorLiked = liked;
        View.setLike(record.parts.like, record.data.likes, liked);
        await _send('setLikeComment', { entityId: _state.entity, commentId: record.data._id, liked }, { auth: true });
    }, _entityAnchor());
};

const _onLiked = (payload, original) => {
    const record = _state.records.get(original.commentId);
    if (!record || !payload) return;
    if (Number.isFinite(payload.likesCount)) record.data.likes = payload.likesCount;
    if (typeof payload.liked === 'boolean') record.data.authorLiked = payload.liked;
    View.setLike(record.parts.like, record.data.likes, record.data.authorLiked === true);
};

const _translate = (record) => {
    if (record.translated) {
        record.translated = false;
        _requestParse(record.data);
        return;
    }
    GuardModule.protect(async () => {
        record.translated = true;
        record.parts.text.replaceChildren(View.el('p', 'ql-box__plain ql-box__pending', {}, View.t('loading')));
        await _send('translateComment', { entityId: _state.entity, commentId: record.data._id }, { auth: true });
    }, _entityAnchor());
};

const _onTranslated = (payload, original) => {
    const record = _state.records.get(original.commentId);
    if (!record || !record.translated) return;
    record.parts.text.replaceChildren(View.el('p', 'ql-box__plain', {}, String(payload?.translation ?? '')));
};

const _share = (record) => {
    const modules = window.QueloraApp?.Modules || {};
    const base = modules.PostsModule?.resolveShareBaseUrl
        ? modules.PostsModule.resolveShareBaseUrl(_state.entity)
        : window.location.href.split('#')[0];
    const id = record.data._id;
    const root = record.data.root && record.data.root !== id ? record.data.root : null;
    modules.CommentsModule?.handleShare?.(_state.entity, root || id, root ? id : '', base);
};

const _quote = (record) => {
    const main = _state.composers.get('main');
    if (!main) return;
    const name = record.data.profile?.name || View.t('user');
    const { text } = splitGif(record.data.text);
    const quoted = text.split('\n').map((line) => `> ${line}`).join('\n');
    const { field } = main.parts;
    field.value = `${quoted} - @${name}\n\n${field.value}`;
    main.open();
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
    main.sync();
};

const _openLikes = (record) => {
    GuardModule.protect(async () => {
        if (!UiModule.likesDrawerUI) return;
        UiModule.likesDrawerUI.open();
        UiModule.addLoadingMessageUI(UiModule.getLikesListUI(), { type: 'profile', position: 'after', empty: true, count: 10 });
        await _send('getCommentLikes', { entityId: _state.entity, commentId: record.data._id }, { auth: true });
    }, _entityAnchor());
};

const _removeAuthor = (author) => {
    if (!author || !_state.ui) return;
    _state.ui.items.querySelectorAll(`.ql-box__comment[data-author-id="${_escape(author)}"]`).forEach((node) => node.remove());
};

const _report = (record) => {
    GuardModule.protect(() => {
        UiModule.showReportModalUI({
            onConfirm: ({ reason, observation, blockUser }) => {
                if (_offline()) return;
                _send('reportComment', {
                    entityId: _state.entity, commentId: record.data._id, type: reason, observation, blockUser, source: 'community'
                }, { auth: true });
                if (blockUser && record.data.author) {
                    ProfileModule.addHiddenAuthor(record.data.author);
                    _removeAuthor(record.data.author);
                }
            }
        });
    }, _entityAnchor());
};

const _moderate = (record, control) => {
    if (!_state.moderator || _offline()) return;
    const commentId = record.data._id;
    if (control.action === 'clearLinks') {
        _send('moderateAuthor', { entityId: _state.entity, commentId, action: control.action, clearLinks: true, errorAction: 'moderationFailed' }, { auth: true });
        return;
    }
    if (control.target === 'author') {
        const author = record.data.author;
        const previous = record.data.moderation?.authorBanned === true;
        _markAuthor(author, control.action === 'ban');
        _send('moderateAuthor', { entityId: _state.entity, commentId, action: control.action, author, previous, errorAction: 'moderationFailed' }, { auth: true });
        return;
    }
    const previous = moderationState(record.data) || 'visible';
    _setModState(commentId, stateAfter(previous, control.action));
    _send('moderateComment', { entityId: _state.entity, commentId, action: control.action, previous, errorAction: 'moderationFailed' }, { auth: true });
};

const _setModState = (commentId, state) => {
    const record = _state.records.get(commentId);
    if (!record) return;
    record.data = { ...record.data, visible: state === 'visible', moderation: { ...(record.data.moderation || {}), state } };
    _redraw(commentId);
};

const _markAuthor = (author, banned) => {
    _state.records.forEach((record) => {
        if (record.data.author === author && record.data.moderation) {
            record.data.moderation = { ...record.data.moderation, authorBanned: banned };
            record.parts.node.dataset.authorBanned = banned ? 'true' : 'false';
        }
    });
};

const _onModerated = (payload, original) => {
    if (!moderationSucceeded(payload)) return _onModerationFailed(payload, original);
    if (original?.clearLinks === true) {
        ToastModule.show('<span class="ql-icons-outlined">link_off</span>', null, View.t('modLinksCleared'), null, 3000, 'success');
        return;
    }
    if (original?.author !== undefined) {
        _markAuthor(original.author, payload.banned === true);
        return;
    }
    const state = payload.comment?.state;
    const record = _state.records.get(original?.commentId);
    if (typeof state === 'string' && record && moderationState(record.data) !== state) _setModState(original.commentId, state);
    if (original?.previous !== 'visible' && state === 'visible') UiModule.updateCommentCountUI?.(_state.entity, true);
    if (original?.previous === 'visible' && state !== 'visible') UiModule.updateCommentCountUI?.(_state.entity, false);
};

const _onModerationFailed = (payload, original) => {
    if (original) {
        if (original.author !== undefined) _markAuthor(original.author, original.previous === true);
        else if (typeof original.previous === 'string') _setModState(original.commentId, original.previous);
    }
    _toastError(failureText(payload, View.t));
};

// ---------------------------------------------------------------------------
// The comment menu
// ---------------------------------------------------------------------------

const _menuEntries = (record) => {
    const comment = record.data;
    const node = record.parts.node;
    const modState = node.dataset.modState || null;
    const inPlace = modState === 'hidden' || modState === 'pending';
    const { own, canEdit, canDelete } = _ownership(comment, false, inPlace);
    const { interaction = {}, language = {} } = _config();
    const entries = [];
    if (canEdit) entries.push({ id: 'edit', label: View.t('edit') });
    if (canDelete) entries.push({ id: 'delete', label: View.t('delete'), danger: true });
    const reader = readerLanguage(_isLogin() ? ProfileModule.getCurrentProfile() : null, navigator.language);
    if (!inPlace && (record.translated || offersTranslation(language.auto_translate, comment.language, reader))) {
        entries.push({ id: 'translate', label: View.t(record.translated ? 'original' : 'translate') });
    }
    if (!inPlace && interaction.allow_quotes && comment.visible !== false && _state.composers.has('main')) {
        entries.push({ id: 'quote', label: View.t('quote') });
    }
    if (!inPlace && (Number(comment.likes) || 0) > 0) entries.push({ id: 'likes', label: View.t('boxLikes') });
    if (!own && !inPlace) entries.push({ id: 'report', label: View.t('report') });
    moderatorControls({
        state: modState || moderationState(comment),
        authorBanned: comment.moderation?.authorBanned === true,
        ownComment: own,
        socialLinks: FeatureGates.socialLinksEnabled()
    }, _state.moderator).forEach((control) => {
        entries.push({ id: `mod:${control.action}`, label: View.t(control.label), danger: control.confirm, control });
    });
    return entries;
};

const _closeMenu = ({ focus = false } = {}) => {
    const open = _state.openMenu;
    if (!open) return;
    _state.openMenu = null;
    open.node.remove();
    open.button.setAttribute('aria-expanded', 'false');
    if (focus) open.button.focus();
};

const _openMenu = (record, menuButton) => {
    if (_state.openMenu?.button === menuButton) {
        _closeMenu({ focus: true });
        return;
    }
    _closeMenu();
    const entries = _menuEntries(record);
    if (!entries.length) return;
    const menuId = `ql-box-menu-${record.data._id}`;
    const node = View.menu(entries, menuId);
    const armed = new Set();
    node.addEventListener('click', (event) => {
        const item = event.target.closest('.ql-box__menu-item');
        if (!item) return;
        const entry = entries.find((candidate) => candidate.id === item.dataset.menuAction);
        if (!entry) return;
        if (entry.control) {
            const step = confirmStep(entry.control.confirm, armed.has(entry.id));
            if (!step.send) {
                armed.add(entry.id);
                item.textContent = View.t('modConfirm');
                item.dataset.armed = 'true';
                return;
            }
            _closeMenu({ focus: true });
            _moderate(record, entry.control);
            return;
        }
        _closeMenu({ focus: entry.id !== 'edit' && entry.id !== 'delete' && entry.id !== 'quote' });
        ({
            edit: () => _startEdit(record),
            delete: () => _confirmDelete(record),
            translate: () => _translate(record),
            quote: () => _quote(record),
            likes: () => _openLikes(record),
            report: () => _report(record)
        })[entry.id]?.();
    });
    node.addEventListener('keydown', (event) => {
        const items = Array.from(node.querySelectorAll('.ql-box__menu-item'));
        const index = items.indexOf(document.activeElement);
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const next = event.key === 'ArrowDown' ? (index + 1) % items.length : (index - 1 + items.length) % items.length;
            items[next]?.focus();
        } else if (event.key === 'Home' || event.key === 'End') {
            event.preventDefault();
            items[event.key === 'Home' ? 0 : items.length - 1]?.focus();
        } else if (event.key === 'Escape') {
            event.preventDefault();
            _closeMenu({ focus: true });
        } else if (event.key === 'Tab') {
            _closeMenu();
        }
    });
    menuButton.setAttribute('aria-expanded', 'true');
    menuButton.setAttribute('aria-controls', menuId);
    menuButton.after(node);
    _state.openMenu = { node, button: menuButton, record };
    node.querySelector('.ql-box__menu-item')?.focus();
};

// ---------------------------------------------------------------------------
// The composer's place and the guest prompt
// ---------------------------------------------------------------------------

const _renderCompose = () => {
    const { compose } = _state.ui;
    _state.composers.forEach((composer, key) => { if (key === 'main') _state.composers.delete(key); });
    const config = _config();
    if (isTenantSuspended()) {
        compose.replaceChildren();
        return;
    }
    if (commentsClosed(config)) {
        compose.replaceChildren(View.el('p', 'ql-box__closed', {}, View.t('comments_disabled')));
        return;
    }
    if (_isLogin()) {
        if (_state.live) {
            compose.replaceChildren(_state.live.composer());
            return;
        }
        _createComposer({ key: 'main', reply: false, mount: compose });
        return;
    }
    const registration = registrationOf(_state.read);
    const { node, login, register } = View.guestPrompt({ register: registration !== null });
    login.addEventListener('click', () => GuardModule.protect(() => {}, _entityAnchor()));
    register?.addEventListener('click', async () => {
        if (typeof registration === 'string') {
            window.location.href = withRedirect(registration, _returnUrl());
            return;
        }
        try {
            const { default: RegistrationModule } = await import('../../modules/registration/registration.js');
            RegistrationModule.initRegistrationFlow();
        } catch (error) {
            handleLog(error, 'InlineBox.register', 'error', LOG_ICON);
        }
    });
    compose.replaceChildren(node);
};

const _openReplyComposer = (record) => {
    const key = `reply:${record.data._id}`;
    const existing = _state.composers.get(key);
    if (existing) {
        existing.parts.field.focus();
        return;
    }
    GuardModule.protect(() => {
        const composer = _createComposer({
            key,
            reply: true,
            replyId: record.data._id,
            mount: record.parts.slot,
            onDone: () => record.parts.node.querySelector('.ql-box__reply')?.focus()
        });
        composer.open();
        composer.parts.field.focus();
    }, _entityAnchor());
};

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

const _onClick = (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (_state.openMenu && !_state.openMenu.node.contains(target) && !_state.openMenu.button.contains(target)) _closeMenu();

    const sort = target.closest('.ql-box__sort-option');
    if (sort) {
        const value = sort.getAttribute('data-sort');
        if (isSort(value) && value !== _state.sort) {
            _state.sort = value;
            _state.ui.sorts.forEach((node) => node.setAttribute('aria-pressed', node === sort ? 'true' : 'false'));
            _state.pendingTarget = null;
            _reload();
        }
        return;
    }
    if (target.closest('.ql-box__retry')) return _reload();
    if (target.closest('.ql-box__show-all')) {
        _state.pendingTarget = null;
        return _reload();
    }

    const commentNode = target.closest('.ql-box__comment');
    const record = commentNode ? _state.records.get(commentNode.getAttribute('data-comment-id')) : null;
    if (!record) return;
    // The innermost comment only: a click in a reply is that reply's.
    if (target.closest('.ql-box__comment') !== record.parts.node) return;

    const author = target.closest('.ql-box__avatar-button, .ql-box__author');
    if (author) {
        const uid = author.getAttribute('data-author-id');
        if (uid) GuardModule.protect(() => ProfileModule.getProfile(uid), _entityAnchor());
        return;
    }
    const menuButton = target.closest('.ql-box__menu-button');
    if (menuButton) return _openMenu(record, menuButton);
    if (target.closest('.ql-box__like')) return _toggleLike(record);
    if (target.closest('.ql-box__reply')) return _openReplyComposer(record);
    if (target.closest('.ql-box__share')) return _share(record);
    if (target.closest('.ql-box__more-replies')) return _loadReplies(record, { more: true });
    if (target.closest('.ql-box__toggle')) return _toggleReplies(record);
};

const _onDocumentClick = (event) => {
    const open = _state.openMenu;
    if (open && !open.node.contains(event.target) && !open.button.contains(event.target)) _closeMenu();
};

const _bindSessionListeners = () => {
    if (_state.listenersBound) return;
    _state.listenersBound = true;
    const refresh = () => {
        if (!_state.ui) return;
        if (_state.live) {
            // The live thread stays: the core tells the live client to subscribe again with the new credentials.
            _renderCompose();
            return;
        }
        _renderCompose();
        // Likes and the moderator's view depend on who reads: the list is asked again.
        if (_state.rendered) _reload();
    };
    eventBus.on('SESSION_ESTABLISHED', refresh);
    eventBus.on('SESSION_CLEARED', refresh);
    eventBus.on('USER_PROFILE_UPDATED', (profile) => {
        if (!_state.ui || !profile?.author || profile.author !== _sessionAuthor()) return;
        const main = _state.composers.get('main');
        if (main && !main.parts.field.value.trim()) _renderCompose();
    });
    eventBus.on('USER_BLOCKED', ({ memberId } = {}) => _removeAuthor(String(memberId || '')));
    // The post's state can arrive after the box drew its ordinary list (a page opened with the box in view).
    eventBus.on('POST_LIVE', ({ entityId } = {}) => {
        if (!_state.ui || _state.live || entityId !== _state.entity) return;
        _liveNow().then((on) => { if (on) _enterLive(); });
    });
    document.addEventListener('click', _onDocumentClick);
};

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

const InlineBox = {
    /**
     * Builds the box inside `#ql-inline-root`. Nothing is loaded yet.
     *
     * @param {Object} options
     * @param {HTMLElement} options.root      - `#ql-inline-root`.
     * @param {string}      options.entity    - The post's entity id.
     * @param {string}      options.titleId   - The heading's id (the root is labelled by it).
     * @param {() => void}  [options.onFirstRender] - The first page is on screen.
     * @param {(keyPath: string, defaultValue?: unknown) => unknown} [options.read] - Configuration reader.
     */
    mount({ root, entity, titleId, onFirstRender = () => {}, read }) {
        if (read) _state.read = read;
        _state.root = root;
        _state.entity = entity;
        _state.onFirstRender = onFirstRender;
        _state.ui = View.frame({ entity, maxHeight: maxHeightOf(_state.read(MAX_HEIGHT_KEY, undefined)), titleId, sort: _state.sort });
        _state.ui.box.addEventListener('click', _onClick);
        root.replaceChildren(_state.ui.box);
        _renderCompose();
        _bindSessionListeners();
    },

    /** Whether the box is built. */
    isMounted: () => Boolean(_state.ui),

    /** Whether its first page was asked for. */
    isLoaded: () => _state.rendered || _state.loading,

    /** Asks for the first page (once): the live view's history when the post is live. */
    load() {
        if (!_state.ui || _state.rendered || _state.loading || _state.checkingLive) return;
        _state.checkingLive = true;
        _liveNow().then((live) => {
            _state.checkingLive = false;
            if (!_state.ui || _state.rendered || _state.loading) return;
            if (live) _enterLive();
            else _reload();
        });
    },

    /**
     * The host found the post live (its comment button, a link): the box turns into its live view, once.
     *
     * @param {boolean} live
     */
    setLive(live) {
        if (!live || !_state.ui || _state.live) return;
        _liveNow().then((on) => { if (on) _enterLive(); });
    },

    /**
     * The reader asked for the comments (the comment button, a link): the heading takes the focus, or a linked
     * comment is reached inside the box.
     *
     * @param {{ commentId?: string|null, replyId?: string|null }} [target]
     */
    reveal({ commentId = null, replyId = null } = {}) {
        if (!_state.ui) return;
        if (commentId) {
            _state.pendingTarget = { commentId, replyId: replyId || null };
            if (!_state.rendered && !_state.loading) _reload();
            else _reachTarget();
            return;
        }
        focusFromCode(_state.ui.title);
        this.load();
    },

    /** The heading, for the host's focus. */
    title: () => _state.ui?.title || null,

    /** Takes the box down (the page went below the desktop width). */
    unmount() {
        if (_state.live) {
            const live = _state.live;
            _state.live = null;
            live.stop();
        }
        _closeMenu();
        if (GifPickerModule.isOpen()) GifPickerModule.close();
        _state.observer?.disconnect();
        _state.observer = null;
        _state.ui?.box.remove();
        _state.ui = null;
        _state.records.clear();
        _state.composers.clear();
        _state.roots = [];
        _state.rendered = false;
        _state.loading = false;
        _state.generation += 1;
        _state.pendingTarget = null;
    },

    /**
     * A worker answer: handled here when it is the box's own.
     *
     * @param {string} action
     * @param {unknown} payload
     * @param {unknown} originalPayload
     * @returns {boolean} Whether the box handled it (the app's own handler is then skipped).
     */
    handleAnswer(action, payload, originalPayload) {
        if (!isBoxAnswer(payload, originalPayload)) return false;
        if (!_state.ui) return true;
        const original = originalPayload || {};
        try {
            switch (action) {
                case 'commentThread': _onPage(payload, original); return true;
                case 'repliesThread': _onReplies(payload, original); return true;
                case 'commentNested': _onNested(payload, original); return true;
                case 'commentCreated': _onCreated(payload); return true;
                case 'commentBlocked': _onRefused(payload); return true;
                case 'commentsClosed': _onClosed(payload); return true;
                case 'likeCommentUpdated': _onLiked(payload, original); return true;
                case 'translatedComment': _onTranslated(payload, original); return true;
                case 'delComment': UiModule.updateCommentCountUI?.(_state.entity, false); return true;
                case 'commentModerated':
                case 'authorModerated': _onModerated(payload, original); return true;
                case 'moderationFailed': _onModerationFailed(payload, original); return true;
                case 'error': return this.handleError(payload, original);
                default: return false;
            }
        } catch (error) {
            handleLog(error, `InlineBox.handleAnswer.${action}`, 'error', LOG_ICON);
            return true;
        }
    },

    /** An error answer of one of the box's requests. */
    handleError(payload, original) {
        const failed = payload?.action;
        if (failed === 'getComments') {
            if (original.generation !== _state.generation) return true;
            _state.loading = false;
            _state.ui.list.setAttribute('aria-busy', 'false');
            _setStatus('error');
            return true;
        }
        if (failed === 'getReplies' || failed === 'getNested') {
            const record = _state.records.get(original.commentId);
            if (record) {
                record.replies.loading = false;
                record.parts.replies.querySelector(':scope > .ql-box__replies-status')?.remove();
            }
            _toastError(View.t('boxLoadFailed'));
            return true;
        }
        _toastError(typeof payload?.message === 'string' ? payload.message : '');
        return true;
    },

    /**
     * Parsed HTML of a comment of the box.
     *
     * @param {string} parseId
     * @param {string} html
     * @returns {boolean} Whether the id was the box's.
     */
    onParsed(parseId, html) {
        if (!isBoxParseId(parseId)) return false;
        const record = _state.records.get(commentIdOfParse(parseId));
        if (!record || record.translated) return true;
        const { text } = record.parts;
        text.innerHTML = sanitizeParserHtml(html);
        decorateEmbeds(text, I18n.getTranslation);
        decorateCallouts(text, I18n.getTranslation);
        return true;
    }
};

export default InlineBox;
