/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/**
 * @module Extensions/Survey/Helpers
 * @description Pure helpers of the survey extension: no DOM, no network, so the Node tests can run them.
 */

/** localStorage key prefix of a survey the reader voted in or dismissed. */
export const SHOWN_KEY_PREFIX = 'ql_survey_shown_';

/** How long a voted or dismissed survey stays hidden: one day. */
export const SHOWN_TTL_MS = 24 * 3600 * 1000;

/** localStorage key of the guest voter id. */
export const VOTER_KEY = 'ql_survey_voter';

const VOTER_ID_RE = /^[0-9a-f]{32}$/;

/**
 * Whether a server answer is a survey the widget can draw: an id, a question and at least one option with an id.
 *
 * @param {unknown} survey - `survey` of the `/surveys/post/:entityId` answer.
 * @returns {boolean}
 */
export function isDrawableSurvey(survey) {
    return Boolean(survey)
        && typeof survey === 'object'
        && typeof survey.surveyId === 'string' && survey.surveyId !== ''
        && typeof survey.question === 'string'
        && Array.isArray(survey.options)
        && survey.options.length > 0
        && survey.options.every((option) => option && typeof option.optionId === 'string' && option.optionId !== '');
}

/**
 * The share of each option, as whole percentages of `totalVotes` (0 when nobody voted).
 *
 * @param {Array<{ votesCount?: number }>} options
 * @param {number} totalVotes
 * @returns {number[]} One integer from 0 to 100 per option, in order.
 */
export function percentages(options, totalVotes) {
    const total = Number(totalVotes) || 0;
    return (Array.isArray(options) ? options : []).map((option) => {
        const votes = Number(option?.votesCount) || 0;
        if (total <= 0 || votes <= 0) return 0;
        return Math.min(100, Math.max(0, Math.round((votes / total) * 100)));
    });
}

/**
 * The id a guest's vote is sent with (`X-Survey-Fingerprint`, which the cloud keeps for 30 days to count one vote per
 * voter). It is a random value kept in this browser, created on the first guest vote: no property of the device is
 * read, so it identifies nothing but "this browser voted", and clearing the site's storage resets it.
 *
 * @param {{ getItem(key: string): string|null, setItem(key: string, value: string): void }} storage
 * @param {() => string} randomHex - 32 lower-case hexadecimal digits.
 * @returns {string}
 */
export function guestVoterId(storage, randomHex) {
    let stored = null;
    try { stored = storage.getItem(VOTER_KEY); } catch { /* storage blocked: a new id per vote */ }
    if (stored && VOTER_ID_RE.test(stored)) return stored;
    const id = randomHex();
    try { storage.setItem(VOTER_KEY, id); } catch { /* storage blocked */ }
    return id;
}

/**
 * 32 random lower-case hexadecimal digits from the Web Crypto API.
 *
 * @returns {string}
 */
export function randomHex() {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
