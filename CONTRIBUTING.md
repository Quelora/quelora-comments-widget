# Contributing

Bug reports and pull requests are welcome here. Use the issue templates; security reports go to
**security@quelora.org**, not to public issues (`SECURITY.md`).

## Setup, tests and builds

Node.js 20 or later and npm; CI uses the current Node.js LTS, so use that when you compare build output.

```bash
npm ci                      # exact dependencies from package-lock.json
npm test                    # node --test over test/*.test.mjs
npm run build:community     # → dist/      (vendored by the WordPress plugin, self-hosting)
npm run build:cdn           # → dist-cdn/  (the community build with the third-party constant on)
```

A change should keep the tests green and come with tests of its own. Two checks run inside `npm test` and matter
for every change:

- The community build must not load scripts from, or call, third-party hosts (`test/community-hosts.test.mjs`).
- The CDN build must stay the community build with the third-party constant on (`test/cdn-build.test.mjs`).

## Reproducibility check

The builds are reproducible: the same commit, `npm ci` and Node.js version give byte-identical files. CI builds the
community build twice and compares; run the same check before opening a pull request:

```bash
npm run build:community && mv dist dist-first
npm run build:community && diff -r dist-first dist && rm -rf dist-first
```

Anything that makes the output depend on time, paths or the machine (timestamps, absolute paths, random ids at
build time) fails this check.

## The WebAssembly modules (`js/worker/pkg/`)

The Markdown parser (the sanitizer of comment text) and the image processor are Rust crates in
[`quelora-comments-wasm`](https://github.com/Quelora/quelora-comments-wasm). The files in `js/worker/pkg/` (`.wasm`,
JS glue, `.d.ts`) are its build output, committed here as built (only the license header is added on top of the JS and
`.d.ts` files) and copied into the builds as they are.

- **Do not edit them by hand**, not even comments: change the Rust sources in quelora-comments-wasm, build there
  with its pinned toolchain (`./build.sh`, which writes into `../quelora-comments-widget/js/worker/pkg` by default)
  and commit the regenerated files here in a pull request that names the quelora-comments-wasm commit or tag.
- Parser changes must keep the checks of quelora-comments-wasm green (parity, size budget) and the parser tests
  here (`test/parser-*.test.mjs`, `test/rich-content.test.mjs`).
- Some comments in the sources and tests cite sections of `rich-content.md`, the project's internal design notes
  for rich content; the behavior they describe is pinned by the tests in both repositories.

## Pull requests

- Keep pull requests small, one intent each, with a description of what changes and how it was tested (the pull
  request template has the checklist).
- Add a line under "Unreleased" in `CHANGELOG.md` for user-visible changes.
- By contributing you agree that your contribution is licensed under the MIT License of this repository.
