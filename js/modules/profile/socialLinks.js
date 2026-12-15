/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/modules/profile/socialLinks.js */
/**
 * @module Profile/SocialLinks
 * @description Members' social accounts in the profile (behind the `/config` switch `profile.socialLinks`): the
 * networks, the checks of a handle, a number or a website, the links built from fixed patterns, and the DOM of the
 * links row and of the edit form's fields. No `innerHTML`: every node is made with `createElement` and every value
 * set with `textContent`, `value` or `setAttribute`, so the module also runs against a minimal document in the tests.
 *
 * The server checks everything again and is the only source of the accounts (`socialLinks` and `socialLinksEdit` of
 * the profile reads). The widget never trusts a link it is sent: it rebuilds each one from its own pattern and the
 * handle, and skips an account that fails the checks. The website is the one free address: its `url` is drawn only
 * when it passes the same rules.
 */

/** @typedef {'instagram'|'x'|'tiktok'|'youtube'|'linkedin'|'website'|'whatsapp'} Network */
/** @typedef {{network: Network, handle: string, href: string, name: string}} SocialLink */
/** @typedef {'invalid'|'too_long'|'not_allowed'} AccountError */

/** The `rel` of every link: no ranking credit, user-generated, no opener, no referrer. */
export const LINK_REL = 'nofollow ugc noopener noreferrer';

/** Longest value accepted in any field, before normalization. */
const MAX_RAW = 200;

/** Longest website address. */
const MAX_WEBSITE = 200;

/**
 * The networks, in the order they are drawn: their name (not translated), the prefix shown before the field, the
 * link prefix, the characters a value may hold, the pattern of an accepted value, its longest length, and whether a
 * domain-like value is refused.
 */
export const NETWORKS = Object.freeze({
    instagram: Object.freeze({
        name: 'Instagram', prefix: 'instagram.com/', base: 'https://instagram.com/',
        chars: /^[A-Za-z0-9._]+$/, pattern: /^(?!\.)(?!.*\.\.)(?!.*\.$)[A-Za-z0-9._]{1,30}$/, max: 30, domainLike: true,
    }),
    x: Object.freeze({
        name: 'X', prefix: 'x.com/', base: 'https://x.com/',
        chars: /^[A-Za-z0-9_]+$/, pattern: /^[A-Za-z0-9_]{1,15}$/, max: 15, domainLike: false,
    }),
    tiktok: Object.freeze({
        name: 'TikTok', prefix: 'tiktok.com/@', base: 'https://www.tiktok.com/@',
        chars: /^[A-Za-z0-9._]+$/, pattern: /^(?!.*\.$)[A-Za-z0-9._]{2,24}$/, max: 24, domainLike: true,
    }),
    youtube: Object.freeze({
        name: 'YouTube', prefix: 'youtube.com/@', base: 'https://www.youtube.com/@',
        chars: /^[A-Za-z0-9._-]+$/, pattern: /^[A-Za-z0-9._-]{3,30}$/, max: 30, domainLike: true,
    }),
    linkedin: Object.freeze({
        name: 'LinkedIn', prefix: 'linkedin.com/in/', base: 'https://www.linkedin.com/in/',
        chars: /^[A-Za-z0-9-]+$/, pattern: /^[A-Za-z0-9-]{3,100}$/, max: 100, domainLike: false,
    }),
    website: Object.freeze({
        name: 'Website', prefix: 'https://', base: '', chars: null, pattern: null, max: MAX_WEBSITE, domainLike: false,
    }),
    whatsapp: Object.freeze({
        name: 'WhatsApp', prefix: 'wa.me/', base: 'https://wa.me/',
        chars: /^[0-9]+$/, pattern: /^[1-9][0-9]{7,14}$/, max: 15, domainLike: false,
    }),
});

/** Every network key, in order. */
export const NETWORK_KEYS = Object.freeze(Object.keys(NETWORKS));

/** WhatsApp's audiences; `followers` is the default. */
export const AUDIENCES = Object.freeze(['everyone', 'followers', 'onlyme']);

/** The reasons of the report dialog opened from a profile's links, the links' own reason first. */
export const PROFILE_REPORT_REASONS = Object.freeze(['spamlinks', 'spam', 'abuse', 'offensive', 'other']);

/** A handle ending like an address (`name.com`): refused, so a handle cannot read like a link elsewhere. */
const DOMAIN_LIKE = /\.(com|net|org|io|co|me|ly|app|dev|info|biz|xyz|link|site|online|shop|top|ru|cn|tk)$/i;

/** Hosts that have their own field, or hide where they lead: never a website. */
const BLOCKED_HOSTS = Object.freeze([
    'instagram.com', 'x.com', 'twitter.com', 't.co', 'tiktok.com', 'youtube.com', 'youtu.be', 'linkedin.com',
    'lnkd.in', 'wa.me', 'whatsapp.com', 'bit.ly', 'tinyurl.com',
]);

/** Network names a website's host may not imitate. */
const BRANDS = Object.freeze(['instagram', 'tiktok', 'youtube', 'linkedin', 'whatsapp', 'twitter']);

const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

/**
 * Whether a key names a known network.
 *
 * @param {unknown} network
 * @returns {network is Network}
 */
export const isNetwork = (network) => typeof network === 'string' && own(NETWORKS, network);

/**
 * A value as the member typed it, normalized as the server does: trimmed; one leading `@` removed for a handle;
 * spaces, `-`, `.`, `(`, `)` and one leading `+` removed for a number.
 *
 * @param {Network} network
 * @param {unknown} raw
 * @returns {string}
 */
export const normalizeAccount = (network, raw) => {
    let value = typeof raw === 'string' ? raw.trim() : '';
    if (network === 'website') return value;
    if (network === 'whatsapp') {
        value = value.replace(/[\s\-.()]/g, '');
        return value.startsWith('+') ? value.slice(1) : value;
    }
    return value.startsWith('@') ? value.slice(1) : value;
};

/**
 * A host reduced to its look: lowercase, `rn` as `m`, `vv` as `w`, `0` as `o`, `1`, `l` and `|` as `i`, `5` as `s`.
 *
 * @param {string} text
 * @returns {string}
 */
export const skeleton = (text) => String(text).toLowerCase()
    .replace(/rn/g, 'm')
    .replace(/vv/g, 'w')
    .replace(/0/g, 'o')
    .replace(/[1l|]/g, 'i')
    .replace(/5/g, 's');

/**
 * The refusal of a website's host, or null: an IP address, a punycode label, no dot or no letter TLD, a network's
 * or a shortener's host, or a lookalike of a network's name.
 *
 * @param {string} host Lowercase, as `URL` gives it.
 * @returns {AccountError|null}
 */
const hostRefusal = (host) => {
    if (!host || host.includes(':') || host.startsWith('[') || /^[0-9.]+$/.test(host)) return 'invalid';
    const labels = host.split('.');
    if (labels.length < 2 || labels.some((label) => label === '' || label.startsWith('xn--'))) return 'invalid';
    if (!/^[a-z]{2,63}$/.test(labels[labels.length - 1])) return 'invalid';
    if (BLOCKED_HOSTS.some((blocked) => host === blocked || host.endsWith(`.${blocked}`))) return 'invalid';
    const look = skeleton(host);
    if (BRANDS.some((brand) => look.includes(skeleton(brand)))) return 'invalid';
    return null;
};

/**
 * The refusal of a website address, or null when it is accepted: `https`, no user name or password, no port other
 * than the default, a host that passes {@link hostRefusal}, at most 200 characters.
 *
 * @param {string} value Normalized.
 * @returns {AccountError|null}
 */
export const websiteRefusal = (value) => {
    if (value.length > MAX_WEBSITE) return 'too_long';
    if (!/^https:\/\//i.test(value)) return 'invalid';
    let url;
    try {
        url = new URL(value);
    } catch {
        return 'invalid';
    }
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return 'invalid';
    if (url.port !== '') return 'invalid';
    return hostRefusal(url.hostname);
};

/**
 * The refusal of a normalized value, or null when it is accepted, checked in this order: a character outside the
 * network's set (`invalid`), the length (`too_long`), then the pattern and the domain-like rule (`invalid`). An empty
 * value is accepted: it removes the account.
 *
 * @param {Network} network
 * @param {string} value Normalized ({@link normalizeAccount}).
 * @returns {AccountError|null}
 */
export const accountRefusal = (network, value) => {
    if (!isNetwork(network)) return 'not_allowed';
    if (value === '') return null;
    if (value.length > MAX_RAW) return 'too_long';
    if (network === 'website') return websiteRefusal(value);
    const spec = NETWORKS[network];
    if (!spec.chars.test(value)) return 'invalid';
    if (value.length > spec.max) return 'too_long';
    if (!spec.pattern.test(value)) return 'invalid';
    if (spec.domainLike && DOMAIN_LIKE.test(value)) return 'invalid';
    return null;
};

/**
 * The link of one account the server sent (`{network, handle, url}`), rebuilt from the widget's own pattern, or null
 * when it fails the checks. The server's `url` is used only for the website, and only when it passes them.
 *
 * @param {unknown} account
 * @returns {SocialLink|null}
 */
export const linkOf = (account) => {
    if (!account || typeof account !== 'object' || !isNetwork(account.network)) return null;
    const network = account.network;
    const spec = NETWORKS[network];
    if (network === 'website') {
        const url = typeof account.url === 'string' ? account.url : '';
        if (url === '' || websiteRefusal(url) !== null) return null;
        const href = new URL(url).href;
        return { network, name: spec.name, href, handle: href.replace(/^https:\/\//i, '').replace(/\/$/, '') };
    }
    const value = normalizeAccount(network, typeof account.handle === 'string' ? account.handle : '');
    if (value === '' || accountRefusal(network, value) !== null) return null;
    return {
        network,
        name: spec.name,
        href: spec.base + encodeURIComponent(value),
        handle: network === 'whatsapp' ? `+${value}` : value,
    };
};

/**
 * The links to draw from a profile's `socialLinks`, in the networks' order, each network once.
 *
 * @param {unknown} list
 * @returns {SocialLink[]}
 */
export const linksOf = (list) => {
    if (!Array.isArray(list)) return [];
    const byNetwork = new Map();
    list.forEach((account) => {
        const link = linkOf(account);
        if (link && !byNetwork.has(link.network)) byNetwork.set(link.network, link);
    });
    return NETWORK_KEYS.filter((network) => byNetwork.has(network)).map((network) => byNetwork.get(network));
};

/**
 * The edit form's model from the own profile's `socialLinksEdit`: the checked networks in order, each with its
 * current value (the website prefilled with `suggestedWebsite` when it has none), WhatsApp's audience, and the
 * eligibility note. Null without usable data.
 *
 * @param {unknown} edit
 * @returns {{fields: Array<{network: Network, name: string, prefix: string, value: string}>, audience: string, eligible: boolean, eligibility: string, minComments: number}|null}
 */
export const editModel = (edit) => {
    if (!edit || typeof edit !== 'object' || !Array.isArray(edit.networks)) return null;
    const values = edit.values && typeof edit.values === 'object' ? edit.values : {};
    const fields = NETWORK_KEYS.filter((network) => edit.networks.includes(network)).map((network) => {
        let value = typeof values[network] === 'string' ? values[network] : '';
        if (network === 'website' && value === '' && typeof edit.suggestedWebsite === 'string'
            && websiteRefusal(edit.suggestedWebsite) === null) {
            value = edit.suggestedWebsite;
        }
        if (network === 'whatsapp' && value !== '') value = `+${value}`;
        return { network, name: NETWORKS[network].name, prefix: NETWORKS[network].prefix, value };
    });
    if (fields.length === 0) return null;
    return {
        fields,
        audience: AUDIENCES.includes(edit.whatsappAudience) ? edit.whatsappAudience : 'followers',
        eligible: edit.eligible !== false,
        eligibility: typeof edit.eligibility === 'string' ? edit.eligibility : 'everyone',
        minComments: Number.isInteger(edit.minComments) ? edit.minComments : 0,
    };
};

/**
 * The save request's body and the refusals found before sending it.
 *
 * @param {Record<string, unknown>} typed The fields' values by network.
 * @param {unknown} audience WhatsApp's audience.
 * @returns {{body: {accounts: Record<string, string>, whatsappAudience: string}, errors: Record<string, AccountError>}}
 */
export const saveRequest = (typed, audience) => {
    const accounts = {};
    const errors = {};
    Object.keys(typed || {}).forEach((network) => {
        if (!isNetwork(network)) return;
        const value = normalizeAccount(network, typed[network]);
        const refusal = accountRefusal(network, value);
        if (refusal) errors[network] = refusal;
        else accounts[network] = value;
    });
    return {
        body: { accounts, whatsappAudience: AUDIENCES.includes(audience) ? audience : 'followers' },
        errors,
    };
};

/**
 * The fields a 400 answer of the save route names, as translation keys by network.
 *
 * @param {unknown} payload
 * @returns {Record<string, string>}
 */
export const answerErrors = (payload) => {
    const keys = { invalid: 'socialInvalid', too_long: 'socialTooLong', not_allowed: 'socialNotAllowed' };
    const errors = payload && typeof payload === 'object' && payload.errors && typeof payload.errors === 'object'
        ? payload.errors
        : {};
    const fields = {};
    Object.keys(errors).forEach((network) => {
        if (isNetwork(network)) fields[network] = keys[errors[network]] || 'socialInvalid';
    });
    return fields;
};

/**
 * Whether WhatsApp's warning shows: whenever its field holds a value.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export const whatsappWarningShown = (value) => typeof value === 'string' && value.trim() !== '';

/**
 * The links row of a profile: a list of links opened in a new tab, `rel` {@link LINK_REL}.
 *
 * @param {Document} doc
 * @param {SocialLink[]} links
 * @param {(link: SocialLink) => string} [label] The network's name as shown (the website's is translated).
 * @returns {HTMLUListElement}
 */
export const linksList = (doc, links, label = (link) => link.name) => {
    const list = doc.createElement('ul');
    list.className = 'ql-profile__social-list';
    links.forEach((link) => {
        const item = doc.createElement('li');
        item.className = 'ql-profile__social-item';
        const anchor = doc.createElement('a');
        anchor.className = `ql-profile__social-link ql-profile__social-link--${link.network}`;
        anchor.setAttribute('href', link.href);
        anchor.setAttribute('target', '_blank');
        anchor.setAttribute('rel', LINK_REL);
        anchor.setAttribute('data-network', link.network);
        const name = doc.createElement('span');
        name.className = 'ql-profile__social-network';
        name.textContent = label(link);
        const handle = doc.createElement('span');
        handle.className = 'ql-profile__social-handle';
        handle.textContent = link.handle;
        anchor.appendChild(name);
        anchor.appendChild(handle);
        item.appendChild(anchor);
        list.appendChild(item);
    });
    return list;
};

/**
 * The edit form's fields (the modal's body) from {@link editModel}: per network a labelled field with its fixed
 * prefix and an error line; under WhatsApp's field its warning (hidden while the field is empty) and its audience;
 * the eligibility note while the member does not qualify. Values are set as properties, never as markup.
 *
 * @param {Document} doc
 * @param {NonNullable<ReturnType<typeof editModel>>} model
 * @param {(key: string, options?: object) => string} translate
 * @returns {HTMLDivElement}
 */
export const editForm = (doc, model, translate) => {
    const form = doc.createElement('div');
    form.className = 'ql-social-form';
    if (!model.eligible) {
        const note = doc.createElement('p');
        note.className = 'ql-social-form__note';
        note.setAttribute('data-social-note', 'true');
        const rule = model.eligibility === 'comments'
            ? translate('socialRuleComments', { count: model.minComments })
            : (model.eligibility === 'level' ? translate('socialRuleLevel') : '');
        note.textContent = `${translate('socialNotShownYet')} ${rule}`.trim();
        form.appendChild(note);
    }
    model.fields.forEach((field) => {
        const id = `ql-social-${field.network}`;
        const group = doc.createElement('div');
        group.className = 'ql-form-group ql-social-field';
        group.setAttribute('data-field-id', `social-${field.network}`);
        group.setAttribute('data-network', field.network);

        const label = doc.createElement('label');
        label.className = 'ql-social-field__label';
        label.setAttribute('for', id);
        label.textContent = field.network === 'website' ? translate('socialWebsite') : field.name;

        const row = doc.createElement('div');
        row.className = 'ql-social-field__row';
        const prefix = doc.createElement('span');
        prefix.className = 'ql-social-field__prefix';
        prefix.setAttribute('aria-hidden', 'true');
        prefix.textContent = field.network === 'website' ? '' : field.prefix;
        const input = doc.createElement('input');
        input.className = 'ql-input-field ql-social-field__input';
        input.setAttribute('id', id);
        input.setAttribute('name', field.network);
        input.setAttribute('type', field.network === 'website' ? 'url' : (field.network === 'whatsapp' ? 'tel' : 'text'));
        input.setAttribute('autocomplete', 'off');
        input.setAttribute('spellcheck', 'false');
        input.setAttribute('maxlength', String(MAX_RAW));
        if (field.network === 'website') input.setAttribute('placeholder', 'https://');
        input.value = field.value;
        if (prefix.textContent !== '') row.appendChild(prefix);
        row.appendChild(input);

        const error = doc.createElement('div');
        error.className = 'ql-field-error';

        group.appendChild(label);
        group.appendChild(row);
        group.appendChild(error);

        if (field.network === 'whatsapp') {
            const warning = doc.createElement('p');
            warning.className = 'ql-social-field__warning';
            warning.setAttribute('data-social-warning', 'true');
            warning.textContent = translate('socialWhatsappWarning');
            warning.hidden = !whatsappWarningShown(field.value);
            group.appendChild(warning);

            const audienceLabel = doc.createElement('label');
            audienceLabel.className = 'ql-social-field__audience-label';
            audienceLabel.setAttribute('for', 'ql-social-audience');
            audienceLabel.textContent = translate('socialAudience');
            const audience = doc.createElement('select');
            audience.className = 'ql-social-field__audience';
            audience.setAttribute('id', 'ql-social-audience');
            audience.setAttribute('name', 'whatsappAudience');
            const keys = { everyone: 'socialAudienceEveryone', followers: 'socialAudienceFollowers', onlyme: 'socialAudienceOnlyme' };
            AUDIENCES.forEach((value) => {
                const option = doc.createElement('option');
                option.setAttribute('value', value);
                option.textContent = translate(keys[value]);
                if (value === model.audience) option.setAttribute('selected', 'selected');
                audience.appendChild(option);
            });
            audience.value = model.audience;
            group.appendChild(audienceLabel);
            group.appendChild(audience);
        }
        form.appendChild(group);
    });
    return form;
};

const SocialLinks = {
    LINK_REL,
    NETWORKS,
    NETWORK_KEYS,
    AUDIENCES,
    PROFILE_REPORT_REASONS,
    isNetwork,
    normalizeAccount,
    skeleton,
    websiteRefusal,
    accountRefusal,
    linkOf,
    linksOf,
    editModel,
    saveRequest,
    answerErrors,
    whatsappWarningShown,
    linksList,
    editForm,
};

export default SocialLinks;
