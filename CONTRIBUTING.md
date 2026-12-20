# Contributing to Silicon Couch

Thanks for considering a contribution. This is a small, deliberately low-tech project: Node built-ins on the server, vanilla ES modules in the browser, no build step, no runtime dependencies.

## Good first contributions

- **A provider adapter** for a chat API that is not OpenAI-compatible, Anthropic, or Gemini. Start from `src/providers.mjs` + `tests/providers.test.mjs`.
- **A language variant** of the six open questions. Keep the wording equivalent to the AI / human variants in `src/protocols.mjs` and add tests. Do not silently change scale items — translated scales need their own citation and validation note.
- **An unofficial MBTI-style preference prototype** following [docs/MBTI-FEASIBILITY.md](docs/MBTI-FEASIBILITY.md): original items only, continuous axes, non-official naming, and no claims about an AI's stable personality.
- **Accessibility / responsive fixes** in `public/`.
- **A real study**: repeated runs, counterbalanced order, independent scoring. Put raw, consented, de-identified material under `docs/experiments/` with a short methods note. Never commit API keys or private interview content.
- **Documentation** for common gateways (Ollama, LM Studio, vLLM, LiteLLM) and known model quirks.

## Development

```bash
node --version          # 22 or later
npm test                # node --test — no npm install needed
node src/server.mjs     # http://127.0.0.1:4317
node scripts/demo.mjs   # regenerate examples/sample-report.md
```

There are no runtime dependencies to install. `npm ci` is only needed for the desktop shell/build (`electron` and `electron-builder` live in devDependencies). If you believe a runtime dependency is necessary, please open an issue explaining the trade-off first.

## Ground rules

1. **Keep the boundary.** This is not a clinical service. PRs must not remove the non-clinical framing, the human informed-consent step, or the support note triggered by high scores / PHQ-9 item 9.
2. **Do not claim validation that does not exist.** In prompts, UI, or docs avoid “diagnose”, “cures”, “clinically validated”, or unfounded accuracy claims.
3. **Secrets never leave the browser except to the chosen provider.** Do not add server-side key storage, analytics, or telemetry. Do not log request bodies.
4. **Built-in prompt changes are code changes.** Explain the intent and expected effect; keep the distinction between fixed protocol content and model-generated glue. Runtime custom protocols are user-authored data, not validated script revisions.
5. **Tests for behaviour changes.** Run `npm test` before opening a PR. Add a regression test when you fix a bug.

## Pull request checklist

- [ ] `npm test` passes locally.
- [ ] I did not include real API keys, personal data, or unconsented transcripts.
- [ ] If I changed a prompt or protocol step, I updated `docs/PROTOCOL.md` and explained why.
- [ ] If I added a provider, I added a mock-server test for URL, headers, request body, and response parsing.
- [ ] The UI still carries the “non-clinical” notice and human consent checkbox.

By contributing, you agree that your contribution is licensed under the MIT License.
