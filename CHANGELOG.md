# Changelog

## Unreleased — SignPath Foundation signing preparation (2027-01-01)

### Added

- [SignPath Foundation application draft](docs/SIGNPATH_APPLICATION.md), field-by-field form answers, a pre-submit checklist, and post-approval setup steps. **Not submitted yet; no signature is active.**
- [Code signing policy](docs/CODE_SIGNING_POLICY.md) and [privacy policy](docs/PRIVACY.md), linked from both READMEs as required by the SignPath Foundation terms.
- Two metadata-restricted SignPath artifact configurations: [`.signpath/app-exe.xml`](.signpath/app-exe.xml) and [`.signpath/installer.xml`](.signpath/installer.xml). They enforce ProductName, ProductVersion and FileVersion for `SiliconCouch.exe` and the NSIS installer.
- Manual GitHub Actions workflow [`.github/workflows/sign-windows.yml`](.github/workflows/sign-windows.yml): builds and tests on a GitHub-hosted Windows runner, signs the app executable first, packs it into the installer with `electron-builder --prepackaged`, signs the installer second, verifies both Authenticode signatures, writes `SHA256SUMS.txt`, uploads the signed artifact, and can optionally attach it to a release. It stays off until a tag is manually dispatched; after SignPath approval, uncomment the `v*` tag trigger.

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
