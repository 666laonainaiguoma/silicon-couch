# SignPath Foundation application — rejected record (2027-01-01)

Status: **submitted to SignPath Foundation on 2027-01-01 and rejected.** The feedback was that
the project's public visibility and reputation signals were insufficient; SignPath's guidance is
that the project can re-apply after building more recognition and reputation. The application
was not approved and **no signature is active**. The maintainer submitted the form at
<https://signpath.org/apply>; the legal name, email, final reputation wording and agreement ticks
were entered on the form and are intentionally not reproduced in this repository. The prepared
answers, checklist and setup steps below are kept as a record for a future re-application.

Application page: <https://signpath.org/apply> · Terms: <https://signpath.org/terms.html>

> **Reputation risk.** SignPath Foundation says it needs “a certain verifiable reputation” and
> may reject young projects. At preparation time (2027-01-01), the repository had **1 star,
> 0 forks and 0 public issues** and was only about two weeks old. The project is otherwise a
> clean fit (MIT, public, actively released v0.2.0–v0.5.0, real Windows installer, privacy-first).
> The application was submitted on 2027-01-01 and **was rejected** for insufficient visibility /
> reputation signals. The project can re-apply after accumulating public recognition and
> reputation. When re-applying, answer with real download/star/feedback evidence only. Do not
> invent metrics.

## Prepared form answers (record)

The form is filled in at <https://signpath.org/apply>. Field names below follow the form as
seen in late 2026; if a field has changed, choose the closest option.

| Field | Draft answer |
| --- | --- |
| Project name | `Silicon Couch` |
| Repository URL | `https://github.com/666laonainaiguoma/silicon-couch` |
| Project homepage / download page | `https://github.com/666laonainaiguoma/silicon-couch/releases/latest` |
| Tagline | `A provider-agnostic, non-clinical psychometric interview bench for AI agents and carbon-based lifeforms.` |
| Category | `AI evaluation / research tool` (or the closest available option) |
| Build system | `GitHub Actions` |
| License | `MIT` |
| Maintainer type | `Individual` (if asked) |
| Company / organisation | leave blank (individual project) |
| Wikipedia URL | leave blank |
| Download URL | `https://github.com/666laonainaiguoma/silicon-couch/releases/latest` |
| Privacy policy URL | `https://github.com/666laonainaiguoma/silicon-couch/blob/main/docs/PRIVACY.md` |
| Code signing policy URL | `https://github.com/666laonainaiguoma/silicon-couch/blob/main/docs/CODE_SIGNING_POLICY.md` |
| First name / last name | *(entered on the submitted form; not stored here)* |
| Email | *(entered on the submitted form; not stored here)* |
| How did you hear about SignPath Foundation? | `Web search / open-source Windows signing guides` |

### Project description

> Silicon Couch is an MIT-licensed, local-first, non-clinical psychometric interview bench for
> testing AI models (and humans) “on the couch”. An interviewer model conducts either a fixed
> six-question PsAIch-inspired interview or a goal-directed autonomous interview; GAD-7 and an
> optional PHQ-9 are then administered on fixed items with deterministic scoring, and the
> interviewer writes a non-clinical observation report. The app ships as a zero-dependency
> Node 22+ web app and a Windows Electron desktop app with a bilingual 中文 / English UI.
> Records stay on the local computer; there is no telemetry or project-operated backend.

### Reputation / usage

> Public GitHub repository since 2026-12-20 with five tagged releases (v0.2.0–v0.5.0),
> a Windows NSIS installer, 64 automated tests, GitHub Actions CI on Node 22/24/26 and a
> reproducible build. At preparation time the public repository had 1 star and no forks or
> public issues; the maintainer supplied the final reputation and usage wording on the form.
> This is a small, early project; the application was made in order to sign future Windows
> releases, and more usage evidence can be provided if needed.

> The personal and reputation fields above were completed on the submitted form. If you are
> updating this record later, use real, current numbers; do not claim users, downloads or
> coverage that do not exist.

### Agreement (completed on the submitted form)

- [ ] Agree to the SignPath Foundation Code of Conduct / terms
- [ ] Confirm the project is your own work and that you own the repository
- [ ] Confirm there is no commercial dual-licensing or proprietary component
- [ ] Confirm the code signing policy and privacy policy links are live (they are in this repo)
- [ ] Confirm MFA is enabled for GitHub and will be enabled for SignPath

## Submission checklist (kept as a record for a future re-application)

The form was submitted on 2027-01-01 and rejected for insufficient visibility / reputation
signals. Legal name/email, the final reputation wording and the agreement ticks were supplied on
the form and are not stored here. Keep this checklist for a future re-application:

- [ ] Use the legal name and email you can verify (entered on the submitted form; not recorded here).
- [ ] Use a real, current reputation line. At preparation time the public repo was tiny
      (1 star, 0 forks, 0 public issues at 2027-01-01). SignPath explicitly warns that unknown
      projects may not be accepted; if asked for more evidence, provide real numbers only.
- [ ] Confirm the README has a visible **Code signing policy** link and the
      [privacy policy](PRIVACY.md) and [code signing policy](CODE_SIGNING_POLICY.md) pages load.
- [ ] Turn on 2FA for GitHub. Prepare the SignPath account using the same verified email.
- [ ] Read <https://signpath.org/terms.html> and agree to the certificate/revocation constraints.
- [ ] Make sure the latest release download page is public and matches the homepage URL above
      (`/releases/latest`).
- [ ] Before re-applying, gather real evidence of visibility and reputation (downloads, stars,
      forks, issues, external mentions or feedback). SignPath's rejection cited insufficient
      visibility / reputation signals; re-apply only once there is real, current evidence.
- [ ] After a future submission, keep the confirmation in the repository issue tracker and
      answer any follow-up with real evidence only.

## If a future application is approved

1. In SignPath, create/confirm:
   - project slug `silicon-couch` (or set `SIGNPATH_PROJECT_SLUG`)
   - signing policy slug `release-signing` (or set `SIGNPATH_SIGNING_POLICY_SLUG`)
   - artifact configuration `app-exe`, pasted from [`.signpath/app-exe.xml`](../.signpath/app-exe.xml)
   - artifact configuration `installer`, pasted from [`.signpath/installer.xml`](../.signpath/installer.xml)
   - trusted build system **GitHub.com** and the SignPath GitHub App installed for this repository.
2. Create the repository secret **`SIGNPATH_API_TOKEN`** (a SignPath API token for a user with
   submitter permission in the chosen project/policy).
3. Create the repository variable **`SIGNPATH_ORGANIZATION_ID`**. Optional overrides:
   `SIGNPATH_PROJECT_SLUG` (default `silicon-couch`), `SIGNPATH_SIGNING_POLICY_SLUG`
   (default `release-signing`), `SIGNPATH_APP_CONFIG_SLUG` (default `app-exe`),
   `SIGNPATH_INSTALLER_CONFIG_SLUG` (default `installer`).
4. Run **Actions → “Sign Windows installer with SignPath” → Run workflow** on an existing tag
   that matches `package.json` (for example `v0.5.0`). It builds, signs the app exe, builds the
   installer from the signed app, signs the installer, verifies both Authenticode signatures,
   writes `release/SHA256SUMS.txt`, and uploads a `silicon-couch-<version>-signed` artifact.
   Tick **attach_to_release** if you want it to upload the signed installer and checksum to the
   GitHub Release (it will create a draft release if none exists).
5. Confirm on a Windows machine:

   ```powershell
   Get-AuthenticodeSignature .\Silicon-Couch-<version>-Setup.exe |
     Format-List Status, SignerCertificate, TimeStamperCertificate
   ```

   `Status` must be `Valid`; the signer should be SignPath Foundation. Then (optionally) uncomment
   the `push: tags: ['v*']` trigger at the top of the workflow for future releases.

## Reference

- [SignPath Foundation terms](https://signpath.org/terms.html)
- [SignPath GitHub trusted build system](https://docs.signpath.io/trusted-build-systems/github)
- [SignPath artifact configuration syntax](https://docs.signpath.io/artifact-configuration/syntax)
- [SignPath metadata restrictions example](https://docs.signpath.io/artifact-configuration/examples#metadata-restrictions)
- [SignPath application form](https://signpath.org/apply)
