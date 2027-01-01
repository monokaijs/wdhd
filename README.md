# WDHD

A single-owner work tracker for macOS and Windows with a separately hosted project feed, timechart and conversational assistant. Nothing is tracked before a project is added. The browser preview uses disposable example data.

## Work hub, remote workers and iPad

See [the hosting and pairing guide](HOSTING.md) for deployment, standalone workers, desktop pairing, manual time and the read-only Desk display. The server root is the owner dashboard. Pair each computer once under **Workers**, then attach its approved folders and repositories under **Projects → Sources**. The standalone worker runs in the background and installs signed updates automatically. Under **Manual work**, log meetings and other work without a computer. Manual descriptions and time stay out of customer reports by default.

Open **Desk display** from the desktop sidebar, or use the hub's tablet button for a cross-device display. Tap the black clock face for dimming, name masking and detailed charts. The sample version is available at http://127.0.0.1:4173/#desk while the preview is running.

## Try it

Use Node 22.16 or newer, pnpm 12 and Git. From the repository root run

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open **http://127.0.0.1:4173**. This is a local sample workspace. Changes disappear on restart. Do not enter real credentials in the preview.

### Run the tracker

See [Releasing WDHD](RELEASE.md) for GitHub Actions, signed desktop downloads, notarization and automatic updates. The tray menu in release builds provides manual checks and optional automatic installation.

Install Rust stable and the native Tauri build prerequisites. On macOS install Xcode Command Line Tools. On Windows install MSVC C++ Build Tools, the Windows SDK and WebView2. Use a native Node distribution for the OS and architecture you are building for. The packaging script copies that Node binary into the app.

- Run `pnpm desktop` to start the desktop app or `pnpm package` for a release build.
- The Mac app is in `src-tauri/target/release/bundle/macos`. The Windows NSIS installer is built on Windows under `src-tauri/target/release/bundle/nsis`.
- Closing the window leaves the collector running. Use **Quit WDHD** in the tray to stop it. Start only one instance per user.
- Choose **New project**, add a local folder, a GitHub.com or GitLab.com URL, or both, then select the start date. Folder and repository should belong to the same project. Project names appear in reports.
- For private repositories provide a token limited to reading the target repository, issues and reviews. For remote imports enter your own usernames and Git author emails as a comma-separated list. Local Git uses the configured email if identities are blank. Use a normal clone with a local .git directory. Install Git on the desktop PATH for local history.
- Project sources, identities and start dates are fixed after setup. Under **Projects** check recent evidence, adjust exclusions or manually rescan. For legacy owner-key sync, create the project on the second machine using the first machine's project ID. Use the same identity, date, model and exclusions. The first device to sync controls the channel, digest and server chat configuration. Each desktop shows its local data. Reports merge device intervals.
- Use **Timeline** to add, edit, reassign, split or remove time. Choose **All history** for older imports. Use **Activity feed** to correct, hide or restore an update.
- **Privacy** and the tray pause button stop capture, analysis and publication on that device. Pause separately on each device. The client site continues serving previously synced reports.

## Live signals

A folder watcher starts automatically for selected roots. It captures saved file changes. Install optional helpers for more complete focus and terminal coverage. They send only paths, event types and session identifiers to a local, authenticated loopback endpoint. Unmatched paths are discarded. The integration token in `~/.wdhd/signal.json` cannot access the owner API.

- **VS Code / Cursor**. Copy the directory `integrations/editor` into `~/.vscode/extensions/wdhd.wdhd-tracker-0.1.0` or `~/.cursor/extensions/wdhd.wdhd-tracker-0.1.0` and restart the editor. The extension reports only a focused local document.
- **zsh**. Source the absolute path of `integrations/shell/wdhd.zsh` from your shell profile. **PowerShell**. Dot-source `integrations/shell/wdhd.ps1` from your profile. These helpers need Node on PATH. The PowerShell helper signals at each prompt.
- **Codex**. Merge the entries in `integrations/shell/hooks.example.json` into the hooks configuration for your development profile, replacing both placeholder paths with the absolute path to signal.cjs. Use forward slashes on Windows. Inspect and enable those hooks in Codex. The helper discards prompt content. A prompt starts activity and Stop ends it, with a two-hour expiry if Stop never arrives.

Activity is sampled every 15 seconds. After five idle minutes only active Codex signals count. Overlaps are merged. Project totals can overlap across projects, while the overall total counts the union. Background changes, missing hooks and simultaneous tasks can affect accuracy.

History scans group attributed repository events up to 45 minutes apart, capped at three hours. A single commit uses a provisional 20 minutes. A group includes a 15-minute lead-in. A lone issue or file modification has no default duration. Non-Git folder history uses last modification times, which can reflect copies or automated work. The model can refine estimates. Estimates are approximate, labeled separately and never take precedence over measured time. Repeated scans skip the recorded private intervals locally. The periodic scan uses a lookback. A manual scan covers the whole selected period.

## Configure AI

In **AI & server** choose one provider, load models, choose a compatible text model and save. Edit the four prompts to control analysis, estimates, client writing and answers. Off is the default. Time tracking and basic repository milestones work without a provider.

- **Codex CLI** uses an installed codex executable on PATH with App Server support. Click **Sign in with ChatGPT** and complete the browser flow. WDHD uses its own Codex profile inside the app data directory. Model selection and sign-in are separate. For chat, a connected, unpaused desktop must be available. With no worker the site returns recorded statistics.
- **OpenAI / Claude** need a desktop API key for analysis. For always-on customer answers configure the same provider's server environment key. The desktop does not upload its provider credentials.
- AI requests can incur charges and transmit source excerpts, diffs, filenames and task information to the chosen provider, including when using Codex. Large historical imports may make many requests. The private analyst can request additional permitted files via a bounded read interface. Customer chat only receives filtered report data, the question and limited prior questions for the same conversation.
- The filter blocks common secret patterns, unrelated project names and configured terms. Automated filtering cannot catch all sensitive information. Keep unrelated code in separate roots, exclude private terms before connecting a server and inspect updates before enabling access. Exclusions are comma or newline separated case-insensitive substrings. Pause intervals cannot remove content carried into later file versions or later commits.

## Legacy owner-key desktop reporting

Point a domain at your server and allow inbound TCP 80 and 443. With Docker Compose installed, copy `.env.example` to `.env` and restrict its permissions. Set DOMAIN to the bare hostname. Generate independent hex strings with `openssl rand -hex 32` for POSTGRES_PASSWORD and OWNER_KEY. Keep these private. Add optional API and Slack keys there.

```sh
docker compose config -q
docker compose up -d --build
docker compose ps
```

Caddy terminates TLS and proxies to Fastify. Postgres and certificate data use named volumes. Back up the database and environment securely. Only the proxy should be internet-facing. The health route is `/health`. For local server development, build the web app, set DATABASE_URL and OWNER_KEY in the environment, then run `pnpm server` on port 8787. Do not use a development database for production.

On first visit, choose a username and password for the administrator. For a public installation, restrict initial registration with FIRST_ADMIN_IP in .env. After that, the web hub uses username and password. See [hosting](HOSTING.md) for computer pairing.

For the legacy desktop integration, follow these steps.

1. In the desktop app enter the HTTPS origin without a trailing slash and the owner key. A loopback HTTP URL also works for development.
2. Filtered snapshots of all projects sync to the configured server. No client access is enabled by default. Check the connection indicator and diagnostics. Corrections require a successful sync.
3. In **Clients → Web access**, generate a passcode-protected link or explicitly choose public access. Copy the full URL including the fragment. Send passcodes separately. Rotate or revoke links from the same dialog. Anyone who has valid access can use the chatbot. Limit provider spend separately.
4. Web access and Slack are independent. Disable the Slack channel as well as revoking the link to stop both. Revocation does not erase copies already seen or Slack posts.
5. For Slack, create an app from `integrations/slack-manifest.yaml`, install it to the workspace and generate an app token with connections:write. Set SLACK_APP_TOKEN and SLACK_BOT_TOKEN and recreate the service. Invite the bot to a project channel. Set the workspace and channel IDs as `T…:C…` in project settings. Mention the bot in every question, including thread follow-ups. Try “chart”, “link”, or “What changed this week?”. Digests run after 17:00 project time, daily or on Fridays. One configured Slack installation per server.

## Data and validation

The Rust host uses the OS credential store for the encryption key. The desktop collector stores an encrypted SQLite snapshot and credentials in the app data directory. The dedicated Codex profile manages its own authentication. Losing the OS encryption key prevents recovery of the local database. The server stores projected reports, the customer prompt, sharing configuration and short-lived chat jobs. Owner credentials can manage every project.

Run `pnpm check` and `pnpm test`. Build the connector with `pnpm build:worker` and the tablet assets with `node scripts/display.mjs` to exercise both in tests. For the optional integration suite first run `pnpm build`, set WDHD_TEST_DB to a disposable PostgreSQL database and optionally BROWSER_TEST=1 with Chrome installed. Tests create tables and sample reports there. They use a simulated Codex worker and do not need real model, Slack or Git provider credentials.
