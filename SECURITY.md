# Security

## Reporting a vulnerability

Please open a private GitHub security advisory on the repository (Security → Report a vulnerability), or contact the maintainer privately if advisories are not enabled yet. Give a reproduction and the affected version/commit. Do not include real API keys, personal data, or full interview transcripts in the report.

This is a small hobby/research project; there is no bug bounty or guaranteed response SLA. Good-faith reports will be acknowledged.

## Threat model

Silicon Couch is designed to run as a **single-user local tool** on `127.0.0.1`.

- There is no login, authorisation, or rate limiting. Do not expose it directly to the public internet. If you deploy it behind a shared server, add authentication, HTTPS, per-user storage, body/time limits, and network controls yourself.
- **Host allowlist and cross-origin write protection.** Requests must use an allowed `Host` header — by default `127.0.0.1`, `localhost`, `::1` (plus the specific non-wildcard `HOST` if you set one; extra names via `COUCH_ALLOWED_HOSTS`). Mutating requests (anything other than GET/HEAD/OPTIONS) that carry an `Origin` must match the request host, and `Sec-Fetch-Site` must be `same-origin` or `none`. This blocks the classic DNS-rebinding read and cross-site form POST paths. A missing `Origin` (e.g. curl or a CLI client) is allowed, because those callers already have local access.
- The server makes outbound requests to the provider `Base URL` supplied by the caller (and to whatever endpoint `/api/test-provider` is given). That is intended local behaviour (Ollama on localhost, a private gateway, a cloud API), but it is also an SSRF primitive if an untrusted user can call the API. The Host/Origin checks stop a malicious web page from using the local server this way; they do not restrict direct local/API callers. Keep the default loopback binding.
- API keys are held in browser memory / `sessionStorage` (or `localStorage` if the user explicitly chooses «记住配置»). They are sent from the browser to the local server and forwarded to the chosen provider. They are not written to `data/sessions/` and are scrubbed from returned errors. The JSON session files are plaintext and will contain everything the subject said.
- The page sets a restrictive Content-Security-Policy: no inline scripts, no third-party assets. Model output is escaped before the limited Markdown renderer runs.
- Custom protocol text (questions and system prompts) is user-authored data, never executed as code. It is trimmed, length-limited, template placeholders are replaced literally, and all protocol/report text is HTML-escaped before the limited Markdown renderer runs. It is stored in browser `localStorage` and snapshotted into the session's JSON.
- Expert mode uses the same local server and Host/Origin checks. The human examiner's report is also escaped before Markdown rendering and is marked `author: "human"`; no examiner model is called in that mode.
- Session IDs are restricted to `[a-z0-9_-]{4,80}` and used as file names after validation. Static file serving resolves paths inside `public/` only.
- The optional Windows desktop app (Electron, see `docs/DESKTOP.md`) opens a sandboxed renderer with `nodeIntegration: false`, `contextIsolation: true`, no preload, and its local server bound to an ephemeral loopback port. External links open in the system browser. Its installer is currently unsigned — compare the SHA-256 on the release page before running. No auto-update channel exists.
- Desktop data lives under `%APPDATA%\Silicon Couch\data\sessions\`; uninstalling does not delete it by default. Remove it manually if you want a full cleanup.

## Not a medical-device security boundary

The privacy of a human subject is the operator's responsibility. Use the consent checkbox, do not enter identifying information you do not want stored, and delete local records when finished. In a crisis, contact local emergency services or a crisis line — this tool is not a safety service.

## Before reporting

Try to reproduce on the latest `main` with a minimal example. Redact keys and transcripts. Mention whether the issue needs a malicious local website to reach the loopback server, a malicious provider response, or access to the local machine.
