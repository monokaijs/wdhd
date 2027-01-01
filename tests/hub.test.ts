import test from 'node:test'
import assert from 'node:assert/strict'
import { Pool } from 'pg'
import { randomUUID, randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import {
  mkdtempSync,
  rmSync,
  mkdirSync,
  writeFileSync,
  existsSync,
  readFileSync,
  realpathSync,
  utimesSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright'
import { hour, total, minute } from '../packages/core/index'
import { Storage } from '../apps/collector/storage'
import { Agent } from '../apps/collector/agent'
import { pair } from '../apps/collector/connector'

const database = process.env.WDHD_TEST_DB
test(
  'owner hub, standalone worker, client isolation and remote controls',
  { skip: !database, timeout: 90000 },
  async (t) => {
    const key = randomBytes(32).toString('hex'),
      url = 'http://127.0.0.1:18791'
    const pool = new Pool({ connectionString: database })
    const schema = 'test_' + randomBytes(8).toString('hex')
    await pool.query('create schema ' + schema)
    t.after(async () => {
      await pool.query('drop schema ' + schema + ' cascade')
      await pool.end()
    })
    const server = spawn(process.execPath, ['--import', 'tsx', 'apps/server/main.ts'], {
      env: {
        ...process.env,
        PORT: '18791',
        FIRST_ADMIN_IP: '127.0.0.1',
        HOST: '127.0.0.1',
        OWNER_KEY: key,
        DATABASE_URL: database,
        PGOPTIONS: '-c search_path=' + schema,
        SLACK_BOT_TOKEN: '',
        SLACK_APP_TOKEN: '',
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    t.after(() => server.kill())
    await Promise.race([
      once(server.stdout, 'data'),
      once(server, 'exit').then(() => {
        throw Error('Server exit')
      }),
    ])
    async function send(route: string, body?: any, token = key, status = 200) {
      const r = await fetch(url + '/v1/' + route, {
        method: body ? 'POST' : 'GET',
        headers: {
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
          'content-type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
      })
      assert.equal(r.status, status, route + ' failed (' + r.status + ')')
      return r.status === 200 ? ((await r.json()) as any) : null
    }
    const username = 'Admin'
    const single = { username, password: 'x' }
    const credentials = { username, password: '  ' + '🚀'.repeat(4096) + 'z ' }
    assert.equal((await send('auth/status')).setup, true)
    await send('auth/setup', { username, password: '' }, '', 400)
    await send('owner/hub', undefined, key, 401)
    await send('login', {}, key, 401)
    const firstLogin = await send('auth/setup', single, '')
    assert.equal((await send('auth/status')).setup, false)
    await send('auth/setup', credentials, '', 409)
    await send('auth/setup', credentials, key, 409)
    await send('owner/account', { ...credentials, currentPassword: 'no' }, firstLogin.token, 403)
    const secondLogin = await send('login', single, '')
    await send('owner/account', { ...credentials, currentPassword: 'x' }, secondLogin.token)
    await send('owner/hub', undefined, firstLogin.token, 401)
    await send('owner/hub', undefined, secondLogin.token, 401)
    await send('login', { username, password: credentials.password.trimEnd() }, '', 401)
    const session = (await send('login', credentials, '')).token
    const p = {
      id: randomUUID(),
      name: 'Aurora ' + randomUUID().slice(0, 5),
      zone: 'UTC',
      color: '#79dcbf',
    }
    await send('owner/project', p, session)
    const hub = () => send('owner/hub', undefined, session)
    const invite = async (name: string) =>
      (await send('owner/invite', { name, projects: [p.id] }, session)).code
    const code = await invite('Desktop')
    const first = await pair(url, code),
      second = await pair(url, await invite('Notebook'))
    await send('pair', { code }, '', 401)
    await send('owner/hub', undefined, first.token, 401)
    const now = Date.now(),
      start = now - 4 * hour
    const sync = (token: string, start: number, id = p.id, status = 200) =>
      send(
        'worker/sync',
        {
          report: {
            ...p,
            id,
            updates: [],
            sessions: [
              {
                id: randomUUID(),
                start,
                end: start + 2 * hour,
                source: 'Files',
                confidence: 'high',
                kind: 'measured',
              },
            ],
          },
          rev: 1,
        },
        token,
        status,
      )
    await sync(first.token, start, randomUUID(), 403)
    await sync(first.token, start)
    await sync(second.token, start + hour)
    const get = async () => (await hub()).projects.find((v: any) => v.id === p.id)
    assert.equal(total((await get()).sessions), 3 * hour)
    const entry = {
      project: p.id,
      id: randomUUID(),
      description: 'Confidential client workshop',
      start: now - hour,
      end: now,
      shared: false,
    }
    await send('owner/manual', entry, session)
    const share = await send('owner/share', { id: p.id, mode: 'public', passcode: '' }, session)
    const client = () => send('report', share, '')
    assert.equal(total((await get()).sessions), 4 * hour)
    assert.equal(total((await client()).sessions), 3 * hour)
    assert.ok(!JSON.stringify(await client()).includes(entry.description))
    const desk = await send('owner/display', { names: false, enabled: true, zone: 'UTC' }, session)
    const monitor = await send('display', undefined, desk.token)
    assert.ok(!JSON.stringify(monitor).includes(entry.description))
    assert.ok(!JSON.stringify(monitor).includes(p.name))
    await send('owner/hub', undefined, desk.token, 401)
    await send('owner/manual', { ...entry, shared: true }, session)
    assert.equal(total((await client()).sessions), 4 * hour)
    assert.ok(JSON.stringify(await client()).includes(entry.description))
    await send('owner/remove-entry', { id: entry.id }, session)
    assert.equal(total((await get()).sessions), 3 * hour)
    const ctrl = (action: string) => send('owner/control', { id: first.device, action }, session)
    const db = new Storage(':memory:', randomBytes(32))
    db.put('connection', first)
    const a = new Agent(db, '')
    await ctrl('pause')
    await a.connector.poll()
    assert.equal(a.paused, true)
    await sync(first.token, start, p.id, 403)
    await a.setPause(true, false)
    await ctrl('resume')
    await a.connector.poll()
    assert.equal(a.paused, true)
    a.setPause(false, false)
    assert.equal(a.paused, false)
    await ctrl('revoke')
    await a.connector.poll()
    assert.equal(a.connector.status?.revoked, true)
    await sync(first.token, start, p.id, 403)
    db.db.close()
    await send('owner/display', { names: false, enabled: false, zone: 'UTC' }, session)
    await send('display', undefined, desk.token, 401)
    if (existsSync('out/wdhd-worker.cjs')) {
      const workerDownload = await fetch(url + '/v1/owner/download', {
        headers: { Authorization: 'Bearer ' + session },
      })
      assert.deepEqual(Buffer.from(await workerDownload.arrayBuffer()), readFileSync('out/wdhd-worker.cjs'))
      const folder = mkdtempSync(join(realpathSync(tmpdir()), 'wdhd-standalone'))
      t.after(() => rmSync(folder, { recursive: true, force: true }))
      const env = { ...process.env, WDHD_HOME: folder }
      const cmd = spawn(process.execPath, ['out/wdhd-worker.cjs', 'pair', url], {
        env,
        stdio: ['pipe', 'pipe', 'inherit'],
      })
      const exit = once(cmd, 'exit')
      cmd.stdin.end((await invite('Lab worker')) + '\n')
      assert.equal((await exit)[0], 0)
      const path = join(folder, 'projects.json')
      const config = JSON.parse(readFileSync(path, 'utf8'))
      const root = join(folder, 'source')
      mkdirSync(root)
      const file = join(root, 'notes.txt')
      writeFileSync(file, 'local private information')
      const last = new Date(Date.now() - minute)
      utimesSync(file, last, last)
      config[0].root = root
      config[0].start = '2023-01-01'
      writeFileSync(path, JSON.stringify(config))
      const worker = spawn(process.execPath, ['out/wdhd-worker.cjs', 'start'], {
        env,
        stdio: ['ignore', 'pipe', 'inherit'],
      })
      t.after(() => worker.kill())
      for (let i = 0; i < 55; i++) {
        if ((await get()).updates.length) break
        await wait(300)
      }
      assert.ok((await get()).updates.length)
      assert.ok(!JSON.stringify(await get()).includes('local private information'))

      const profile = join(folder, 'cli')
      const projectDir = join(folder, 'My Project')
      mkdirSync(projectDir)
      function setup(origin = url, home = profile) {
        if (process.env.WDHD_TEST_PACKAGE)
          assert.match(
            process.env.WDHD_TEST_PACKAGE,
            /^https:\/\/codeload\.github\.com\/monokaijs\/wdhd\/tar\.gz\/[a-f0-9]{40}$/,
          )
        const command = process.env.WDHD_TEST_PACKAGE
          ? ['npx', '--yes', process.env.WDHD_TEST_PACKAGE]
          : [process.execPath, join(process.cwd(), 'out/wdhd-worker.cjs')]
        const child = spawn(command[0], [...command.slice(1), 'setup', origin], {
          cwd: folder,
          detached: true,
          env: { ...env, WDHD_HOME: home, npm_config_cache: join(folder, 'cache') },
          stdio: ['pipe', 'pipe', 'pipe'],
        })
        let output = ''
        child.stdout.on('data', (chunk) => (output += chunk))
        child.stderr.on('data', (chunk) => (output += chunk))
        const stop = () => {
          if (child.exitCode !== null || child.signalCode) return
          if (process.platform === 'win32') child.kill()
          else process.kill(-child.pid!, 'SIGTERM')
        }
        t.after(stop)
        const exit = once(child, 'exit')
        return { child, output: () => output, exit, stop }
      }
      const cliCode = await invite('Quick setup')
      for (const input of [
        cliCode + '\n' + profile + '\n"' + projectDir + '"\n2099-12-31\n2024-01-01\n',
        '',
      ]) {
        const run = setup()
        run.child.stdin.end(input)
        for (
          let i = 0;
          i < 100 && run.child.exitCode === null && !run.output().includes('Worker connected');
          i++
        )
          await wait(100)
        assert.match(run.output(), /Worker connected/)
        assert.ok(!run.output().includes(cliCode))
        if (input) {
          assert.match(run.output(), /separate from the worker profile/)
          assert.match(run.output(), /earlier date/)
        } else assert.doesNotMatch(run.output(), /One-time pairing code|project folder:/)
        run.stop()
        await run.exit
      }
      const skipped = setup(url, join(folder, 'skipped'))
      skipped.child.stdin.end((await invite('Skip folders')) + '\n\n')
      assert.equal((await skipped.exit)[0], 1)
      assert.match(skipped.output(), /No folders selected/)
      const wrong = setup('https://other.example')
      wrong.child.stdin.end()
      assert.equal((await wrong.exit)[0], 1)
      assert.match(wrong.output(), /already has a worker/)
      const [mapping] = JSON.parse(readFileSync(join(profile, 'projects.json'), 'utf8'))
      assert.equal(mapping.root, projectDir)
      assert.equal(mapping.start, '2024-01-01')
      assert.ok((await hub()).machines.some((v: any) => v.name === 'Quick setup' && v.seen > 0))
    }
    const liveAt = Date.now()
    const title = 'Review checkout flow'
    await send(
      'worker/sync',
      {
        report: {
          ...p,
          updates: [{ id: randomUUID(), title, text: 'private work notes', type: 'Work', at: liveAt }],
          sessions: [
            {
              id: randomUUID(),
              start: liveAt - 345 * minute,
              end: liveAt,
              source: 'Files',
              confidence: 'high',
              kind: 'measured',
            },
          ],
        },
        rev: 2,
      },
      second.token,
    )
    for (const [names, titles] of [
      [true, false],
      [false, true],
      [true, true],
    ]) {
      const link = await send('owner/display', { names, titles, enabled: true, zone: 'UTC' }, session)
      const feed = await send('display', undefined, link.token)
      assert.equal(feed.latest.title, names && titles ? title : undefined)
      assert.doesNotMatch(JSON.stringify(feed), /private work notes/)
    }
    const setupCode = (await send('owner/invite', {}, session)).code
    const managed = await pair(url, setupCode)
    assert.deepEqual(managed.projects, [])
    const poll = (version = 'desktop') =>
      send(
        'worker/poll',
        {
          ack: false,
          local: false,
          scanned: 0,
          issue: false,
          version,
          catalog: [{ kind: 'Folder', key: 'b'.repeat(64), label: 'Design files' }],
        },
        managed.token,
      )
    // Legacy workers hold the request open for the entire native dialog.
    await poll('0.3.0')
    const picking = send('owner/browse', { device: managed.device, request: { action: 'pick' } }, session)
    const job = await send('worker/folders', {}, managed.token)
    assert.equal(job.request.action, 'pick')
    await wait(10000)
    const reply = {
      kind: 'list',
      items: [{ key: 'c'.repeat(64), label: 'Chosen', selectable: true }],
      more: false,
    }
    const stop = new AbortController()
    const polling = fetch(url + '/v1/worker/folders', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + managed.token, 'content-type': 'application/json' },
      body: JSON.stringify({ answer: { id: job.id, reply } }),
      signal: stop.signal,
    }).catch((error) => {
      if (!stop.signal.aborted) throw error
    })
    try {
      assert.deepEqual(await picking, reply)
    } finally {
      stop.abort()
      await polling
    }
    await poll()
    await send('owner/rename', { id: managed.device, name: 'Studio Mac' }, session)
    const assign = { device: managed.device, project: p.id, source: 'b'.repeat(64), start: '2023-01-01' }
    await send('owner/source', { ...assign, source: 'c'.repeat(64) }, session, 400)
    await send('owner/source', assign, managed.token, 401)
    const binding = await send('owner/source', assign, session)
    await send('owner/source', assign, session, 400)
    assert.equal((await poll()).bindings[0].id, binding.id)
    const report = { ...p, updates: [], sessions: [] }
    const body = { stream: binding.id, report, rev: 1 }
    await send('worker/sync', body, second.token, 403)
    await send('worker/sync', { ...body, report: { ...report, id: randomUUID() } }, managed.token, 403)
    await send('worker/sync', body, managed.token)
    await send('owner/remove-source', binding, session)
    await send('worker/sync', body, managed.token, 403)
    assert.equal((await poll()).bindings.length, 0)
    assert.ok(!JSON.stringify(await client()).includes('Design files'))
    if (process.env.BROWSER_TEST) {
      const b = await chromium.launch({ channel: 'chrome' })
      t.after(() => b.close())
      const page = await b.newPage({ viewport: { width: 1180, height: 820 } })
      page.setDefaultTimeout(6000)
      page.on('pageerror', (e) => console.log(e.message))
      await page.goto(url)
      await page.getByLabel('Username').fill(username)
      await page.getByLabel('Password', { exact: true }).fill(credentials.password)
      await page.getByRole('button', { name: 'Sign in', exact: true }).click()
      await page.getByText('Combined activity').waitFor()
      await page.getByLabel('Source computer').selectOption(first.device)
      await page.getByLabel('Source computer').selectOption('')
      await wait(600)
      const axisLabels = page.locator('.wh-panels svg text').filter({ hasText: /h$/ })
      await axisLabels.first().waitFor()
      const labels = await axisLabels.allTextContents()
      assert.ok(labels.length >= 5 && labels.length <= 7)
      for (const label of labels) assert.match(label, /^\d{1,2}h$/)
      if (process.env.HUB_SCREENSHOT) await page.screenshot({ path: process.env.HUB_SCREENSHOT })
      await page.getByTitle('Toggle sidebar').click()
      await page.getByTitle('Toggle sidebar').click()
      await page.keyboard.press('Control+k')
      await page.getByPlaceholder('Find page…').fill('workers')
      await page.keyboard.press('Enter')
      await page.setViewportSize({ width: 390, height: 844 })
      await page.getByTitle('Toggle sidebar').click()
      await page.getByRole('navigation').getByText('Projects').click()
      await page.getByLabel('Filter Projects').fill(p.name)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      await page.setViewportSize({ width: 1180, height: 820 })
      await page.getByRole('button', { name: 'Workers', exact: true }).click()
      await page.getByTitle('Rename Studio Mac').click()
      await page.getByLabel('Computer name').fill('Studio Two')
      await page.getByText('Save name').click()
      await page.getByTitle('Rename Studio Two').waitFor()
      await page.getByRole('navigation').getByText('Projects').click()
      await page.getByTitle('Sources for ' + p.name).click()
      await page.getByLabel('Folder or repository').selectOption('b'.repeat(64))
      await page.getByText('Add source', { exact: true }).click()
      await page.getByTitle('Remove Design files').waitFor()
      page.once('dialog', (d) => d.accept())
      await page.getByTitle('Remove Design files').click()
      await page.getByTitle('Remove Design files').waitFor({ state: 'detached' })
      await page.getByTitle('Close', { exact: true }).click()
      await page.getByRole('button', { name: 'Workers', exact: true }).click()
      await page.getByRole('button', { name: 'Pair computer', exact: true }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByText('Copy install command', { exact: true }).waitFor()
      const command = await dialog.locator('.wh-pair code').innerText()
      assert.match(
        command,
        /^npx --yes --node-options=--disable-warning=ExperimentalWarning https:\/\/codeload\.github\.com\/monokaijs\/wdhd\/tar\.gz\/[a-f0-9]{40} install http:\/\/127\.0\.0\.1:18791 [a-f0-9]{20} --browse$/,
      )
      const code = await dialog.locator('details code').textContent()
      assert.ok(code && command.endsWith(' ' + code + ' --browse'))
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
      await dialog.getByRole('button', { name: 'Copy install command' }).click()
      await dialog.getByText('Copied', { exact: true }).waitFor()
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), command)
      await dialog.getByLabel('Folder access').selectOption({ label: 'Pick a location during install' })
      assert.equal(
        await dialog.locator('.wh-pair code').innerText(),
        command.replace(' --browse', ' --pick'),
      )
      await dialog
        .getByLabel('Folder access')
        .selectOption({ label: 'Browse local drives from the dashboard' })
      assert.equal(await dialog.locator('.wh-pair code').innerText(), command)
      await send('pair', { code, host: 'New laptop' }, '')
      await dialog.getByText('New laptop paired').waitFor()
      await dialog.getByText('Open Projects').click()
      await page.setViewportSize({ width: 820, height: 1180 })
      await page.getByText('Manual work', { exact: true }).first().click()
      await page.getByText('Log work').click()
      await page.getByLabel('What did you do?').fill('Physical site visit')
      await page.getByText('Save entry').click()
      await page.getByText('Physical site visit').first().waitFor()
      await page.getByTitle('Tablet display').click()
      await page.getByLabel('Include project names').check()
      await page.getByLabel('Include current work titles').check()
      await page.getByText('Generate display link').click()
      const link = await page.locator('code').textContent()
      await page.goto(link!)
      await page.locator('.ds-board').waitFor()
    }
    if (existsSync('out/wdhd-worker.cjs')) {
      const dir = mkdtempSync(join(realpathSync(tmpdir()), 'wdhd-background-'))
      const profile = join(dir, 'profile'),
        workspace = join(dir, 'workspace')
      const env = { ...process.env, WDHD_HOME: profile, npm_config_cache: join(dir, 'npm') }
      const local = join(process.cwd(), 'out/wdhd-worker.cjs')
      let legacy = process.env.WDHD_TEST_LEGACY
      async function cli(action: string, ...params: string[]) {
        const [exe, ...args] =
          legacy && action === 'install'
            ? ['node', '--disable-warning=ExperimentalWarning', legacy]
            : process.env.WDHD_TEST_PACKAGE && (action === 'install' || action === 'update')
              ? [
                  'npx',
                  '--yes',
                  '--node-options=--disable-warning=ExperimentalWarning',
                  process.env.WDHD_TEST_PACKAGE,
                ]
              : ['node', '--disable-warning=ExperimentalWarning', local]
        const cmd = spawn(exe, [...args, action, ...params], {
          cwd: dir,
          env,
          stdio: ['ignore', 'pipe', 'pipe'],
        })
        let log = ''
        cmd.stdout.on('data', (c) => (log += c))
        cmd.stderr.on('data', (c) => (log += c))
        assert.equal((await once(cmd, 'exit'))[0], 0, log.replaceAll(params[1] || 'unused', '[code]'))
        return log
      }
      try {
        for (const name of ['Notes', 'Artwork', '.private', 'node_modules']) {
          mkdirSync(join(workspace, name), { recursive: true })
          writeFileSync(join(workspace, name, 'document.txt'), 'private note')
        }
        const { code, device } = await send('owner/invite', {}, session)
        const log = await cli('install', url, code)
        assert.ok(!log.includes(code))
        assert.doesNotMatch(log, /One-time pairing code|Workspace directory|ExperimentalWarning|EBADENGINE/)
        assert.match(log, /running in the background/)
        assert.deepEqual((await hub()).machines.find((m: any) => m.id === device).catalog, [])
        await send('pair', { code }, '', 401)
        if (legacy) {
          legacy = undefined
          const rootRequest = { device, request: { action: 'list' } }
          assert.equal((await send('owner/browse', rootRequest, session)).items.length, 0)
          await send('owner/browse', { ...rootRequest, managedDrives: true }, session, 400)
          await pool.query('update ' + schema + '.workers set managed_drives=true where id=$1', [device])
          const updateLog = await cli('update')
          assert.doesNotMatch(updateLog, /pairing code|workspace directory/i)
          assert.match(updateLog, /running in the background/)
          const upgraded = (await hub()).machines.find((m: any) => m.id === device)
          assert.equal(upgraded.version, '0.3.3')
          const roots = await send('owner/browse', rootRequest, session)
          assert.equal(roots.access, 'drives')
          assert(roots.items.length >= 2)
          await pool.query('update ' + schema + '.workers set managed_drives=false where id=$1', [device])
          assert.equal((await send('owner/browse', rootRequest, session)).items.length, 0)
        }
        await cli('install', url, code, '--workspace', workspace)
        const computer = (await hub()).machines.find((m: any) => m.catalog.length === 2)
        assert.ok(computer?.seen && computer.name && computer.version)
        assert.deepEqual(computer.projects, [])
        assert.deepEqual(computer.catalog.map((c: any) => c.label).sort(), ['Artwork', 'Notes'])
        assert.ok(!JSON.stringify(computer).includes(workspace))
        const nested = join(workspace, 'Artwork', 'Presentation drafts')
        mkdirSync(nested)
        writeFileSync(join(nested, 'notes.md'), 'private note')
        const list = { device, request: { action: 'list' } }
        await send('owner/browse', list, managed.token, 401)
        await send('owner/browse', { device, request: { action: 'list', key: '../' } }, session, 400)
        const roots = await send('owner/browse', list, session)
        assert.equal(roots.kind, 'list')
        assert.deepEqual(
          roots.items.map((f: any) => f.label),
          ['workspace'],
        )
        const folders = await send(
          'owner/browse',
          { device, request: { action: 'list', key: roots.items[0].key } },
          session,
        )
        assert.deepEqual(
          folders.items.map((f: any) => f.label),
          ['Artwork', 'Notes'],
        )
        assert.doesNotMatch(JSON.stringify(folders), /private|document.txt|node_modules/)
        const missing = await send(
          'owner/browse',
          { device, request: { action: 'list', key: 'f'.repeat(64) } },
          session,
        )
        assert.equal(missing.kind, 'error')
        if (process.env.BROWSER_TEST) {
          const browser = await chromium.launch({ channel: 'chrome' })
          try {
            const page = await browser.newPage({ viewport: { width: 1180, height: 820 } })
            page.setDefaultTimeout(9000)
            await page.addInitScript((token) => sessionStorage.setItem('wdhd-session', token), session)
            await page.goto(url)
            await page.getByRole('navigation').getByText('Projects').click()
            await page.getByTitle('Sources for ' + p.name).click()
            const dialog = page.getByRole('dialog')
            await dialog.getByRole('combobox', { name: 'Computer' }).selectOption(device)
            // Older workers can grant access locally without a version change or new heartbeat.
            await page.route(
              '**/v1/owner/browse',
              (route) => route.fulfill({ json: { kind: 'list', items: [], more: false } }),
              { times: 1 },
            )
            await dialog.getByText('Browse folders', { exact: true }).click()
            await dialog.getByTitle('Refresh folders').waitFor()
            await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
            await dialog.getByRole('button', { name: 'Copy update command' }).click()
            await dialog.getByText('Copied', { exact: true }).waitFor()
            assert.match(
              await page.evaluate(() => navigator.clipboard.readText()),
              /wdhd\/tar\.gz\/[a-f0-9]{40} update$/,
            )
            const openFolder = (name: string) =>
              dialog.locator('.wh-folder-list').getByRole('button', { name, exact: true }).click()
            await dialog.getByText('workspace', { exact: true }).waitFor()
            assert.equal(await dialog.locator('code').count(), 0)
            assert.doesNotMatch(await dialog.innerText(), /picker|command|desktop window/i)
            await openFolder('workspace')
            await dialog.locator('.wh-folder-list').getByText('Artwork').waitFor()
            if (process.env.BROWSE_SCREENSHOT)
              await dialog.screenshot({ path: process.env.BROWSE_SCREENSHOT })
            await cli('browse', 'on')
            await dialog.getByRole('button', { name: 'Locations', exact: true }).click()
            await dialog.getByRole('button', { name: 'Home', exact: true }).waitFor()
            assert.equal(await dialog.getByText('Request drive access', { exact: false }).count(), 0)
            assert.equal(await dialog.locator('code').count(), 0)
            if (process.env.BROWSE_SCREENSHOT)
              await dialog.screenshot({ path: process.env.BROWSE_SCREENSHOT + '.drives.png' })
            await openFolder('workspace')
            await openFolder('Artwork')
            await dialog.getByText('Presentation drafts', { exact: true }).waitFor()
            await dialog.getByTitle('Up one folder').click()
            await openFolder('Artwork')
            await openFolder('Presentation drafts')
            await dialog.getByText('No subfolders to show.').waitFor()
            await page.setViewportSize({ width: 390, height: 844 })
            assert.equal(
              await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
              true,
            )
            await dialog.getByText('Tracking options', { exact: false }).click()
            await dialog.getByLabel('Track from').fill('2023-01-01')
            await dialog.getByRole('button', { name: 'Add this folder' }).click()
            await dialog.getByTitle('Remove Presentation drafts').waitFor()
          } finally {
            await browser.close()
          }
        } else {
          const sub = await send(
            'owner/browse',
            { device, request: { action: 'list', key: folders.items[0].key } },
            session,
          )
          const chosen = await send(
            'owner/browse',
            { device, request: { action: 'select', key: sub.items[0].key } },
            session,
          )
          assert.equal(chosen.source.label, 'Presentation drafts')
          await send('owner/source', { ...assign, device, source: chosen.source.key }, session)
        }
        await send('owner/source', { ...assign, device, source: folders.items[1].key }, session)
        assert.ok(!JSON.stringify(await client()).includes('Presentation drafts'))
        for (let i = 0; i < 14; i++) {
          await wait(2000)
          const data = await hub()
          const sources = data.sources.filter((s: any) => s.device === computer.id)
          if (sources[0]?.report.updates.length) break
        }
        const latestHub = await hub()
        const merged = latestHub.sources.filter((s: any) => s.device === computer.id)
        assert.equal(merged.length, 1)
        assert.ok(merged[0].report.updates.length)
        assert.ok(!JSON.stringify(merged).includes('private note'))
        assert.equal(
          (
            await pool.query(
              'select count(*) as n from ' +
                schema +
                '.worker_sources s join ' +
                schema +
                '.reports r on s.id=r.device where s.device=$1',
              [computer.id],
            )
          ).rows[0].n,
          '2',
        )
        await cli('pause')
        await wait(900)
        const storage = new Storage(join(profile, 'activity.db'), readFileSync(join(profile, 'local.key')))
        assert.equal(storage.data.localPause, true)
        storage.db.close()
      } finally {
        if (existsSync(join(profile, 'worker.cjs'))) await cli('uninstall')
        assert.ok(!existsSync(join(profile, 'service.pid')))
        rmSync(dir, { recursive: true, force: true })
      }
    }
    await send('owner/logout', {}, session)
    await send('owner/hub', undefined, session, 401)
  },
)
