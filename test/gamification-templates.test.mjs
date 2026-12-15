/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// The gamification panel's HTML (js/extensions/gamification/gamification.templates.js): every API value escaped
// (G27), frames joined with one slash (G26), both rewards shown (G13), the caller's rank after the top five.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import Templates from '../js/extensions/gamification/gamification.templates.js';

const EVIL = '<img src=x onerror="window.__evil=1">';

/** A context whose texts are the keys with their values, so the output names what it used. */
const ctx = {
    t: (key, vars = {}) => [key, ...Object.values(vars)].join('|'),
    num: (n) => String(n),
    assetBase: 'https://example.com/uploads/quelora-comments/',
};

const state = (over = {}) => ({
    isGuest: false,
    walletBalance: 120,
    currency: { name: `Coins${EVIL}`, singularName: 'Coin', symbol: `🪙${EVIL}` },
    lifetimePoints: 150,
    monthlyPoints: 40,
    level: { _id: 'a'.repeat(24), name: `Seed${EVIL}`, minPoints: 100, avatarFrameUrl: '/gamification/level.png' },
    nextLevel: { _id: 'b'.repeat(24), name: `Sprout${EVIL}`, minPoints: 300 },
    progress: 25,
    streak: 3,
    streakClaimable: false,
    dailyQuests: [],
    activeEffects: {},
    ...over,
});

/** Asserts that no markup of the evil value survived. */
const assertEscaped = (html) => {
    assert.doesNotMatch(html, /<img/);
    assert.doesNotMatch(html, /onerror="/);
};

test('the summary escapes the level, currency and member values and joins the level frame with one slash', () => {
    const html = Templates.summaryHtml(state(), { name: `Ana${EVIL}`, picture: `https://example.com/a.png')${EVIL}` }, ctx);
    assertEscaped(html);
    assert.match(html, /Seed&lt;img/);
    assert.match(html, /Ana&lt;img/);
    assert.match(html, /https:\/\/example\.com\/uploads\/quelora-comments\/gamification\/level\.png/);
    assert.doesNotMatch(html, /quelora-comments\/\/gamification/);
    assert.match(html, /aria-valuenow="25"/);
    assert.match(html, /pointsToNext\|150\|Sprout&lt;img/);
});

test('an equipped frame wins over the level frame; the top level says so', () => {
    const equipped = state({ activeEffects: { PROFILE_FRAME: { assetUrl: 'gamification/gold.png', shape: 'SQUARED' } }, nextLevel: null, progress: 100 });
    const html = Templates.summaryHtml(equipped, { name: 'Ana' }, ctx);
    assert.match(html, /quelora-comments\/gamification\/gold\.png/);
    assert.match(html, /ql-gamification__avatar--squared/);
    assert.match(html, /maxLevel/);
    assert.equal(Templates.frameOf(state({ level: null })), null);
});

test('a state without levels shows no top level and no bar; a member at 0 points sees the next level', () => {
    for (const levelless of [state({ level: null, nextLevel: null, progress: 0 }), { isGuest: true }]) {
        const html = Templates.summaryHtml(levelless, { name: 'Ana' }, ctx);
        assert.doesNotMatch(html, /maxLevel/);
        assert.doesNotMatch(html, /role="progressbar"/);
    }
    const zero = state({ level: { name: 'Novice', minPoints: 0 }, lifetimePoints: 0, progress: 0 });
    const html = Templates.summaryHtml(zero, { name: 'Ana' }, ctx);
    assert.doesNotMatch(html, /maxLevel/);
    assert.match(html, /pointsToNext\|300\|Sprout/);
    assert.match(html, /aria-valuenow="0"/);
});

test('quests show progress, both rewards, a claim button when complete and a check when claimed', () => {
    const quests = [
        { id: 'q1', title: `Comment ${EVIL}`, icon: 'star', target: 3, progress: 1, reward: 10, rewardCoins: 10, rewardXp: 30, status: 'active' },
        { id: 'q2"><b>', title: 'Like twice', icon: `x${EVIL}`, target: 2, progress: 2, reward: 5, rewardCoins: 5, rewardXp: 0, status: 'claimable' },
        { id: 'q3', title: 'Share', icon: 'share', target: 1, progress: 1, reward: 20, status: 'completed' },
    ];
    const html = Templates.questsHtml(state({ dailyQuests: quests }), ctx);
    assertEscaped(html);
    assert.doesNotMatch(html, /<b>/);
    assert.match(html, />1\/3</);
    assert.match(html, /\+10<span class="ql-visually-hidden"> Coins&lt;img/);
    assert.match(html, /\+30 xp/);
    assert.match(html, /data-claim="quest" data-quest-id="q2&quot;&gt;&lt;b&gt;"/);
    assert.match(html, /claimQuest\|Like twice/);
    assert.match(html, /questClaimed/);
    // An icon name that is not one falls back to a star; the cloud's single `reward` shows as coins.
    assert.equal((html.match(/aria-hidden="true">star</g) || []).length, 2);
    assert.match(Templates.rewardHtml({ reward: 20 }, { symbol: '⚽', name: 'Gambetas' }, ctx), /⚽ <\/span>\+20/);
    assert.match(Templates.questsHtml(state(), ctx), /noQuests/);
});

test('the streak card offers the claim only when the reward is ready', () => {
    assert.doesNotMatch(Templates.streakHtml(state(), ctx), /data-claim/);
    const ready = Templates.streakHtml(state({ streakClaimable: true, streak: 8 }), ctx);
    assert.match(ready, /data-claim="streak"/);
    assert.match(ready, /streakDays\|8/);
    assert.equal((ready.match(/day-dot--active/g) || []).length, 1);
});

test('the leaderboard escapes names, keeps the top five and adds the caller after them', () => {
    const entry = (rank, author, name = `M${rank}`) => ({ rank, profile: { _id: `p${rank}`, author, name, picture: '' }, points: 100 - rank });
    const board = {
        leaderboard: [entry(1, 'a1', `Eve${EVIL}`), entry(2, 'a2'), entry(3, 'a3'), entry(4, 'a4'), entry(5, 'a5'), entry(6, 'a6')],
        userRank: entry(37, 'me'),
    };
    const html = Templates.leaderboardHtml(board, 'me', ctx);
    assertEscaped(html);
    assert.match(html, /Eve&lt;img/);
    assert.doesNotMatch(html, /data-member-id="a6"/);
    assert.match(html, /rank\|37/);
    assert.match(html, /ql-gamification__lb-item--me[\s\S]*lbYou/);
    // Listed already: no second row.
    const listed = Templates.leaderboardHtml({ leaderboard: [entry(1, 'me')], userRank: entry(1, 'me') }, 'me', ctx);
    assert.equal((listed.match(/lb-item--me/g) || []).length, 1);
    assert.match(Templates.leaderboardHtml({ leaderboard: [] }, 'me', ctx), /noRanking/);
    assert.match(Templates.leaderboardHtml(null, 'me', ctx), /aria-busy="true"/);
});

test('profile badges escape the level name and offer the panel on the own profile only', () => {
    const stats = { userId: 'x', level: { icon: '⭐', name: `Seed${EVIL}` }, streak: 4, lifetimePoints: 10, activeFrame: null };
    const other = Templates.badgesHtml(stats, false, ctx);
    assertEscaped(other);
    assert.match(other, /streakDays\|4/);
    assert.doesNotMatch(other, /data-gamification-open/);
    assert.match(Templates.badgesHtml(stats, true, ctx), /data-gamification-open/);
    assert.equal(Templates.badgesHtml({ level: null, streak: 0 }, false, ctx), '');
});

// ---------------------------------------------------------------------------
// Tabs, shop and bag (plan task 7.4)
// ---------------------------------------------------------------------------

/** The item cards draw images of their own: only the evil value's markup must not survive. */
const assertNoEvil = (html) => {
    assert.doesNotMatch(html, /<img src=x/);
    assert.doesNotMatch(html, /onerror="window/);
};

const ID = (n) => String(n).repeat(24).slice(0, 24);

/** Shop items: a frame, a stacking length bonus, a consumable, a name color, and one full of markup. */
const items = () => [
    { _id: ID(1), name: 'Gold frame', priceCoins: 50, type: 'PERMANENT', effectType: 'PROFILE_FRAME', category: 'COSMETIC',
        metadata: { assetUrl: '/gamification/gold.png', thumbnailUrl: '/gamification/gold-t.png', shape: 'SQUARED' } },
    { _id: ID(2), name: 'Longer comments', priceCoins: 20, type: 'PERMANENT', effectType: 'CHAR_LIMIT_INCREASE', category: 'UTILITY',
        metadata: { value: 100 }, icon: '✍️' },
    { _id: ID(3), name: 'Streak freeze', priceCoins: 500, type: 'CONSUMABLE', effectType: 'STREAK_FREEZE', category: 'UTILITY', metadata: {} },
    { _id: ID(4), name: 'Red name', priceCoins: 5, type: 'PERMANENT', effectType: 'NICKNAME_COLOR', category: 'SOCIAL',
        metadata: { value: '#ff0000' } },
    { _id: `${ID(5)}"><b>`, name: `Evil${EVIL}`, description: `Desc${EVIL}`, icon: `🎁${EVIL}`, priceCoins: 1, type: 'PERMANENT',
        effectType: 'PROFILE_FRAME', category: 'COSMETIC', metadata: { assetUrl: `/gamification/x.png" onerror="alert(1)`, shape: 'CIRCULAR' } },
];

const shop = () => Templates.shopOf({ items: { items: items(), currency: { name: `Coins${EVIL}`, singularName: 'Coin', symbol: '🪙' } } });

const row = (inventoryId, item, over = {}) => ({ _id: inventoryId, profile_id: ID('p'), item_id: item, quantity: 1, isActive: false, metadata: {}, ...over });

test('the tablist marks the selected tab and keeps only it in the Tab order', () => {
    const html = Templates.tabsHtml('shop', ctx);
    assert.match(html, /role="tablist" aria-label="tabsLabel"/);
    assert.equal((html.match(/role="tab"/g) || []).length, 3);
    assert.match(html, /id="ql-gamification-tab-shop" data-tab="shop" aria-controls="ql-gamification-tabpanel" aria-selected="true" tabindex="0"/);
    assert.match(html, /data-tab="home" aria-controls="ql-gamification-tabpanel" aria-selected="false" tabindex="-1"/);
    assert.match(html, />inventory</);
    const chips = Templates.categoriesHtml('utility', ctx);
    assert.match(chips, /role="group" aria-label="categoriesLabel"/);
    assert.match(chips, /data-category="utility" data-focus-key="category:utility" aria-pressed="true"/);
    assert.match(chips, /data-category="all" data-focus-key="category:all" aria-pressed="false"/);
});

test('the shop body is read nested (the cloud) or flat, and unusable rows are dropped', () => {
    assert.equal(shop().items.length, 5);
    assert.equal(shop().currency.symbol, '🪙');
    assert.deepEqual(Templates.shopOf({ items: [{ _id: 'a' }, { name: 'no id' }], currency: null }).items, [{ _id: 'a' }]);
    assert.deepEqual(Templates.shopOf(null), { items: [], currency: null });
    const inventory = Templates.inventoryOf({ inventory: [row('r1', items()[0]), row('r2', null), { item_id: items()[1] }] });
    assert.deepEqual(inventory.map((r) => r._id), ['r1']);
});

test('the shop escapes every item value and joins image paths with one slash', () => {
    const html = Templates.shopHtml(shop(), { category: 'all', inventory: [], state: state({ walletBalance: 1000 }) }, ctx);
    assertNoEvil(html);
    assert.doesNotMatch(html, /<b>/);
    assert.doesNotMatch(html, /onerror="alert/);
    assert.match(html, /Evil&lt;img/);
    assert.match(html, /Desc&lt;img/);
    assert.match(html, /🎁&lt;img/);
    assert.match(html, /data-buy="5{24}&quot;&gt;&lt;b&gt;"/);
    // The thumbnail of the frame, lazily, without a text alternative (the name is text next to it).
    assert.match(html, /src="https:\/\/example\.com\/uploads\/quelora-comments\/gamification\/gold-t\.png" alt="" loading="lazy"/);
    assert.match(html, /ql-gamification__item-media--squared/);
    // An item with an emoji icon shows the icon, not its image.
    assert.match(html, /<span class="ql-gamification__item-icon">✍️<\/span>/);
    // Prices with the symbol, and the currency's name for screen readers.
    assert.match(html, /🪙 <\/span>50<span class="ql-visually-hidden"> Coins&lt;img/);
    assert.match(html, /aria-label="buyItem\|Gold frame"/);
    // The name color's swatch, from a valid color only.
    assert.match(html, /background-color: #ff0000/);
    assert.equal((html.match(/data-buy=/g) || []).length, 5);
});

test('a short balance disables Buy and says why; owned permanent items say Owned, stacking ones stay on sale', () => {
    const inventory = Templates.inventoryOf({ inventory: [row('r1', items()[0]), row('r2', items()[1], { isActive: true, quantity: 2 }), row('r3', items()[2])] });
    const html = Templates.shopHtml(shop(), { category: 'all', inventory, state: state({ walletBalance: 30 }) }, ctx);
    assert.doesNotMatch(html, new RegExp(`data-buy="${ID(1)}"`));
    assert.match(html, /data-item-id="1{24}">[\s\S]*?owned[\s\S]*?<\/li>/);
    assert.match(html, new RegExp(`data-buy="${ID(2)}"[^>]*aria-label="buyItem\\|Longer comments">`));
    // 500 coins for a balance of 30: disabled, described by the reason.
    assert.match(html, new RegExp(`data-buy="${ID(3)}"[^>]*aria-describedby="(ql-gamification-short-\\d+)" disabled>`));
    assert.match(html, /<span class="ql-gamification__item-note" id="ql-gamification-short-\d+">notEnough\|Coins&lt;img/);
    // A purchase on its way: disabled and busy.
    const busy = Templates.shopHtml(shop(), { category: 'all', inventory, state: state({ walletBalance: 30 }), busy: new Set([ID(4)]) }, ctx);
    assert.match(busy, new RegExp(`data-buy="${ID(4)}"[^>]* disabled aria-busy="true">`));
    // Before `/me` answers, the balance is unknown: nothing is disabled for it.
    assert.doesNotMatch(Templates.shopHtml(shop(), { category: 'all', inventory: [], state: null }, ctx), /notEnough/);
    assert.equal(Templates.ownedIds(inventory).size, 1);
});

test('the category filter keeps the items of the category; empty and loading states', () => {
    const social = Templates.shopHtml(shop(), { category: 'social', inventory: [], state: state() }, ctx);
    assert.equal((social.match(/data-buy=/g) || []).length, 1);
    assert.match(social, /Red name/);
    assert.match(Templates.shopHtml({ items: [], currency: null }, { category: 'all', inventory: [], state: state() }, ctx), /emptyShop/);
    assert.match(Templates.shopHtml(null, { category: 'all', inventory: null, state: state() }, ctx), /ql-gamification__loader/);
    assert.match(Templates.inventoryHtml(null, { category: 'all' }, ctx), /ql-gamification__loader/);
    assert.match(Templates.inventoryHtml([], { category: 'all' }, ctx), /emptyInventory/);
});

test('frame cards offer a preview toggle, pressed while previewed, and the header wears the previewed frame', () => {
    const html = Templates.shopHtml(shop(), { category: 'cosmetic', inventory: [], state: state(), previewId: ID(1) }, ctx);
    assert.match(html, new RegExp(`data-preview="${ID(1)}" data-focus-key="preview:${ID(1)}" data-preview-path="/gamification/gold.png" data-preview-shape="SQUARED" aria-pressed="true" aria-label="previewItem\\|Gold frame"`));
    assert.match(html, /data-preview-path="\/gamification\/x\.png&quot; onerror=&quot;alert\(1\)" data-preview-shape="CIRCULAR" aria-pressed="false"/);
    // Only frames can be previewed.
    assert.equal((html.match(/data-preview=/g) || []).length, 2);
    const summary = Templates.summaryHtml(state(), { name: 'Ana' }, ctx, { path: '/gamification/gold.png', squared: true });
    assert.match(summary, /quelora-comments\/gamification\/gold\.png/);
    assert.match(summary, /ql-gamification__avatar--squared/);
    assert.deepEqual(Templates.frameOf(state(), { path: 'p.png', squared: false }), { path: 'p.png', squared: false });
});

test('the bag shows quantities, Equip or Unequip with the equipped state as text, and Use for consumables', () => {
    const inventory = Templates.inventoryOf({ inventory: [
        row('r1"><b>', items()[0], { isActive: true }),
        row('r2', items()[3]),
        row('r3', items()[2], { quantity: 3 }),
        row('r4', { ...items()[4] }),
    ] });
    const html = Templates.inventoryHtml(inventory, { category: 'all', busy: new Set(['r2']) }, ctx);
    assertNoEvil(html);
    assert.doesNotMatch(html, /<b>/);
    assert.match(html, /data-inventory-id="r1&quot;&gt;&lt;b&gt;" data-item-id="1{24}"/);
    assert.match(html, /ql-gamification__item--equipped/);
    assert.match(html, /ql-gamification__item-state--equipped[\s\S]*?equipped<\/span>/);
    assert.match(html, /data-equip="r1&quot;&gt;&lt;b&gt;" data-action="unequip"[^>]*aria-label="unequipItem\|Gold frame">unequip</);
    assert.match(html, /data-equip="r2" data-action="equip"[^>]*aria-label="equipItem\|Red name" disabled aria-busy="true">equip</);
    assert.match(html, /data-use="r3"[^>]*aria-label="useItem\|Streak freeze">use</);
    assert.match(html, /×3<\/span><span class="ql-visually-hidden">quantity\|3</);
    // A permanent item of one carries no quantity.
    assert.doesNotMatch(html, /data-inventory-id="r2"[^>]*>\s*<span class="ql-gamification__qty"/);
    const cosmetic = Templates.inventoryHtml(inventory, { category: 'utility' }, ctx);
    assert.equal((cosmetic.match(/data-inventory-id=/g) || []).length, 1);
});

test('the purchase question names the item and the price', () => {
    const text = Templates.confirmBuyText(items()[0], { symbol: '🪙', name: 'Coins' }, ctx);
    assert.equal(text, 'confirmBuyText|Gold frame|🪙 50 Coins');
});
