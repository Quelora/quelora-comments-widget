# Contributing

Bug reports and pull requests are welcome here.

- Build and checks: see the README (`npm ci`, `npm test`, `npm run build:community`, `npm run build:cdn`). A change
  should keep the tests green and come with tests of its own.
- The community build must not load scripts from, or call, third-party hosts (`test/community-hosts.test.mjs`), and
  the CDN build must stay the community build with the third-party constant on (`test/cdn-build.test.mjs`).
- Keep pull requests small, one intent each, with a description of what changes and how it was tested.
- By contributing you agree that your contribution is licensed under the MIT License of this repository.
- Security reports go to **security@quelora.org**, not to public issues (`SECURITY.md`).
