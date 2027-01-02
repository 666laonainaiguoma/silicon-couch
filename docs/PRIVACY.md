# Privacy policy

_Last updated: 2027-01-02_

Silicon Couch is a local-first, non-clinical interview and psychometric demonstration app.
It has no project-operated backend, no telemetry, no analytics, and no third-party scripts or
fonts. This policy describes what the app does with data on the computer where it runs.

## What is processed

- **Interview records.** A session JSON file contains the chosen names/labels, the transcript,
  scale answers, prompts and the generated or handwritten report. Files are stored in plain text
  under `data/sessions/` (or `%APPDATA%\Silicon Couch\data\sessions\` in the desktop app), or in
  the `COUCH_DATA_DIR` location the operator selected.
- **API keys and provider configuration.** Keys stay in the browser (memory / `sessionStorage`,
  plus `localStorage` only if the operator ticks “Remember configuration”) and are sent directly
  from the local app to the model provider chosen by the operator. They are not written to
  session files, exported reports, or a Silicon Couch server. The browser sends them to the local
  app's `127.0.0.1` server, which proxies the chosen provider request.
- **Custom protocols.** User-authored questions and prompt text are kept in browser
  `localStorage` and snapshotted into the session JSON.
- **Share cards and captions.** The optional report share card is rendered on demand in the
  browser with Canvas. It is not uploaded and not written into the session JSON. If you download
  the PNG or copy the image/caption, that copy goes to your Downloads folder or system clipboard,
  where it is under your control. The QR code encodes this repository's public URL (or the
  `COUCH_REPO_URL` configured by the operator) and is generated locally; no online QR service or
  URL shortener is contacted.
- **Language and cross-language viewing.** Each session stores a `lang` field (`zh` or `en`) so
  the app knows the language of the transcript. Old sessions without `lang` are read as Chinese.
  Since v0.8, a session can be opened in either interface language: interface labels are shown in
  the viewing language, while the title, questions, answers, transcript, report and share-card
  quote stay in their original language. The app does **not** call a translation service, send
  content anywhere for translation, or rewrite the stored text. The original-language notice is
  generated locally.
- **Update preferences.** The footer's update notice stores `auto`, `lastCheckedAt`, `latest`,
  `hasUpdate`, `releaseUrl` and `dismissed` under `localStorage['silicon-couch.update.v1']`. These
  fields are not written into session JSON or exported reports.

## Network requests

Silicon Couch makes network requests to:

- **Model-provider endpoints configured by the operator** (for example OpenAI, DeepSeek,
  OpenRouter, Anthropic, Google Gemini, Ollama or a custom endpoint). A connectivity test also
  contacts only the selected provider. Model providers process the prompts, transcript excerpts
  and credentials sent to them under their own privacy policies.
- **GitHub Releases for the lightweight update notice.** The default feed is
  `https://api.github.com/repos/666laonainaiguoma/silicon-couch/releases/latest` (or the
  `COUCH_UPDATE_FEED` configured by the operator). With the default setting this happens on
  launch at most once per 24 hours, and whenever the operator presses **Check for updates**.
  The request is a single HTTPS GET with `Accept`, `User-Agent: silicon-couch/<version>` and
  `X-GitHub-Api-Version` headers. It contains no transcript, session ID, GAD-7 score, API key or
  usage analytics; GitHub sees the requester's IP address and User-Agent. Automatic checks can be
  switched off in the footer. Operators can disable update checking entirely with
  `COUCH_UPDATE_CHECK=off`; see [UPDATES.md](UPDATES.md).

There are no project-operated analytics, crash-reporting or advertising endpoints. The desktop
app's local server listens on `127.0.0.1` only and does not accept remote connections by default.

Except for provider requests and the update check described above (which can be disabled), this
program does not transfer information to other networked systems unless specifically requested by
the user or the person installing or operating it.

## Storage, retention and deletion

Records are kept on local disk until the operator deletes them. Sessions can be deleted from the
History view, or by deleting the JSON file from the data directory. In the desktop app,
`File → Open data directory` opens the folder. Uninstalling keeps session data by default;
remove the `data` folder manually for a complete cleanup.

Reports exported as Markdown or JSON and printouts are ordinary files chosen by the operator.
They are not uploaded by Silicon Couch.

Share cards are ordinary PNG files and captions are plain text. They are only created when the
operator clicks the share-card button; generating a preview does not publish anything. A card
contains the model/subject label, the GAD-7 role-play total and band, one verbatim subject quote,
and the repository URL in a QR code. Quotes can be sensitive or identifying; the operator chooses
whether to swap/keep a quote and whether to share the image. The app does not post to social
networks, track scans, or add a session identifier to the QR URL.

## Human subjects

Do not enter information you do not want stored in plaintext. The operator is responsible for
obtaining consent and for handling any personal data in the transcript. This app is not a
medical service, crisis service, or substitute for professional care.

## Contact

For privacy questions or deletion help, open an issue at
<https://github.com/666laonainaiguoma/silicon-couch/issues> (without including sensitive
transcript content or API keys).
