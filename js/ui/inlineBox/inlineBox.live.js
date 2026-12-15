/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/ui/inlineBox/inlineBox.live.js */
/**
 * @module UI/InlineBox/Live
 * @description The live view of the comments box in the page (`inlineBox.js`), for a post in live mode on a site
 * whose server runs the live WebSocket (D159). The box keeps its frame and turns into a live chat:
 *  - the heading reads "Live" after a pulsing dot, and the watchers replace the order buttons;
 *  - a status line tells what the connection is doing (connecting, an error, the countdown of a live not started);
 *  - the list shows the latest messages oldest first, then each new one at its end, following it while the reader
 *    is at the end (the box asks for the history, `LIVE_HISTORY` messages, inlineBox.helpers.js);
 *  - who is typing, the reactions bar and, for a member, a one-line message field at the bottom; a guest keeps the
 *    box's "Log in" prompt there.
 * The view is attached to the live client (`extensions/live/live.client.js`, `attachView`), which sends it the
 * entity's states, messages, statistics and end instead of drawing them in the drawer. Messages are sent with the
 * client (`sendNewMessage`), as the drawer does.
 */
import CoreModule from '../../core/core.js';
import I18n from '../../core/i18n.js';
import handleLog from '../../core/logs.js';
import { isTenantReadOnlyLiveEvent } from '../../core/tenantState.js';
import * as View from './inlineBox.view.js';
import { REACTIONS, typingText, watchersText } from './inlineBox.helpers.js';

/** How long after the last key the "typing" status is cleared. */
const TYPING_IDLE_MS = 3000;

const LOG_ICON = '🔴';

/**
 * Builds the live view of a box.
 *
 * @param {Object} options
 * @param {ReturnType<typeof View.frame>} options.ui - The box's frame.
 * @param {string} options.entity - The post's entity id.
 * @param {(comment: object) => void} options.onMessage - A new message (the box draws it at the list's end).
 * @param {() => void} options.onEnded - The live ended (the box goes back to its ordinary list).
 * @param {(event: object) => void} options.onClosed - The site only reads now (the box closes its composer).
 * @param {() => string|null} options.selfAuthor - The reader's author id, or null for a guest.
 * @returns {Object} The view: `entityId`, the live client's callbacks, `start`, `stop` and `composer`.
 */
export const createLiveView = ({ ui, entity, onMessage, onEnded, onClosed, selfAuthor }) => {
    const header = ui.title.parentNode;
    const dot = View.el('span', 'ql-box__live-dot', { 'aria-hidden': 'true' });
    const watchers = View.el('span', 'ql-box__live-watchers');
    const watchersLabel = View.el('span', '', {}, '');
    watchers.append(View.icon('eye'), watchersLabel);
    const status = View.el('p', 'ql-box__live-status', { role: 'status' });
    status.hidden = true;
    const typing = View.el('p', 'ql-box__live-typing', { 'aria-live': 'polite' });
    const reactions = View.el('div', 'ql-box__live-reactions', { role: 'group', 'aria-label': View.t('liveReactions') });
    REACTIONS.forEach((emoji) => {
        reactions.appendChild(View.button('ql-box__live-reaction', { label: emoji, attributes: { 'data-reaction': emoji } }));
    });

    const state = { client: null, typing: false, typingTimer: null, started: false };

    const showStatus = (text, kind = 'info') => {
        status.textContent = text || '';
        status.dataset.kind = kind;
        status.hidden = !text;
    };

    const send = async (text, field = null) => {
        const message = String(text || '').trim();
        if (!message) return;
        try {
            const client = await CoreModule.wsClient();
            if (!client) return showStatus(View.t('liveChatUnavailable'), 'error');
            const token = await CoreModule.getTokenIfNeeded(null, true);
            if (!token) return showStatus(View.t('loginRequiredToSendLiveMessage'), 'error');
            if (!client.isConnected) return showStatus(View.t('liveChatUnavailable'), 'error');
            if (client.sendNewMessage(message)) {
                if (field) field.value = '';
                setTyping(false);
            }
        } catch (error) {
            handleLog(error, 'InlineBoxLive.send', 'error', LOG_ICON);
        }
    };

    const setTyping = async (on) => {
        if (state.typingTimer) {
            clearTimeout(state.typingTimer);
            state.typingTimer = null;
        }
        if (on) state.typingTimer = setTimeout(() => setTyping(false), TYPING_IDLE_MS);
        if (on === state.typing) return;
        state.typing = on;
        try {
            const client = await CoreModule.wsClient(false);
            client?.sendTypingStatus(entity, on);
        } catch (error) {
            handleLog(error, 'InlineBoxLive.typing', 'warn', LOG_ICON);
        }
    };

    const onReaction = (event) => {
        const button = event.target.closest('.ql-box__live-reaction');
        if (!button) return;
        button.classList.remove('ql-box__live-reaction--sent');
        void button.offsetWidth;
        button.classList.add('ql-box__live-reaction--sent');
        send(button.dataset.reaction);
    };

    const view = {
        entityId: entity,

        // ---- The live client's callbacks -------------------------------------------------------------------

        /** @param {'loading'|'error'|'countdown'|'live'} kind */
        status(kind) {
            if (kind === 'live') showStatus('');
            else status.dataset.kind = kind === 'loading' ? 'info' : kind;
            ui.box.dataset.liveState = kind;
        },
        statusText(text) {
            showStatus(text, status.dataset.kind || 'info');
        },
        countdown(text) {
            showStatus(`${View.t('liveNotStartedTitle')} · ${text}`, 'countdown');
        },
        message(comment) {
            onMessage(comment);
        },
        stats({ watchers: count, typingUsers } = {}) {
            watchersLabel.textContent = watchersText(count, View.t);
            watchers.hidden = false;
            typing.textContent = typingText(typingUsers, selfAuthor(), View.t);
        },
        ended() {
            onEnded();
        },
        refused(event) {
            if (!isTenantReadOnlyLiveEvent(event)) return false;
            onClosed(event);
            return true;
        },

        // ---- The box's side ----------------------------------------------------------------------------------

        /** Turns the box live and joins the entity's live thread. */
        async start() {
            if (state.started) return;
            state.started = true;
            ui.box.classList.add('ql-box--live');
            ui.title.textContent = View.t('liveNow');
            ui.title.prepend(dot);
            watchers.hidden = true;
            header.appendChild(watchers);
            ui.list.before(status);
            ui.list.after(typing, reactions);
            reactions.addEventListener('click', onReaction);
            showStatus(View.t('connectingToLive'));
            try {
                const client = await CoreModule.wsClient();
                if (!client || !state.started) {
                    if (state.started) showStatus(View.t('liveChatUnavailable'), 'error');
                    return;
                }
                state.client = client;
                client.attachView(view);
                await client.subscribe(entity);
            } catch (error) {
                handleLog(error, 'InlineBoxLive.start', 'error', LOG_ICON);
                showStatus(View.t('liveChatUnavailable'), 'error');
            }
        },

        /** Leaves the live thread and gives the box back its ordinary heading and order buttons. */
        stop() {
            if (!state.started) return;
            state.started = false;
            setTyping(false);
            reactions.removeEventListener('click', onReaction);
            [dot, watchers, status, typing, reactions].forEach((node) => node.remove());
            ui.box.classList.remove('ql-box--live');
            delete ui.box.dataset.liveState;
            const client = state.client;
            state.client = null;
            if (client) {
                client.detachView(view);
                client.unsubscribe(entity);
            }
        },

        /** Whether the view is on. */
        isOn: () => state.started,

        /**
         * The member's message field, for the box's composer slot: Enter sends, Shift+Enter breaks the line.
         *
         * @returns {HTMLElement}
         */
        composer() {
            const form = View.el('form', 'ql-box__live-compose');
            const field = View.el('textarea', 'ql-box__live-field', {
                rows: '1',
                maxlength: '500',
                'aria-label': View.t('boxWrite'),
                placeholder: View.t('boxWrite')
            });
            const submit = View.button('ql-box__button ql-box__button--primary ql-box__live-send', {
                icon: 'send',
                ariaLabel: View.t('send'),
                attributes: { type: 'submit' }
            });
            form.append(field, submit);
            form.addEventListener('submit', (event) => {
                event.preventDefault();
                send(field.value, field);
            });
            field.addEventListener('keydown', (event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
                    event.preventDefault();
                    send(field.value, field);
                }
            });
            field.addEventListener('input', () => setTyping(field.value.trim() !== ''));
            return form;
        }
    };

    // The live strings (watchers, typing, the client's states) come with the live chunk's namespace.
    I18n.loadModuleTranslations('live').catch(() => {});
    return view;
};
