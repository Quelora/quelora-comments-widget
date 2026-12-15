/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/extensions/gamification/gamification.templates.js */
/**
 * @module Extensions/Gamification/Templates
 * @description The HTML of the gamification panel (its Status, Shop and Bag tabs) and of the profile badges, adapted
 * from the Quelora Cloud widget's gamification UI (relicensed MIT by its copyright holder).
 *
 * Every value that comes from the API (level, quest, item and currency names, descriptions, icons, member names and
 * pictures, image paths, numbers) goes through `escapeHtml`, `assetUrl` or `cssUrl`: the cloud UI put them into HTML
 * as they came, so an administrator's or a pack's text could inject markup into every member's widget (finding
 * G27). Texts are the `gamification` namespace's, already translated by the caller's `t`.
 *
 * Differences from the cloud's shop and inventory: the tabs are an ARIA tablist and the category chips toggle
 * buttons; a permanent item the member owns stays in the shop marked "Owned" instead of disappearing; a Buy button the
 * balance cannot pay is disabled and says why; images load lazily through the browser (`loading="lazy"`) instead of
 * an IntersectionObserver; every button names its item for screen readers.
 *
 * No DOM access: the functions are pure and testable under Node.
 */

import { escapeHtml } from '../../core/textPreview.js';
import { assetBackground, assetUrl, nameColor } from '../../core/assets.js';

/**
 * @typedef {Object} TemplateContext
 * @property {function(string, Object=): string} t   - A translated text with `{{name}}` placeholders filled (plain
 *                                                     text, escaped by the templates).
 * @property {function(number): string}         num - A number formatted for the reader's language.
 * @property {string}                           assetBase - `assetBaseUrl`.
 * @property {function(string): boolean}        [hasIcon] - Whether the widget can draw an icon name.
 */

/** Medals of the leaderboard's first three places (decorative: the rank is also given as text). */
const MEDALS = ['🥇', '🥈', '🥉'];

/** The streak days drawn as dots. */
const STREAK_DOTS = 7;

/**
 * A non-negative integer from an API value (anything else is 0).
 *
 * @param {unknown} value
 * @returns {number}
 */
export const count = (value) => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};

/**
 * The initials of a name, for an avatar without a picture.
 *
 * @param {unknown} name
 * @returns {string}
 */
export const initials = (name) => (typeof name === 'string' ? name.trim() : '')
    .split(/\s+/).filter(Boolean).slice(0, 2).map((part) => Array.from(part)[0]).join('').toUpperCase();

/**
 * The frame the panel's avatar wears: a frame the member previews from the shop, else the equipped frame
 * (`activeEffects.PROFILE_FRAME`), else the level's frame, else none (spec §8.3).
 *
 * @param {Object} state - The `/gamification/me` body.
 * @param {{path: string, squared: boolean}|null} [preview] - The frame being previewed.
 * @returns {{path: string, squared: boolean}|null}
 */
export const frameOf = (state, preview = null) => {
    if (preview && typeof preview.path === 'string' && preview.path) return { path: preview.path, squared: Boolean(preview.squared) };
    const effect = state?.activeEffects?.PROFILE_FRAME;
    if (effect && typeof effect === 'object') {
        const path = effect.assetUrl || effect.thumbnailUrl || '';
        if (typeof path === 'string' && path) return { path, squared: effect.shape === 'SQUARED' };
    }
    const levelFrame = state?.level?.avatarFrameUrl;
    return typeof levelFrame === 'string' && levelFrame ? { path: levelFrame, squared: false } : null;
};

/**
 * An avatar: the picture, else the initials, with the frame over it.
 *
 * @param {{picture?: string, name?: string}} person
 * @param {{path: string, squared: boolean}|null} frame
 * @param {string} className - The block's class (`ql-gamification__avatar` or `ql-gamification__lb-avatar`).
 * @param {TemplateContext} ctx
 * @returns {string}
 */
const avatarHtml = (person, frame, className, ctx) => {
    const picture = typeof person?.picture === 'string' && person.picture ? assetBackground('', person.picture) : '';
    const squared = frame?.squared ? ` ${className}--squared` : '';
    const frameHtml = frame
        ? `<span class="${className}-frame${squared}" style="${escapeHtml(`background-image: ${assetBackground(ctx.assetBase, frame.path)}`)}"></span>`
        : '';
    return `<span class="${className}${squared}" aria-hidden="true"${picture ? ` style="${escapeHtml(`background-image: ${picture}`)}"` : ''}>`
        + `${picture ? '' : escapeHtml(initials(person?.name))}</span>${frameHtml}`;
};

/**
 * The panel's summary: avatar with its frame, name, level badge, wallet, and the progress bar to the next level.
 *
 * @param {Object} state - The `/gamification/me` body.
 * @param {{name?: string, picture?: string}|null} member - The member's own profile.
 * @param {TemplateContext} ctx
 * @param {{path: string, squared: boolean}|null} [preview] - A frame previewed from the shop.
 * @returns {string}
 */
export const summaryHtml = (state, member, ctx, preview = null) => {
    const { t, num } = ctx;
    const currency = state?.currency || {};
    const balance = count(state?.walletBalance);
    const progress = Math.min(100, count(state?.progress));
    const level = state?.level && typeof state.level === 'object' ? state.level : null;
    const next = state?.nextLevel && typeof state.nextLevel === 'object' ? state.nextLevel : null;
    const toNext = next ? Math.max(0, count(next.minPoints) - count(state?.lifetimePoints)) : 0;
    // The top level only for a member on a level with none above: a state without levels (a guest, a site without a
    // ladder) has nothing to progress to and shows no bar.
    const atTop = !next && level !== null;
    const progressText = next
        ? t('pointsToNext', { points: num(toNext), level: String(next.name ?? '') })
        : t('maxLevel');
    const progressHtml = next || atTop
        ? `
        <div class="ql-gamification__progress">
            <div class="ql-gamification__progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100"
                 aria-valuenow="${progress}" aria-valuetext="${escapeHtml(`${progress}% · ${progressText}`)}"
                 aria-label="${escapeHtml(next ? t('progressToNext', { level: String(next.name ?? '') }) : t('maxLevel'))}">
                <div class="ql-gamification__progress-fill" style="width: ${progress}%"></div>
            </div>
            <div class="ql-gamification__progress-text" aria-hidden="true">
                <span>${escapeHtml(progressText)}</span><span>${progress}%</span>
            </div>
        </div>`
        : '';
    const levelHtml = level
        ? `<span class="ql-gamification__level-badge"><span aria-hidden="true">⭐</span>`
            + `<span class="ql-visually-hidden">${escapeHtml(t('level'))}: </span><bdi>${escapeHtml(level.name ?? '')}</bdi></span>`
        : '';
    const symbol = typeof currency.symbol === 'string' ? currency.symbol : '';
    const currencyName = typeof currency.name === 'string' ? currency.name : '';

    return `
        <div class="ql-gamification__summary">
            <div class="ql-gamification__avatar-box">${avatarHtml(member, frameOf(state, preview), 'ql-gamification__avatar', ctx)}</div>
            <div class="ql-gamification__identity">
                <div class="ql-gamification__name" dir="auto">${escapeHtml(member?.name || '')}</div>
                ${levelHtml}
            </div>
            <div class="ql-gamification__wallet" data-balance="${balance}">
                <span class="ql-gamification__wallet-symbol" aria-hidden="true">${escapeHtml(symbol)}</span>
                <span class="ql-gamification__wallet-value" aria-hidden="true">${escapeHtml(num(balance))}</span>
                <span class="ql-visually-hidden">${escapeHtml(`${t('wallet')}: ${num(balance)} ${currencyName}`)}</span>
            </div>
        </div>${progressHtml}`;
};

/**
 * The streak card: the days in a row with seven dots, or the claim button when the day's reward is ready (§4.8).
 *
 * @param {Object} state
 * @param {TemplateContext} ctx
 * @returns {string}
 */
export const streakHtml = (state, ctx) => {
    const { t, num } = ctx;
    const days = count(state?.streak);
    const lit = days === 0 ? 0 : ((days - 1) % STREAK_DOTS) + 1;
    const dots = Array.from({ length: STREAK_DOTS }, (_, i) =>
        `<span class="ql-gamification__day-dot${i < lit ? ' ql-gamification__day-dot--active' : ''}"></span>`).join('');
    const claim = state?.streakClaimable
        ? `<button type="button" class="ql-gamification__btn ql-gamification__btn--primary" data-claim="streak">`
            + `<span aria-hidden="true">🎁</span> ${escapeHtml(t('claimStreakReward'))}</button>`
        : '';
    return `
        <section class="ql-gamification__card ql-gamification__streak${state?.streakClaimable ? ' ql-gamification__streak--ready' : ''}">
            <div class="ql-gamification__streak-info">
                <span class="ql-gamification__fire" aria-hidden="true">🔥</span>
                <span class="ql-gamification__streak-count">${escapeHtml(t('streakDays', { count: num(days) }))}</span>
            </div>
            <div class="ql-gamification__streak-days" aria-hidden="true">${dots}</div>
            ${claim}
        </section>`;
};

/**
 * One quest's reward: coins and XP, both shown (G13). The plugin answers `rewardCoins` and `rewardXp`; a server
 * that answers only the cloud's `reward` (coins, or XP when the quest pays no coins) shows that as coins.
 *
 * @param {Object} quest
 * @param {Object} currency
 * @param {TemplateContext} ctx
 * @returns {string}
 */
export const rewardHtml = (quest, currency, ctx) => {
    const { t, num } = ctx;
    const hasBoth = quest && ('rewardCoins' in quest || 'rewardXp' in quest);
    const coins = hasBoth ? count(quest.rewardCoins) : count(quest?.reward);
    const xp = hasBoth ? count(quest.rewardXp) : 0;
    const symbol = typeof currency?.symbol === 'string' ? currency.symbol : '';
    const name = typeof currency?.name === 'string' ? currency.name : '';
    const parts = [];
    if (coins) {
        parts.push(`<span class="ql-gamification__reward-coins"><span aria-hidden="true">${escapeHtml(symbol)} </span>`
            + `+${escapeHtml(num(coins))}<span class="ql-visually-hidden"> ${escapeHtml(name)}</span></span>`);
    }
    if (xp) parts.push(`<span class="ql-gamification__reward-xp">+${escapeHtml(num(xp))} ${escapeHtml(t('xp'))}</span>`);
    return parts.join(' ');
};

/**
 * The quests card: each quest with its progress `n/target`, its reward, and a claim button when it is complete,
 * a check when claimed (§8.3).
 *
 * @param {Object} state
 * @param {TemplateContext} ctx
 * @returns {string}
 */
export const questsHtml = (state, ctx) => {
    const { t, num } = ctx;
    const quests = Array.isArray(state?.dailyQuests) ? state.dailyQuests : [];
    const items = quests.map((quest) => {
        const target = Math.max(1, count(quest?.target));
        const done = Math.min(target, count(quest?.progress));
        const title = String(quest?.title ?? '');
        const status = quest?.status === 'completed' || quest?.status === 'claimable' ? quest.status : 'active';
        const named = typeof quest?.icon === 'string' && /^[a-z0-9_]{1,40}$/.test(quest.icon) ? quest.icon : '';
        const icon = named && (!ctx.hasIcon || ctx.hasIcon(named)) ? named : 'star';
        let action;
        if (status === 'claimable') {
            action = `<button type="button" class="ql-gamification__btn ql-gamification__btn--primary ql-gamification__claim"`
                + ` data-claim="quest" data-quest-id="${escapeHtml(quest.id)}"`
                + ` aria-label="${escapeHtml(t('claimQuest', { quest: title }))}">${escapeHtml(t('claim'))}</button>`;
        } else if (status === 'completed') {
            action = `<span class="ql-gamification__quest-done"><span class="ql-icons-outlined" aria-hidden="true">check_circle</span>`
                + `<span class="ql-visually-hidden">${escapeHtml(t('questClaimed'))}</span></span>`;
        } else {
            action = `<span class="ql-gamification__quest-count" aria-hidden="true">${escapeHtml(num(done))}/${escapeHtml(num(target))}</span>`;
        }
        return `
            <li class="ql-gamification__quest ql-gamification__quest--${status}" data-quest-id="${escapeHtml(quest?.id ?? '')}">
                <span class="ql-gamification__quest-icon ql-icons-outlined" aria-hidden="true">${icon}</span>
                <div class="ql-gamification__quest-info">
                    <div class="ql-gamification__quest-title" dir="auto">${escapeHtml(title)}</div>
                    <div class="ql-gamification__quest-reward">${rewardHtml(quest, state?.currency, ctx)}</div>
                    <div class="ql-gamification__quest-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${target}"
                         aria-valuenow="${done}" aria-label="${escapeHtml(title)}"
                         aria-valuetext="${escapeHtml(t('questProgress', { progress: num(done), target: num(target) }))}">
                        <span style="width: ${Math.round((done / target) * 100)}%"></span>
                    </div>
                </div>
                ${action}
            </li>`;
    }).join('');
    return `
        <section class="ql-gamification__card" aria-labelledby="ql-gamification-quests-title">
            <h3 class="ql-gamification__section-title" id="ql-gamification-quests-title">
                <span class="ql-icons-outlined" aria-hidden="true">assignment</span>${escapeHtml(t('quests'))}
            </h3>
            ${items ? `<ul class="ql-gamification__quests">${items}</ul>` : `<p class="ql-gamification__empty">${escapeHtml(t('noQuests'))}</p>`}
        </section>`;
};

/**
 * One leaderboard row: rank (a medal for the first three), avatar, name and points. A row is a button that opens
 * the member's profile.
 *
 * @param {Object} entry - `{rank, profile, points}`.
 * @param {boolean} isMe
 * @param {TemplateContext} ctx
 * @returns {string}
 */
const leaderboardRowHtml = (entry, isMe, ctx) => {
    const { t, num } = ctx;
    const profile = entry?.profile && typeof entry.profile === 'object' ? entry.profile : {};
    const rank = count(entry?.rank);
    const name = isMe ? t('lbYou') : String(profile.name || t('member'));
    const medal = rank >= 1 && rank <= 3 ? `<span aria-hidden="true">${MEDALS[rank - 1]}</span>` : `<span aria-hidden="true">${escapeHtml(num(rank))}</span>`;
    const author = typeof profile.author === 'string' ? profile.author : '';
    return `
        <li class="ql-gamification__lb-item${isMe ? ' ql-gamification__lb-item--me' : ''}">
            <button type="button" class="ql-gamification__lb-row" data-member-id="${escapeHtml(author)}"${author ? '' : ' disabled'}>
                <span class="ql-gamification__lb-rank">${medal}<span class="ql-visually-hidden">${escapeHtml(t('rank', { rank: num(rank) }))}</span></span>
                <span class="ql-gamification__lb-avatar-box">${avatarHtml(profile, null, 'ql-gamification__lb-avatar', ctx)}</span>
                <span class="ql-gamification__lb-name" dir="auto">${escapeHtml(name)}</span>
                <span class="ql-gamification__lb-points">${escapeHtml(num(count(entry?.points)))} ${escapeHtml(t('xp'))}</span>
            </button>
        </li>`;
};

/**
 * The leaderboard card: this month's top five, and the member's own row after them when they are not among them
 * (`userRank`, §5.3). `leaderboard` is null while it loads.
 *
 * @param {Object|null} leaderboard - The `/gamification/leaderboard` body.
 * @param {string} myAuthor - The member's `author`.
 * @param {TemplateContext} ctx
 * @returns {string}
 */
export const leaderboardHtml = (leaderboard, myAuthor, ctx) => {
    const { t } = ctx;
    let body;
    if (!leaderboard) {
        body = '<div class="ql-gamification__loader" role="presentation"></div>';
    } else {
        const list = Array.isArray(leaderboard.leaderboard) ? leaderboard.leaderboard.slice(0, 5) : [];
        const isMe = (entry) => Boolean(myAuthor) && entry?.profile?.author === myAuthor;
        const mine = leaderboard.userRank && typeof leaderboard.userRank === 'object' && !list.some(isMe)
            ? leaderboard.userRank : null;
        if (!list.length && !mine) {
            body = `<p class="ql-gamification__empty">${escapeHtml(t('noRanking'))}</p>`;
        } else {
            body = `<ol class="ql-gamification__leaderboard">${list.map((entry) => leaderboardRowHtml(entry, isMe(entry), ctx)).join('')}`
                + (mine ? `<li class="ql-gamification__lb-divider" aria-hidden="true">•••</li>${leaderboardRowHtml(mine, true, ctx)}` : '')
                + '</ol>';
        }
    }
    return `
        <section class="ql-gamification__card" aria-labelledby="ql-gamification-lb-title" aria-busy="${leaderboard ? 'false' : 'true'}">
            <h3 class="ql-gamification__section-title" id="ql-gamification-lb-title">
                <span class="ql-icons-outlined" aria-hidden="true">leaderboard</span>${escapeHtml(t('leaderboardMonth'))}
            </h3>
            ${body}
        </section>`;
};

/**
 * This month's and the lifetime points.
 *
 * @param {Object} state
 * @param {TemplateContext} ctx
 * @returns {string}
 */
export const pointsHtml = (state, ctx) => {
    const { t, num } = ctx;
    const stat = (value, key) => `<div class="ql-gamification__stat"><span class="ql-gamification__stat-value">${escapeHtml(num(count(value)))}</span>`
        + `<span class="ql-gamification__stat-label">${escapeHtml(t(key))}</span></div>`;
    return `<div class="ql-gamification__stats">${stat(state?.monthlyPoints, 'monthlyPoints')}${stat(state?.lifetimePoints, 'lifetimePoints')}</div>`;
};

/**
 * The badges under a profile's header: the level and the streak (`/gamification/user/{author}/public`, §5.5), and
 * on the member's own profile a button that opens the panel.
 *
 * @param {Object} stats - The public stats.
 * @param {boolean} isOwn
 * @param {TemplateContext} ctx
 * @returns {string}
 */
export const badgesHtml = (stats, isOwn, ctx) => {
    const { t, num } = ctx;
    const level = stats?.level && typeof stats.level === 'object' && stats.level.name ? stats.level : null;
    const streak = count(stats?.streak);
    const parts = [];
    if (level) {
        parts.push(`<span class="ql-gamification-badges__badge"><span aria-hidden="true">⭐</span>`
            + `<span class="ql-visually-hidden">${escapeHtml(t('level'))}: </span><bdi>${escapeHtml(level.name)}</bdi></span>`);
    }
    if (streak > 0) {
        parts.push(`<span class="ql-gamification-badges__badge ql-gamification-badges__badge--streak"><span aria-hidden="true">🔥</span>`
            + `${escapeHtml(t('streakDays', { count: num(streak) }))}</span>`);
    }
    if (isOwn) {
        parts.push(`<button type="button" class="ql-gamification-badges__open" data-gamification-open>`
            + `<span class="ql-icons-outlined" aria-hidden="true">emoji_events</span>${escapeHtml(t('gamification'))}</button>`);
    }
    return parts.join('');
};

// =============================================================================
// TABS, SHOP AND BAG
// =============================================================================

/** The panel's tabs, in order: `home` is the Status view. */
export const TABS = ['home', 'shop', 'inventory'];

/** The category filter of the shop and the bag (`all` and the item categories, lower case). */
export const CATEGORIES = ['all', 'cosmetic', 'utility', 'social'];

/** A permanent item with this effect can be bought again: its bonus stacks (spec §5.8). */
const STACKING_EFFECT = 'CHAR_LIMIT_INCREASE';

/** The id of the panel's one tab panel, which every tab controls. */
export const TABPANEL_ID = 'ql-gamification-tabpanel';

/**
 * The id of a tab.
 *
 * @param {string} tab
 * @returns {string}
 */
export const tabId = (tab) => `ql-gamification-tab-${tab}`;

/**
 * A shop item from the API, or null for anything without an id.
 *
 * @param {unknown} item
 * @returns {Object|null}
 */
export const itemOf = (item) => (item && typeof item === 'object' && typeof item._id === 'string' && item._id ? item : null);

/**
 * The shop's items and currency from a `/gamification/shop` body: the cloud nests them (`{items: {items, currency}}`,
 * G32); a flat `{items: [], currency}` is read too.
 *
 * @param {Object|null} body
 * @returns {{items: Object[], currency: Object|null}}
 */
export const shopOf = (body) => {
    const outer = body && typeof body === 'object' ? body : {};
    const inner = outer.items && typeof outer.items === 'object' && !Array.isArray(outer.items) ? outer.items : outer;
    const items = Array.isArray(inner.items) ? inner.items.map(itemOf).filter(Boolean) : [];
    const currency = inner.currency && typeof inner.currency === 'object' ? inner.currency : null;
    return { items, currency };
};

/**
 * The rows of a `/gamification/inventory` body that still have their item.
 *
 * @param {Object|Array|null} body
 * @returns {Object[]}
 */
export const inventoryOf = (body) => {
    const rows = Array.isArray(body) ? body : (Array.isArray(body?.inventory) ? body.inventory : []);
    return rows.filter((row) => row && typeof row === 'object' && typeof row._id === 'string' && itemOf(row.item_id));
};

/**
 * The items the member owns and cannot buy again: permanent items, except those whose effect stacks.
 *
 * @param {Object[]} inventory - Rows of {@link inventoryOf}.
 * @returns {Set<string>} Item ids.
 */
export const ownedIds = (inventory) => new Set((inventory || [])
    .map((row) => itemOf(row?.item_id))
    .filter((item) => item && item.type !== 'CONSUMABLE' && item.effectType !== STACKING_EFFECT)
    .map((item) => item._id));

/**
 * Whether an item is in a category of the filter.
 *
 * @param {Object} item
 * @param {string} category - One of {@link CATEGORIES}.
 * @returns {boolean}
 */
const inCategory = (item, category) => category === 'all'
    || (typeof item?.category === 'string' && item.category.toLowerCase() === category);

/**
 * The tablist: Status, Shop, Bag. The selected tab is the only one in the Tab order (roving tabindex).
 *
 * @param {string} active - One of {@link TABS}.
 * @param {TemplateContext} ctx
 * @returns {string}
 */
export const tabsHtml = (active, ctx) => {
    const { t } = ctx;
    const tabs = TABS.map((tab) => {
        const selected = tab === active;
        return `<button type="button" role="tab" class="ql-gamification__tab${selected ? ' ql-gamification__tab--active' : ''}"`
            + ` id="${tabId(tab)}" data-tab="${tab}" aria-controls="${TABPANEL_ID}" aria-selected="${selected}"`
            + ` tabindex="${selected ? 0 : -1}">${escapeHtml(t(tab))}</button>`;
    }).join('');
    return `<div class="ql-gamification__tabs" role="tablist" aria-label="${escapeHtml(t('tabsLabel'))}">${tabs}</div>`;
};

/**
 * The category filter: toggle buttons in a labelled group.
 *
 * @param {string} active - One of {@link CATEGORIES}.
 * @param {TemplateContext} ctx
 * @returns {string}
 */
export const categoriesHtml = (active, ctx) => {
    const { t } = ctx;
    const chips = CATEGORIES.map((category) => {
        const pressed = category === active;
        return `<button type="button" class="ql-gamification__chip${pressed ? ' ql-gamification__chip--active' : ''}"`
            + ` data-category="${category}" data-focus-key="category:${category}" aria-pressed="${pressed}">`
            + `${escapeHtml(t(`cat_${category}`))}</button>`;
    }).join('');
    return `<div class="ql-gamification__chips" role="group" aria-label="${escapeHtml(t('categoriesLabel'))}">${chips}</div>`;
};

/**
 * An item's picture: its thumbnail (or its image), else its emoji icon, else a parcel. Decorative: the name is text.
 *
 * @param {Object} item
 * @param {TemplateContext} ctx
 * @returns {string}
 */
const itemMediaHtml = (item, ctx) => {
    const metadata = item.metadata && typeof item.metadata === 'object' ? item.metadata : {};
    const icon = typeof item.icon === 'string' ? item.icon.trim() : '';
    const path = typeof metadata.thumbnailUrl === 'string' && metadata.thumbnailUrl ? metadata.thumbnailUrl : metadata.assetUrl;
    const url = icon ? '' : assetUrl(ctx.assetBase, path);
    const squared = item.effectType === 'PROFILE_FRAME' && metadata.shape === 'SQUARED' ? ' ql-gamification__item-media--squared' : '';
    let media;
    if (url) {
        media = `<img class="ql-gamification__item-img" src="${escapeHtml(url)}" alt="" loading="lazy" decoding="async">`;
    } else {
        media = `<span class="ql-gamification__item-icon">${escapeHtml(icon || '📦')}</span>`;
    }
    return `<div class="ql-gamification__item-media${squared}" aria-hidden="true">${media}</div>`;
};

/**
 * What every card shows: picture, name, description, category (and a name color's swatch).
 *
 * @param {Object} item
 * @param {string} nameId - The id of the name, which the card's buttons refer to.
 * @param {TemplateContext} ctx
 * @returns {string}
 */
const itemInfoHtml = (item, nameId, ctx) => {
    const { t } = ctx;
    const name = String(item.name ?? '');
    const description = typeof item.description === 'string' ? item.description.trim() : '';
    const category = typeof item.category === 'string' && CATEGORIES.includes(item.category.toLowerCase())
        ? item.category.toLowerCase() : '';
    const color = item.effectType === 'NICKNAME_COLOR' ? nameColor(item.metadata?.value) : '';
    const swatch = color
        ? `<span class="ql-gamification__swatch" style="background-color: ${color}" aria-hidden="true"></span>` : '';
    return `${itemMediaHtml(item, ctx)}
                <div class="ql-gamification__item-name" id="${nameId}" dir="auto">${escapeHtml(name)}</div>
                ${description ? `<p class="ql-gamification__item-desc" dir="auto">${escapeHtml(description)}</p>` : ''}
                ${category || swatch ? `<div class="ql-gamification__item-meta">${category ? `<span class="ql-gamification__item-type">${escapeHtml(t(`cat_${category}`))}</span>` : ''}${swatch}</div>` : ''}`;
};

/**
 * The Shop tab: the category filter and the items of the category. Buy is disabled when the balance is short (and
 * says so); an owned permanent item says "Owned"; a frame can be previewed on the panel's avatar.
 *
 * @param {Object|null} shop - {@link shopOf} of the `/gamification/shop` body; null while it loads.
 * @param {Object} view
 * @param {string} view.category - One of {@link CATEGORIES}.
 * @param {Object[]|null} view.inventory - {@link inventoryOf}; null while it loads.
 * @param {Object|null} view.state - The `/gamification/me` body (the balance and the currency).
 * @param {string|null} [view.previewId] - The item whose frame is previewed.
 * @param {Set<string>} [view.busy] - Items whose purchase is on its way.
 * @param {TemplateContext} ctx
 * @returns {string}
 */
export const shopHtml = (shop, view, ctx) => {
    const { t, num } = ctx;
    if (!shop) return `${categoriesHtml(view.category, ctx)}<div class="ql-gamification__loader" role="presentation"></div>`;
    const currency = shop.currency || view.state?.currency || {};
    const symbol = typeof currency.symbol === 'string' ? currency.symbol : '';
    const currencyName = typeof currency.name === 'string' ? currency.name : '';
    const owned = ownedIds(view.inventory);
    const balance = view.state ? count(view.state.walletBalance) : null;
    const busy = view.busy || new Set();
    const items = shop.items.filter((item) => inCategory(item, view.category));
    const cards = items.map((item, index) => {
        const name = String(item.name ?? '');
        const nameId = `ql-gamification-shop-${index}`;
        const price = count(item.priceCoins);
        const id = escapeHtml(item._id);
        let action;
        if (owned.has(item._id)) {
            action = `<span class="ql-gamification__item-state ql-gamification__item-state--owned">`
                + `<span class="ql-icons-outlined" aria-hidden="true">check</span>${escapeHtml(t('owned'))}</span>`;
        } else {
            const short = balance !== null && balance < price;
            const noteId = `ql-gamification-short-${index}`;
            const pending = busy.has(item._id);
            action = `<button type="button" class="ql-gamification__btn ql-gamification__btn--primary ql-gamification__buy"`
                + ` data-buy="${id}" data-focus-key="buy:${id}" aria-label="${escapeHtml(t('buyItem', { item: name }))}"`
                + `${short ? ` aria-describedby="${noteId}"` : ''}${short || pending ? ' disabled' : ''}${pending ? ' aria-busy="true"' : ''}>`
                + `${escapeHtml(t('buy'))}</button>`
                + (short ? `<span class="ql-gamification__item-note" id="${noteId}">${escapeHtml(t('notEnough', { currency: currencyName || symbol }))}</span>` : '');
        }
        let preview = '';
        const frame = item.effectType === 'PROFILE_FRAME' && typeof item.metadata?.assetUrl === 'string' ? item.metadata.assetUrl : '';
        if (frame) {
            const pressed = view.previewId === item._id;
            preview = `<button type="button" class="ql-gamification__preview" data-preview="${id}" data-focus-key="preview:${id}"`
                + ` data-preview-path="${escapeHtml(frame)}" data-preview-shape="${item.metadata.shape === 'SQUARED' ? 'SQUARED' : 'CIRCULAR'}"`
                + ` aria-pressed="${pressed}" aria-label="${escapeHtml(t('previewItem', { item: name }))}">`
                + `<span class="ql-icons-outlined" aria-hidden="true">visibility</span></button>`;
        }
        return `
            <li class="ql-gamification__item${owned.has(item._id) ? ' ql-gamification__item--owned' : ''}" data-item-id="${id}">
                ${preview}
                ${itemInfoHtml(item, nameId, ctx)}
                <div class="ql-gamification__item-price"><span aria-hidden="true">${escapeHtml(symbol)} </span>${escapeHtml(num(price))}`
                + `<span class="ql-visually-hidden"> ${escapeHtml(currencyName)}</span></div>
                ${action}
            </li>`;
    }).join('');
    return categoriesHtml(view.category, ctx) + (cards
        ? `<ul class="ql-gamification__grid">${cards}</ul>`
        : `<p class="ql-gamification__empty">${escapeHtml(t('emptyShop'))}</p>`);
};

/**
 * The Bag tab: the category filter and the member's items with their quantity, Equip or Unequip for permanent
 * items (the equipped state also as text), Use for consumables.
 *
 * @param {Object[]|null} inventory - {@link inventoryOf}; null while it loads.
 * @param {Object} view
 * @param {string} view.category - One of {@link CATEGORIES}.
 * @param {Set<string>} [view.busy] - Inventory rows whose action is on its way.
 * @param {TemplateContext} ctx
 * @returns {string}
 */
export const inventoryHtml = (inventory, view, ctx) => {
    const { t, num } = ctx;
    if (!inventory) return `${categoriesHtml(view.category, ctx)}<div class="ql-gamification__loader" role="presentation"></div>`;
    const busy = view.busy || new Set();
    const rows = inventory.filter((row) => inCategory(row.item_id, view.category));
    const cards = rows.map((row, index) => {
        const item = row.item_id;
        const name = String(item.name ?? '');
        const nameId = `ql-gamification-bag-${index}`;
        const id = escapeHtml(row._id);
        const quantity = count(row.quantity);
        const consumable = item.type === 'CONSUMABLE';
        const equipped = !consumable && row.isActive === true;
        const pending = busy.has(row._id);
        const state = pending ? ' disabled aria-busy="true"' : '';
        let action;
        if (consumable) {
            action = `<button type="button" class="ql-gamification__btn ql-gamification__btn--primary" data-use="${id}"`
                + ` data-focus-key="use:${id}" aria-label="${escapeHtml(t('useItem', { item: name }))}"${quantity < 1 ? ' disabled' : state}>`
                + `${escapeHtml(t('use'))}</button>`;
        } else {
            const verb = equipped ? 'unequip' : 'equip';
            action = `<button type="button" class="ql-gamification__btn${equipped ? '' : ' ql-gamification__btn--primary'}"`
                + ` data-equip="${id}" data-action="${verb}" data-focus-key="equip:${id}"`
                + ` aria-label="${escapeHtml(t(`${verb}Item`, { item: name }))}"${state}>${escapeHtml(t(verb))}</button>`;
        }
        const qty = consumable || quantity > 1
            ? `<span class="ql-gamification__qty"><span aria-hidden="true">×${escapeHtml(num(quantity))}</span>`
                + `<span class="ql-visually-hidden">${escapeHtml(t('quantity', { count: num(quantity) }))}</span></span>` : '';
        const marker = equipped
            ? `<span class="ql-gamification__item-state ql-gamification__item-state--equipped">`
                + `<span class="ql-icons-outlined" aria-hidden="true">check_circle</span>${escapeHtml(t('equipped'))}</span>` : '';
        return `
            <li class="ql-gamification__item${equipped ? ' ql-gamification__item--equipped' : ''}" data-inventory-id="${id}"`
            + ` data-item-id="${escapeHtml(item._id)}">
                ${qty}
                ${itemInfoHtml(item, nameId, ctx)}
                ${marker}
                ${action}
            </li>`;
    }).join('');
    return categoriesHtml(view.category, ctx) + (cards
        ? `<ul class="ql-gamification__grid">${cards}</ul>`
        : `<p class="ql-gamification__empty">${escapeHtml(t('emptyInventory'))}</p>`);
};

/**
 * The text of the purchase confirmation (plain text: the caller sets it with `textContent`).
 *
 * @param {Object} item
 * @param {Object|null} currency
 * @param {TemplateContext} ctx
 * @returns {string}
 */
export const confirmBuyText = (item, currency, ctx) => {
    const symbol = typeof currency?.symbol === 'string' ? currency.symbol : '';
    const name = typeof currency?.name === 'string' ? currency.name : '';
    const price = `${symbol ? `${symbol} ` : ''}${ctx.num(count(item?.priceCoins))}${name ? ` ${name}` : ''}`;
    return ctx.t('confirmBuyText', { item: String(item?.name ?? ''), price });
};

export default {
    summaryHtml, streakHtml, questsHtml, leaderboardHtml, pointsHtml, badgesHtml, rewardHtml, frameOf, initials, count,
    tabsHtml, categoriesHtml, shopHtml, inventoryHtml, confirmBuyText, shopOf, inventoryOf, ownedIds, itemOf, tabId,
    TABS, CATEGORIES, TABPANEL_ID,
};
