/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/**
 * @module Extensions/Survey
 * @description Post surveys as an optional UI module of the community build (`extensions/survey.js`).
 *
 * The app imports this chunk only when `/config` lists it in `plugins.ui`; a host lists it when its server answers
 * the survey routes (`GET /surveys/post/:entityId`, `POST /surveys/vote/:surveyId/:optionId`), as Quelora Cloud does
 * for a site whose plan includes surveys. The chunk registers itself as `Modules.SurveyModule`, which the posts module
 * calls when the reader opens the thread of a post whose stats say `hasActiveSurvey`, and adds its stylesheet,
 * `extensions/survey.css`. Nothing of it is requested otherwise.
 *
 * Ported from the cloud widget's survey module, relicensed MIT by its copyright holder like live mode (D159), with
 * two changes: every server value (question, option texts) is inserted as text, never as HTML; and a guest's vote is
 * sent with a random id kept in this browser instead of a hash of the device's properties (`survey.helpers.js`).
 */

import handleLog from '../../core/logs.js';
import CoreModule from '../../core/core.js';
import UiModule from '../../ui/ui.js';
import StorageModule from '../../core/storage.js';
import ProfileModule from '../../modules/profile/profile.js';
import I18n from '../../core/i18n.js';
import ToastModule from '../../ui/toast.js';
import { eventBus } from '../../core/event.js';
import {
    SHOWN_KEY_PREFIX, SHOWN_TTL_MS, isDrawableSurvey, percentages, guestVoterId, randomHex,
} from './survey.helpers.js';

const STYLESHEET_ID = 'ql-survey-css';
const MODAL_ANCHOR = '.ql-comments';
const THANK_YOU_CLOSE_MS = 2500;

const _state = {
    entityId: null,
    open: false,
    offline: false,
};

const t = (key, fallback) => I18n.getTranslation(key) || fallback;

/** The guest id the cloud needs to count one vote per browser; members vote with their token. */
function _voterHeaders() {
    if (ProfileModule.isLogin()) return {};
    const storage = {
        getItem: (key) => StorageModule.getLocalItem(key),
        setItem: (key, value) => StorageModule.setLocalItem(key, value),
    };
    return { 'X-Survey-Fingerprint': guestVoterId(storage, randomHex) };
}

function _markAsShown(surveyId) {
    try {
        StorageModule.setLocalItem(`${SHOWN_KEY_PREFIX}${surveyId}`, 'true', SHOWN_TTL_MS);
    } catch (error) {
        handleLog(error, 'Survey.markAsShown', 'warn', '📊');
    }
}

/** An optional hook for an ads module that wants the moment the survey closes. */
function _afterSurvey() {
    try {
        window.QueloraApp?.Modules?.AdsModule?.requestAds?.(_state.entityId, null, ['thread-overlay', 'comment-sponsored-top']);
    } catch (error) {
        handleLog(error, 'Survey.afterSurvey', 'warn', '📊');
    }
}

function _close() {
    _afterSurvey();
    _state.open = false;
    UiModule.closeModalUI();
}

function _closeButton(onClick) {
    const button = UiModule.createElementUI({
        tag: 'button',
        classes: ['ql-btn', 'close-button'],
        attributes: { type: 'button' },
        children: [
            UiModule.createElementUI({ tag: 'span', classes: 'ql-icons-outlined', content: 'close' }),
            UiModule.createElementUI({ tag: 'span', classes: 't', content: '{{close}}' }),
        ],
        listeners: { click: onClick },
    });
    I18n.translateElement(button);
    return button;
}

function _question(text) {
    return UiModule.createElementUI({ tag: 'h3', classes: 'ql-survey-question', content: String(text ?? '') });
}

/**
 * Draws the results: each option's text, share and votes, and the total.
 *
 * @param {{ question: string, options: Array<{ text: string, votesCount: number }>, totalVotes: number }} results
 */
function showResults(results) {
    _state.open = true;
    const options = Array.isArray(results?.options) ? results.options : [];
    const totalVotes = Number(results?.totalVotes) || 0;
    const shares = percentages(options, totalVotes);

    const container = UiModule.createElementUI({ tag: 'div', classes: 'ql-survey-results' });
    container.appendChild(_question(results?.question));

    const list = UiModule.createElementUI({ tag: 'ul', classes: 'ql-survey-options-results' });
    options.forEach((option, index) => {
        const share = shares[index];
        const votes = Number(option?.votesCount) || 0;
        const text = UiModule.createElementUI({
            tag: 'div',
            classes: 'ql-survey-result-text',
            children: [
                UiModule.createElementUI({ tag: 'span', content: String(option?.text ?? '') }),
                UiModule.createElementUI({ tag: 'span', content: `${share}% (${votes})` }),
            ],
        });
        const bar = UiModule.createElementUI({
            tag: 'div',
            classes: 'ql-survey-result-bar-bg',
            children: [UiModule.createElementUI({ tag: 'div', classes: 'ql-survey-result-bar-fg', styles: { width: `${share}%` } })],
        });
        list.appendChild(UiModule.createElementUI({ tag: 'li', classes: 'ql-survey-result-item', children: [text, bar] }));
    });
    container.appendChild(list);

    container.appendChild(UiModule.createElementUI({
        tag: 'div',
        classes: 'ql-survey-total-votes',
        content: `${totalVotes} ${t('interactions', 'interactions')}`,
    }));

    UiModule.updateModalBodyUI(container);
    UiModule.updateModalFooterUI(_closeButton(_close));
}

function _renderThankYou() {
    const body = UiModule.createElementUI({
        tag: 'div',
        classes: 'ql-survey-thankyou',
        children: [
            UiModule.createElementUI({ tag: 'span', classes: 'ql-icons-outlined', content: 'check_circle' }),
            UiModule.createElementUI({ tag: 'h3', classes: 't', content: '{{thankYouMessage}}' }),
        ],
    });
    I18n.translateElement(body);
    UiModule.updateModalBodyUI(body);

    const done = UiModule.createElementUI({
        tag: 'button',
        classes: ['ql-btn', 'close-button'],
        attributes: { type: 'button' },
        children: [UiModule.createElementUI({ tag: 'span', classes: 't', content: '{{ready}}' })],
        listeners: { click: _close },
    });
    I18n.translateElement(done);
    UiModule.updateModalFooterUI(done);

    setTimeout(() => { if (isSurveyOpen()) _close(); }, THANK_YOU_CLOSE_MS);
}

function _vote(surveyId, optionId) {
    if (_state.offline) {
        ToastModule.show(
            '<span class="ql-icons-outlined">cloud_off</span>',
            t('offline', 'Offline'),
            t('offlineUnavailable', 'Not available while you are offline.'),
            null,
            4000,
            'warning'
        );
        return;
    }
    try {
        _markAsShown(surveyId);
        const loader = document.createElement('div');
        UiModule.addLoadingMessageUI(loader, { type: 'message', empty: true });
        UiModule.updateModalBodyUI(loader);

        CoreModule.postWorkerMessage({
            action: 'fetchProxy',
            payload: {
                endpoint: `/surveys/vote/${encodeURIComponent(surveyId)}/${encodeURIComponent(optionId)}`,
                method: 'POST',
                headers: _voterHeaders(),
                responseAction: 'surveyVoteResult',
                errorAction: 'surveyError',
            },
        });
    } catch (error) {
        handleLog(error, 'Survey.vote', 'error', '📊');
        _state.open = false;
        UiModule.closeModalUI();
    }
}

/**
 * Asks the server for the active survey of a post. Called by the posts module when the reader opens the thread.
 *
 * @param {string} entityId
 */
function fetchSurvey(entityId) {
    if (_state.offline || !entityId) return;
    _state.entityId = entityId;
    try {
        CoreModule.postWorkerMessage({
            action: 'fetchProxy',
            payload: {
                endpoint: `/surveys/post/${encodeURIComponent(entityId)}`,
                method: 'GET',
                responseAction: 'surveyFetched',
                errorAction: 'surveyError',
            },
        });
    } catch (error) {
        handleLog(error, 'Survey.fetchSurvey', 'error', '📊');
    }
}

/**
 * Opens the survey in the thread's modal: the question and one button per option, or the results when the member
 * already voted. A survey voted in or dismissed in this browser stays hidden for a day.
 *
 * @param {object} survey - `survey` of the `/surveys/post/:entityId` answer.
 */
function renderSurvey(survey) {
    if (_state.offline || !isDrawableSurvey(survey)) return;
    const { surveyId, question, options, entityId, hasVoted, results } = survey;
    if (entityId) _state.entityId = entityId;

    if (StorageModule.getLocalItem(`${SHOWN_KEY_PREFIX}${surveyId}`)) {
        _afterSurvey();
        return;
    }

    if (hasVoted && results) {
        _markAsShown(surveyId);
        UiModule.setupModalUI(null, MODAL_ANCHOR, { closeOnBackdropClick: false });
        showResults(results);
        return;
    }

    _state.open = true;
    const body = UiModule.createElementUI({ tag: 'div', classes: 'ql-survey-container' });
    body.appendChild(_question(question));

    const list = UiModule.createElementUI({ tag: 'ul', classes: 'ql-survey-options' });
    options.forEach((option) => {
        const button = UiModule.createElementUI({
            tag: 'button',
            classes: 'ql-survey-option-button',
            attributes: { type: 'button', 'data-option-id': option.optionId },
            content: String(option.text ?? ''),
            listeners: { click: () => _vote(surveyId, option.optionId) },
        });
        list.appendChild(UiModule.createElementUI({ tag: 'li', classes: 'ql-survey-option', children: [button] }));
    });
    body.appendChild(list);

    UiModule.setupModalUI(body, MODAL_ANCHOR, { closeOnBackdropClick: false });
    UiModule.updateModalFooterUI(_closeButton(() => {
        _markAsShown(surveyId);
        _close();
    }));
}

/**
 * The answer to a vote: the results when the server sends them, otherwise a thank-you that closes by itself.
 *
 * @param {{ status?: string, message?: string, survey?: object }} answer
 */
function handleVoteResult(answer) {
    try {
        if (answer?.status === 'error' || answer?.status === 'info') {
            handleLog(answer.message, 'Survey.handleVoteResult', 'info', '📊');
        }
        if (answer?.survey) showResults(answer.survey);
        else _renderThankYou();
    } catch (error) {
        handleLog(error, 'Survey.handleVoteResult', 'error', '📊');
        _state.open = false;
        UiModule.closeModalUI();
    }
}

/**
 * Whether the survey modal is open. The reader may close the modal (its button, Escape, the backdrop) without this
 * module hearing it, so the modal itself is asked: open and still showing a survey.
 */
function isSurveyOpen() {
    if (!_state.open) return false;
    const modal = document.querySelector('.ql-modal');
    const showing = Boolean(modal) && modal.dataset.open === 'true' && modal.style.display !== 'none'
        && Boolean(modal.querySelector('[class*="ql-survey-"]'));
    if (!showing) _state.open = false;
    return showing;
}

const SurveyModule = Object.freeze({ fetchSurvey, renderSurvey, handleVoteResult, isSurveyOpen });

export default SurveyModule;

function addStylesheet() {
    if (document.getElementById(STYLESHEET_ID)) return;
    try {
        const own = new URL(import.meta.url);
        const href = new URL('./survey.css', own);
        href.search = own.search;
        const link = document.createElement('link');
        link.id = STYLESHEET_ID;
        link.rel = 'stylesheet';
        link.href = href.href;
        document.head.appendChild(link);
    } catch (error) {
        handleLog(error, 'Survey.addStylesheet', 'error', '📊');
    }
}

/**
 * The plugin contract of `core/quelora-app.js` (`loadPlugins`): called once with the app's context.
 *
 * @param {{ registerHandler?: Function, worker?: { registerHandler?: Function } }} context
 */
export async function register(context) {
    addStylesheet();
    I18n.loadModuleTranslations('survey').catch(() => {});

    const registerHandler = context?.registerHandler || context?.worker?.registerHandler;
    if (typeof registerHandler === 'function') {
        registerHandler('surveyFetched', (payload) => renderSurvey(payload?.survey));
        registerHandler('surveyVoteResult', (payload) => handleVoteResult(payload));
        registerHandler('surveyError', (payload) => {
            handleLog(`Survey request failed: ${payload?.message || 'network error'}`, 'Survey', 'warn', '📊');
            if (_state.open) {
                _state.open = false;
                UiModule.closeModalUI();
            }
        });
    }

    eventBus.on('OFFLINE_MODE', () => {
        _state.offline = true;
        if (_state.open) {
            _state.open = false;
            UiModule.closeModalUI();
        }
    });
    eventBus.on('ONLINE_MODE', () => { _state.offline = false; });

    if (window.QueloraApp?.Modules) window.QueloraApp.Modules.SurveyModule = SurveyModule;
}
