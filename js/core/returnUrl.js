/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/**
 * @file returnUrl.js
 * @description The address an external login (the site's own, e.g. WordPress, when it manages the session) sends the
 * reader back to: the page with a `#QUELORA-*` anchor that reopens what the reader had open, down to the comment
 * they were looking at. Shared by the guard (an action that needs a session) and the session's login button.
 */

import Anchor from '../ui/anchor.js';

/** Containers of a comment's replies, in the side drawer and in the box in the page. */
const REPLIES_SELECTOR = '.ql-thread__replies, .ql-box__replies';

/**
 * The comment of a thread the reader is looking at: the first one in the viewport, otherwise the last one loaded
 * (the thread is open but scrolled past its comments), otherwise none.
 *
 * @param {Element} root - The thread's container.
 * @returns {Element|null} The element carrying `data-comment-id`.
 */
function _commentInView( root ) {
    const comments = Array.from( root.querySelectorAll( '[data-comment-id]' ) )
        .filter( ( el ) => el.getAttribute( 'data-comment-id' ) );
    if ( comments.length === 0 ) return null;
    const height = window.innerHeight || document.documentElement.clientHeight || 0;
    const inView = comments.find( ( el ) => {
        const rect = el.getBoundingClientRect();
        return rect.bottom > 0 && rect.top < height && ( rect.width > 0 || rect.height > 0 );
    } );
    return inView || comments[ comments.length - 1 ];
}

/**
 * The open container of an entity's thread (drawer or box in the page), if any.
 *
 * @param {string} entityId
 * @returns {Element|null}
 */
function _shownThread( entityId ) {
    return Array.from( document.querySelectorAll( '[data-threads-entity]' ) )
        .find( ( el ) => el.getAttribute( 'data-threads-entity' ) === entityId && el.getClientRects().length > 0 ) || null;
}

/**
 * The anchor of an open thread: the comment the reader is looking at (`#QUELORA-Q-{entity}-{comment}`, or
 * `-{comment}-{reply}` for a reply), or the thread itself (`#QUELORA-E-{entity}`) when it shows no comment yet.
 *
 * @param {Element} root     - The thread's container.
 * @param {string}  entityId - The thread's entity.
 * @returns {string} The anchor, with its leading `#`.
 */
function _threadAnchor( root, entityId ) {
    const el = _commentInView( root );
    const id = el?.getAttribute( 'data-comment-id' );
    if ( !id ) return Anchor.generateLink( { type: 'entity', ids: { entity: entityId } } );
    const replies = el.parentElement?.closest( REPLIES_SELECTOR );
    const parentId = replies
        ? ( replies.getAttribute( 'data-reply-id' ) || replies.closest( '[data-comment-id]' )?.getAttribute( 'data-comment-id' ) )
        : null;
    if ( replies && parentId && parentId !== id ) {
        return Anchor.generateLink( { type: 'reply', ids: { entity: entityId, commentId: parentId, replyId: id } } );
    }
    return Anchor.generateLink( { type: 'comment', ids: { entity: entityId, commentId: id } } );
}

/** The anchor a drawer had when another drawer covered it, and the order it was covered in. */
const COVERED_ANCHOR = 'data-ql-return-anchor';
const COVERED_ORDER = 'data-ql-covered-order';
let coveredCount = 0;

/**
 * The anchor of what a drawer shows: its thread, down to the comment in view, or the member profile it shows.
 *
 * @param {Element} drawerEl
 * @returns {string|null} The anchor, with its leading `#`, or null when the drawer shows neither.
 */
function _drawerAnchor( drawerEl ) {
    // Comments drawer: the threads container carries data-threads-entity.
    const threadsEl = drawerEl.querySelector( '[data-threads-entity]' );
    const entityId = threadsEl?.getAttribute( 'data-threads-entity' );
    if ( entityId ) return _threadAnchor( threadsEl, entityId );

    // Profile / member-profile drawer: the rendered profile card carries data-member-id.
    const memberId = drawerEl.querySelector( '[data-member-id]' )?.getAttribute( 'data-member-id' );
    if ( memberId ) return Anchor.generateLink( { type: 'follower', ids: { follow: memberId } } );
    return null;
}

/**
 * Notes what a drawer shows as another drawer covers it (the settings drawer, with the login button, opened over the
 * comments): measured now, while the drawer is still on screen, so the login returns to the comment the reader was
 * looking at. Called by the drawer itself (`Drawer.hide`, stacked or switched).
 *
 * @param {Element} drawerEl
 * @returns {void}
 */
export function rememberCoveredDrawer( drawerEl ) {
    const anchor = drawerEl?.querySelector ? _drawerAnchor( drawerEl ) : null;
    if ( !anchor ) {
        forgetCoveredDrawer( drawerEl );
        return;
    }
    drawerEl.setAttribute( COVERED_ANCHOR, anchor );
    drawerEl.setAttribute( COVERED_ORDER, String( ++coveredCount ) );
}

/**
 * Forgets what a drawer showed when it was covered: it is shown again, or closed.
 *
 * @param {Element} drawerEl
 * @returns {void}
 */
export function forgetCoveredDrawer( drawerEl ) {
    drawerEl?.removeAttribute?.( COVERED_ANCHOR );
    drawerEl?.removeAttribute?.( COVERED_ORDER );
}

/**
 * The anchor of the drawer the open drawer covers last (the one the reader came from), if any.
 *
 * @returns {string|null}
 */
function _coveredAnchor() {
    const covered = Array.from( document.querySelectorAll( `[${ COVERED_ANCHOR }]` ) )
        .sort( ( a, b ) => Number( b.getAttribute( COVERED_ORDER ) ) - Number( a.getAttribute( COVERED_ORDER ) ) );
    return covered[ 0 ]?.getAttribute( COVERED_ANCHOR ) || null;
}

/**
 * Resolves the most contextually precise redirect URL for the current widget state.
 *
 * Evaluates a priority chain so the external login provider can return the
 * user to the exact point of interaction rather than to a generic page URL:
 *
 * 1. **Explicit anchor context** — the caller supplied an `anchor` descriptor
 *    via the `context` argument to {@link GuardModule.protect}. This is the
 *    highest-fidelity signal and always wins when present.
 * 2. **Active comments drawer** — queries the open drawer for an element
 *    carrying `data-threads-entity`. When found, the anchor names the comment
 *    the reader was looking at (see {@link _threadAnchor}), so the widget
 *    reopens the thread at that comment.
 * 3. **Active profile drawer** — queries the open drawer for an element
 *    carrying `data-member-id`. When found, generates a
 *    `#QUELORA-U-{memberId}` anchor so the widget reopens that profile.
 *    Without an open drawer, the thread shown in the page (`#ql-inline-root`,
 *    `thread.inlineDesktop`) gives the `#QUELORA-E-{entityId}` anchor, so the
 *    page scrolls back to it. An open drawer that shows neither (the settings
 *    drawer, with the login button) gives the anchor of the drawer it covers,
 *    noted when it covered it ({@link rememberCoveredDrawer}).
 * 4. **Existing QUELORA hash** — when the page URL already carries a
 *    `#QUELORA-*` anchor from a previous navigation, it is preserved as-is.
 * 5. **Raw fallback** — `window.location.href` (original behaviour).
 *
 * @param {RedirectContext|null} context - Optional context supplied by the caller.
 * @returns {string} The fully-qualified URL to use as `redirect_to`.
 */
export function resolveReturnUrl( context = null ) {
    const baseUrl = window.location.href.split( '#' )[ 0 ];

    // ── Priority 1: explicit anchor from the caller ────────────────────────
    if ( context?.anchor ) {
        // A whole thread that is open in the page or the drawer: reach the comment in view in it.
        const entity = context.anchor.type === 'entity' ? context.anchor.ids?.entity : null;
        const shown = entity ? _shownThread( entity ) : null;
        if ( shown ) {
            return baseUrl + _threadAnchor( shown, entity );
        }
        const hash = Anchor.generateLink( context.anchor );
        if ( hash && hash !== '#' ) {
            return baseUrl + hash;
        }
    }

    // ── Priority 2 & 3: inspect the currently open drawer ─────────────────
    const activeDrawerEl = document.querySelector( '.drawer.active' );
    if ( activeDrawerEl ) {
        const anchor = _drawerAnchor( activeDrawerEl );
        if ( anchor ) {
            return baseUrl + anchor;
        }
        // A drawer opened over the comments or a profile (the settings drawer, which holds the login button): what
        // the reader came from, as it was when this drawer covered it.
        const covered = _coveredAnchor();
        if ( covered ) {
            return baseUrl + covered;
        }
    }

    // ── Thread in the page: its entity, so the return scrolls back to it ──
    const inlineThreads = document.querySelector( '#ql-inline-root:not([hidden]) [data-threads-entity]' );
    if ( !activeDrawerEl && inlineThreads ) {
        const entityId = inlineThreads.getAttribute( 'data-threads-entity' );
        if ( entityId ) {
            return baseUrl + _threadAnchor( inlineThreads, entityId );
        }
    }

    // ── Priority 4: preserve an existing QUELORA anchor ───────────────────
    const currentHash = window.location.hash;
    if ( currentHash.startsWith( '#QUELORA-' ) ) {
        return baseUrl + currentHash;
    }

    // ── Priority 5: raw fallback ───────────────────────────────────────────
    return window.location.href;
}
