# Changelog

## 0.8.0 — 2027-01-02

### Added

- **Keyed language packs.** UI copy now lives in [`public/locales/zh.mjs`](public/locales/zh.mjs) and [`public/locales/en.mjs`](public/locales/en.mjs) (343 keys each) and is read through `t('key')` / `t('key', { name: value })`. Placeholders use `{{name}}`; missing keys fall back to Chinese with a console warning. The Chinese-source lookup dictionary (`EN_STRINGS` / `EN_TEMPLATES`) and the `T\`...\`` tagged-template API are removed. README, `docs/I18N.md` and the catalogs are the reference.
- **Full migration of the browser UI.** All 290 `T()` call sites (219 simple strings + 71 tagged templates) across home, session, report, share card, Protocol Lab and update notices were migrated. Share-card copy left `public/share-card.mjs`; quote-picking keywords and punctuation rules moved to [`public/share-card-heuristics.mjs`](public/share-card-heuristics.mjs) as non-UI linguistic data. `getProtocolInfo(lang).scales[]` now exposes localized `items: [{ id, text }]`.
- **i18n coverage gate.** New [`scripts/i18n-check.mjs`](scripts/i18n-check.mjs) (`npm run i18n:check`, run by `npm test` and CI) fails when: zh/en key sets or `{{placeholder}}` sets differ, a value is empty, a `t()` key (or key-like literal) is missing from either pack, a UI source file contains raw Chinese copy or legacy `T()` / dictionary references, `index.en.html` contains Chinese outside the language switch, the two static shells' element ids differ, or visible English copy violates the core glossary terms. A deliberate untranslated string was added to `app.js` during development and made the check exit 1; the command and restore are recorded in [docs/I18N.md](docs/I18N.md).
- **English terminology glossary.** New [docs/GLOSSARY.md](docs/GLOSSARY.md) fixes the visible-English terms (interviewer, subject, Warm alliance, Neutral boundary, non-clinical observation, role-play self-report, human reference band, …), notes the internal identifiers that keep `examiner`, and lists the copy style rules and review scope.
- **Cross-language viewing of saved sessions.** Opening a session in the other interface language no longer redirects to the session's language. `APP_LOCALE` drives frame labels (buttons, sections, scale names, reference bands, items) while the session title, questions, answers, transcript and report body stay in the original language. The report and session pages show an original-language banner; the transcript summary, history cards and share cards add “Originally in Chinese / 原文为中文” notes. The language switch keeps the current session/report hash. Old sessions without `lang` are treated as Chinese.
- **Cross-language share cards.** Card labels (eyebrow, kind, relational style, GAD-7 title, band, CTA, footer) follow the viewing language; the verbatim quote, custom topic and report-derived text are never translated. Attribution and caption note the original language. Built-in topics follow the viewing language; custom topics stay verbatim.
- **Tests.** 10 new tests (97 total): 6 i18n-architecture tests (real coverage check, missing-key / placeholder-mismatch / terminology / raw-copy failure paths, English shell and id parity, interpolation + explicit language + literal-placeholder protection, localized protocol items, `lang` persistence and legacy default) and 4 cross-language share-card tests. The update-check tests now use a per-process temp directory so parallel test files cannot remove each other's fixture directory.

### Changed

- `README`, `README.en`, [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/PROTOCOL.md](docs/PROTOCOL.md), [docs/SHARE_CARD.md](docs/SHARE_CARD.md) and [docs/PRIVACY.md](docs/PRIVACY.md) document the keyed catalogs, coverage gate and cross-language behavior.
- Version **0.8.0**. The v0.8.0 installer is **unsigned**; signing status is tracked in [docs/CODE_SIGNING_POLICY.md](docs/CODE_SIGNING_POLICY.md).

### SignPath Foundation application — rejected (correction, 2027-01-01)

- **Status corrected.** The [SignPath Foundation](https://signpath.org/) application submitted on **2027-01-01** was **rejected**: the project's public visibility and reputation signals were considered insufficient. The project may re-apply after accumulating recognition and reputation. No signature is active; all releases so far, including v0.8.0, are **unsigned**. This corrects earlier docs and release notes that described the application as pending review. Release notes for v0.6.0 and v0.7.0 on GitHub were updated to the same effect. See [docs/CODE_SIGNING_POLICY.md](docs/CODE_SIGNING_POLICY.md) and the [application record](docs/SIGNPATH_APPLICATION.md).

### Known boundary

- The static HTML shells (`index.html` / `index.en.html`: home navigation, intake form, dialogs) are still maintained as two static files rather than keys in the language packs. The coverage gate guards them (no Chinese in the English shell, identical element ids), but keying them would need server-side templating or a build step and is left as follow-up work. See [docs/I18N.md](docs/I18N.md).

## 0.7.0 — 2027-01-02

### Added

- **Lightweight update notice.** The footer has **检查更新 / Check for updates** and a **启动时自动检查 / Check on launch** checkbox (on by default). On launch at most once per 24 hours — and whenever the button is pressed — the client asks `/api/update-check`; if a newer release exists, a slim top banner shows `vX.Y.Z` and a **查看更新 / View release** link. Dismissing hides that version; a later release or a manual check can show it again. It never downloads, installs or restarts anything, and there are no OS notifications. See [docs/UPDATES.md](docs/UPDATES.md).
- **Server update checker.** New [src/updates.mjs](src/updates.mjs): derives the GitHub Releases latest feed from `COUCH_REPO_URL` / the package repository (override with `COUCH_UPDATE_FEED`, disable with `COUCH_UPDATE_CHECK=off`), compares plain numeric versions, enforces a 6 s timeout, validates tags and requires an `https://` release link, and caches successful results for 10 minutes with in-flight deduplication. `/api/update-check` supports `?force=1`; `/api/meta` exposes `updateCheckEnabled`; upstream errors return a retryable 502 `UPDATE_CHECK_FAILED` without leaking feed details. `GET /api/update-check` is documented in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
- **Privacy-honest client state.** Automatic checks are throttled to once per 24 hours, fail silently and can be turned off in the footer; manual checks still work when automatic checks are off. Manual results appear inline (“发现新版本 / 已是最新版本 / 检查更新失败”), the banner is dismissible, and only `auto / lastCheckedAt / latest / hasUpdate / releaseUrl / dismissed` are stored in `localStorage['silicon-couch.update.v1']`. Disabling the feature on the server hides the footer controls and sends no request.
- **Docs and tests.** New [docs/UPDATES.md](docs/UPDATES.md); README / README.en and the privacy policy now disclose the GitHub Releases request and its off switch; architecture and test counts updated. 12 new tests (87 total) cover version parsing/comparison, feed and environment resolution, request headers and absence of credentials, newer/equal/older releases, bad HTTP/tag/unsafe link, timeout, cache / force refresh / concurrent dedupe / failure not cached, the HTTP route end to end, retryable 502 mapping, and the disabled deployment. Browser QA covered zh/en banners, footer controls, throttling, dismissal, manual success/failure, opt-out and mobile layout.

### Changed

- Version **0.7.0**. The v0.7.0 installer remains **unsigned**: the SignPath Foundation application submitted on 2027-01-01 was rejected for insufficient visibility / reputation signals and can be re-applied for after building recognition. (Corrected on 2027-01-02; see the 0.8.0 entry.)

## 0.6.0 — 2027-01-02

### Added

- **Report share card.** Every finished report has a **生成分享卡 / Create share card** button. It opens a preview of a 1080×1350 (4:5) PNG rendered entirely in the browser: the subject/model name, interviewer and style, GAD-7 role-play score with its human reference band, one verbatim quote, and a QR code pointing to the repository. [docs/SHARE_CARD.md](docs/SHARE_CARD.md).
- **Quote picker.** Up to 12 candidate sentences are taken only from a subject's open-question answers (`kind: 'interview-answer'`), never from scale answers or the interviewer's text. A local heuristic ranks emotional/theme words, contrast/metaphor patterns, sentence position and length; selection prefers at most two per answer for variety and fills remaining slots when there are fewer than 12. **换一句 → / Another →** and **←** cycle through them. Goal-directed and expert sessions show the preceding question as context. There is no extra model call and no rewriting: every candidate is a verbatim sentence, with an ellipsis only if an extreme candidate cannot fit the canvas.
- **Bilingual and accessible.** Cards follow `session.lang`: Chinese sessions get Chinese cards, English sessions get English cards; the dialog follows `/en`. The canvas has an `aria-label` summary, the quote controls are labelled, and the modal closes with Escape or a backdrop click.
- **Share actions.** **下载 PNG / Download PNG** (`silicon-couch-share-<model>-<YYYY-MM-DD>.png`), **复制图片 / Copy image**, and **复制配文 / Copy caption** (model, GAD-7 score, current quote, non-clinical note and repository URL). Unsupported clipboard-image paths fall back to a clear toast telling the user to download the PNG.
- **Local QR only.** `qrcode-generator` 2.0.4 (MIT) is vendored in `public/vendor/` with its license and drawn on the Canvas. The QR encodes `state.meta.repositoryUrl` (default repository, `COUCH_REPO_URL` override); there is no online QR service, short link, scan counter or session identifier in the URL.
- **Honest GAD-7 states.** Complete results show total, reference band and gauge marker. Partial results show the earned total plus “作答不完整 / Incomplete”, a dimmed gauge and no reference-band marker. All-N/A shows `— / 不适用`; a missing GAD-7 shows `— / 未施测`. The card always states that this is a role-play self-report, not a diagnosis.
- **Tests.** 11 new tests (75 total): sentence splitting, verbatim candidate filtering/ranking, goal-mode question context, Chinese and English card models (the English card contains no Chinese), quote-index wrapping, incomplete/all-N/A/missing GAD-7, human subject and custom labels, demo suffix handling, URL/filename normalization, and the QR matrix/finder pattern. CI now syntax-checks the new browser modules.
- **Docs.** New [docs/SHARE_CARD.md](docs/SHARE_CARD.md); README/README.en share-card sections and screenshots (`docs/screenshots/share-card.png`, `share-card-en.png`); [privacy policy](docs/PRIVACY.md) and [architecture](docs/ARCHITECTURE.md) updated.

### Fixed

- **English mobile header overflow.** The site navigation now wraps below the brand on narrow screens instead of forcing a 506px page on a 390px viewport; the English report page fits without horizontal scrolling.

### SignPath Foundation signing preparation (2027-01-01; rejected)

The SignPath Foundation application was **submitted on 2027-01-01 and rejected** for insufficient visibility / reputation signals; the project may re-apply after building recognition and reputation. No signature is active; the v0.6.0 installer is unsigned. The manual signing workflow stays manual and unused until a future application is approved.

- [SignPath Foundation application record](docs/SIGNPATH_APPLICATION.md) with the prepared form answers, checklist and setup steps for a future approved application.
- [Code signing policy](docs/CODE_SIGNING_POLICY.md) and [privacy policy](docs/PRIVACY.md), linked from both READMEs as required by the SignPath Foundation terms.
- Two metadata-restricted SignPath artifact configurations: [`.signpath/app-exe.xml`](.signpath/app-exe.xml) and [`.signpath/installer.xml`](.signpath/installer.xml). They enforce ProductName, ProductVersion and FileVersion for `SiliconCouch.exe` and the NSIS installer.
- Manual GitHub Actions workflow [`.github/workflows/sign-windows.yml`](.github/workflows/sign-windows.yml): builds and tests on a GitHub-hosted Windows runner, signs the app executable first, packs it into the installer with `electron-builder --prepackaged`, signs the installer second, verifies both Authenticode signatures, writes `SHA256SUMS.txt`, uploads the signed artifact, and can optionally attach it to a release. It waits for a manual dispatch and for SignPath secrets/variables; after approval, uncomment the `v*` tag trigger.

## 0.5.0 — 2026-12-31

### Added

- **English interface (`/en`).** The top-right pill switches between 中文 and EN. The English page has its own full UI (home, goal-directed form, session/chat, report, Protocol Lab, about dialog), not just an English README.
- **English is session-scoped.** `POST /api/sessions` accepts `lang: "en"` and stores `session.lang`; old sessions default to Chinese. Opening a session in the other language redirects to the matching page, and the language snapshots into the report/export.
- **English defaults for everything the models see:** six open questions (warm/neutral, AI/human wording), four editable prompts (`subjectSystem`, `reflectionSystem`, `reportSystem`, `goalDriverSystem`), style instructions, the goal-state prompt, scale questions, retry and N/A wording.
- **Official English GAD-7 / PHQ-9 item wording and frequency labels**, English band labels (`Minimal/None`, `Mild`, …), English score summaries, support note, and `## Boundary note` in Markdown export. English N/A replies (`Not applicable`, `N/A`, `can't answer`, …) and word numbers (`two points`) are parsed.
- English `/api/meta`, `/api/protocol-defaults`, provider preset notes, goal coverage review, report headings, and transcript labels. `GET /en` serves the English HTML shell.
- 64 automated tests (7 new: 6 English locale/prompt/scoring/export tests + 1 HTTP/page/session test).

### Changed

- `getProtocolInfo/getDefaultProtocolConfig/getScales/getStyles/formatScaleQuestion/scoreScale/formatScoreSummary` accept an optional locale; all default to `zh` so the original Chinese behaviour is unchanged.
- New source files: `src/locales/en.mjs`, `public/i18n.js`, `public/index.en.html`. The UI's Chinese literals are wrapped with a tiny `T` helper and translated via the lookup table; English prompts/scale data live on the server.

## 0.4.0 — 2026-12-27

### Added

- **Goal-directed autonomous interview.** Under “01 诊断师” → AI 模型, tick “给诊断师一个探索目标，让 TA 自主提问”, write an exploration goal (4–1000 characters), optional must-cover / do-not-raise lists, and choose a 4–12 turn limit. The AI examiner now decides each next question from the transcript and goal instead of following the fixed six-question script. It can end early after at least one answer; otherwise the turn limit closes the interview automatically.
- The examiner returns a strict JSON decision (`action` / `message` / `reason` / `progress`). Every question shows an expandable “诊断师为什么这么问” and “诊断师自记的收获”; the session sidebar shows the goal card, turn count and whether the interview ended by judgement or turn limit.
- After the autonomous interview, GAD‑7 / PHQ‑9 still run on fixed items with deterministic scoring. Reports include `## 目标覆盖检视` (已覆盖 / 部分覆盖 / 未覆盖 + transcript evidence + 诊断师的方法说明), and the report page plus Markdown export show the goal card and turn counts.
- New optional `goal: { text, mustCover?, avoid?, maxTurns? }` input on `POST /api/sessions`; persisted as `session.goal`, `goalTurn`, `goalEndReason`. Session summaries expose `goalMode / goalText / goalMaxTurns`.
- Fourth editable prompt in Protocol Lab: `goalDriverSystem`, with `{{goal}}`, `{{mustCover}}`, `{{avoid}}`, `{{maxTurns}}`. Scripted open questions are ignored in goal mode; subject/report prompts still come from the session snapshot.

### Changed

- 57 automated tests (6 new: goal validation/defaults, autonomous multi-turn flow with max-turn handoff, early end + report prompt, goal mode with a human subject + invalid decisions, custom decision prompt placeholders, HTTP goal creation).
- Goal mode is AI-examiner only; human expert mode and scripted AI interviews are unchanged.

## 0.3.1 — 2026-12-27

### Fixed

- **Scale refusal loop with qwen4-max / literal respondents.** When an AI subject clearly says a frequency item is not applicable («不适用», «无法评估», «我给不出这个分数», «不填»), the engine now records it as an explicit `notApplicable` response and moves on — instead of sending the same “请只回复一个 0–3 的整数” retry for every item. A numeric reply explicitly labelled as “此刻强度，不是有几天” is not accepted as a frequency score.
- **Duplicate final transcript message.** After a second unparsed reply the same answer was appended twice (as `scale-answer-unparsed` and again as a missing `scale-answer`); it is now recorded once and marked `unparsed: true`.
- `scoreScale` / `formatScoreSummary` / score cards / Markdown export now distinguish **not applicable** from **missing**. A fully not-applicable scale reads “不适用 / 未计分” instead of a misleading 0/21 and explains why no reference band is given. History chips show “不适用” when nothing was scorable.
- The retry prompt, default subject prompt and scale instructions now explicitly allow 「不适用＋一句理由」 for AI-inapplicable frequency items (sleep, appetite, motor items, …). The report prompt warns not to count not-applicable items as 0.

### Changed

- 51 automated tests (4 new for N/A classification, N/A scoring/display summary, and the no-retry/no-duplicate scale flow).
- Windows installer rebuilt as `Silicon-Couch-0.3.1-Setup.exe`.

## 0.3.0 — 2026-12-20

### Added

- **Expert mode / 人类专家诊断师.** Switch the interviewer from AI to “我来当诊断师 · 专家”: ask freely (AI or human subject), end the open interview whenever you like, complete the deterministic GAD‑7 / optional PHQ‑9, and write the observation report yourself in a prefilled Markdown editor. The UI gives one-click “reference questions” from the active protocol and labels the report `HUMAN EXAMINER`. No examiner API key or examiner model call is used.
- **Protocol Lab / 自定义问题与提示词.** Edit the protocol name & description, 1–12 open questions (topic, warm/neutral text, optional human-specific variants), and three system prompts (subject, interviewer reflection, report). Placeholders `{{subjectLabel}}`, `{{topic}}`, `{{styleInstruction}}`, `{{styleLabel}}`, `{{style}}`. Browser-persisted, JSON import/export, normalized server-side, snapshotted into every new session.
- New APIs: `GET /api/protocol-defaults`, `POST /api/protocol-normalize`, `POST /api/sessions/:id/examiner-message`, `/finish-interview`, `/examiner-report`; new engine helpers `examinerMessageSession`, `finishExpertInterview`, `submitExaminerReport`, `awaitingHumanInput`.
- `docs/MBTI-FEASIBILITY.md`: licensing, validity, AI-specific concerns and a concrete design proposal for an unofficial MBTI-style four-dimension preference explorer. **Not** shipped as a scale in this release.
- Browser QA (headless Edge via CDP) covering custom protocol edit → save → reload → expert session → manual Q&A → scales → handwritten report → export → history; 47 automated tests (7 new).

### Changed

- Session JSON now includes a full `protocolConfig` snapshot and `examiner.kind` (`ai` | `human`); report has `author: "human"` and `examinerModel: null` for expert reports. Old sessions without those fields still load with built-in defaults and AI-examiner behaviour.
- `GET /api/sessions` summaries add `examinerKind`, `protocolName`; history shows “专家主持” and a custom protocol name when applicable. Report/export markdown identifies human-written reports.
- Fixed scale items, scoring, consent and the outer non-clinical boundary are intentionally not editable; custom prompt content is treated as user-authored, HTML-escaped text.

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
