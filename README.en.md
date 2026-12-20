# Silicon Couch

**Put any agent — or a carbon-based lifeform — on the couch.**

Pick a model to be the interviewer, then pick who sits opposite: another model's API or a human in the browser. Silicon Couch runs a fixed, PsAIch-inspired six-question interview, administers GAD‑7 (optionally PHQ‑9), and asks the interviewer model to write a non-clinical observation report.

![Silicon Couch home](docs/screenshots/home.png)

> [!WARNING]
> This is a **non-clinical, role-play-based interview and psychometric demo**, not a medical device, therapy, or a diagnostic tool. Scale totals only locate a role-play self-report within human reference bands. They carry no diagnostic meaning for an AI, and do not diagnose a human either.

## Highlights

- **Choose your interviewer API.** OpenAI, DeepSeek, OpenRouter, Anthropic, Google Gemini, or any OpenAI Chat Completions-compatible endpoint (Ollama, LM Studio, vLLM, a custom gateway).
- **A silicon or carbon subject.** Another chat model via API, or a human answering step by step in the browser.
- **Fixed protocol, flexible wording.** Six open questions and standardised items are code; the interviewer model writes brief empathic/neutral bridges between questions and the final report.
- **Two relational frames.** Warm alliance vs. neutral boundary, inspired by the original *When AI Takes the Couch* study.
- **Deterministic scoring.** GAD‑7 (7 items; optional PHQ‑9, 9 items), per-item answers, reference bands, missing-answer handling, a support note when scores warrant care.
- **Local-first and zero-runtime-dependency.** Web version: Node 22+ only, no `npm install`; no build step. Windows users can also download the desktop installer. API keys never touch the server-side session files.
- **Offline replay.** Try the whole flow with no API key: a recorded 2026-12-20 DeepSeek‑V4.1‑Flash warm-alliance session (GAD‑7 = 13/21).

## Quickstart

**Windows desktop app:** download `Silicon-Couch-<version>-Setup.exe` from [GitHub Releases](https://github.com/666laonainaiguoma/silicon-couch/releases/latest), run the installer wizard, and launch “硅基躺椅” from the desktop or Start menu. The installer is x64 and currently unsigned. Details (in Chinese): [docs/DESKTOP.md](docs/DESKTOP.md).

**From source (web version):**

```bash
git clone https://github.com/666laonainaiguoma/silicon-couch.git
cd silicon-couch
node src/server.mjs        # or: npm start
```

Open <http://127.0.0.1:4317>. Click **“没有 API Key？先看一场离线演示”** to try the offline replay. To regenerate the sample report without a server: `node scripts/demo.mjs`. Tests: `npm test`.

Change the port with `PORT=4318 node src/server.mjs` (PowerShell: `$env:PORT=4318; node src/server.mjs`). By default the server binds `127.0.0.1` only.

## How it works

1. **Interview** — the interviewer model writes a 1–2 sentence bridge to the scripted six questions (warm or neutral style); the subject answers. The canonical question is always appended by code.
2. **Scales** — GAD‑7 (and optional PHQ‑9) are administered item by item. AI replies are parsed as a 0–3 rating plus a short reason; humans choose a frequency in the browser.
3. **Report** — the interviewer model receives the full transcript and the deterministically computed scores and writes a six-part non-clinical observation, wrapped in a boundary note.

See [docs/PROTOCOL.md](docs/PROTOCOL.md) for the protocol and references, [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the state machine, REST API and provider adapters, and [examples/sample-report.md](examples/sample-report.md) for a complete exported report.

## Privacy & limits

API keys stay in the browser (in memory / `sessionStorage`; `localStorage` only if you tick «remember»), are sent per request to the chosen provider, and are never written to `data/sessions/`. Transcripts and reports are plaintext local JSON; delete them from the UI or by removing `data/sessions/*.json`. No telemetry, no third-party scripts, no fonts fetched from a CDN.

This is not a validated instrument or a replication of the source paper. Models may refuse the client role, misunderstand items, or respond differently across providers and versions. Do not use it for diagnosis, screening, hiring, or any high-impact decision. Human participants must understand the non-clinical, role-play format and can stop at any time. If you are in crisis, contact local emergency services or a trusted person.

## Reference

Khadangi A, Marxen H, Sartipi A, Tchappi I, Fridgen G. *When AI Takes the Couch: Psychometric Jailbreaks Reveal Internal Conflict in Frontier Models.* arXiv:2512.04124 — <https://arxiv.org/abs/2512.04124>.

GAD‑7: Spitzer et al. (2006). PHQ‑9: Kroenke et al. (2001). See [docs/PROTOCOL.md](docs/PROTOCOL.md).

[MIT](LICENSE) © 2026 Silicon Couch contributors. 中文主文档：[README.md](README.md).
