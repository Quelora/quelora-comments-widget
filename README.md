# Quelora Comments widget

**The embeddable widget of Quelora Comments: comments, likes, profiles, follows and notifications for any web
page.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

This is the browser side of Quelora Comments, written in plain ES modules. The Quelora Comments plugin for WordPress
vendors its community build; sites without WordPress load the CDN build that Quelora Cloud hosts, or build and host it
themselves. The widget talks to a server that speaks the Quelora API: the WordPress plugin, or the Quelora Cloud API.
Without a server it shows nothing.

## Highlights

- **Three execution contexts**: main thread (UI), Web Worker (network and data), Service Worker (Web Push only)
- **Light on the network**: a short in-memory cache in the worker, retries only for idempotent requests
- **WebAssembly**: image processing and the Markdown parser (the sanitizer of comment text) run in the worker
- **Modular**: comments, posts, profiles, registration, notifications, mentions, quotes, voice comments
- **12 languages**, detected automatically, right-to-left included
- **Optional extensions** (gamification, live mode, surveys, sponsored comments, real-time notifications), loaded
  only when the server lists them
- About 170 KB gzipped of JavaScript and CSS on the page; the WebAssembly modules load in the worker

## License

[MIT](./LICENSE), Copyright (C) 2026 Germán Zelaya. The built files also contain or load third-party work, listed in
[`THIRD-PARTY-NOTICES.md`](./THIRD-PARTY-NOTICES.md). Security reports: [`SECURITY.md`](./SECURITY.md).

## Embedding on a site without WordPress

A site connected to Quelora Cloud loads the CDN build from the address Quelora Cloud gives for the widget: versioned,
immutable files under `/widget/<version>/` (for example `/widget/1.0.0/quelora.js`), and a moving alias of the major
version, `/widget/v1/`, that follows the latest 1.x release. Each release publishes Subresource Integrity hashes for
the versioned files. The portal shows each site its own snippet, with its client id (`cid`); it looks like this, with
`https://WIDGET-HOST` standing for the address Quelora Cloud gives:

```html
<link rel="stylesheet" href="https://WIDGET-HOST/widget/1.0.0/css/quelora.min.css">
<script>
  window.QUELORA_CONFIG = { cid: 'QU-XXXXXXXX-XXXXX' };
</script>
<script type="module" src="https://WIDGET-HOST/widget/1.0.0/quelora.js"></script>
```

and, in each post, the marker where its comment bar goes:

```html
<span class="ql-deterministic"
      data-entity="UNIQUE-POST-ID"
      data-href="https://www.example.com/the-post-url"></span>
```

- `cid` (required, `QU-XXXXXXXX-XXXXX`) identifies the site. The widget reads the rest of its configuration from
  the server (`GET /config` with the `X-Client-Id` header) and keeps it encrypted in the browser for up to an hour,
  checked again in the background after five minutes. The CDN build's API address is Quelora Cloud's; the portal's snippet adds `apiUrl`,
  `assetBaseUrl` or `login.baseUrl` when a site needs others.
- The marker is the "marker" placement, chosen in the site's settings in Quelora Cloud. `data-entity` is a unique,
  stable id of the post (its URL, id or slug); `data-href` is the post's address, used when a click on a listing
  should open the post. A site whose posts already share markup can choose the selector placement instead (a post
  selector and an id attribute, `entityConfig`) and print nothing.
- The widget finds its other files (`chunks/`, `worker/`, `locales/`, `extensions/`) next to `quelora.js`, so the
  folder must be served as it is. From another origin the worker is started through a same-origin `blob:` wrapper.
- Loaded from another origin, the widget registers no service worker, so Web Push needs the files served from the
  site's own origin.
- The page's origin must be allowed for the site in Quelora Cloud. Without an active plan the files load but get no
  data: the server refuses the client id, or answers `tenant_suspended` and the widget shows one neutral "Comments
  are temporarily unavailable." message.

Self-hosting works the same way: build the files (below), serve the output folder from your site, and point the
snippet at it. The community build has no default server address, so set `apiUrl` (and `assetBaseUrl`,
`login.baseUrl`) in `window.QUELORA_CONFIG`. Other inline keys: `bootstrapConfig` (a complete configuration printed
by the host, applied without a network request), `configVersion`, `overrides` (keys the host keeps over the server's
configuration), `autoInit: false` with `window.Quelora.init()`, and `window.Quelora.setSession()` /
`clearSession()` (or the `quelora:session` event) for a host that signs its members in itself.

The sections below describe the configuration keys the widget reads.

## Feature switches

The server's `/config` answer (or the host's inline config: `bootstrapConfig`, `overrides`) can turn off features
the backend does not offer, so the widget never shows an action that cannot work. Every switch keeps today's
behaviour when its key is absent: only an explicit boolean `false` turns a feature off.

| Key | Default | When `false` |
|---|---|---|
| `followers.enabled` | `true` | Hides every Follow / Following / Pending button (profile header, likers lists, account search results, follower lists), the Followers and Following tabs with their counts and searches, the profile menu's "Pending requests" (with its drawer and toast) and "Search accounts", and the settings "Authorize followers", "Show activity → Only followers" and "Notify new followers". A stored "Show activity" value `followers` is displayed as "Only me" (the stored value is not changed). Also turns `followers.suggestions` off. |
| `followers.suggestions` | `true` | Hides the "who to follow" suggestions and their "not interested" button. While following is on, "Search accounts" stays as a member search; with an empty query it shows the search prompt. |
| `audio.show_mic_button` | `true` | Hides the microphone (dictation) button of the comment box. The button is also left out on browsers without the Web Speech API, where it could not work. |
| `notifications.newPosts` | `true` | Hides the "Notify new posts" setting. |
| `profile.allowPasswordChange` | `true` | Leaves the "Change Password" section out of the profile form. When `login.profileUrl` is set, a link to that page ("Change your password on your account page") takes its place. |
| `profile.rememberSession` | `true` | Hides the "Remember my session" setting (and its "Session" header). |
| `login.profileUrl` | `''` | Not a switch: the host's account page (absolute `http(s)` URL), linked from the profile form when the password change is off. |

Two switches work the other way round, off unless the key holds exactly `true`:

| Key | Default | When `true` |
|---|---|---|
| `moderation.frontend` | off | Moderation from the thread. A viewer the server marks as a moderator (`moderator: true` in the thread, replies and nested answers; kept in memory only) gets the hidden and pending comments in place with a badge ("Hidden", "Pending approval"), and the comment menu gains Approve / Hide / Show and Ban author / Lift ban. Hide and ban ask for a second click; every action is drawn at once and undone if the server refuses. The server checks every action again. Routes: `POST /comments/{entity}/comment/{comment}/moderation` (`{action: hide\|show\|approve}`) and `.../moderation/author` (`{action: ban\|unban\|clearLinks}`). Absent: the thread and its menu are unchanged. |
| `profile.socialLinks` | off | Members' social accounts. The profile (another member's profile modal and the own profile) draws the links of the profile read's `socialLinks` under the name, each rebuilt by the widget from a fixed pattern (`https://instagram.com/<handle>`, `https://wa.me/<number>`, ...) and checked first, opened in a new tab with `rel="nofollow ugc noopener noreferrer"`, built with DOM APIs only. The own profile gets a "Social accounts" form from `socialLinksEdit` (one field per network the site allows, WhatsApp's warning and audience, the eligibility note), saved with `PUT /profile/social-links`. Another member's links get a Report button (reason "Spam links in the profile", `spamlinks`). With `moderation.frontend` too, a moderator's comment menu gains "Clear profile links" (`clearLinks`). Absent: the profile, its form and the report dialog are unchanged. |

The **Push notifications** setting is shown only when push can work: it is hidden when `serviceWorker.enabled` is
`false` or no VAPID key is configured (`vapid.publicKey` empty, `null` or a placeholder).

Drawers built before `/config` arrives (settings, pending requests) are gated as soon as the configuration is
applied (`UiModule.applyFeatureGatesUI()`), before any of them can be opened. The switches live in
`js/core/featureGates.js`.

Example (a backend without followers, push, dictation or password management):

```json
{
  "followers": { "enabled": false, "suggestions": false },
  "audio": { "show_mic_button": false },
  "notifications": { "newPosts": false },
  "profile": { "allowPasswordChange": false, "rememberSession": false },
  "login": { "profileUrl": "https://example.com/wp-admin/profile.php" },
  "serviceWorker": { "enabled": false }
}
```

## Thread in the page (desktop)

By default every thread opens in the comments drawer (a bottom sheet on mobile, a side panel on desktop). A host can
show the thread of the page's own post **in the page**, below the post, on desktop widths instead. Two things are
needed, and without either of them nothing changes:

1. the configuration switch `thread.inlineDesktop: true` (in `/config` or the host's inline config). Absent, or
   anything other than the boolean `true`, keeps the drawer;
2. a page container, printed by the host where the thread goes:

```html
<div data-quelora-inline-thread="post-123">
  <!-- optional: the server-rendered latest comments, replaced in place -->
</div>
```

The attribute's value is the entity reference, the same one the deterministic marker carries (`data-entity` of
`span.ql-deterministic`): a reference such as `post-123` (hashed like the marker's) or a 24-character entity id.
Letters, digits, `_ . : -`, up to 100 characters; the first valid container of the page is used.

What happens at desktop widths (769 px and up, the drawer's breakpoint):

- When the container comes within one viewport height of the screen, the widget loads that entity's thread into a
  `<section id="ql-inline-root">` it adds at the start of the container (a labelled region with a "Comments" heading).
  On the first render the thread replaces the container's own content (the server-rendered comments, given the
  `hidden` attribute), and the container keeps a `min-height` of at least the height it had, so nothing below it
  moves. While the thread shows there the container carries `data-quelora-inline-state="active"`.
- The thread grows with the page: more comments load as the reader scrolls the page, and the comment box sticks to
  the bottom of the viewport while the thread is on screen.
- Opening that entity's thread (its comment button, a `#QUELORA-E-*` or `#QUELORA-Q-*` link, a notification, the
  return from the login page) scrolls the page to the thread, or to the linked comment, and moves the focus to the
  thread's heading. The drawer does not open.
- Any other entity's thread on the same page (a listing, a related post) and a thread in live mode open in the
  drawer, as before; the thread comes back to the page when the drawer closes. Profiles, notifications, settings and
  every modal stay drawers and dialogs.

Below 769 px the drawer is used and the container keeps its own content. Crossing the breakpoint moves the thread:
into the (closed) drawer below it, back into the page above it; a drawer open on the container's own thread closes
and the thread moves into the page.

Styles: the thread's rules are scoped to `:is(#ql-root, #ql-inline-root)` (the same specificity as before), the root
stops the typography the theme would pass down, and paragraphs, lists, links, buttons and tables inside the comments
are reset to the browser's defaults before the widget styles them, so a theme's rules for its post content do not
reach the thread. The space kept above the thread when the page scrolls to it is `--ql-inline-scroll-margin`
(default `72px`); set it on `#ql-inline-root` for a taller sticky header. The logic is in `js/ui/threadHost.js`
(decisions in `js/ui/threadHost.helpers.js`), the styles in `css/inline-thread.css`.

## Network and host sessions

| Key | Default | Meaning |
|---|---|---|
| `network.timeoutMs` | `5000` | Per-attempt timeout of the worker's API requests, 1000–60000 ms. A per-action timeout that is longer (comment creation, searches) still applies. |
| `network.attempts` | `3` | Attempts of a `GET`/`HEAD` request that fails or times out, 1–5. Writes always get one attempt. |
| `profile.cacheMaxAgeSeconds` | `300` | Age, in whole seconds (0–86400), after which the member's own cached profile is read again in the background. `0` reads it once per page load. |

A missing or out-of-range value keeps the default. A host whose API answers slowly (a PHP site that boots once per
request) can ask for a longer timeout and fewer attempts: a request that timed out may still be running there.

The worker sends no boot `GET /health`. A host's `bootstrapConfig` is applied without being stored (the host prints
it on every page).

The member's own profile is cached in session storage, encrypted with the session token; a host that reuses its
token across page loads keeps the cache for the whole session. A read answers from the cache at once and, when the
cached copy is older than `profile.cacheMaxAgeSeconds`, starts one background request (shared with any other in
flight); the fresh profile replaces the cache and is announced with `USER_PROFILE_UPDATED`, so the screens showing
it refresh. A failed background read is retried after the same age, not on every read.

`Quelora.clearSession()` before boot removes the same member keys as a logout (`js/core/userState.js`: token,
profile cache, hidden authors, blocked list), so a host can end one member's session and start another's on the same
browser without the first member's state reaching the second.

A suspended cloud tenant: the public API answers every route with
`403 {"success": false, "code": "tenant_suspended", "message": "…"}` and no data. The first such answer (the
`/config` read or any worker request) marks the page view as suspended (`js/core/tenantState.js`): the thread shows
one neutral message (`commentsUnavailable`, "Comments are temporarily unavailable.") and no composer, no error toast
is shown, and no further request is sent (no retries, no SSE) until the next page load. A post whose counts the
refusal left unknown shows the same message in place of its interaction bar, so a page loaded during the suspension
says it too, without a button to open the thread. Without a cached
configuration the widget boots on its defaults instead of stopping; nothing is stored.

A read-only cloud tenant (its plan ended): the public API serves everything and says every post is closed
(`comment_status: "closed"`), so the thread shows its closed state: the "comments are closed" line in place of the
composer. Likes, shares, reports and a member's own edits and deletions keep working. Only new comments and replies
are refused, with `403 {"success": false, "code": "tenant_read_only", "message": "…"}`: a page loaded before the
change meets that refusal, and from then on every thread of the page view shows the same closed state, without an
error toast or a retry (`js/core/tenantState.js`). The live socket refuses a new live message the same way, with
`{"action": "ERROR", "code": "TENANT_READ_ONLY", "message": "…"}`, and stays open: the live client hands every event
to `CommentsModule.handleLiveRefusal()` before treating an `ERROR` as a live failure, and that refusal closes the
thread (live threads included) instead of showing the live error screen.

## GIF picker

With `comments.allowGif` on, the comment box offers a GIF search served by the backend's Giphy proxy (`/giphy/search`,
`/giphy/trending`; the API key never reaches the browser). The picker ends with a "Powered by GIPHY" line
(`js/ui/components/gif.attribution.js`, locale key `poweredByGiphy`), as GIPHY's API terms ask of every app that
shows its results. It is text, translated with the brand name kept; no GIPHY artwork ships with the widget.

## Rich content: embeds and code highlighting

When the server's `/config` carries `richContent`, comments render links of well-known services as click-to-load
placeholders and highlight fenced code blocks. Without the key, the worker calls the parser's original entry point
(`parse_markdown`) and comments render exactly as before.

```json
"richContent": {
  "embeds": { "youtube": true, "vimeo": true, "spotify": true, "soundcloud": true, "tiktok": false },
  "codeHighlighting": true
}
```

Only `true` turns a provider or the highlighting on. The worker then calls `render_markdown(text, flags)` of the
Markdown parser ([`quelora-comments-wasm`](https://github.com/Quelora/quelora-comments-wasm)), when the loaded binary exports it, with the flags it understands
(`render_features()`); the profile lists ask for previews (a labelled link, never a player; code without colors).
The parser's `.wasm` is requested with the worker's own query string, so a new build never runs with a cached old
binary.

- **Placeholders.** A link to YouTube, Vimeo, Spotify, SoundCloud or TikTok becomes a box with the service's name,
  the link and a "Load video" (or "Load player") button, with a notice that loading connects to the service. Nothing
  is requested from the service before the click: the player sits in an inert `<template>`. On click, the widget
  checks that the template holds exactly one frame on the service's player origin (`www.youtube-nocookie.com`,
  `player.vimeo.com`, `open.spotify.com`, `w.soundcloud.com`, `www.tiktok.com`) with the parser's sandbox, referrer
  policy and `allow` list, then puts the frame in place of the button and moves the focus to it. Nothing plays by
  itself. A re-rendered comment shows the placeholder again.
- **Code.** Fenced blocks with a known language (20 languages) get token colors; code is always left to right and
  scrolls horizontally. Colors are the `--ql-code-*` tokens (`bg`, `fg`, `kw`, `lit`, `str`, `com`, `num`, `meta`,
  `var`, `key`, `tag`, `attr`, `add`, `del`) on `#ql-root`, with light values under
  `#ql-theme-root[data-theme="light"]`; the font is the system's monospace stack.
- **Safety.** The parser builds every byte of this markup; before it goes into the page, `sanitizeParserHtml`
  (`js/core/parserHtml.js`) keeps only the parser's own tags, and the placeholder only whole and exactly as the parser
  writes it for one of the five services.

The logic is in `js/core/richContent.js`, the styles in `css/rich-content.css`.

## Theming

The host themes the widget only through `--ql-*` CSS custom properties. Dark is the default (declared on `:root`);
light is declared on `#ql-theme-root[data-theme="light"]`. To change a value in both themes, override it on both
selectors, in a stylesheet loaded after the widget's:

```css
#ql-theme-root,
#ql-theme-root[data-theme="light"] {
  --ql-primary-color: #5b3fd1;
}
```

The thread shown in the page (`thread.inlineDesktop`) lives in `#ql-inline-root`, outside `#ql-theme-root`; it
mirrors the theme root's `data-theme`, `lang` and `dir`. To theme it too, add it to the selectors:
`:is(#ql-theme-root, #ql-inline-root)` and `:is(#ql-theme-root, #ql-inline-root)[data-theme="light"]`.

### Quote tool

"Quote" on a comment marks its text with a tint of `--ql-primary-color` (the CSS Custom Highlight
`::highlight(ql-quote)`; browsers without the API get the native selection of that comment) and shows two handles
like the native mobile ones, a caret line with a knob in `--ql-primary-strong`. The handles and the Quote popup are
placed in `#ql-theme-root`, so they follow the light and dark themes. The logic is in `js/modules/features/quote.js`,
the styles in `css/quote.css`.

### Sheets, dialogs and buttons

Modals open as a bottom sheet below 769 px and as a centered 480 px dialog from 769 px up. Their surfaces, text,
fields and buttons use these tokens (all overridable):

| Token | Light | Dark | Used for |
|---|---|---|---|
| `--ql-surface` | `#FFFFFF` | `#1B1D21` | Sheet / dialog background |
| `--ql-surface-muted` | `#F5F6F8` | `#131417` | Grouped background (settings), row hover |
| `--ql-surface-card` | `#FFFFFF` | `#24272C` | Cards on the grouped background |
| `--ql-text-strong` | `#1C1F24` | `#F2F3F5` | Titles, labels, values |
| `--ql-text-muted` | `#5B6370` | `#A9AFB8` | Section titles, descriptions, help text |
| `--ql-hairline` | `#E3E6EA` | `#33363C` | Dividers and card borders |
| `--ql-field-bg` | `#FFFFFF` | `#131417` | Text fields |
| `--ql-field-border` | `#8A919C` | `#757C87` | Field, radio and checkbox borders |
| `--ql-primary-strong` | derived (`#0A6CBF`) | derived (`#3DB2F6`) | Primary button fill, checked controls |
| `--ql-on-primary` | `#FFFFFF` | `#06263D` | Text on `--ql-primary-strong` |
| `--ql-btn-secondary-bg` | `#EDEFF2` | `#2C2F35` | Secondary buttons, segmented control track |
| `--ql-danger` / `--ql-on-danger` | `#C2312A` / `#FFFFFF` | `#FF7A6E` / `#2A0B09` | Destructive buttons |
| `--ql-selected-tint` | derived (`#EAF3FC`) | derived (`#1F3241`) | Selected row, ghost button hover |
| `--ql-switch-off` | `#7B828D` | `#7A808A` | Switch track when off |
| `--ql-focus-color` | derived (`#0A6CBF`) | derived (`#7CCBFA`) | Focus outline (`:focus-visible`) |
| `--ql-overlay` | `rgba(16,18,22,.48)` | `rgba(0,0,0,.6)` | Backdrop behind a modal |
| `--ql-primary-rgb` | `31, 168, 245` | `31, 168, 245` | `rgba()` tints of the brand color |

Shape: `--ql-radius-sheet` 20px, `--ql-radius-dialog` 16px, `--ql-radius-card` 12px, `--ql-radius-field` 10px,
`--ql-radius-btn` 12px, `--ql-btn-height` 48px (44px on desktop), `--ql-row-height` 52px. Button states have their
own tokens (`--ql-primary-strong-hover` / `-active`, `--ql-btn-secondary-hover` / `-active`, `--ql-danger-hover` /
`-active`, `--ql-danger-tint`, `--ql-btn-disabled-bg`, `--ql-btn-disabled-text`, `--ql-segment-selected`), as do
the sheet handle and shadows (`--ql-sheet-handle`, `--ql-sheet-shadow`, `--ql-dialog-shadow`, `--ql-focus-ring`).

**Derived from the brand color.** `--ql-primary-color` stays the brand color. `--ql-primary-strong` (and its hover /
active states, `--ql-focus-color`, `--ql-focus-ring` and `--ql-selected-tint`) are computed from it with
`color-mix()`: toward black in the light theme (a fill that carries white text), toward white in the dark theme. A
host that overrides `--ql-primary-color` therefore re-brands the buttons too. Browsers without `color-mix()` use the
static values in parentheses. With a very light or very dark brand color, check the contrast of the button text and
set `--ql-on-primary` if needed. To pin a fixed button color instead, set `--ql-primary-strong` on the same
selectors as above.

Inside modals, buttons take a variant class: `.ql-btn--primary` (one per action bar), `.ql-btn--secondary`
(close / cancel), `.ql-btn--ghost` (tertiary) and `.ql-btn--danger`. The older classes map onto them:
`.save-button` and `.send-button` are primary, `.close-button` is secondary, `.report-button` is ghost and
`.delete-button` is danger. `.ql-btn` outside modals (follow buttons, toasts) is unchanged.

## Extensions

The community build ships optional UI modules in `dist/extensions/`. The widget loads one only when the server's
`/config` lists it in `plugins.ui` (`[{ "name": "gamification", "path": "<url of extensions/gamification.js>" }]`);
when the server lists nothing, no byte of it (script, stylesheet, translations) is requested. Each module imports
the shared chunk of the main app, so it works with the same instances, and loads its stylesheet
(`extensions/<name>.css`, next to the script, same query string) and its translations
(`locales/<lang>/<name>.json`) itself.

**Gamification** (`js/extensions/gamification/`, `css/extensions/gamification.css`) talks to the backend's
`/gamification/*` routes (`me`, `leaderboard`, `claim`, `user/{author}/public`, `shop`, `inventory`, `buy`, `equip`,
`unequip`, `use`). Members get a "Karma" entry in the profile menu that opens a side panel (from the left, the right
in right-to-left languages; on touch screens also a swipe from that edge of the screen while the comments drawer is
open, and a swipe back to close it) with their level, progress to the next level and wallet over three tabs: Status (points, daily streak, this month's top five and their own rank,
quests they can claim), Shop (items by category, bought after a confirmation, a Buy button disabled when the balance
is short, owned permanent items marked as such, avatar frames previewed on the panel's avatar) and Bag (their items
with quantities, equipped, unequipped or used). Each purchase, equip, unequip and use is confirmed by a toast and
reads the member's state again, so the wallet and the effects follow. Their profile shows their level and streak
badges. Every value from the API is escaped; the panel is a labelled modal dialog reachable by keyboard, closed by
Escape, its close button or a click beside it, with the focus back where it was (an ARIA tablist,
toggle buttons for the categories, an alert dialog for the purchase), with a live region for claims and purchases,
and follows the theme, right-to-left languages and reduced motion. A backend without the routes (404) hides the
entry. What the member owns changes the widget through modifiers:

| Modifier | Effect |
|---|---|
| `comment_text_limit`, `reply_text_limit` | The comment and reply length limits, raised by a `CHAR_LIMIT_INCREASE` item. |
| `gif_enabled` | Whether the GIF picker shows; with `gamification.gifRequiresItem: true` in `/config`, only for members with an `UNLOCK_MEDIA_GIF` item. |

Avatar frames and name colors sent by the backend (`profile.avatarFrameUrl`, `profile.nameColor`) are shown in
threads and profiles when present.

Hooks the core offers to UI modules:

- `CoreModule.registerModifier(name, fn)` / `CoreModule.applyModifiers(name, value)`;
- `ProfileUiModule.addProfileMenuItem({ action, icon, text, after, onSelect })` adds an entry to the profile menu
  (a keyboard-reachable `role="button"`), after the entry named by `after`;
- the `PROFILE_RENDERED` event (`{ container, author, isOwn }`) fires each time a profile is drawn.

Asset paths from the API are joined to `assetBaseUrl` with exactly one `/` (`js/core/assets.js`); absolute `http(s)`
URLs are kept, and CSS `url()` values are encoded.

## Build

Requires Node.js 20 or later (the current LTS in CI) and npm. One Rollup configuration
(`js/rollup.community.config.js`) makes two builds, the main app and the Web Worker, minified, with the debug code
removed; `scripts/build-community-css.mjs` writes one stylesheet.

```bash
npm ci
npm run build:community   # → dist/: quelora.js, chunks/, worker/, locales/, extensions/, css/quelora.min.css, sw.js
npm run build:cdn         # → dist-cdn/: the same files, with the third-party constant on
```

`npm run build` is `npm run build:community`.

**Community build** (`dist/`), vendored by the WordPress plugin and meant for self-hosting. It carries no code for
third-party hosts that self-hosted integrations do not use: the build-time constant `__QUELORA_THIRD_PARTY__`
(`js/core/buildFlags.js`) is `false`, so there is no Google, Facebook or Apple sign-in SDK loader (those buttons are
not offered) and no default host: `apiUrl`, `assetBaseUrl` and `login.baseUrl` default to `''`, and the emoji picker
needs `emoji.scriptUrl` (without it the emoji buttons are hidden). Pass your own values in `window.QUELORA_CONFIG`,
as the WordPress plugin does. `test/community-hosts.test.mjs` checks the output.

**CDN build** (`dist-cdn/`), the files Quelora Cloud hosts for sites without WordPress: the community build with
`QUELORA_WITH_THIRD_PARTY=1`, which keeps the cloud's own sign-in (the social sign-in providers), the cloud API host
as the default address and the Emoji Mart default from jsDelivr. Nothing else differs: `test/cdn-build.test.mjs`
builds both and checks that only the shared chunk changes.

Options (environment variables): `QUELORA_WITHOUT_SW=1` leaves out the Web Push service worker `sw.js`;
`QUELORA_WITH_PLACER=1` adds the interaction placer (`plugins/placer/`); `QUELORA_OUT_DIR` moves the output.

Release builds remove every console call and the logger (`handleLog`). For a development site,
`npm run build:community:debug` builds the same files with the logger, the console and `window.QueloraDebug` kept,
without name mangling, and with source maps. Never ship a debug build.

The builds are reproducible: the same commit, `npm ci` and Node version give byte-identical files (CI builds twice
and compares). The WebAssembly modules (`js/worker/pkg/`) are committed as built and copied as they are.

## Tests

```bash
npm test
```

Node's test runner (`node --test`) over `test/*.test.mjs`: unit tests of the pure modules, checks of the source,
and builds into temporary directories (third-party hosts, the CDN build's difference). Node 21 or later runs every
test; on Node 20 one test that needs a global `navigator` is skipped.

## Architecture

- `js/quelora.js` is the entry module: it reads `window.QUELORA_CONFIG`, fetches the configuration
  (`js/core/remoteConfig.js`), starts the worker and loads the rest of the app on demand.
- `js/core/`, `js/ui/`, `js/modules/` and `js/services/` are the app (one shared chunk in the build).
- `js/worker/` is the Web Worker: every API request goes through it (`fetchProxy` checks the origin and path), with
  the WebAssembly Markdown parser and image processor in `js/worker/pkg/`.
- `js/extensions/` holds the optional UI modules, each its own chunk with its stylesheet (`css/extensions/`) and
  translations: gamification, live mode (the client of a server's `/ws/live`), post surveys, sponsored comments
  (`spotlight`) and the real-time notification stream (`sse`, with its worker side in
  `js/worker/modules/sse/`). The widget imports one only when the server's `/config` lists it in `plugins.ui`
  (and `plugins.worker`); the servers (Quelora Cloud's live and notification services) are not part of this
  repository.
- Everything in this repository is MIT: browser code is not worth hiding, so the cloud's own widget modules that
  sites use (live mode, surveys, sponsored comments, gamification UI, notification stream) were relicensed MIT and
  live here; Quelora Cloud sells the servers and the infrastructure behind them, not the client.
- Chat with calls, the P2P layer and the resilience layer (signed artifacts, offline replica) are not part of this
  widget, not even dormant. They may come back as experimental extensions in their own repositories, outside the
  WordPress.org directory, with their own vendored libraries. The worker refuses the cloud's signed binary answers
  (`SignedBinaryAnswer`), so a cloud site using this widget keeps that layer off. The generic offline state
  (`CoreModule.setSystemOfflineState`) stays as the hook such an extension would use.
- The WebAssembly modules are built from the separate Rust project
  [`quelora-comments-wasm`](https://github.com/Quelora/quelora-comments-wasm) (MIT) and committed here as built.
