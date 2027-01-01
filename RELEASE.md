# Releasing WDHD

**Build and test** runs on pull requests and pushes to main. It builds the native desktop apps, static web UI, tablet display and worker, runs the PostgreSQL and Chrome tests, and builds a Docker image from the packaged server source. CI has read-only repository access. It never creates a release.

## One-time setup

Use a public GitHub repository for the built-in release feed. In **Settings → Environments**, create an environment named `release`. Restrict deployments to the default branch. Add reviewers if you want a second approval before signing. Save the following values in that environment. Repository-level secrets and variables also work.

| Setting | Kind | Value |
| --- | --- | --- |
| UPDATER_PUBLIC_KEY | Variable | Entire contents of the Tauri .pub file, one base64 string |
| TAURI_SIGNING_PRIVATE_KEY | Secret | Entire matching Tauri private key file |
| TAURI_SIGNING_PRIVATE_KEY_PASSWORD | Secret | Password set during generation |
| APPLE_CERTIFICATE | Secret | Base64-encoded .p12 containing a Developer ID Application certificate and its private key |
| APPLE_CERTIFICATE_PASSWORD | Secret | Export password for the .p12 |
| APPLE_TEAM_ID | Secret | Apple Developer team that issued the certificate |
| APPLE_ID | Secret | Apple account email for notarization |
| APPLE_PASSWORD | Secret | Apple app-specific password for notarization |
| WINDOWS_CERTIFICATE | Optional secret | Base64-encoded Authenticode .pfx including the private key |
| WINDOWS_CERTIFICATE_PASSWORD | Optional secret | Export password for the .pfx |

Generate the OTA key pair **once**, on a trusted machine. Keep an encrypted backup of the key and password outside the repository. The private key never belongs in a workflow file or build artifact.

```sh
umask 077
mkdir -p "$HOME/.tauri"
pnpm exec tauri signer generate -w "$HOME/.tauri/wdhd.key"
```

With an authenticated GitHub CLI and the environment already created, upload key files without printing their contents. Change the certificate path to your export. Supply the other settings through GitHub or the CLI's interactive prompts.

```sh
gh variable set UPDATER_PUBLIC_KEY --env release < "$HOME/.tauri/wdhd.key.pub"
gh secret set TAURI_SIGNING_PRIVATE_KEY --env release < "$HOME/.tauri/wdhd.key"
base64 < ~/Downloads/DeveloperID.p12 | tr -d '\n' | gh secret set APPLE_CERTIFICATE --env release
```

Use the same updater key for every architecture and subsequent version. Clients trust the key in the installed app. Losing it can require a manual reinstall. Apple signing and OTA signatures are independent. Both are required for Mac releases. The Windows installer receives an OTA signature in every release. Supplying both Windows settings also enables Authenticode for the desktop executable and NSIS installer.

## Run a release

1. Open **Actions → Release WDHD → Run workflow** on the default branch.
2. Enter a new version like `0.2.0` without the v prefix. Each part must fit in 16 bits. Use a new number for every release, including prereleases. The workflow sets the packaged version without changing the source manifests.
3. Choose **draft** for private review, **prerelease** for public testing, or **stable** to publish as the latest release and enable OTA delivery. Draft is the default. A published prerelease can be promoted by editing it on GitHub and marking it as the latest stable release.
4. Inspect the workflow summary and release assets. Only the publish job can create a release. It waits for all three signed OTA packages and the server checks. If a run stops during publication, inspect any draft and tag before retrying. Existing tags are never overwritten.

The macOS jobs sign Node and the application with hardened runtime, send the bundle to Apple's notary service, staple the ticket, and validate it. The Windows job creates an x64 NSIS installer. Every update file is signed **after** packaging and verified against the public key and exact version. `latest.json` uses version-specific HTTPS download links. Keep these assets and their names intact.

## Installing and updating

- **Mac** — download the arm64 ZIP for Apple Silicon or x64 ZIP for Intel. Extract WDHD and move it into Applications. The .app.tar.gz files are the OTA payloads.
- **Windows** — run the x64 setup executable. Without Authenticode, Windows can warn about an unknown publisher.
- **Desktop OTA** — the tray menu offers **Check for updates…**. Release builds check after 30 seconds and every 12 hours. By default, WDHD asks before downloading and restarting. Check **Install updates automatically** to allow unattended updates and restarts. Development builds have no feed or trusted key. Install a release build once to enroll. Test with two successive versions on both operating systems.
- **Server and worker** — extract WDHD-server.zip and follow [HOSTING.md](HOSTING.md). The Docker build runs in CI. The deployment archive contains build sources, not a registry image. Installed standalone workers download signed updates automatically. Older foreground workers need one installation using the new command under Workers.
- **Integrations** — WDHD-integrations.zip contains the editor extension, shell hooks and Slack manifest. Follow README.md in that archive.

Use SHA256SUMS to check downloads. Desktop OTA verifies the Tauri signature automatically. Build credentials stay on the release runners. A normal update check sends no project details to GitHub.

See the [Tauri updater guide](https://v2.tauri.app/plugin/updater/) and [macOS signing guide](https://v2.tauri.app/distribute/sign/macos/) for key and certificate setup.

## Sign and publish worker updates

Bump `version` in `apps/collector/worker-release.json` for each worker release. Keep the embedded public key unchanged. Workers read `update.json` and the bundle from the public `worker-dist` branch. They verify the Ed25519 signature over the version and SHA-256 digest, check the downloaded bytes, run a version check and keep the previous bundle for startup rollback.

Stable releases publish a newer worker automatically if the release environment has `WDHD_WORKER_SIGNING_KEY` containing the matching PKCS#8 PEM. Drafts and prereleases leave the worker feed alone. Without that secret, sign locally using the private file `out/worker-signing.key`. Keep a secure backup outside the repository before cleaning build output. Never include that file in an artifact.

To publish locally, use a clean checkout with dependencies installed, tests passing and the signing key available. Skip the clone if the branch is already checked out and current.

```sh
git clone --single-branch --branch worker-dist https://github.com/monokaijs/wdhd.git out/worker-package
node scripts/worker.mjs --package
node scripts/sign-worker.mjs
git -C out/worker-package add package.json wdhd-worker.cjs update.json
git -C out/worker-package update-index --chmod=+x wdhd-worker.cjs
git -C out/worker-package diff --cached --stat
git -C out/worker-package commit -m "Update standalone worker"
git -C out/worker-package push origin worker-dist
git -C out/worker-package rev-parse HEAD
```

Replace the commit in `workerPackage` in `apps/web/app/hub.tsx` with the printed SHA. Build the hub and worker, then run the integration suite with `WDHD_TEST_DB`, `BROWSER_TEST=1` and `WDHD_TEST_PACKAGE` set to the new package URL. The package test uses a temporary profile and npm cache. Deploy the updated hub after the tests pass.
