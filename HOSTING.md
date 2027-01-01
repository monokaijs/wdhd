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

1. In the hub create a project or reuse an existing one. Use the same project for the same work on all computers. Select **Workers → Pair computer**. Name the computer and check only its allowed projects.
2. The code works once and expires after ten minutes. Use it with either the desktop app or the standalone worker below.
3. The worker checks in every ten seconds when available. Use the overview filter to inspect one computer or the combined totals. Machines behind NAT initiate outbound connections. No inbound worker port or remote shell is needed.
4. From Workers, choose **Pause**, **Resume**, **Rescan** or **Revoke**. Rescan requests another scan from each assigned start date. Control changes take effect on check-in. An offline worker may continue collecting locally. Revoking removes server access immediately and keeps historical entries. A remote resume cannot clear a local privacy pause. Re-pair to change the project grant.

### Desktop app

Create local projects with the folders, repositories, tracking dates, exclusions and AI provider you want. Go to **Worker**, enter the HTTPS server origin and code, then map each hub project to the correct local project. Save the mapping. This sends only filtered reports. Local folder paths, credential values and raw evidence stay outside the hub reports.

Worker pairing and the older owner-key sync under AI & server are separate modes. Use one mode per desktop. Manage client links in the hub for paired workers. The legacy owner-key connection is for a trusted administrator desktop and supports the Codex chat relay.

### Standalone worker

Use **Workers → Pair computer → Generate code**. On the computer you want to connect, use **Copy command** and run it in Terminal or PowerShell with Node.js 22.16+ and npm installed. The command uses npx to fetch a specific worker build from GitHub. Git is optional for local Git history.

1. Enter the one-time code when prompted. Keep it out of commands and shell history.
2. Enter each project's local folder and the earliest date to include. Press Enter at the folder prompt to skip a project or at the date prompt to start today. The worker starts after you select at least one folder.
3. Use the same command to restart with the saved profile. If you skipped all projects or interrupted setup, rerun it to finish choosing folders.

To change the settings, stop the worker and edit `~/.wdhd/worker/projects.json`. Each `root` is an absolute path and `start` is a date such as `2026-10-01`. Leave unused roots empty. On Windows forward slashes work in JSON. Optionally set `identities` to comma-separated author emails or names and `exclude` to comma-separated substrings to skip. Keep the supplied IDs.

If GitHub is unavailable, use **Workers → Other ways to connect → Download worker** and run `node wdhd-worker.cjs setup https://work.example.com` with your own hub origin. To review exclusions before collection, use `node wdhd-worker.cjs pair https://work.example.com`, edit the generated settings, then run `node wdhd-worker.cjs start`.

Keep the process running while working. In an interactive terminal type pause or resume and press Enter. Ctrl+C exits. The default profile also accepts local editor, shell and Codex signals through the optional helpers. Use one collector per OS user. The standalone worker monitors file changes, local history and installed helper signals. It does not sample system idle time, run model inference or fetch hosted Git APIs. Use the desktop worker for those features.

Protect the worker directory. Its local encryption key and database are stored together under the current OS account. The local key requires the same file protections as the data. Use a fresh WDHD_HOME directory to pair a replacement instance after revocation. Custom profile directories disable the shared editor and shell endpoint. Keep old profiles until any unsynced work is accounted for.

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
