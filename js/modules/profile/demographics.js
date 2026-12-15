/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/modules/profile/demographics.js */
/**
 * @module Profile/Demographics
 * @description The member's optional age band and gender, shared for anonymous survey statistics (behind the
 * `/config` switch `features.demographics`, which the cloud turns on for sites with surveys). The section lives in
 * the settings drawer (`ui/drawers.js`, "Anonymous statistics"); this module holds the values, the request for a
 * save or a withdrawal, the check of the server's answer and the form's DOM.
 *
 * Privacy:
 * - nothing is shared by default; both fields start at "Not shared" and each is optional;
 * - 18 and over only: age is a band, never a birth date;
 * - saving sends the version of the consent text shown (`DEMOGRAPHICS_CONSENT_VERSION`); a new wording of the text
 *   (the `demographicsConsent` string of every language) must bump it, and the server's list with it;
 * - "Remove my data" withdraws everything (`DELETE /profile/demographics`): the server deletes the values at once;
 * - the values are the member's own: only `GET /profile/demographics` returns them, never a profile read, and they
 *   are never cached by the worker or stored by the widget.
 *
 * No `innerHTML`: the form is static markup of the drawer; values are set through `value`, `textContent` and
 * attributes, so the module also runs against a minimal document in the tests.
 */

/** The age bands offered (the server's list), `prefer_not_to_say` included. */
export const AGE_BANDS = Object.freeze(['18-24', '25-34', '35-44', '45-54', '55-64', '65+', 'prefer_not_to_say']);

/** The genders offered (the server's list), `prefer_not_to_say` included. */
export const GENDERS = Object.freeze(['woman', 'man', 'non_binary', 'another', 'prefer_not_to_say']);

/** The version of the consent text (`demographicsConsent`) the widget shows. */
export const DEMOGRAPHICS_CONSENT_VERSION = '1';

/** The fields, by the name the API uses, with their values. */
export const DEMOGRAPHIC_FIELDS = Object.freeze({ ageBand: AGE_BANDS, gender: GENDERS });

/** The translation key of each value's label (the age bands are shown as they are). */
export const VALUE_LABEL_KEYS = Object.freeze({
    prefer_not_to_say: 'demographicsPreferNotToSay',
    woman: 'demographicsWoman',
    man: 'demographicsMan',
    non_binary: 'demographicsNonBinary',
    another: 'demographicsAnother',
});

const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

/**
 * A field's value when it is one of the list, else null ("Not shared").
 *
 * @param {'ageBand'|'gender'} field
 * @param {unknown} value
 * @returns {?string}
 */
export const validValue = (field, value) =>
    (own(DEMOGRAPHIC_FIELDS, field) && typeof value === 'string' && DEMOGRAPHIC_FIELDS[field].includes(value)
        ? value : null);

/**
 * The worker action for what the member chose: a save of both fields (a field left at "Not shared" is cleared) or,
 * with nothing chosen, a withdrawal.
 *
 * @param {{ageBand?: unknown, gender?: unknown}} chosen
 * @returns {{action: 'updateDemographics', body: {ageBand: ?string, gender: ?string, consentTextVersion: string}}
 *   | {action: 'withdrawDemographics', body: null}}
 */
export const requestFor = (chosen = {}) => {
    const ageBand = validValue('ageBand', chosen.ageBand);
    const gender = validValue('gender', chosen.gender);
    if (ageBand === null && gender === null) return { action: 'withdrawDemographics', body: null };
    return { action: 'updateDemographics', body: { ageBand, gender, consentTextVersion: DEMOGRAPHICS_CONSENT_VERSION } };
};

/**
 * The server's answer (`{status:'ok', demographics, enabled}`), checked: only values of the lists are kept.
 *
 * @param {unknown} payload
 * @returns {?{ageBand: ?string, gender: ?string, enabled: boolean}} Null when it is not a valid answer.
 */
export const readAnswer = (payload) => {
    if (!payload || typeof payload !== 'object' || payload.status !== 'ok') return null;
    const shared = payload.demographics && typeof payload.demographics === 'object' ? payload.demographics : {};
    return {
        ageBand: validValue('ageBand', shared.ageBand),
        gender: validValue('gender', shared.gender),
        enabled: payload.enabled !== false,
    };
};

/**
 * The section's elements under `root` (the settings drawer).
 *
 * @param {ParentNode} root
 * @returns {?{section: Element, ageBand: ?HTMLSelectElement, gender: ?HTMLSelectElement, withdraw: ?Element,
 *   status: ?Element, save: ?Element}}
 */
export const formOf = (root) => {
    const section = root && typeof root.querySelector === 'function' ? root.querySelector('[data-ql-demographics]') : null;
    if (!section) return null;
    return {
        section,
        ageBand: section.querySelector('select[data-demographics-field="ageBand"]'),
        gender: section.querySelector('select[data-demographics-field="gender"]'),
        save: section.querySelector('[data-demographics-action="save"]'),
        withdraw: section.querySelector('[data-demographics-action="withdraw"]'),
        status: section.querySelector('[data-demographics-status]'),
    };
};

/**
 * What the form holds now.
 *
 * @param {ParentNode} root
 * @returns {{ageBand: ?string, gender: ?string}}
 */
export const readForm = (root) => {
    const form = formOf(root);
    return {
        ageBand: validValue('ageBand', form?.ageBand?.value),
        gender: validValue('gender', form?.gender?.value),
    };
};

/**
 * Shows the member's values in the form ("Not shared" for a null), the withdrawal button only when something is
 * shared, and a status line.
 *
 * @param {ParentNode} root
 * @param {?{ageBand: ?string, gender: ?string}} values
 * @param {string} [status] Already translated; '' clears it.
 */
export const fillForm = (root, values, status = '') => {
    const form = formOf(root);
    if (!form) return;
    const ageBand = validValue('ageBand', values?.ageBand);
    const gender = validValue('gender', values?.gender);
    if (form.ageBand) form.ageBand.value = ageBand ?? '';
    if (form.gender) form.gender.value = gender ?? '';
    if (form.withdraw) form.withdraw.hidden = ageBand === null && gender === null;
    if (form.status) form.status.textContent = status;
    form.section.removeAttribute('aria-busy');
};

/**
 * Sets the status line only (a failure keeps what the form holds).
 *
 * @param {ParentNode} root
 * @param {string} status Already translated.
 */
export const setStatus = (root, status) => {
    const form = formOf(root);
    if (form?.status) form.status.textContent = status;
};

/**
 * Marks the form busy while a request runs (buttons disabled).
 *
 * @param {ParentNode} root
 * @param {boolean} busy
 */
export const setBusy = (root, busy) => {
    const form = formOf(root);
    if (!form) return;
    if (busy) form.section.setAttribute('aria-busy', 'true');
    else form.section.removeAttribute('aria-busy');
    for (const button of [form.save, form.withdraw]) {
        if (button) button.disabled = Boolean(busy);
    }
};
