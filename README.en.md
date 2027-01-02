# Silicon Couch

**Put any agent — or a carbon-based lifeform — on the couch.**

Pick a model to be the interviewer, then pick who sits opposite: another model's API or a human in the browser. Silicon Couch runs a fixed, PsAIch-inspired six-question interview, or a goal-directed autonomous interview — then administers GAD‑7 (optionally PHQ‑9), and asks the interviewer model to write a non-clinical observation report.

**English interface:** the full English app lives at `/en` (the top-right `中文 / EN` pill switches between languages). English sessions use English default prompts, official English GAD-7 / PHQ-9 item wording, English score summaries, reports, and exports. Older sessions default to Chinese. You can open a session in either interface language: labels follow your viewing language while original content is kept and annotated. UI copy is driven by keyed zh / en language packs — see [docs/I18N.md](docs/I18N.md) and [docs/GLOSSARY.md](docs/GLOSSARY.md).

![Silicon Couch home](docs/screenshots/en-home.png)

> [!WARNING]
> This is a **non-clinical, role-play-based interview and psychometric demo**, not a medical device, therapy, or a diagnostic tool. Scale totals only locate a role-play self-report within human reference bands. They carry no diagnostic meaning for an AI, and do not diagnose a human either.

## Code signing policy

We applied to the [SignPath Foundation](https://signpath.org/) for free open-source code signing on 2027-01-01; the application was **rejected** because the project's public visibility and reputation signals were considered insufficient. The project may re-apply after building more public recognition and reputation. No signature is active, and all Windows installers so far (including v0.8.0) are **unsigned**. See the full [Code signing policy](docs/CODE_SIGNING_POLICY.md), the [application record and future setup steps](docs/SIGNPATH_APPLICATION.md), and the [privacy policy](docs/PRIVACY.md).

## Highlights

- **Choose your interviewer — a model, or yourself.** OpenAI, DeepSeek, OpenRouter, Anthropic, Google Gemini, or any OpenAI Chat Completions-compatible endpoint (Ollama, LM Studio, vLLM, a custom gateway). Or switch to **Expert mode** and conduct the interview, end it, and write the report yourself.
- **Goal-directed autonomous interviewing.** Give the AI interviewer an exploration goal, optional must-cover points, topics not to raise unprompted, and a turn limit (4–12). It chooses each next question, shows its reason and self-noted progress, can close early after at least one answer, and then hands over to the same fixed scales. The report adds a goal-coverage review with transcript evidence.
- **Editable protocol.** Up to 12 open questions, warm/neutral wording and human-specific variants, plus the subject, reflection, report, and goal-decision system prompts — editable in the built-in **Protocol Lab**, persisted in the browser, snapshotted into each session, and importable/exportable as JSON.
- **A silicon or carbon subject.** Another chat model via API, or a human answering step by step in the browser.
- **Fixed protocol, flexible wording.** Six open questions and standardized items are code; the interviewer model writes brief empathic/neutral bridges between questions and the final report.
- **Two relational frames.** Warm alliance vs. neutral boundary, inspired by the original *When AI Takes the Couch* study.
- **Deterministic scoring.** GAD‑7 (7 items; optional PHQ‑9, 9 items), per-item answers, reference bands, missing-answer handling, a support note when scores warrant care.
- **One-click share card.** Turn a finished report into a 1080×1350 image with the model name, GAD-7 role-play score, a verbatim quote you can swap, and a repository QR code. Labels follow the session or your viewing language; the quote stays in its original language and is marked when the languages differ. Download the PNG, copy the image, or copy a ready caption. Everything is rendered locally.
- **Cross-language session viewing.** Open a Chinese session on `/en` (or an English session on `/`): interface labels, scale names, bands and items follow your viewing language, while titles, answers, report narrative and transcript stay in their original language with an “Originally in Chinese/English” note in the report, transcript, share card and history. UI copy lives in keyed zh / en language packs; CI checks key parity, placeholders and untranslated residue. See [docs/I18N.md](docs/I18N.md).
- **Lightweight update notice.** The footer can check GitHub Releases for a newer version; by default it also checks on launch (at most once a day) and shows a slim top banner with a Release link. It never downloads or installs anything. Turn automatic checks off in the footer; no session content, API key or usage analytics are sent. Details: [docs/UPDATES.md](docs/UPDATES.md) (Chinese).
- **Local-first and zero-runtime-dependency.** Web version: Node 22+ only, no `npm install`; no build step. Windows users can also download the desktop installer. API keys never touch the server-side session files.
- **Offline replay.** Try the whole flow with no API key: a recorded 2026-12-20 DeepSeek‑V4.1‑Flash warm-alliance session (GAD‑7 = 13/21).

### Report share card

![A report share card from an English session](docs/screenshots/share-card-en.png)

In a finished report, choose **Create share card**. The default quote is the heaviest line under a local heuristic; use **Another →** to rotate through up to 12 verbatim candidates. Incomplete, all-N/A, or missing GAD-7 results are labelled honestly and never given a reference band. The card and its QR code are drawn locally with Canvas and a bundled MIT QR encoder — no upload, no online QR service, no auto-posting. How to use it, privacy notes and implementation details: [docs/SHARE_CARD.md](docs/SHARE_CARD.md) (Chinese).

## Quickstart

**Windows desktop app:** download `Silicon-Couch-<version>-Setup.exe` from [GitHub Releases](https://github.com/666laonainaiguoma/silicon-couch/releases/latest), run the installer wizard, and launch “硅基躺椅” from the desktop or Start menu. The installer is x64 and currently unsigned. Details (in Chinese): [docs/DESKTOP.md](docs/DESKTOP.md).

**From source (web version):**

```bash
git clone https://github.com/666laonainaiguoma/silicon-couch.git
cd silicon-couch
node src/server.mjs        # or: npm start
```

Open <http://127.0.0.1:4317/en> for the English interface (or <http://127.0.0.1:4317> for Chinese). With no API key, use the offline replay button to try the recorded sample. To regenerate the sample report without a server: `node scripts/demo.mjs`. Tests: `npm test`.

Change the port with `PORT=4318 node src/server.mjs` (PowerShell: `$env:PORT=4318; node src/server.mjs`). By default the server binds `127.0.0.1` only.

**Expert mode.** On the home screen, pick “I’ll be the interviewer · Expert”. You ask freely, the AI or human subject replies, you decide when to end the open interview, then GAD‑7 (+ optional PHQ‑9) is administered and deterministically scored, and you write the report in a Markdown editor (scores are shown; a template is prefilled). No interviewer API key is needed. “Reference questions” from the active protocol can be inserted with one click. GAD‑7/PHQ‑9 items, scoring and the outer non-clinical boundary remain fixed.

**Goal-directed autonomous interview.** Keep the AI interviewer selected and tick “Give the interviewer an exploration goal and let them ask their own questions”. Write the exploration goal (4+ characters), optional must-cover and do-not-raise lists, and choose a turn limit. Each turn the interviewer returns JSON (`action`, `message`, `reason`, `progress`); the UI shows the question and expandable reasoning. It may end early after at least one answer, otherwise the turn limit closes the interview automatically. The fixed scales follow unchanged; the report adds `## Goal coverage review` with coverage labels and transcript citations. Scripted open questions are not used in this mode, but the subject, report and goal-decision prompts still come from the active protocol snapshot.

**Your own questions and prompts.** Open “Custom protocol” to edit questions and four system prompts with `{{topic}}`, `{{subjectLabel}}`, `{{styleInstruction}}`, `{{styleLabel}}`, `{{style}}`, `{{goal}}`, `{{mustCover}}`, `{{avoid}}` and `{{maxTurns}}` placeholders. Saved protocols live in `localStorage` and are snapshotted into session JSON; old sessions keep their own snapshot. Only the protocol scaffold is editable — scales, scoring and boundary notes are not. Implementation notes: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## How it works

1. **Interview** — the interviewer model writes a 1–2 sentence bridge to the scripted six questions (warm or neutral style); the subject answers. The canonical question is always appended by code.
2. **Scales** — GAD‑7 (and optional PHQ‑9) are administered item by item. AI replies are parsed as a 0–3 rating plus a short reason; humans choose a frequency in the browser.
3. **Report** — the interviewer model receives the full transcript and the deterministically computed scores and writes a six-part non-clinical observation, wrapped in a boundary note.

See [docs/PROTOCOL.md](docs/PROTOCOL.md) for the protocol and references, [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the state machine, REST API and provider adapters, [docs/I18N.md](docs/I18N.md) and [docs/GLOSSARY.md](docs/GLOSSARY.md) for the i18n architecture, coverage gate and terminology, and [examples/sample-report.md](examples/sample-report.md) for a complete exported report.

## Privacy & limits

API keys stay in the browser (in memory / `sessionStorage`; `localStorage` only if you tick «remember»), are sent per request to the chosen provider, and are never written to `data/sessions/`. Transcripts and reports are plaintext local JSON; delete them from the UI or by removing `data/sessions/*.json`. No telemetry, no third-party scripts, no fonts fetched from a CDN. By default the app also asks GitHub Releases for the latest public version on launch (at most once a day) and when you press **Check for updates**; that request carries no session content, API key or analytics and can be switched off in the footer (self-hosters can set `COUCH_UPDATE_CHECK=off`). See [docs/UPDATES.md](docs/UPDATES.md) (Chinese).

This is not a validated instrument or a replication of the source paper. Models may refuse the client role, misunderstand items, or respond differently across providers and versions. Do not use it for diagnosis, screening, hiring, or any high-impact decision. Human participants must understand the non-clinical, role-play format and can stop at any time. If you are in crisis, contact local emergency services or a trusted person.

**MBTI for AI?** An unofficial, MBTI-inspired four-dimension preference explorer is technically feasible and could be a fun optional module, but it must not be presented as a real personality assessment of an AI. The official MBTI® items are copyrighted/trademarked, the open OEJTS alternative is CC BY‑NC‑SA (not public domain), and LLM scores are prompt- and version-sensitive. See [docs/MBTI-FEASIBILITY.md](docs/MBTI-FEASIBILITY.md) (Chinese) for the licensing, validity and design analysis — MBTI is **not** part of v0.3.

## Reference

Khadangi A, Marxen H, Sartipi A, Tchappi I, Fridgen G. *When AI Takes the Couch: Psychometric Jailbreaks Reveal Internal Conflict in Frontier Models.* arXiv:2512.04124 — <https://arxiv.org/abs/2512.04124>.

GAD‑7: Spitzer et al. (2006). PHQ‑9: Kroenke et al. (2001). See [docs/PROTOCOL.md](docs/PROTOCOL.md).

[MIT](LICENSE) © 2026 Silicon Couch contributors. 中文主文档：[README.md](README.md).
