/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/**
 * Members' social accounts (js/modules/profile/socialLinks.js): the checks of a handle, a number and a website, the
 * links rebuilt from fixed patterns, the edit form's model, the save request, and the DOM of the links row and of
 * the form, built without markup.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import SocialLinks, {
    LINK_REL,
    NETWORK_KEYS,
    PROFILE_REPORT_REASONS,
    normalizeAccount,
    accountRefusal,
    websiteRefusal,
    skeleton,
    linkOf,
    linksOf,
    editModel,
    saveRequest,
    answerErrors,
    whatsappWarningShown,
    linksList,
    editForm,
} from '../js/modules/profile/socialLinks.js';
import { moderatorControls } from '../js/modules/comments/moderation.js';
import { ApiEndpoints } from '../js/worker/endpointsWorker.js';

/** A minimal document: elements with attributes, children, text and properties; `innerHTML` is refused. */
const fakeDocument = () => {
    const make = (tag) => {
        const el = {
            tagName: tag.toUpperCase(),
            attributes: {},
            children: [],
            className: '',
            textContent: '',
            value: '',
            hidden: false,
            setAttribute(name, value) { this.attributes[name] = String(value); },
            getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null; },
            appendChild(child) { this.children.push(child); return child; },
        };
        Object.defineProperty(el, 'innerHTML', {
            set() { throw new Error('innerHTML is not allowed'); },
            get() { throw new Error('innerHTML is not allowed'); },
        });
        return el;
    };
    return { createElement: make };
};

const all = (el) => [el, ...el.children.flatMap(all)];
const byTag = (el, tag) => all(el).filter((node) => node.tagName === tag.toUpperCase());

test('handles: accepted per network, one leading @ removed', () => {
    assert.equal(accountRefusal('instagram', normalizeAccount('instagram', ' @jane.doe_1 ')), null);
    assert.equal(normalizeAccount('instagram', ' @jane.doe_1 '), 'jane.doe_1');
    assert.equal(accountRefusal('x', 'jane_doe'), null);
    assert.equal(accountRefusal('tiktok', 'jane.doe'), null);
    assert.equal(accountRefusal('youtube', 'Jane-Doe.tv'), null);
    assert.equal(accountRefusal('linkedin', 'jane-doe-123'), null);
    assert.equal(accountRefusal('x', ''), null, 'an empty value removes the account');
});

test('handles: URLs, scripts, markup, spaces and lookalike letters are refused', () => {
    const hostile = [
        'https://instagram.com/jane', 'instagram.com/jane', 'javascript:alert(1)', '<script>alert(1)</script>',
        'jane doe', 'jane"doe', "jane'doe", 'jane&doe', 'jаne', 'ｊａｎｅ', 'jane/../x', '//evil.example',
    ];
    for (const network of ['instagram', 'x', 'tiktok', 'youtube', 'linkedin']) {
        for (const value of hostile) {
            assert.notEqual(accountRefusal(network, normalizeAccount(network, value)), null, `${network}: ${value}`);
        }
    }
});

test('handles: domain-like values are refused where a dot is allowed', () => {
    for (const value of ['instagram.com', 'bit.ly', 'my-shop.com', 'jane.io', 'Evil.Site']) {
        assert.equal(accountRefusal('instagram', value), 'invalid', value);
        assert.equal(accountRefusal('tiktok', value), 'invalid', value);
    }
    assert.equal(accountRefusal('youtube', 'shop.xyz'), 'invalid');
    assert.equal(accountRefusal('instagram', 'jane.doe'), null);
    assert.equal(accountRefusal('instagram', '.jane'), 'invalid');
    assert.equal(accountRefusal('instagram', 'jane..doe'), 'invalid');
    assert.equal(accountRefusal('instagram', 'jane.'), 'invalid');
});

test('handles: lengths', () => {
    assert.equal(accountRefusal('x', 'a'.repeat(15)), null);
    assert.equal(accountRefusal('x', 'a'.repeat(16)), 'too_long');
    assert.equal(accountRefusal('instagram', 'a'.repeat(31)), 'too_long');
    assert.equal(accountRefusal('tiktok', 'a'), 'invalid', 'two characters at least');
    assert.equal(accountRefusal('linkedin', 'ab'), 'invalid');
    assert.equal(accountRefusal('website', `https://example.com/${'a'.repeat(200)}`), 'too_long');
});

test('WhatsApp: a number in international form, formatting removed', () => {
    assert.equal(normalizeAccount('whatsapp', ' +1 (555) 123-4567 '), '15551234567');
    assert.equal(accountRefusal('whatsapp', '15551234567'), null);
    assert.equal(accountRefusal('whatsapp', normalizeAccount('whatsapp', '0555123456')), 'invalid', 'no leading 0');
    assert.equal(accountRefusal('whatsapp', '1234567'), 'invalid', 'eight digits at least');
    assert.equal(accountRefusal('whatsapp', '1234567890123456'), 'too_long');
    assert.equal(accountRefusal('whatsapp', normalizeAccount('whatsapp', 'wa.me/15551234567')), 'invalid');
});

test('website: https only, no credentials, no port, no IP, no punycode', () => {
    assert.equal(websiteRefusal('https://jane.example.org/about'), null);
    for (const value of [
        'http://jane.example.org', 'javascript:alert(1)', 'https://user:pass@jane.example.org',
        'https://jane.example.org:8443/', 'https://127.0.0.1/', 'https://[::1]/', 'https://xn--jne-qla.example/',
        'https://localhost/', 'https://example.123/', 'ftp://jane.example.org', 'jane.example.org', 'https://',
    ]) {
        assert.equal(websiteRefusal(value), 'invalid', value);
    }
});

test('website: network hosts, shorteners and lookalikes are refused', () => {
    for (const value of [
        'https://instagram.com/jane', 'https://www.instagram.com/jane', 'https://x.com/jane', 'https://t.co/abc',
        'https://youtu.be/abc', 'https://wa.me/1555', 'https://bit.ly/abc', 'https://m.tiktok.com/@jane',
        'https://lnstagram.com/', 'https://instagrarn.net/', 'https://y0utube.example/', 'https://1inkedin.io/',
        'https://whatsapp-support.example/', 'https://twltter.example/', 'https://instagram.com.evil.example/',
    ]) {
        assert.equal(websiteRefusal(value), 'invalid', value);
    }
    assert.equal(skeleton('Rn0l5'), 'mois');
});

test('links: rebuilt from the fixed patterns, never from the sent url', () => {
    assert.deepEqual(linkOf({ network: 'instagram', handle: 'jane.doe', url: 'https://evil.example/' }), {
        network: 'instagram', name: 'Instagram', href: 'https://instagram.com/jane.doe', handle: 'jane.doe',
    });
    assert.equal(linkOf({ network: 'x', handle: 'jane' }).href, 'https://x.com/jane');
    assert.equal(linkOf({ network: 'tiktok', handle: 'jane' }).href, 'https://www.tiktok.com/@jane');
    assert.equal(linkOf({ network: 'youtube', handle: 'jane' }).href, 'https://www.youtube.com/@jane');
    assert.equal(linkOf({ network: 'linkedin', handle: 'jane-doe' }).href, 'https://www.linkedin.com/in/jane-doe');
    const whatsapp = linkOf({ network: 'whatsapp', handle: '+15551234567' });
    assert.equal(whatsapp.href, 'https://wa.me/15551234567');
    assert.equal(whatsapp.handle, '+15551234567');
    const website = linkOf({ network: 'website', handle: 'x', url: 'https://jane.example.org/' });
    assert.equal(website.href, 'https://jane.example.org/');
    assert.equal(website.handle, 'jane.example.org');
});

test('links: hostile or unknown accounts are skipped; order and one per network', () => {
    assert.equal(linkOf({ network: 'instagram', handle: '<img src=x onerror=alert(1)>' }), null);
    assert.equal(linkOf({ network: 'website', url: 'javascript:alert(1)' }), null);
    assert.equal(linkOf({ network: 'website', url: 'https://instagram.com/jane' }), null);
    assert.equal(linkOf({ network: 'facebook', handle: 'jane' }), null);
    assert.equal(linkOf({ network: '__proto__', handle: 'jane' }), null);
    assert.equal(linkOf(null), null);
    const links = linksOf([
        { network: 'whatsapp', handle: '15551234567' },
        { network: 'x', handle: 'first' },
        { network: 'x', handle: 'second' },
        { network: 'instagram', handle: 'bad handle' },
        { network: 'instagram', handle: 'jane' },
    ]);
    assert.deepEqual(links.map((link) => `${link.network}:${link.handle}`), ['instagram:jane', 'x:first', 'whatsapp:+15551234567']);
    assert.deepEqual(linksOf('nope'), []);
    assert.deepEqual(NETWORK_KEYS, ['instagram', 'x', 'tiktok', 'youtube', 'linkedin', 'website', 'whatsapp']);
});

test('the links row: anchors with target and rel, values as text, no markup', () => {
    const doc = fakeDocument();
    const list = linksList(doc, linksOf([
        { network: 'instagram', handle: 'jane' },
        { network: 'website', url: 'https://jane.example.org/' },
    ]), (link) => (link.network === 'website' ? 'Sitio web' : link.name));
    const anchors = byTag(list, 'a');
    assert.equal(anchors.length, 2);
    for (const anchor of anchors) {
        assert.equal(anchor.getAttribute('target'), '_blank');
        assert.equal(anchor.getAttribute('rel'), 'nofollow ugc noopener noreferrer');
    }
    assert.equal(LINK_REL, 'nofollow ugc noopener noreferrer');
    assert.equal(anchors[0].getAttribute('href'), 'https://instagram.com/jane');
    assert.deepEqual(anchors[1].children.map((span) => span.textContent), ['Sitio web', 'jane.example.org']);
});

test('the form model: checked networks only, website prefilled, WhatsApp followers by default', () => {
    assert.equal(editModel(null), null);
    assert.equal(editModel({ networks: [] }), null);
    const model = editModel({
        networks: ['whatsapp', 'website', 'instagram', 'facebook'],
        values: { instagram: 'jane', x: 'hidden' },
        suggestedWebsite: 'https://jane.example.org',
        eligible: false,
        eligibility: 'comments',
        minComments: 5,
    });
    assert.deepEqual(model.fields.map((field) => [field.network, field.value]), [
        ['instagram', 'jane'], ['website', 'https://jane.example.org'], ['whatsapp', ''],
    ]);
    assert.equal(model.audience, 'followers');
    assert.equal(model.eligible, false);
    assert.equal(model.minComments, 5);
    assert.equal(editModel({ networks: ['website'], suggestedWebsite: 'https://x.com/jane' }).fields[0].value, '',
        'a suggestion that fails the checks is not prefilled');
    assert.equal(editModel({ networks: ['whatsapp'], values: { whatsapp: '15551234567' }, whatsappAudience: 'everyone' }).fields[0].value,
        '+15551234567');
});

test('the save request: normalized values, refusals kept apart, audience defaulted', () => {
    const { body, errors } = saveRequest(
        { instagram: '@jane', x: 'https://x.com/jane', whatsapp: '+1 555 123 4567', website: '', facebook: 'jane' },
        'nobody'
    );
    assert.deepEqual(body, { accounts: { instagram: 'jane', whatsapp: '15551234567', website: '' }, whatsappAudience: 'followers' });
    assert.deepEqual(errors, { x: 'invalid' });
    assert.deepEqual(answerErrors({ errors: { x: 'too_long', youtube: 'not_allowed', bogus: 'invalid', tiktok: '?' } }),
        { x: 'socialTooLong', youtube: 'socialNotAllowed', tiktok: 'socialInvalid' });
    assert.deepEqual(answerErrors(null), {});
});

test('the form: WhatsApp warning while filled in, audience choice, eligibility note, no markup', () => {
    const doc = fakeDocument();
    const translate = (key, options = {}) => `${key}${options.count !== undefined ? `:${options.count}` : ''}`;
    const model = editModel({ networks: ['instagram', 'whatsapp'], values: { instagram: 'jane' }, eligible: false, eligibility: 'comments', minComments: 3 });
    const form = editForm(doc, model, translate);
    const nodes = all(form);
    const warning = nodes.find((node) => node.getAttribute('data-social-warning'));
    assert.equal(warning.hidden, true, 'hidden while WhatsApp is empty');
    assert.equal(warning.textContent, 'socialWhatsappWarning');
    const select = byTag(form, 'select')[0];
    assert.equal(select.value, 'followers');
    assert.deepEqual(byTag(select, 'option').map((option) => option.getAttribute('value')), ['everyone', 'followers', 'onlyme']);
    const note = nodes.find((node) => node.getAttribute('data-social-note'));
    assert.equal(note.textContent, 'socialNotShownYet socialRuleComments:3');
    const inputs = byTag(form, 'input');
    assert.deepEqual(inputs.map((input) => input.value), ['jane', '']);
    const filled = editForm(doc, editModel({ networks: ['whatsapp'], values: { whatsapp: '15551234567' } }), translate);
    assert.equal(all(filled).find((node) => node.getAttribute('data-social-warning')).hidden, false);
    assert.equal(whatsappWarningShown(' '), false);
    assert.equal(whatsappWarningShown('+1'), true);
});

test('the report from a profile offers the links reason first', () => {
    assert.equal(PROFILE_REPORT_REASONS[0], 'spamlinks');
    assert.equal(SocialLinks.PROFILE_REPORT_REASONS, PROFILE_REPORT_REASONS);
});

test('moderation: "Clear profile links" only with the social switch, never on the own comment', () => {
    const actions = (controls) => controls.map((control) => control.action);
    assert.deepEqual(actions(moderatorControls({ state: 'visible' }, true)), ['hide', 'ban']);
    const controls = moderatorControls({ state: 'visible', socialLinks: true }, true);
    assert.deepEqual(actions(controls), ['hide', 'ban', 'clearLinks']);
    const clear = controls.find((control) => control.action === 'clearLinks');
    assert.equal(clear.target, 'author');
    assert.equal(clear.confirm, true);
    assert.equal(clear.label, 'modClearLinks');
    assert.deepEqual(actions(moderatorControls({ state: 'visible', ownComment: true, socialLinks: true }, true)), ['hide']);
});

test('the worker saves with PUT /profile/social-links and routes refusals to their own action', () => {
    const calls = [];
    const ctx = { apiUrl: 'https://api.example', fetch: (...args) => calls.push(args) };
    const payload = { accounts: { x: 'jane' }, whatsappAudience: 'followers' };
    ApiEndpoints.updateSocialLinks(ctx, payload);
    const [name, url, options, success] = calls[0];
    assert.equal(name, 'updateSocialLinks');
    assert.equal(url, 'https://api.example/profile/social-links');
    assert.equal(options.method, 'PUT');
    assert.deepEqual(options.body, { accounts: { x: 'jane' }, whatsappAudience: 'followers' });
    assert.equal(success, 'socialLinksUpdated');
    assert.equal(payload.errorAction, 'socialLinksFailed');
});

test('every locale has the strings', () => {
    const langs = ['ar', 'de', 'en', 'es', 'fr', 'he', 'hi', 'it', 'ja', 'pt', 'ru', 'zh'];
    const profileKeys = ['socialAccounts', 'addSocialAccounts', 'socialWebsite', 'socialWhatsappWarning', 'socialAudience',
        'socialAudienceEveryone', 'socialAudienceFollowers', 'socialAudienceOnlyme', 'socialNotShownYet', 'socialRuleLevel',
        'socialRuleComments', 'socialInvalid', 'socialNotAllowed', 'socialTooLong', 'reportLinks'];
    for (const lang of langs) {
        const profile = JSON.parse(readFileSync(new URL(`../js/locales/${lang}/profile.json`, import.meta.url), 'utf8'));
        const common = JSON.parse(readFileSync(new URL(`../js/locales/${lang}/common.json`, import.meta.url), 'utf8'));
        for (const key of profileKeys) assert.equal(typeof profile[key], 'string', `${lang} ${key}`);
        for (const key of ['spamlinks', 'modClearLinks', 'modLinksCleared']) assert.equal(typeof common[key], 'string', `${lang} ${key}`);
        assert.match(profile.socialRuleComments, /\{\{count\}\}/, lang);
    }
});
