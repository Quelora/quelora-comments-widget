/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/modules/profile/profile.templates.js */
/**
 * @module Modules/Profile/Templates
 * @description Pure HTML generation functions for Profile UI.
 * Updated: Added "Start Chat" button logic for online users.
 * @version 1.1.0
 */

import ConfModule from '../../core/conf.js';
import UtilsModule from '../../core/utils.js';
import I18n from '../../core/i18n.js';
import IconsModule from '../../ui/icons.js';
import FeatureGates from '../../core/featureGates.js';
import { escapeHtml, renderPreviewHtml } from '../../core/textPreview.js';
import { backgroundImageStyle } from '../../core/safeHtml.js';
import { PROFILE_FOLLOW_LISTS } from './profile.helpers.js';
import { assetBackground } from '../../core/assets.js';

/**
 * Comment text preview: escaped text with GIF thumbnails (labels while the site's GIF switch is off) instead of the
 * raw `![GIF](giphy|<id>)` notation. When
 * `previewId` is given, the element gets that id so the markdown parser's answer can replace it (as in the thread).
 *
 * @param {string} text
 * @param {string} [previewId]
 * @param {string} [extraClass]
 * @returns {string}
 */
const _commentPreview = (text, previewId, extraClass = '') => {
    const idAttr = previewId ? ` id="ql-profile-content-${escapeHtml(previewId)}"` : '';
    const cls = `ql-profile__comment-preview${extraClass ? ` ${extraClass}` : ''}`;
    const gifs = Boolean(ConfModule.get('comments.allowGif', false));
    return `<div${idAttr} class="${cls}">${renderPreviewHtml(text, { gifs })}</div>`;
};

export const ProfileTemplates = {
    
    avatar: (user, isList = false) => {
        const style = escapeHtml(backgroundImageStyle(user.picture));
        const content = user.picture ? '' : escapeHtml(user.name?.split(' ').map(n => n[0]).join('').toUpperCase().substring(0, 2) || '');
        const assetBaseUrl = ConfModule.get('assetBaseUrl') || '';
        const isSquared = user.avatarFrameType === 'SQUARED';
        const shapeClass = isSquared ? 'squared' : '';
        
        if (isList) {
            // Inline styles used to ensure layout stability without external CSS dependencies for the wrapper
            const frameStyle = user.avatarFrameUrl
                ? escapeHtml(`background-image: ${assetBackground(assetBaseUrl, user.avatarFrameUrl)}; display: block;`)
                : 'display: none;';
            
            return `
                <div class="ql-profile__list-avatar-wrapper">
                    <div class="ql-profile__list-avatar ${shapeClass}" 
                         style="${style}; width: 100%; height: 100%; margin: 0;" 
                         data-member-id="${escapeHtml(user.author)}">
                         ${content}
                    </div>
                    <div class="ql-profile__list-frame ${shapeClass}" 
                         style="${frameStyle}">
                    </div>
                </div>`;
        }

        return `
            <div class="avatar-wrapper" data-member-id="${escapeHtml(user.author)}">
                ${user.avatarFrameUrl ? `<div class="avatar-frame ${shapeClass}" style="${escapeHtml(`background-image: ${assetBackground(assetBaseUrl, user.avatarFrameUrl)}`)}"></div>` : ''}
                <div class="comment-avatar ${shapeClass}" style="${style}">${content}</div>
            </div>`;
    },

    userInfo: (user) => `
        <div class="ql-profile__list-info">
            <span class="ql-profile__list-name" data-member-id="${escapeHtml(user.author)}">${escapeHtml(user.name || I18n.getTranslation('user'))}</span>
            <span class="ql-profile__list-sub">${escapeHtml([user.given_name, user.family_name].filter(Boolean).join(' '))}</span>
        </div>`,

    followButton: (user, isOwnProfile) => {
        // Own profile, or following turned off (`followers.enabled: false`): no button.
        if (isOwnProfile || !FeatureGates.followersEnabled()) return '<span class="follow-placeholder"></span>';

        const isFollowing = user.isFollowing;
        const isPending = user.isFollowRequestSent;
        const state = isPending ? 'pending' : (isFollowing ? 'following' : 'not-following');
        const icon = isPending ? 'schedule_send' : (isFollowing ? 'people' : 'person_add');
        const textKey = isPending ? 'pending' : (isFollowing ? 'following' : 'follow');
        const approvalData = user.followerApproval ?? false;

        let stateClass = '';
        if (state === 'following' || state === 'pending') stateClass += ' ql-btn--active';
        if (state === 'pending') stateClass += ' ql-btn--pending';

        const iconHTML = IconsModule.getIconSvg(icon) || `<span class="ql-icons-outlined">${icon}</span>`;
        const iconClasses = IconsModule.getIconSvg(icon) ? 'ql-icons-outlined ql-svg-icon' : 'ql-icons-outlined';

        return `
            <button class="ql-btn ql-btn--md follow-button ${stateClass}" 
                    data-member-id="${escapeHtml(user.author)}" 
                    data-follow-state="${state}" 
                    data-member-approval="${escapeHtml(String(approvalData))}">
                <span class="${iconClasses}">${iconHTML}</span>
                <span class="legend t" data-i18n-key="${textKey}" data-i18n-original="{{${textKey}}}">{{${textKey}}}</span>
            </button>
        `;
    },

    unblockButton: (user) => {
        const iconHTML = IconsModule.getIconSvg('unlock') || `<span class="ql-icons-outlined">unlock</span>`;
        const iconClasses = IconsModule.getIconSvg('unlock') ? 'ql-icons-outlined ql-svg-icon' : 'ql-icons-outlined';
        
        return `
            <button class="ql-btn ql-btn--md unblock-button" data-member-id="${escapeHtml(user.author)}">
                <span class="${iconClasses}">${iconHTML}</span>
                <span class="legend t" data-i18n-key="unblock" data-i18n-original="{{unblock}}">{{unblock}}</span>
            </button>
        `;
    },

    mainContainer: (userProfile, isOwn) => {
        const followersOn = FeatureGates.followersEnabled();
        const assetBaseUrl = ConfModule.get('assetBaseUrl') || '';
        const avatarStyle = escapeHtml(backgroundImageStyle(userProfile.picture));
        const avatarContent = userProfile.picture ? '' : escapeHtml(userProfile.name?.split(' ').map(n => n[0]).join('').toUpperCase().substring(0, 2) || '');
        const coverStyle = escapeHtml(backgroundImageStyle(userProfile.background));
        const isSquared = userProfile.avatarFrameType === 'SQUARED';
        const squaredClass = isSquared ? 'ql-profile__avatar--squared' : '';

        const statusIndicator = !isOwn 
            ? `<span class="ql-profile__status ${userProfile.online ? 'ql-profile__status--online' : ''}"></span>` 
            : '';

        return `
            <div class="ql-profile__header" style="${coverStyle}">
                ${isOwn ? `<button class="ql-profile__header-edit"><span class="ql-icons-outlined">photo</span></button>` : ''}
                
                <div class="ql-profile__avatar-box">
                    <div class="ql-profile__avatar ${squaredClass}" style="${avatarStyle}">
                         ${avatarContent}
                    </div>
                    ${isOwn ? `<button class="ql-profile__avatar-edit"><span class="ql-icons-outlined">photo</span></button>` : ''}
                    
                    ${userProfile.avatarFrameUrl ? `<div class="ql-profile__frame ${squaredClass}" style="${escapeHtml(`background-image: ${assetBackground(assetBaseUrl, userProfile.avatarFrameUrl)}`)}"></div>` : ''}
                    
                    ${statusIndicator}
                </div>
                <div class="ql-profile__info-container">
                    <div class="ql-profile__meta">
                        <div class="ql-profile__identity">
                            <h3 class="ql-profile__name">
                                ${escapeHtml(userProfile.name || I18n.getTranslation('user'))}
                                ${isOwn ? `<button class="ql-profile__name-edit" id="ql-profile-edit-trigger"><span class="ql-icons-outlined">edit</span></button>` : ''}
                            </h3>
                            <span class="ql-profile__username">${escapeHtml(userProfile.given_name || '')} ${escapeHtml(userProfile.family_name || '')}</span>
                        </div>
                        <div class="ql-profile__actions">
                            ${!isOwn ? ProfileTemplates.followButton(userProfile, false) : ''}
                        </div>
                    </div>
                </div>
            </div>

            <div class="ql-profile__tabs">
                ${ProfileTemplates._tabItem('comments', 'comment', userProfile.counts?.comments, true)}
                ${ProfileTemplates._tabItem('likes', 'favorite', userProfile.counts?.likes)}
                ${ProfileTemplates._tabItem('shares', 'share', userProfile.counts?.shares)}
                ${ProfileTemplates._tabItem('bookmarks', 'bookmark', userProfile.counts?.bookmarks)}
                
                <div class="ql-profile__tab ql-profile__tab--dropdown" data-tab="follow">
                    <span class="ql-icons-outlined ql-profile__tab-icon">people</span>
                    <span class="ql-icons-outlined">expand_more</span>
                    <div class="ql-profile__dropdown-menu">
                        ${followersOn ? ProfileTemplates._dropdownItem(PROFILE_FOLLOW_LISTS.FOLLOWERS, 'people', 'followers', userProfile.counts?.followers) : ''}
                        ${followersOn ? ProfileTemplates._dropdownItem(PROFILE_FOLLOW_LISTS.FOLLOWING, 'person', 'following', userProfile.counts?.following) : ''}
                        ${ProfileTemplates._dropdownItem('blocked', 'userbloked', 'blocked', userProfile.blocked?.length)}
                    </div>
                </div>
            </div>

            <div class="ql-profile__content comments ql-profile__content--active">
                <div class="ql-profile__search">
                    <span class="ql-icons-outlined">search</span>
                    <input class="ql-search__input" placeholder="{{search-comments}}">
                </div>
                <ul class="ql-profile__list"></ul>
            </div>
            
            ${['likes', 'shares', 'bookmarks', ...(followersOn ? [PROFILE_FOLLOW_LISTS.FOLLOWERS, PROFILE_FOLLOW_LISTS.FOLLOWING] : []), 'blocked'].map(type => `
            <div class="ql-profile__content ${type}">
                ${type !== 'blocked' ? `
                <div class="ql-profile__search">
                    <span class="ql-icons-outlined">search</span>
                    <input class="ql-search__input" placeholder="{{search-${type}}}">
                </div>` : ''}
                <ul class="ql-profile__list"></ul>
            </div>`).join('')}
        `;
    },

    _tabItem: (id, icon, count, isActive = false) => `
        <div class="ql-profile__tab ${isActive ? 'ql-profile__tab--active' : ''}" data-tab="${id}">
            <span class="ql-icons-outlined ql-profile__tab-icon">${icon}</span>
            <span class="ql-profile__tab-count">${UtilsModule.formatNumberAbbreviated(count || 0)}</span>
        </div>`,

    _dropdownItem: (id, icon, textKey, count) => `
        <div class="ql-profile__dropdown-item" data-tab="${id}">
            <span><span class="ql-icons-outlined">${icon}</span> <span class="t">{{${textKey}}}</span></span>
            <span class="ql-profile__dropdown-badge">${UtilsModule.formatNumberAbbreviated(count || 0)}</span>
        </div>`,

    suggestionItem: (u, ownProfile) => {
        const btn = ProfileTemplates.followButton(u, ownProfile?.author === u.author);
        const common = u.common_connections || 0;
        const connectionText = common > 0 
            ? `${common} ${I18n.getTranslation(common === 1 ? 'mutual_connection' : 'mutual_connections')}`
            : (u.reason === 'social' ? I18n.getTranslation('common_connections') : I18n.getTranslation('suggested_for_you'));

        return `
            <li class="ql-profile__user-card suggestion-item" tabindex="-1" data-member-id="${escapeHtml(u.author)}">
                ${ProfileTemplates.avatar(u, true)}
                <div class="ql-profile__list-info">
                    <span class="ql-profile__list-name" data-member-id="${escapeHtml(u.author)}">${escapeHtml(u.name || I18n.getTranslation('user'))}</span>
                    <span class="ql-profile__list-sub t">${connectionText}</span>
                </div>
                <div class="ql-profile__actions">
                    ${btn}
                    ${FeatureGates.followerSuggestionsEnabled() ? `<button class="ql-btn remove-suggestion" data-member-id="${escapeHtml(u.author)}">
                        <span class="ql-icons-outlined">delete</span>
                    </button>` : ''}
                </div>
            </li>`;
    },

    editProfileForm: (profile) => {
        const formHTML = document.createElement('div');
        formHTML.className = 'ql-registration-drawer ql-profile-edit-form';
        
        const createPlainInput = (id, labelKey, value, autocomplete, required = false) => `
            <div class="ql-form-group floating-label-group ${value ? 'active' : ''}" data-field-id="${id}">
                <div class="ql-input-wrapper ql-input-wrapper--plain">
                    <input type="text" id="${id}" ${required ? 'required' : ''} value="${escapeHtml(value || '')}" autocomplete="${autocomplete}" class="ql-input-field">
                    <label for="${id}" class="t">{{${labelKey}}}</label>
                </div>
                <div class="ql-field-error t"></div>
            </div>`;

        // `profile.allowPasswordChange: false`: the host owns passwords. Link to its account page
        // (`login.profileUrl`) when there is one, otherwise leave the section out.
        const passwordSection = FeatureGates.passwordChangeEnabled()
            ? `
                <div class="ql-form-section">
                    <button type="button" id="ql-toggle-password-btn" class="ql-btn-toggle-password">
                        <span class="ql-icons-outlined">lock_reset</span>
                        <span class="t">{{changePassword}}</span>
                        <span class="ql-icons-outlined arrow">chevron_right</span>
                    </button>
                    
                    <div id="ql-password-fields-container" class="ql-password-container" style="display: none;">
                        <h4 class="ql-form-title t">{{security}}</h4>
                        
                        <div class="ql-form-group floating-label-group" data-field-id="edit-password-original">
                            <div class="ql-input-wrapper">
                                <div class="ql-input-icon"><span class="ql-icons-outlined">lock</span></div>
                                <input type="password" id="edit-password-original" autocomplete="current-password" class="ql-input-field">
                                <label for="edit-password-original" class="t">{{currentPassword}}</label>
                            </div>
                            <div class="ql-field-error t"></div>
                        </div>
                        
                        <div class="ql-form-group floating-label-group" data-field-id="edit-password">
                            <div class="ql-input-wrapper">
                                <div class="ql-input-icon"><span class="ql-icons-outlined">lock</span></div>
                                <input type="password" id="edit-password" autocomplete="new-password" class="ql-input-field">
                                <label for="edit-password" class="t">{{newPassword}}</label>
                            </div>
                            <div id="password-strength-meter" class="password-strength-meter">
                                <div class="strength-bar-container">
                                    <div class="strength-bar"></div>
                                </div>
                                <span class="strength-text"></span>
                            </div>
                            <div class="ql-field-error t"></div>
                        </div>
                        
                        <div class="ql-form-group floating-label-group" data-field-id="edit-password-verify">
                            <div class="ql-input-wrapper">
                                <div class="ql-input-icon"><span class="ql-icons-outlined">lock</span></div>
                                <input type="password" id="edit-password-verify" autocomplete="new-password" class="ql-input-field">
                                <label for="edit-password-verify" class="t">{{passwordVerify}}</label>
                            </div>
                            <div class="ql-field-error t"></div>
                        </div>
                    </div>
                </div>
`
            : ProfileTemplates._externalPasswordLink(FeatureGates.externalProfileUrl());

        formHTML.innerHTML = `
            <div class="ql-form-step step-1 active">
                
                <div id="ql-form-status" class="ql-form-status t" style="display:none;"></div>

                <div class="ql-form-section">
                    <h4 class="ql-form-title t">{{personalInfo}}</h4>
                    
                    ${createPlainInput('edit-name', 'userName', profile.name, 'username', true)}
                    
                    <div class="ql-form-row two-col">
                        ${createPlainInput('edit-given-name', 'firstName', profile.given_name, 'given-name', true)}
                        ${createPlainInput('edit-family-name', 'lastName', profile.family_name, 'family-name')}
                    </div>
                </div>

${passwordSection}
            </div>`;

        const toggleBtn = formHTML.querySelector('#ql-toggle-password-btn');
        const container = formHTML.querySelector('#ql-password-fields-container');
        
        if (toggleBtn && container) {
            toggleBtn.addEventListener('click', (e) => {
                e.preventDefault();
                toggleBtn.classList.add('hidden');
                container.style.display = 'block';
                container.getBoundingClientRect(); 
                container.classList.add('visible');
            });
        }
        return formHTML;
    },

    _externalPasswordLink: (url) => {
        if (!url) return '';
        return `
                <div class="ql-form-section">
                    <a class="ql-btn-toggle-password ql-profile-external-link" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">
                        <span class="ql-icons-outlined">lock_reset</span>
                        <span class="t">{{changePasswordOnAccountPage}}</span>
                        <span class="ql-icons-outlined arrow">open_in_new</span>
                    </a>
                </div>`;
    },

    skeleton: () => {
        const skLine = (w, h, m = '0') => `<div class="ql-skeleton ql-skeleton-line" style="width:${w};height:${h};margin:${m}"></div>`;
        return `
            <div class="ql-profile__header" style="background: var(--ql-secondary-color);">
                <div class="ql-profile__avatar-box">
                    <div class="ql-skeleton ql-skeleton-avatar" style="width: 100px; height: 100px; border: 4px solid var(--ql-secondary-color);"></div>
                </div>
                <div class="ql-profile__info-container" style="justify-content: flex-end; padding-bottom: 15px; height: 100%; width: 100%;">
                    <div class="ql-profile__meta" style="width: 100%; align-items: flex-start;">
                        <div class="ql-profile__identity" style="width: 60%;">
                            ${skLine('80%', '24px', '0 0 8px 0')}
                            ${skLine('50%', '16px')}
                        </div>
                    </div>
                </div>
            </div>
            <div class="ql-profile__tabs" style="pointer-events: none;">
                ${Array(4).fill('<div class="ql-profile__tab"><div class="ql-skeleton ql-skeleton-icon"></div></div>').join('')}
            </div>
            <div class="ql-profile__content ql-profile__content--active" style="padding: 0;">
                 <div style="padding: 20px; display: flex; flex-direction: column; gap: 20px;">
                    ${Array(10).fill(`
                        <div class="ql-skeleton-message ql-thread" style="width: 100%;">
                            <div class="ql-thread__header" style="display: flex; gap: 10px; margin-bottom: 10px;">
                                <div class="ql-skeleton ql-skeleton-avatar"></div>
                                <div style="display: flex; flex-direction: column; gap: 5px; justify-content: center;">
                                    ${skLine('300px', '10px')}
                                    ${skLine('300px', '10px')}
                                </div>
                            </div>
                        </div>
                    `).join('')}
                 </div>
            </div>`;
    },

    commentItem: (item, previewId) => {
        const date = `<span class="t">${UtilsModule.formatDate(item.created_at)}</span>`;
        const link = `<a class="ql-profile__item-link" href="#" data-bypass="true">${escapeHtml(item.referer?.title || I18n.getTranslation('noDescription'))}</a>`;
        const context = `<div class="ql-profile__item-context">${date} | ${link}</div>`;
        return `
            <div style="display: flex; gap: 10px; width: 100%;">
                ${ProfileTemplates.avatar(item.author, true)}
                <div style="flex: 1; display: flex; flex-direction: column;">
                    ${context}
                    ${_commentPreview(item.text, previewId, 'ql-markdown-body')}
                </div>
            </div>`;
    },

    likeItem: (item, previewId) => {
        const date = `<span class="t">${UtilsModule.formatDate(item.created_at)}</span>`;
        const titleText = item.referer?.title || item.title;
        const title = `<a class="ql-profile__item-link" href="#" data-bypass="true">${escapeHtml(titleText)}</a>`;
        const context = `<div class="ql-profile__item-context"><span class="ql-icons-outlined" style="font-size:14px">favorite</span> ${date} | ${title}</div>`;
        
        if (item.fk_type === 'comment' && item.text) {
             return `
                <div style="display: flex; gap: 10px; width: 100%;">
                    ${ProfileTemplates.avatar(item.author || item.referer?.author, true)}
                    <div style="flex: 1; display: flex; flex-direction: column;">
                        ${context}
                        ${_commentPreview(item.text, previewId)}
                    </div>
                </div>`;
        }
        return context;
    },

    simpleItem: (item, type) => {
        const data = type === 'shares' ? { date: item.madeAt, title: item.entity?.title } : { date: item.created_at, title: item.post?.title };
        const date = `<span class="t">${UtilsModule.formatDate(data.date)}</span>`;
        const title = `<span class="ql-profile__item-link">${escapeHtml(data.title)}</span>`;
        const icon = type === 'shares' ? 'share' : 'bookmark';
        return `<div class="ql-profile__item-context"><span class="ql-icons-outlined" style="font-size:14px">${icon}</span> ${date} | ${title}</div>`;
    }
};