/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/ui/inlineBox/inlineBox.view.js */
/**
 * @module UI/InlineBox/View
 * @description The DOM of the comments box in the page (`inlineBox.js`): its frame, the composer, the guest prompt,
 * one comment and the comment menu. Built with DOM nodes and text only: no markup from data ever reaches innerHTML
 * (the parsed comment HTML is sanitized by the controller, as in the drawer).
 *
 * Every class starts with `ql-box`, and none of the drawer's thread classes or ids is used, so the drawer's lookups
 * (`.ql-community-threads`, `#ql-thread-view`, `.ql-thread__header`...) never find the box, and the box's styles
 * (css/inline-thread.css) never reach the drawer.
 */
import I18n from '../../core/i18n.js';
import { assetBackground, nameColor } from '../../core/assets.js';
import { fill, initialsOf, pluralOf, SORTS } from './inlineBox.helpers.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** The box's own icons: 24 px outline paths drawn with `currentColor`. */
const ICONS = Object.freeze({
    like: 'M12 20.3 4.9 13.4A4.6 4.6 0 0 1 11.4 6.9l.6.6.6-.6a4.6 4.6 0 0 1 6.5 6.5Z',
    more: 'M5 12h.01M12 12h.01M19 12h.01',
    gif: 'M4 5h16v14H4zM9.5 10H8v4h2v-1.5M12.5 10v4M15.5 14v-4h2M15.5 12h1.5',
    emoji: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM8.5 14.5c1 1.3 2.1 2 3.5 2s2.5-.7 3.5-2M9 9.5h.01M15 9.5h.01',
    close: 'M6 6l12 12M18 6 6 18',
    eye: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7ZM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
    send: 'M22 2 11 13M22 2l-7 20-4-9-9-4 20-7Z'
});

/**
 * @param {string} key
 * @returns {string} The translation, or the `{{key}}` token the root's observer translates once its bundle loads.
 */
export const t = (key) => I18n.getTranslation(key);

/**
 * Translates the `{{key}}` tokens of a string (the widget's relative times).
 *
 * @param {string} text
 * @returns {string}
 */
export const tokens = (text) => String(text).replace(/{{(\w+)}}/g, (_, key) => I18n.getTranslation(key));

/**
 * A plural string of the box: `{key}One` or `{key}Other`, with its placeholders filled.
 *
 * @param {string} key   - e.g. `boxComments`.
 * @param {number} count
 * @param {Record<string, string|number>} [values]
 * @returns {string}
 */
export const plural = (key, count, values = {}) =>
    fill(t(`${key}${pluralOf(count, document.getElementById('ql-theme-root')?.getAttribute('lang') || undefined)}`), { n: count, ...values });

/**
 * @param {string} tag
 * @param {string} [className]
 * @param {Record<string, string>} [attributes]
 * @param {string} [text]
 * @returns {HTMLElement}
 */
export const el = (tag, className = '', attributes = {}, text = '') => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    Object.entries(attributes).forEach(([name, value]) => {
        if (value !== undefined && value !== null && value !== false) node.setAttribute(name, value === true ? '' : String(value));
    });
    if (text) node.textContent = text;
    return node;
};

/**
 * @param {keyof ICONS} name
 * @returns {SVGSVGElement}
 */
export const icon = (name) => {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.setAttribute('class', `ql-box__icon ql-box__icon--${name}`);
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', ICONS[name]);
    svg.appendChild(path);
    return svg;
};

/**
 * A button with an icon and, optionally, a visible label.
 *
 * @param {string} className
 * @param {{ icon?: keyof ICONS, label?: string, ariaLabel?: string, attributes?: Record<string, string> }} options
 * @returns {HTMLButtonElement}
 */
export const button = (className, { icon: iconName, label = '', ariaLabel = '', attributes = {} } = {}) => {
    const node = el('button', className, { type: 'button', ...(ariaLabel && { 'aria-label': ariaLabel }), ...attributes });
    if (iconName) node.appendChild(icon(iconName));
    if (label) node.appendChild(el('span', 'ql-box__label', {}, label));
    return node;
};

/**
 * An avatar: the picture, or the initials, and the frame a member equipped (gamification).
 *
 * @param {object|null} profile
 * @param {{ size: 'comment'|'reply'|'composer', assetBaseUrl?: string, removed?: boolean }} options
 * @returns {HTMLElement}
 */
export const avatar = (profile, { size, assetBaseUrl = '', removed = false }) => {
    const node = el('span', `ql-box__avatar ql-box__avatar--${size}`, { 'aria-hidden': 'true' });
    if (removed || !profile) return node;
    if (profile.picture) {
        node.classList.add('ql-box__avatar--picture');
        node.style.backgroundImage = `url("${String(profile.picture).replace(/["\\\n\r]/g, '')}")`;
    } else {
        node.textContent = initialsOf(profile.name);
    }
    if (profile.avatarFrameType === 'SQUARED') node.classList.add('ql-box__avatar--squared');
    if (profile.avatarFrameUrl) {
        const frame = el('span', 'ql-box__avatar-frame');
        frame.style.backgroundImage = assetBackground(assetBaseUrl, profile.avatarFrameUrl);
        node.appendChild(frame);
    }
    return node;
};

/**
 * The frame of the box: heading and order, the composer's place, the bounded list and its summary.
 *
 * @param {{ entity: string, maxHeight: number, titleId: string, sort: string }} options
 * @returns {{ box: HTMLElement, title: HTMLElement, sorts: HTMLButtonElement[], compose: HTMLElement,
 *             list: HTMLElement, items: HTMLElement, status: HTMLElement, sentinel: HTMLElement, summary: HTMLElement }}
 */
export const frame = ({ entity, maxHeight, titleId, sort }) => {
    const box = el('div', 'ql-box', { 'data-threads-entity': entity, 'data-ql-panel-host': '' });
    box.style.setProperty('--ql-box-max-height', `${maxHeight}px`);

    const header = el('div', 'ql-box__header');
    const title = el('h2', 'ql-box__title', { id: titleId, tabindex: '-1' }, t('comments'));
    const group = el('div', 'ql-box__sort', { role: 'group', 'aria-label': t('boxSortLabel') });
    const sorts = SORTS.map((option) => {
        const node = button('ql-box__sort-option', {
            label: t(option.labelKey),
            attributes: { 'data-sort': option.id, 'aria-pressed': option.id === sort ? 'true' : 'false' }
        });
        group.appendChild(node);
        return node;
    });
    header.append(title, group);

    const compose = el('div', 'ql-box__compose');

    const list = el('div', 'ql-box__list', { tabindex: '0', role: 'region', 'aria-labelledby': titleId, 'aria-busy': 'true' });
    const items = el('div', 'ql-box__items');
    const sentinel = el('div', 'ql-box__sentinel', { 'aria-hidden': 'true' });
    const status = el('div', 'ql-box__status', { role: 'status' });
    list.append(items, sentinel, status);

    const summary = el('p', 'ql-box__summary', { 'aria-live': 'polite' });

    box.append(header, compose, list, summary);
    return { box, title, sorts, compose, list, items, status, sentinel, summary };
};

/**
 * The guest's prompt in the composer's place: log in, and register when the site allows it.
 *
 * @param {{ register: boolean }} options
 * @returns {{ node: HTMLElement, login: HTMLButtonElement, register: HTMLButtonElement|null }}
 */
export const guestPrompt = ({ register }) => {
    const node = el('div', 'ql-box__guest');
    node.appendChild(el('p', 'ql-box__guest-text', {}, t('boxGuestPrompt')));
    const actions = el('div', 'ql-box__guest-actions');
    const login = button('ql-box__button ql-box__button--primary ql-box__login', { label: t('boxLogin') });
    actions.appendChild(login);
    let registerButton = null;
    if (register) {
        registerButton = button('ql-box__button ql-box__register', { label: t('boxRegister') });
        actions.appendChild(registerButton);
    }
    node.appendChild(actions);
    return { node, login, register: registerButton };
};

/**
 * A composer: the member's avatar and a field that grows when focused, with its tools and buttons.
 *
 * @param {{ id: string, profile: object|null, assetBaseUrl: string, reply: boolean, maxLength: number,
 *           gif: boolean, emoji: boolean, mic: boolean }} options
 * @returns {{ node: HTMLElement, field: HTMLTextAreaElement, tools: HTMLElement, gifButton: HTMLButtonElement|null,
 *             micSlot: HTMLElement|null, attachments: HTMLElement, panels: HTMLElement, cancel: HTMLButtonElement,
 *             publish: HTMLButtonElement, error: HTMLElement }}
 */
export const composer = ({ id, profile, assetBaseUrl, reply, maxLength, gif, emoji, mic }) => {
    const node = el('div', `ql-box__composer${reply ? ' ql-box__composer--reply' : ''}`, { 'data-ql-panel-host': '' });
    node.appendChild(avatar(profile, { size: reply ? 'reply' : 'composer', assetBaseUrl }));

    const body = el('div', 'ql-box__composer-body');
    const label = el('label', 'ql-box__visually-hidden', { for: id }, t('boxComposeLabel'));
    const field = el('textarea', 'ql-box__field', {
        id,
        rows: '1',
        placeholder: t(reply ? 'boxWriteReply' : 'boxWrite'),
        ...(maxLength > 0 && { maxlength: String(maxLength) })
    });
    const attachments = el('div', 'ql-box__attachments');
    const panels = el('div', 'ql-box__panels', { 'data-ql-panel-slot': '' });

    const bar = el('div', 'ql-box__composer-bar');
    const tools = el('div', 'ql-box__tools');
    let gifButton = null;
    if (gif) {
        gifButton = button('ql-box__tool ql-box__tool--gif', { icon: 'gif', ariaLabel: t('boxInsertGif') });
        tools.appendChild(gifButton);
    }
    if (emoji) {
        // The widget's emoji picker opens for any `.emoji-button` and writes into its `data-target-id`.
        tools.appendChild(button('ql-box__tool emoji-button', { icon: 'emoji', ariaLabel: t('boxInsertEmoji'), attributes: { 'data-target-id': id } }));
    }
    let micSlot = null;
    if (mic) {
        // The voice button of features/audio.js is inserted right after this slot.
        micSlot = el('span', 'ql-box__mic-slot', { 'aria-hidden': 'true' });
        tools.appendChild(micSlot);
    }
    const buttons = el('div', 'ql-box__composer-buttons');
    const cancel = button('ql-box__button ql-box__cancel', { label: t('cancel') });
    const publish = button('ql-box__button ql-box__button--primary ql-box__publish', { label: t('boxPublish') });
    buttons.append(cancel, publish);
    bar.append(tools, buttons);

    const error = el('p', 'ql-box__error', { role: 'alert', hidden: true });
    body.append(label, field, attachments, panels, bar, error);
    node.appendChild(body);
    return { node, field, tools, gifButton, micSlot, attachments, panels, cancel, publish, error };
};

/**
 * One comment, with its replies' place.
 *
 * @param {object} comment - The API's comment.
 * @param {{ reply: boolean, parentName: string|null, removed: boolean, inPlace: boolean, badge: string|null,
 *           assetBaseUrl: string, canReply: boolean, canShare: boolean, liked: boolean }} options
 * @returns {{ node: HTMLElement, text: HTMLElement, audio: HTMLElement, actions: HTMLElement,
 *             like: HTMLButtonElement|null, toggle: HTMLButtonElement|null, replies: HTMLElement, slot: HTMLElement }}
 */
export const commentNode = (comment, options) => {
    const { reply, parentName, removed, inPlace, badge, assetBaseUrl, canReply, canShare, liked } = options;
    const profile = removed ? null : comment.profile || null;
    const name = profile?.name || t('user');

    const node = el('article', `ql-box__comment${reply ? ' ql-box__comment--reply' : ''}${removed ? ' ql-box__comment--removed' : ''}`, {
        'data-comment-id': comment._id,
        'data-author-id': removed ? undefined : comment.author,
        ...(badge && { 'data-mod-badge': badge })
    });
    node.tabIndex = -1;

    const avatarNode = avatar(profile, { size: reply ? 'reply' : 'comment', assetBaseUrl, removed });
    if (!removed && comment.author) {
        const avatarButton = el('button', 'ql-box__avatar-button', {
            type: 'button',
            'data-author-id': comment.author,
            'aria-label': fill(t('boxAvatarOf'), { name })
        });
        avatarButton.appendChild(avatarNode);
        node.appendChild(avatarButton);
    } else {
        node.appendChild(avatarNode);
    }

    const main = el('div', 'ql-box__main');
    const meta = el('div', 'ql-box__meta');
    if (!removed) {
        const author = el('button', 'ql-box__author', { type: 'button', 'data-author-id': comment.author }, name);
        const color = nameColor(profile?.nameColor);
        if (color) author.style.color = color;
        meta.appendChild(author);
        if (badge) meta.appendChild(el('span', `ql-box__badge ql-box__badge--${inPlace ? 'moderation' : 'role'}`, {}, t(badge)));
    }
    const when = el('span', 'ql-box__time');
    const stamp = comment.timestamp ?? comment.created_at;
    if (stamp) {
        const time = el('time', '', { datetime: new Date(stamp).toISOString?.() || '' });
        when.appendChild(time);
    }
    meta.appendChild(when);
    if (!removed) {
        meta.appendChild(button('ql-box__menu-button', {
            icon: 'more',
            ariaLabel: t('boxMoreOptions'),
            attributes: { 'aria-haspopup': 'menu', 'aria-expanded': 'false' }
        }));
    }
    main.appendChild(meta);

    if (reply && parentName) {
        const to = el('p', 'ql-box__reply-to');
        const [before, after = ''] = t('boxInReplyTo').split('{name}');
        to.append(document.createTextNode(before), el('span', 'ql-box__reply-to-name', {}, parentName), document.createTextNode(after));
        main.appendChild(to);
    }

    const text = el('div', 'ql-box__text', { id: `ql-box-text-${comment._id}` });
    if (removed) text.appendChild(el('p', 'ql-box__removed', {}, t('commentRemoved')));
    else text.appendChild(el('p', 'ql-box__plain', {}, typeof comment.text === 'string' ? comment.text : ''));
    main.appendChild(text);

    const audio = el('div', 'ql-box__audio');
    main.appendChild(audio);

    const actions = el('div', 'ql-box__actions');
    let like = null;
    if (!removed && !inPlace) {
        like = button('ql-box__action ql-box__like', {
            icon: 'like',
            label: String(comment.likes ?? 0),
            ariaLabel: t('boxLike'),
            attributes: { 'aria-pressed': liked ? 'true' : 'false' }
        });
        actions.appendChild(like);
        if (canReply) actions.appendChild(button('ql-box__action ql-box__reply', { label: t('reply') }));
        if (canShare) actions.appendChild(button('ql-box__action ql-box__share', { label: t('share') }));
    }
    if (actions.childElementCount) main.appendChild(actions);

    const slot = el('div', 'ql-box__reply-slot');
    main.appendChild(slot);

    let toggle = null;
    const count = Number(comment.repliesCount) || 0;
    if (count > 0) {
        toggle = button('ql-box__toggle', {
            label: plural('boxViewReplies', count),
            attributes: { 'aria-expanded': 'false', 'aria-controls': `ql-box-replies-${comment._id}`, 'data-count': String(count) }
        });
        main.appendChild(toggle);
    }
    const replies = el('div', 'ql-box__replies', { id: `ql-box-replies-${comment._id}`, hidden: true });
    main.appendChild(replies);

    node.appendChild(main);
    return { node, text, audio, actions, like, toggle, replies, slot };
};

/**
 * Fills a comment's time with its relative form (refreshed when the box renders the comment again).
 *
 * @param {HTMLElement} node
 * @param {string} relative - The widget's relative time, with tokens.
 * @param {boolean} edited
 */
export const setTime = (node, relative, edited) => {
    const time = node.querySelector(':scope > .ql-box__main > .ql-box__meta .ql-box__time time');
    if (!time) return;
    time.textContent = `${edited ? `${t('edited')} · ` : ''}${tokens(relative)}`;
};

/**
 * Sets a like button's count and state.
 *
 * @param {HTMLButtonElement|null} like
 * @param {number} count
 * @param {boolean} liked
 */
export const setLike = (like, count, liked) => {
    if (!like) return;
    const label = like.querySelector('.ql-box__label');
    if (label) label.textContent = String(Math.max(0, Number(count) || 0));
    like.setAttribute('aria-pressed', liked ? 'true' : 'false');
};

/**
 * The comment menu: a list of buttons under the "more" button.
 *
 * @param {Array<{ id: string, label: string, danger?: boolean }>} entries
 * @param {string} menuId
 * @returns {HTMLElement}
 */
export const menu = (entries, menuId) => {
    const node = el('div', 'ql-box__menu', { role: 'menu', id: menuId });
    entries.forEach((entry) => {
        node.appendChild(el('button', `ql-box__menu-item${entry.danger ? ' ql-box__menu-item--danger' : ''}`, {
            type: 'button', role: 'menuitem', tabindex: '-1', 'data-menu-action': entry.id
        }, entry.label));
    });
    return node;
};

/**
 * A confirmation row in place of a comment's actions (delete).
 *
 * @param {string} question
 * @param {string} confirmLabel
 * @returns {{ node: HTMLElement, confirm: HTMLButtonElement, cancel: HTMLButtonElement }}
 */
export const confirmRow = (question, confirmLabel) => {
    const node = el('div', 'ql-box__confirm', { role: 'group' });
    node.appendChild(el('span', 'ql-box__confirm-text', {}, question));
    const cancel = button('ql-box__button ql-box__confirm-cancel', { label: t('cancel') });
    const confirm = button('ql-box__button ql-box__button--danger ql-box__confirm-ok', { label: confirmLabel });
    node.append(cancel, confirm);
    return { node, confirm, cancel };
};

/**
 * The attachment preview of a composer (a GIF or a recording), with its remove button.
 *
 * @param {HTMLElement} content
 * @param {string} removeLabel
 * @returns {{ node: HTMLElement, remove: HTMLButtonElement }}
 */
export const attachment = (content, removeLabel) => {
    const node = el('div', 'ql-box__attachment');
    const remove = button('ql-box__attachment-remove', { icon: 'close', ariaLabel: removeLabel });
    node.append(content, remove);
    return { node, remove };
};
