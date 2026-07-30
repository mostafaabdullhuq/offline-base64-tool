# Base64, locally

A self-contained webpage for encoding UTF-8 text to Base64 and decoding
standard, padded Base64 back to UTF-8. All processing happens in the browser,
so the tool works offline and does not upload, store, or track your text.

## Features

- Encode Unicode text as standard Base64
- Decode canonical, padded Base64 as UTF-8
- Ignore ASCII whitespace when decoding
- Reject URL-safe, malformed, non-canonical, and non-UTF-8 input
- Paste clipboard text with automatic encode-or-decode classification
- Copy results with clear success or failure feedback
- Warn before converting inputs of 1 MiB or larger
- Responsive, keyboard-accessible interface with reduced-motion support
- No dependencies, build step, backend, external assets, storage, or telemetry

## Use it offline

1. Download [`index.html`](index.html).
2. Open it directly in a modern browser.
3. Enter text or Base64, then select **Encode** or **Decode**. You can also
   select **Paste from clipboard** to replace the input and convert it
   automatically.

No installation, local server, or internet connection is required.

You can also clone the repository:

```bash
git clone https://github.com/mostafaabdullhuq/offline-base64-tool.git
open offline-base64-tool/index.html
```

On Linux or Windows, open `index.html` with your browser instead of using the
macOS `open` command.

## Base64 rules

Decoding intentionally accepts only standard, canonical Base64:

- The alphabet is `A-Z`, `a-z`, `0-9`, `+`, and `/`.
- Required `=` padding must be present.
- Spaces, tabs, and line breaks are ignored.
- URL-safe `-` and `_` characters are rejected.
- Decoded bytes must be valid UTF-8 text.

This project handles text only; it does not encode or decode files.

## Privacy

Conversion runs entirely in page memory using browser APIs. The page contains
no network requests, external resources, cookies, analytics, service worker, or
durable browser storage. Copying a result writes it to the operating system
clipboard only when requested. The page reads plain clipboard text only when
you explicitly select **Paste from clipboard**. Clipboard access may be blocked
for local files; manual operating-system paste remains available.

## Verification

The verification script requires a current Node.js release and no third-party
packages:

```bash
node verify.mjs
```

It checks known vectors, Unicode round trips, strict validation, paste
classification and replacement, denied and empty clipboard states, large-input
confirmation, accessibility markup, responsive and reduced-motion rules, and
offline/privacy guards.

The v1 artifact also passed a real-browser offline matrix in Google Chrome
150.0.7871.187. Safari, Firefox, Edge, latest-two-major browser coverage, and
spoken screen-reader announcements were not fully verified for v1.

## Project files

- `index.html` — the complete offline application
- `verify.mjs` — dependency-free automated verification

## Scope

The tool is deliberately small: a single HTML file, text input only, standard
padded Base64 only, and button-triggered conversion.
