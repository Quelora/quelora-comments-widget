# Third-party notices

The Quelora Comments widget is under the MIT license (`LICENSE`). Its build bundles no npm package: the packages in
`package.json` are build tools only (Rollup and its plugins). The built files also contain or load:

- **Icons:** SVG paths of Google's Material Icons, under the Apache License 2.0
  (https://www.apache.org/licenses/LICENSE-2.0).
- **WebAssembly (`js/worker/pkg/*.wasm`, copied to `worker/pkg/` in the build):** the Markdown parser and the image
  processor, built from Rust with these third-party crates compiled in, each under its own permissive license:
  - Markdown parser: `pulldown-cmark` and `pulldown-cmark-escape` (MIT), `regex-lite`, `once_cell`, `unicase`,
    `bitflags`, `cfg-if` and `wasm-bindgen` (MIT or Apache-2.0), `memchr` (MIT or Unlicense);
  - image processor: `image`, `png`, `gif`, `jpeg-decoder`, `flate2`, `fdeflate`, `miniz_oxide`, `adler2`,
    `crc32fast`, `simd-adler32`, `weezl`, `color_quant`, `bytemuck`, `byteorder`, `num-traits`, `bitflags`,
    `cfg-if`, `once_cell` and `wasm-bindgen` (MIT and/or Apache-2.0; some also offer Zlib, 0BSD or the Unlicense).

  Build-time crates (procedural macros such as `wasm-bindgen-macro`, `syn`, `quote`, `proc-macro2`) are not part of
  the binaries.
- **Loaded at run time, not included:**
  - Emoji Mart (MIT, copyright Missive) for the emoji picker, from the address set in `emoji.scriptUrl`; the CDN build
    falls back to jsDelivr, the community build has no fallback;
  - the Google, Facebook and Apple sign-in scripts, from their own hosts, only in the CDN build and only when those
    sign-in options are enabled for the site;
  - Cloudflare Turnstile or Google reCAPTCHA, from their own hosts, only when the site's configuration turns a
    CAPTCHA on;
  - the players of YouTube, Vimeo, Spotify, SoundCloud and TikTok, only after a reader clicks an embed placeholder of
    a site that turned embeds on.
- **GIF search:** results come from GIPHY through the server's proxy; the picker shows the "Powered by GIPHY" line
  GIPHY's API terms ask for. No GIPHY artwork ships with the widget.
