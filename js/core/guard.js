/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/core/guard.js */
/**
 * @module Core/Guard
 * @description Route and Action Guard.
 * Protectors for authenticated actions and network availability.
 *
 * ## External session mode (`login.queloraSession = false`)
 *
 * When the Quelora SDK is configured to delegate authentication to an external
 * provider (e.g. WordPress SSO), `protect()` bypasses the internal login modal
 * and instead redirects the browser to `login.loginUrl` with a `redirect_to`
 * query parameter pointing to the current page — including the URL hash anchor —
 * so the user is returned to the exact same location after authenticating.
 *
 * The `redirect_to` value is built from `window.location.href` at call-time
 * (not from a static config value) because the hash anchor that identifies the
 * specific comment or entity is only known in the browser at the moment of the
 * interaction.
 *
 * @version 4.1.0
 */
import handleLog from './logs.js';
import SessionModule from './session.js';
import ToastModule from '../ui/toast.js';
import I18n from './i18n.js';
import ConfModule from './conf.js';
import { resolveReturnUrl } from './returnUrl.js';

/**
 * Optional context object that callers may pass to {@link GuardModule.protect}
 * to supply an explicit deep-link anchor for the external-login redirect.
 * When omitted, the Guard auto-detects the anchor from the active drawer state.
 *
 * @typedef  {Object}      RedirectContext
 * @property {Object}      anchor                 - Anchor descriptor forwarded to {@link Anchor.generateLink}.
 * @property {string}      anchor.type            - Link type: 'entity' | 'comment' | 'reply' | 'follower' | 'mention'.
 * @property {Object}      anchor.ids             - ID bag matching the chosen type.
 * @property {string}      [anchor.ids.entity]    - Entity ID.
 * @property {string}      [anchor.ids.commentId] - Comment ID.
 * @property {string}      [anchor.ids.replyId]   - Reply ID.
 * @property {string}      [anchor.ids.follow]    - Member ID for follower / profile links.
 * @property {string}      [anchor.ids.mention]   - Member ID for mention links.
 */

/** @constant {string} Module log icon — identifies Guard entries in the console. */
const LOG_ICON = '🛡️';

// =============================================================================
// PRIVATE HELPERS
// =============================================================================

/**
 * Displays a standardized toast for an action the page cannot run now (offline).
 *
 * @param {string} iconName - System icon name (ql-icons-outlined).
 * @param {string} titleKey - I18n key for the toast title.
 * @param {string} bodyKey  - I18n key for the toast body.
 * @returns {void}
 */
function _showModeToast( iconName, titleKey, bodyKey ) {
    ToastModule.show(
        `<span class="ql-icons-outlined">${iconName}</span>`,
        I18n.getTranslation( titleKey ),
        I18n.getTranslation( bodyKey ),
        null,
        3000,
        'warning'
    );
}


/**
 * Redirects the browser to the external login page configured in
 * `login.loginUrl`, appending the most contextually precise URL available
 * as the `redirect_to` query parameter.
 *
 * The redirect target is resolved via {@link resolveReturnUrl}, which
 * inspects an explicit anchor context, the active drawer state, and finally
 * the raw `window.location.href` as a fallback — in that priority order.
 *
 * No-ops with an error log when `login.loginUrl` is not configured.
 *
 * @param {RedirectContext|null} [context=null] - Optional anchor context supplied by the caller.
 * @returns {void}
 */
function _redirectToExternalLogin( context = null ) {
    const loginUrl = /** @type {string} */ ( ConfModule.get( 'login.loginUrl', '' ) );

    if ( ! loginUrl ) {
        handleLog(
            'External session mode is active but login.loginUrl is not configured. Redirect aborted.',
            'GuardModule',
            'error',
            LOG_ICON
        );
        return;
    }

    const redirectTo  = encodeURIComponent( resolveReturnUrl( context ) );
    const separator   = loginUrl.includes( '?' ) ? '&' : '?';
    const destination = `${ loginUrl }${ separator }redirect_to=${ redirectTo }`;

    handleLog( `Redirecting to external login: ${ destination }`, 'GuardModule', 'info', LOG_ICON );

    window.location.href = destination;
}

// =============================================================================
// MODULE
// =============================================================================

const GuardModule = {
    /**
     * Intercepts an action, ensuring the user is authenticated and that all
     * active guards pass before the callback is executed.
     *
     * ## Check order (fail-fast)
     *
     * 1. **Offline circuit breaker** — The system is offline (`CoreModule.isSystemOffline()`); blocks all writes.
     * 2. **External session**    — `login.queloraSession` is `false`:
     *    - If the visitor already has an active external session, the callback
     *      executes immediately — no redirect needed.
     *    - Otherwise, the browser is redirected to `login.loginUrl` with a
     *      `redirect_to` parameter resolved by {@link resolveReturnUrl}:
     *      explicit `context.anchor` → active drawer state → existing QUELORA
     *      hash → raw `window.location.href`. The action is not executed; the
     *      user returns to the exact interaction point after authenticating.
     * 3. **Fast-path auth**      — Token already in memory; callback executes immediately.
     * 4. **Slow-path auth**      — Token refresh / internal login modal.
     *
     * @param {Function}              actionCallback - The function to execute when all guards pass.
     * @param {RedirectContext|null}  [context=null] - Optional anchor context for external-session
     *   redirects. When omitted the Guard auto-detects the anchor from the active drawer state.
     * @returns {Promise<void>}
     */
    async protect( actionCallback, context = null ) {
        if ( typeof actionCallback !== 'function' ) {
            handleLog( 'Guard protect expects a function', 'GuardModule', 'error', LOG_ICON );
            return;
        }

        try {
            const { default: CoreModule } = await import( './core.js' );

            // ── Guard 1: system offline ───────────────────────────────────────
            if ( CoreModule.isSystemOffline() ) {
                _showModeToast( 'cloud_off', 'offline', 'actionUnavailableOffline' );
                return;
            }

            // ── Guard 2: External session mode ────────────────────────────────
            if ( ConfModule.get( 'login.queloraSession', true ) === false ) {
                if ( SessionModule.getTokenIfAvailable() ) {
                    return actionCallback();
                }
                _redirectToExternalLogin( context );
                return;
            }

            // ── Guard 3: Fast-path — token already in memory ───────────────────
            if ( SessionModule.getTokenIfAvailable() ) {
                return actionCallback();
            }

            // ── Guard 4: Slow-path — token refresh / internal login modal ──────
            const token = await CoreModule.getTokenIfNeeded( null, false );

            if ( token ) {
                return actionCallback();
            }

        } catch ( error ) {
            handleLog( error, 'GuardModule.protect', 'error', LOG_ICON, error );
        }
    }
};

export default GuardModule;