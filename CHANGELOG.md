# Changelog

## 0.2.0 — 2026-12-20

### Added

- **Windows desktop app + installer wizard.** Electron window (`desktop/main.mjs`) around the same local app; electron-builder NSIS installer with language auto-detection (简体中文 / English), per-user or all-users install mode, choosable install directory, desktop/start-menu shortcuts, uninstall entry, app icon, and a branded installer sidebar. Release asset: `Silicon-Couch-0.2.0-Setup.exe` (Windows x64). See `docs/DESKTOP.md`.
- Desktop security defaults: sandboxed renderer without Node access, context isolation, no preload, external links in the system browser, single-instance lock.
- Desktop data lives under `%APPDATA%\Silicon Couch\data\sessions\`; uninstall keeps transcripts by default.
- `npm run desktop`, `npm run build:win`, `npm run build:win:dir`; `electron` and `electron-builder` are devDependencies only — the web app and tests still need no runtime dependencies.
- Tests for reasoning-only empty completions on the connectivity probe and for the automatic token-budget retry in the engine; 40 tests total.

### Fixed

- **Connection test false negative with `deepseek-flash` / reasoning models.** A 200 response with empty visible `content`, `reasoning_content`, and `finish_reason: "length"` is now a successful connectivity check rather than “上游没有返回文本”. `/api/test-provider` returns `finishReason` / `reasoningChars`; the UI explains the result in green.
- **Reasoning models in real interviews.** When a normal call returns empty text with `finish_reason: "length"`, the engine now doubles the output budget and retries (up to 3 attempts / 8192 tokens). Starting budgets: bridge 768, interview answer 1536, report 3072. Only after the final empty attempt does it raise `UPSTREAM_EMPTY`.
- The provider adapters now report `finishReason` and `reasoningChars` for all three APIs, and malformed/missing completion envelopes give clearer error messages.

### Changed

- README leads with the Windows desktop installer; added desktop screenshot, changelog, and desktop documentation.
- CI runs on Node 22, 24, and 26 using `actions/checkout@v7` and `actions/setup-node@v7`.
- `npm test` uses Node's built-in test discovery (`node --test`), which fixes Node 22/24 (the old `node --test tests/` argument worked only on newer Node).

## 0.1.0 — 2026-12-20

- First public release: zero-dependency Node web app, provider-agnostic interviewer, AI or human subject, PsAIch-lite protocol, GAD-7 + optional PHQ-9, reports, offline replay, Host/Origin hardening, MIT.
