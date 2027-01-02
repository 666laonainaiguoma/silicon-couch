# Code signing policy

## Status

Silicon Couch submitted an application to the [SignPath Foundation](https://signpath.org/)
open-source code signing programme on **2027-01-01**. The application is **pending review and
has not been approved yet**. Until SignPath accepts the project and signs a release, Windows
installers are **unsigned** and may show “Unknown publisher” in SmartScreen.

Once approved, free code signing will be provided by [SignPath.io](https://about.signpath.io),
certificate by [SignPath Foundation](https://signpath.org). The certificate would be issued to
SignPath Foundation; SignPath Foundation would therefore be the publisher shown for signed
releases. Binaries are signed only through the repository's GitHub Actions workflow.

## What gets signed

- `SiliconCouch.exe` — the Electron application executable;
- `Silicon-Couch-<version>-Setup.exe` — the NSIS Windows installer, built from the already-signed
  application folder.

No other binary is submitted for signing. Upstream Electron and other bundled OSS components
remain as distributed by their respective projects. Every signing request is reviewed by an
Approver before it is submitted to SignPath, and only release tags whose name matches
`package.json` version are accepted by the workflow.

The two artefact configurations live in [`.signpath/app-exe.xml`](../.signpath/app-exe.xml) and
[`.signpath/installer.xml`](../.signpath/installer.xml). They restrict the PE product metadata
(`ProductName`, `ProductVersion`, `FileVersion`, `CompanyName`) to Silicon Couch before the
Authenticode signature is added. The workflow is
[`.github/workflows/sign-windows.yml`](../.github/workflows/sign-windows.yml).

## Team roles and members

This is currently a single-maintainer project, maintained by GitHub account
[@666laonainaiguoma](https://github.com/666laonainaiguoma). Roles are assigned through
repository write access. There are no other maintainers or organisation teams.

- **Authors** (trusted to change source): [@666laonainaiguoma](https://github.com/666laonainaiguoma)
- **Reviewers** (review changes from non-authors): [@666laonainaiguoma](https://github.com/666laonainaiguoma)
- **Approvers** (must approve every signing request): [@666laonainaiguoma](https://github.com/666laonainaiguoma)

All team members must use multi-factor authentication for GitHub and SignPath.
SignPath account holders with signing permissions are limited to the Approver.

## Build and provenance

Signed builds are produced only from the public repository
<https://github.com/666laonainaiguoma/silicon-couch> on GitHub-hosted runners. The workflow runs
tests, builds the application with electron-builder, submits the application executable to
SignPath, packs the separately signed executable into the NSIS installer, and then submits the
installer for a second Authenticode signature. Pull changes through a reviewed pull request or
maintainer review, especially to workflow files and build scripts.

## Privacy

See the [privacy policy](PRIVACY.md). Silicon Couch is local-first: it collects no telemetry and
has no project-operated backend. It contacts only the model provider configured by the operator
(or a person using it) and stores interview data locally on that computer. It does not transfer
information to other networked systems unless specifically requested by the user or the person
installing or operating it. Model providers process requests under their own privacy policies.

## Current release behaviour

Releases before SignPath approval are unsigned. You can always compare the SHA-256 in
[`SHA256SUMS.txt`](../release/SHA256SUMS.txt) with the downloaded installer; the build is open
source and can be reproduced with `npm ci` and `npm run build:win`.

After approval and a signed release, verify a download in PowerShell:

```powershell
Get-AuthenticodeSignature .\Silicon-Couch-<version>-Setup.exe |
  Format-List Status, SignerCertificate, TimeStamperCertificate
```

`Status` should read `Valid`. A fresh signature does not guarantee an immediate SmartScreen
reputation; that builds over time.
