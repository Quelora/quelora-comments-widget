# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Anonymous statistics in the settings drawer: a member may share an age range (18 and over, never a birth date)
  and a gender for survey results by group, each optional, and remove them at any time ("Remove my data"). Shown
  only when the server's `/config` sets `features.demographics: true` (Quelora Cloud, for sites with surveys); the
  values go to `GET`/`PATCH`/`DELETE /profile/demographics`, are never cached by the worker and never stored by the
  widget. A save carries the version of the consent text shown (`1`). Strings properly written in English,
  Spanish, Portuguese, German and French; the other seven languages show the English text until translated.

### Changed

- When the site manages the session (e.g. WordPress login), the login, sign-up and "needs a session" redirects
  send the reader back to the comment they were looking at in the open thread (or the last one loaded), as a
  `#QUELORA-Q-…` anchor, instead of the top of the thread or the bare page. The login button of the settings
  drawer, opened over the comments or a profile, returns to the comment or profile it covered.
- CI runs on the current Node.js LTS.
- Issue and pull request templates, contribution notes (tests, both builds, reproducibility check, the vendored
  WebAssembly modules).

## [1.0.0] - 2026-12-15

First public release of the Quelora Comments widget as its own repository.

- Comments, likes, profiles, follows, mentions, quotes, voice comments and notifications for any web page, with a
  Web Worker for network and data and a service worker for Web Push.
- Community build (no third-party hosts, vendored by the Quelora Comments WordPress plugin) and CDN build (hosted by
  Quelora Cloud), both reproducible.
- WebAssembly Markdown parser and image processor from
  [quelora-comments-wasm](https://github.com/Quelora/quelora-comments-wasm) v0.1.0.
- Optional extensions loaded only when the server lists them: gamification, live mode, surveys, sponsored comments
  and the real-time notification stream.
- 12 languages, right-to-left included.

[Unreleased]: https://github.com/Quelora/quelora-comments-widget/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/Quelora/quelora-comments-widget/releases/tag/v1.0.0
