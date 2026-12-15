# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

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
