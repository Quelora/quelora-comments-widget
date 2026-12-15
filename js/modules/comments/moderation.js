/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/modules/comments/moderation.js */
/**
 * @module Comments/Moderation
 * @description Moderation from the thread: the rules of the moderator's controls, kept free of the DOM so they can be
 * tested on their own.
 *
 * The server decides everything (it checks every action again); these rules only decide what to draw:
 *
 * - The site offers it when its `/config` carries `moderation.frontend: true` (absent = off, so a backend that does
 *   not know the key, the cloud today, keeps the widget unchanged).
 * - The viewer moderates when the last thread, replies or nested answer carried `moderator: true`; the flag is kept
 *   in memory only and dropped by any answer without it.
 * - A comment the viewer may act on carries `moderation: {state, authorBanned}`, `state` being `visible`, `hidden`
 *   (by a moderator) or `pending` (waiting for approval). A comment without it (a placeholder its author deleted) has
 *   no moderator control.
 *
 * Routes: `POST /comments/{entity}/comment/{comment}/moderation` with `{action: hide|show|approve}` and
 * `.../moderation/author` with `{action: ban|unban|clearLinks}`; `clearLinks` (clear the author's social accounts)
 * only while the site also offers social accounts (`profile.socialLinks`).
 */

/** @typedef {'visible'|'hidden'|'pending'} ModerationState */
/** @typedef {'approve'|'hide'|'show'} CommentAction */
/** @typedef {'ban'|'unban'|'clearLinks'} AuthorAction */
/** @typedef {{action: CommentAction|AuthorAction, target: 'comment'|'author', label: string, confirm: boolean}} ModeratorControl */

/** The states a moderator reads. */
export const STATES = Object.freeze(['visible', 'hidden', 'pending']);

/** Actions that ask for a second click before they are sent. */
const DESTRUCTIVE = new Set(['hide', 'ban', 'clearLinks']);

/** The translation key of each action's button. */
const LABELS = Object.freeze({
    approve: 'modApprove',
    hide: 'modHide',
    show: 'modShow',
    ban: 'modBan',
    unban: 'modUnban',
    clearLinks: 'modClearLinks',
});

/** The icon of each action's button (Material Symbols names). */
export const ICONS = Object.freeze({
    approve: 'check_circle',
    hide: 'visibility_off',
    show: 'visibility',
    ban: 'block',
    unban: 'lock_open',
    clearLinks: 'link_off',
});

/**
 * Whether the viewer of an answer (thread, replies or nested) moderates: the site offers it and the server marked
 * the viewer.
 *
 * @param {unknown} body The answer.
 * @param {boolean} offered FeatureGates.threadModerationEnabled().
 * @returns {boolean}
 */
export const viewerModerates = (body, offered) =>
    offered === true && body !== null && typeof body === 'object' && body.moderator === true;

/**
 * A comment's moderation state, or null when the comment has none (a guest's view, or a placeholder).
 *
 * @param {unknown} comment
 * @returns {ModerationState|null}
 */
export const moderationState = (comment) => {
    const state = comment && typeof comment === 'object' ? comment.moderation?.state : undefined;
    return STATES.includes(state) ? state : null;
};

/**
 * Whether a comment the server sent as not visible is drawn in place, with its author and text, rather than as the
 * removed placeholder: only for a moderator, and only for a hidden or pending one.
 *
 * @param {unknown} comment
 * @param {boolean} moderator Whether the viewer moderates.
 * @returns {boolean}
 */
export const drawnInPlace = (comment, moderator) => {
    const state = moderationState(comment);
    return moderator === true && (state === 'hidden' || state === 'pending');
};

/**
 * The translation key of a comment's badge: "Pending approval" or "Hidden", or null for a visible comment.
 *
 * @param {ModerationState|null} state
 * @returns {string|null}
 */
export const badgeKey = (state) => {
    if (state === 'pending') return 'modPending';
    if (state === 'hidden') return 'modHidden';
    return null;
};

/**
 * The moderator's controls of a comment, in the order they are drawn.
 *
 * @param {{state: ModerationState|null, authorBanned?: boolean, ownComment?: boolean, socialLinks?: boolean}} comment
 *        The comment's state, its author's ban, whether the viewer wrote it (a moderator never bans themselves), and
 *        whether the site offers social accounts (FeatureGates.socialLinksEnabled(): adds "Clear profile links").
 * @param {boolean} moderator Whether the viewer moderates.
 * @returns {ModeratorControl[]}
 */
export const moderatorControls = ({ state, authorBanned = false, ownComment = false, socialLinks = false }, moderator) => {
    if (moderator !== true || !STATES.includes(state)) return [];
    /** @type {Array<CommentAction|AuthorAction>} */
    const commentActions = {
        pending: ['approve', 'hide'],
        visible: ['hide'],
        hidden: ['show'],
    }[state];
    const actions = [...commentActions];
    if (!ownComment) actions.push(authorBanned ? 'unban' : 'ban');
    if (!ownComment && socialLinks === true) actions.push('clearLinks');
    return actions.map((action) => ({
        action,
        target: action === 'ban' || action === 'unban' || action === 'clearLinks' ? 'author' : 'comment',
        label: LABELS[action],
        confirm: DESTRUCTIVE.has(action),
    }));
};

/**
 * The state a comment action leads to, for the optimistic update.
 *
 * @param {ModerationState} state
 * @param {CommentAction} action
 * @returns {ModerationState}
 */
export const stateAfter = (state, action) => {
    if (action === 'hide') return 'hidden';
    if (action === 'show' || action === 'approve') return 'visible';
    return state;
};

/**
 * The two-step confirmation of a destructive button: the first click arms it, the second sends.
 *
 * @param {boolean} needsConfirm The control's `confirm`.
 * @param {boolean} armed Whether the button was clicked once already.
 * @returns {{send: boolean, armed: boolean}}
 */
export const confirmStep = (needsConfirm, armed) => {
    if (!needsConfirm || armed) return { send: true, armed: false };
    return { send: false, armed: true };
};

/**
 * The request of a control: the path below the API URL and the body.
 *
 * @param {string} entityId
 * @param {string} commentId
 * @param {ModeratorControl} control
 * @returns {{path: string, body: {action: string}}}
 */
export const moderationRequest = (entityId, commentId, control) => ({
    path: `/comments/${encodeURIComponent(entityId)}/comment/${encodeURIComponent(commentId)}/moderation`
        + (control.target === 'author' ? '/author' : ''),
    body: { action: control.action },
});

/**
 * Whether an answer of a moderation request is a success: the worker sends `null` for a request that never reached
 * the server, and the routes answer `{success: true, ...}`.
 *
 * @param {unknown} payload
 * @returns {boolean}
 */
export const moderationSucceeded = (payload) =>
    payload !== null && typeof payload === 'object' && payload.success === true;

/**
 * The text of a failure toast: the widget's own sentence, and the server's message when it sent one (shown as text,
 * never as HTML).
 *
 * @param {unknown} payload The error answer.
 * @param {(key: string) => string} translate
 * @returns {string}
 */
export const failureText = (payload, translate) => {
    const base = translate('modFailed');
    const message = payload && typeof payload === 'object' && typeof payload.message === 'string'
        ? payload.message.trim()
        : '';
    return message ? `${base} ${message}` : base;
};

const Moderation = {
    STATES,
    ICONS,
    viewerModerates,
    moderationState,
    drawnInPlace,
    badgeKey,
    moderatorControls,
    stateAfter,
    confirmStep,
    moderationRequest,
    moderationSucceeded,
    failureText,
};

export default Moderation;
