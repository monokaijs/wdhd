# WDHD work hub

One private workspace combines filtered project activity from multiple computers with manual time. You can use the web dashboard from a phone, tablet or laptop. The read-only Desk display has its own revocable link.

## Deploy

On a server with Docker Compose, point a DNS hostname to the server and open TCP 80 and 443. Unpack the hosting archive into a private directory. Run these commands there, using your own hostname.

```sh
node scripts/configure.mjs work.example.com
docker compose config -q
docker compose up -d --build
docker compose ps
```

The first command creates a private .env with random credentials and never replaces an existing file. It requires Node. Alternatively copy .env.example to .env, set DOMAIN to the hostname without a scheme and fill OWNER_KEY and POSTGRES_PASSWORD with separate 32-byte random hex values. Keep .env private and preserve it during updates. Never commit it or send the owner key to a worker.

Open the HTTPS site and create the first administrator account. Only a username and a nonempty password are required. For a public installation, set FIRST_ADMIN_IP in .env to your public client IP before opening the site. This optional restriction applies only to initial registration. Ensure your reverse proxy overwrites the forwarded client IP. The first successful registration closes setup. Sign in with your username and password from then on. The password can be any nonempty length within the normal HTTP request size. Change your credentials in the account menu at the bottom of the sidebar. This signs out other sessions. Browser sessions survive server restarts with the same PostgreSQL database and expire after 12 hours. The Caddy proxy routes traffic to the server. PostgreSQL uses a named volume and initializes tables at startup. The health endpoint is /health. Back up PostgreSQL, .env and the certificate volume. Rebuild with the same Compose project and volumes for upgrades. Avoid deleting volumes.

## AI reports

Open **AI reports → ChatGPT account → Sign in with ChatGPT**. Select **Copy code & open OpenAI** and enter the code on OpenAI’s sign-in page. Only use a code you requested yourself. Return to the dashboard after approval. The hub uses your ChatGPT plan through Codex for reports you request. If prompted, enable [device code login](https://developers.openai.com/codex/auth/#login-on-headless-devices) in your ChatGPT security settings or workspace permissions.

The server image includes Codex CLI. Its dedicated profile persists in the private `codex-profile` Docker volume. Protect this volume like a password and keep it out of distribution bundles. **Sign out of ChatGPT** disconnects the hub independently of your WDHD login. For a non-Docker server, install Codex CLI, provide a writable private directory in `WDHD_CODEX_HOME` and optionally set `WDHD_CODEX_BIN` to the CLI path. The integration uses the default Codex model in an ephemeral thread for each report. Client questions do not use this account.

For an API connection, choose **AI reports → API key**. Select OpenAI or Anthropic Claude and enter the provider API key. Use **Load models** or enter a text model ID, then **Test & connect**. The test sends a short sample request and may incur a provider charge. Enable **Use AI for client chat** to answer questions on existing and future shared hub projects using the same connection. Desktop-managed chat keeps its own provider.

Choose a project and period, then **Generate report**. The draft is for owner review and copying. Only shareable updates, the project name, timezone and computed time totals for that project and period go to the provider. Private manual entries, local files and the worker catalog stay out. Client chat sends the question and conversation context with the single-project report. It falls back to recorded statistics if AI is unavailable.

The browser encrypts API keys before submission. The hub stores dashboard keys encrypted in PostgreSQL. Preserve `HUB_AI_SECRET` alongside the database backup. New configurations generate this secret automatically. Older deployments without a separate secret derive the storage key from `OWNER_KEY`. Changing the storage secret requires entering the provider key again. Use HTTPS through to the origin. Dashboard settings override `HUB_AI_PROVIDER`, `HUB_AI_MODEL` and the corresponding environment key. **Disconnect** removes the dashboard key and disables hub AI. Environment keys remain on the server.

## Connect each computer

In **Workers → Pair computer**, copy the install command and run it once on the computer using Node.js 22.13.1+ and npm. The command includes a single-use code valid for ten minutes. Keep it private because shell history and npm logs can retain it. The default command includes `--browse`, which lets the owner browse local directory names across drives. For narrower access, choose **Pick a location during install** or **No new folder access** before copying.

Under **Projects → Sources**, open a folder and choose **Add this folder**. If several computers are paired, choose a computer and **Browse folders**. Tracking starts today unless you change the date or exclusions under **Tracking options**. Each source can belong to one project at a time. Removing a source stops new uploads and keeps recorded history.

**Workers** provides rename, pause, resume, rescan and revoke. A remote resume cannot clear a local privacy pause. Revoking disables access immediately. A disconnected computer may continue collecting locally until it checks in again.

### Browse a worker's folders

Use **Workers → Browse folders** to navigate drives, Home and shared folders directly in the dashboard. Choose **Select this folder** to make a source available, or use **Projects → Sources** to add it to a project directly.

The default install command enables direct drive browsing. A computer installed with a specific location or workspace stays limited to that scope. A local `browse off` always takes priority. On headless workers, limit access to one workspace with `--workspace "PATH"` in place of `--browse`.

Worker 0.3.3 supports an owner-managed setting for individual previously paired, unconfigured computers. The hub's `workers.managed_drives` field defaults to false. Enabling it for an authorized computer lets the paired owner view drive folder names and select project folders on that computer. It does not enable tracking by itself. The worker checks the setting on each request and continues to honor explicit local restrictions. Only pair with a hub you trust. No customer or browser request can set the flag.

When the folder list is empty, the dashboard checks for new locations every four seconds while visible. Older workers check for signed updates hourly. **Copy update command** gives you the pinned worker package with the `update` action if you want to update immediately. This preserves the pairing and local settings.

The private owner dashboard receives directory names for the levels you visit. It does not list files or follow symbolic links. It skips hidden, protected and common build directories. Selecting a folder saves its name in the owner catalog. The client report does not include the catalog or directory listings. Keep the computer online and unpaused. The hub relays requests in memory, so the browser and worker need to reach the same hub process.

Drive browsing lets the hub owner see folder names and choose sources across local drives. Use it only with a trusted hub. To disable drive-wide access locally, run `node "$HOME/.wdhd/worker/worker.cjs" browse off`. Explicitly granted locations and selected sources remain available. Use `clear-sources` to clear all discovery and browsing permissions.

### Standalone worker

The install command downloads a pinned GitHub package, copies the worker into `~/.wdhd/worker` and starts it in the background. Close the terminal once startup is confirmed. The default profile uses a macOS LaunchAgent, a Linux systemd user service or a Windows logon task. If login startup is unavailable the installer reports session-only operation. A custom `WDHD_HOME` always uses session-only mode and disables shared editor signals.

For an older foreground worker, stop it with Ctrl+C and run the new **Workers** install command once. It reuses the pairing and keeps existing project mappings. For a manual installation, download the worker under **Other ways to connect** and run `node wdhd-worker.cjs install https://work.example.com` with your hub origin.

The following local commands work with the default profile in bash, zsh and PowerShell. Replace the example paths, URL and author with your own.

```sh
node "$HOME/.wdhd/worker/worker.cjs" workspace "$HOME/Projects"
node "$HOME/.wdhd/worker/worker.cjs" folder "$HOME/Work/Design"
node "$HOME/.wdhd/worker/worker.cjs" repo "https://github.com/example/project" "my-author"
node "$HOME/.wdhd/worker/worker.cjs" pause
node "$HOME/.wdhd/worker/worker.cjs" resume
node "$HOME/.wdhd/worker/worker.cjs" clear-sources
node "$HOME/.wdhd/worker/worker.cjs" uninstall
```

Run only the command you need. A workspace offers up to 1,000 immediate directories, skipping hidden folders, symlinks and common build and dependency folders. Use `folder` for a single folder or nested repository. Local Git history requires Git and an author identity. Use `repo` for GitHub.com or GitLab.com hosted history. Private repository access uses `WDHD_REPO_TOKEN` in the local environment when approving the repository. Clear that variable afterwards. Source labels, browsed directory names and the hostname are visible to the owner. Access tokens and file contents stay on the worker. Only filtered activity is uploaded. Client reports do not include the source catalog.

Installed workers check for signed GitHub updates a minute after startup and hourly afterwards. Automatic restarts retain the pairing and local privacy state. `clear-sources` requests a local pause and clears discovery approvals. Remove obsolete attachments under Projects, approve replacement folders locally and resume. `uninstall` stops the service and removes automatic startup while retaining the local history and credentials. Revoke the computer in Workers to invalidate access. Protect the profile directory and use a fresh profile for a revoked pairing.

### Desktop app

In the updated desktop app create local projects with the tracking dates, repositories and exclusions you want. Open **Worker**, enter the hub origin and pairing code. The hub can select these project names under **Projects → Sources**. Older desktop builds with manual mappings retain their existing grants. Desktop pairing and legacy owner-key sync are separate modes. Use one mode per desktop.

## Manual work

Use **Log work** in the hosted overview, even if no computer is online. Choose the project and enter a description, start and end in your browser's timezone. Use a separate entry for each interval up to 24 hours. Entries may span midnight. Edit or delete them under **Manual work**.

Entries are private by default. Their time contributes to your combined total and Desk display. Their descriptions are visible only to the owner. Checking the sharing box publishes both the time and the exact text to that project's report and customer chat. Review shared descriptions for sensitive details. Unsharing removes an entry from future report responses. Already viewed copies may remain.

Overlapping intervals count once in the combined total. Manual corrections take priority over measured intervals, followed by estimates. Different projects can overlap, so adding project totals by hand can give a higher number. Central manual records are stored independently from worker snapshots.

## Tablet or tabletop display

Choose **Desk display** in the hub and generate a QR link. Scan it with the tablet camera. Names are masked by default. Anyone with that link can see time totals, project distribution and today's timeline. The display excludes notes, estimated time, raw evidence, editing controls and customer chat. Rotate or revoke the display link to remove access. It is independent of project report links.

The display opens on a pure black clock face. Each orange tick marks a ten-minute interval with recorded work. The total uses actual recorded time, counting overlapping sessions once. **Current work** shows the active project and session length while work is being recorded. The desktop clock also shows the latest visible work-update title from this session if it is less than 30 minutes old. To send titles to a tablet, select **Include project names** and then **Include current work titles** when creating the link. Anyone with that link can see those titles. Both options default to off. Hiding names on the clock also hides the title. Tap the face to dim the display, hide names or choose **Details** for the charts. Choose **Clock** to return.

The display refreshes every five seconds while visible. A reported privacy pause blanks the shared display until it clears. Use full screen where available. On iPad, Safari's Add to Home Screen can give the display a dedicated window. Screen wake lock depends on browser and power settings.

For a single computer without a hosted hub, choose **Desk display** in the desktop sidebar. Tap the clock face and use the tablet icon to create a temporary local link. This option uses unencrypted HTTP on the selected private interface. Use it only on trusted Wi-Fi. Stop sharing or exit WDHD to close the listener.

## Build from source

Use Node 22.16+, pnpm 12 and PostgreSQL. Run pnpm install --frozen-lockfile, pnpm build, and pnpm build:worker. Set DATABASE_URL and OWNER_KEY in the process environment. Run pnpm server to listen on 127.0.0.1:8787. For local testing, a worker on the same machine can pair with http://127.0.0.1:8787. Use HTTPS for remote access.
