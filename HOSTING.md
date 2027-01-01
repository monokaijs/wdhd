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

Open the HTTPS site and create the first administrator account. Only a username and a nonempty password are required. For a public installation, set FIRST_ADMIN_IP in .env to your public client IP before opening the site. This optional restriction applies only to initial registration. Ensure your reverse proxy overwrites the forwarded client IP. The first successful registration closes setup. Sign in with your username and password from then on. The password can be any nonempty length within the normal HTTP request size. Change your credentials in the account menu at the bottom of the sidebar. This signs out other sessions. Browser sessions expire after 12 hours or when the service restarts. The Caddy proxy routes traffic to the server. PostgreSQL uses a named volume and initializes tables at startup. The health endpoint is /health. Back up PostgreSQL, .env and the certificate volume. Rebuild with the same Compose project and volumes for upgrades. Avoid deleting volumes.

Optional customer chat for projects created in the hub uses HUB_AI_PROVIDER set to openai or claude, HUB_AI_MODEL set to an available text model ID, and the corresponding OPENAI_API_KEY or ANTHROPIC_API_KEY. Configure before creating the projects. The default answers with recorded statistics. An existing desktop-managed project keeps its configured chat provider.

## Connect each computer

1. In **Workers → Pair computer**, select **Copy install command**. Run it once in Terminal, Command Prompt or PowerShell on the computer you want to connect. It needs Node.js 22.13.1+ with npm. The command includes a single-use code valid for ten minutes. Keep it private because shell history and npm logs can retain the command.
2. Under **Folder access**, choose **Pick a location during install** for a local folder dialog, **Browse local drives from the dashboard** for drive-level browsing, or **Choose later** to start without new permissions. Your computer appears under its hostname. Use **Rename** to change it.
3. Open **Projects → Sources**, select the computer, and choose **Browse folders**. Open folders, use the path or up arrow to go back, and click **Select this folder**. Set the first day and exclusions and choose **Add source** to start tracking. Repeat to attach more folders and computers. Each source can belong to one project at a time. Removing a source stops new uploads and keeps recorded history.
4. **Workers** provides pause, resume, rescan and revoke. A remote resume cannot clear a local privacy pause. Revoking disables access immediately. A disconnected computer may continue collecting locally until it checks in again.

### Browse a worker's folders

**Workers → Browse folders** also lets you select a folder before creating a project. To grant another location, open **Locations** and choose **Open folder picker** on worker 0.3.1 or later. The window appears on the worker computer. You can still navigate existing folders or use **Cancel picker** while it is open. If no window appears, use **Browse drives without a popup** and copy the command for your terminal. Run it on the worker, then choose **Refresh drives**. This enables drive-wide folder browsing. That computer must have an interactive desktop session. On Linux the picker uses Zenity or KDialog. On a headless computer, run `node "$HOME/.wdhd/worker/worker.cjs" browse "/path/to/workspace"` there instead.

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
