import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync, copyFileSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as pause } from 'node:timers/promises'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { Pool } from 'pg'
import { CompactEncrypt, importJWK } from 'jose'
import { chromium } from 'playwright'
import { workFacts } from '../apps/server/ai'
import { hour } from '../packages/core/index'

const identity = { id: randomUUID(), name: 'North Star', zone: 'UTC', color: '#79dcbf' as const }
test('work report covers only the chosen project dates, including partial sessions', () => {
  const now = Date.UTC(2026, 0, 9, 12)
  const sessions = [
    {
      id: 'a',
      source: 'History' as const,
      confidence: 'high' as const,
      kind: 'estimated' as const,
      start: now - 13 * hour,
      end: now - 10 * hour,
    },
  ]
  const data = {
    ...identity,
    sessions,
    updates: [
      {
        id: 'b',
        type: 'Work' as const,
        title: 'Other week',
        text: 'Earlier work',
        at: now - 8 * 24 * hour,
      },
    ],
  }
  const result = workFacts(data, 1, now)
  assert.equal(result?.estimated, '2h 0m')
  assert.equal(result?.total, '2h 0m')
  assert.deepEqual(result?.updates, [])
  assert.equal(workFacts({ ...data, sessions: [] }, 7, now), undefined)
})

const database = process.env.WDHD_TEST_DB
test(
  'AI settings, project-scoped drafts, client chat and disconnect',
  { skip: !database, timeout: 60000 },
  async (t) => {
    const schema = 'test_ai_' + randomBytes(8).toString('hex')
    const db = new Pool({ connectionString: database })
    await db.query('create schema ' + schema)
    const url = 'http://127.0.0.1:18797'
    const home = mkdtempSync(join(tmpdir(), 'hub-chatgpt-test-'))
    const binary = join(home, 'mock.mjs')
    copyFileSync('tests/mock-codex.mjs', binary)
    chmodSync(binary, 0o700)
    t.after(() => rmSync(home, { recursive: true, force: true }))
    const env = {
      ...process.env,
      PORT: '18797',
      WDHD_CODEX_HOME: home,
      WDHD_CODEX_BIN: binary,
      HOST: '127.0.0.1',
      DATABASE_URL: database,
      OWNER_KEY: randomBytes(32).toString('hex'),
      HUB_AI_SECRET: randomBytes(32).toString('hex'),
      PGOPTIONS: '-c search_path=' + schema,
      FIRST_ADMIN_IP: '',
      SLACK_BOT_TOKEN: '',
      SLACK_APP_TOKEN: '',
      OPENAI_API_KEY: '',
      ANTHROPIC_API_KEY: '',
      HUB_AI_PROVIDER: 'off',
    }
    const start = async () => {
      const child = spawn(
        process.execPath,
        ['--import', 'tsx', '--import', './tests/mock-ai.mjs', 'apps/server/main.ts'],
        { env, stdio: ['ignore', 'pipe', 'inherit'] },
      )
      await Promise.race([
        once(child.stdout, 'data'),
        once(child, 'exit').then(() => {
          throw Error('Could not start AI hub test')
        }),
      ])
      return child
    }
    let server = await start()
    t.after(async () => {
      server.kill()
      await db.query('drop schema ' + schema + ' cascade')
      await db.end()
    })
    let token = ''
    async function call(route: string, body?: unknown, status = 200, auth = token) {
      const r = await fetch(url + '/v1/' + route, {
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + auth },
        method: body ? 'POST' : 'GET',
        body: body ? JSON.stringify(body) : undefined,
      })
      assert.equal(r.status, status, route + ' returned ' + r.status)
      return r.ok ? r.json() : null
    }
    token = (await call('auth/setup', { username: 'test', password: 'owner' })).token
    await call('owner/ai', undefined, 401, '')
    await call('owner/ai/report', {}, 401, env.OWNER_KEY)
    const other = { ...identity, id: randomUUID(), name: 'Unrelated' }
    for (const p of [identity, other]) await call('owner/project', p)
    const share = await call('owner/share', { id: identity.id, mode: 'public', passcode: '' })
    const ask = () => call('report', { ...share, question: 'Progress?' }, 200, '')
    const entry = {
      project: identity.id,
      id: randomUUID(),
      description: 'Reviewed navigation',
      start: Date.now() - hour,
      end: Date.now(),
      shared: true,
    }
    await call('owner/manual', entry)
    await call('owner/manual', { ...entry, project: other.id, id: randomUUID(), description: 'Other work' })
    await call('owner/manual', { ...entry, id: randomUUID(), description: 'Private work', shared: false })
    const login = 'owner/ai/chatgpt'
    const aiDraft = { project: identity.id, days: 7, source: 'chatgpt' }
    await call(login + '/start', {}, 401, '')
    await call(login, undefined, 401, share.token)
    await call('owner/ai/report', aiDraft, 409)
    assert.equal((await call(login)).state, 'disconnected')
    assert.equal((await call(login + '/start', {})).state, 'waiting')
    assert.deepEqual(await call(login), { state: 'waiting' })
    await call(login + '/disconnect', {})
    assert.equal((await call(login)).state, 'disconnected')
    const status = await call('owner/ai')
    assert.equal(status.provider, null)
    const key = await importJWK(status.publicKey, 'ECDH-ES')
    async function encrypt(provider: string) {
      return new CompactEncrypt(new TextEncoder().encode('fixture-' + provider))
        .setProtectedHeader({ alg: 'ECDH-ES', enc: 'A256GCM', provider })
        .encrypt(key)
    }
    const auth = { provider: 'openai', sealedKey: await encrypt('openai') }
    const report = () => call('owner/ai/report', { project: identity.id, days: 7 })
    if (process.env.BROWSER_TEST) {
      const browser = await chromium.launch({ channel: 'chrome' })
      try {
        const page = await browser.newPage({ viewport: { width: 1200, height: 815 } })
        page.setDefaultTimeout(6500)
        await page.addInitScript((value: string) => sessionStorage.setItem('wdhd-session', value), token)
        await page.goto(url + '/#ai')
        const signIn = page.getByRole('button', { name: 'Sign in with ChatGPT' })
        await signIn.waitFor()
        if (process.env.AI_SCREENSHOT) await page.screenshot({ path: process.env.AI_SCREENSHOT })
        await signIn.click()
        await page.getByText('TEST-ONLY').waitFor()
        assert.equal(
          await page.getByRole('link', { name: /open OpenAI/i }).getAttribute('href'),
          'https://auth.openai.com/codex/device',
        )
        writeFileSync(join(home, 'approve'), 'ok')
        await page.getByRole('button', { name: 'Sign out of ChatGPT' }).waitFor()
        await page.getByLabel('Project', { exact: true }).selectOption(identity.id)
        await page.getByRole('button', { name: 'Generate report' }).click()
        await page.getByRole('status').filter({ hasText: 'ChatGPT draft' }).waitFor()
        await page.getByRole('button', { name: 'API key', exact: true }).click()
        await page.getByLabel('API key', { exact: true }).waitFor()
        await page.getByLabel('API key', { exact: true }).fill('fixture-openai')
        await page.getByRole('button', { name: 'Load models' }).click()
        await page.getByLabel('Available models').selectOption('test-model')
        await page.getByRole('button', { name: 'Test & connect' }).click()
        await page.getByRole('button', { name: 'Edit connection' }).waitFor()
        await page.getByLabel('Project', { exact: true }).selectOption(identity.id)
        await page.getByRole('button', { name: 'Generate report' }).click()
        await page.getByRole('status').filter({ hasText: 'Reviewed navigation' }).waitFor()
        await page.setViewportSize({ width: 390, height: 844 })
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      } finally {
        await browser.close()
      }
    } else {
      await call(login + '/start', {})
      writeFileSync(join(home, 'approve'), 'ok')
      for (let i = 0; i < 50 && (await call(login)).state === 'waiting'; i++) await pause(50)
      await call('owner/ai', { ...auth, model: 'test-model', chat: false })
    }
    assert.deepEqual(await call(login), { state: 'connected' })
    const chatgptDraft = await call('owner/ai/report', aiDraft)
    assert.match(chatgptDraft.report, /ChatGPT draft.*Reviewed navigation/)
    assert.doesNotMatch(chatgptDraft.report, /Other work|Unrelated|Private work|fixture-/)
    assert.match((await ask()).answer, /Live AI is unavailable/)
    assert(!JSON.stringify(await call('owner/ai')).includes('fixture-'))
    const saved = (await db.query('select secret from ' + schema + '.hub_ai')).rows[0]
    assert(saved.secret && !saved.secret.includes('fixture-'))
    const result = await report()
    assert.match(result.report, /Reviewed navigation/)
    assert.doesNotMatch(result.report, /Other work|Unrelated|Private work|fixture-/)
    await call('owner/ai', { ...auth, model: 'not-a-model', chat: true }, 422)
    assert.equal((await call('owner/ai')).model, 'test-model')
    await call('owner/ai', {
      provider: 'claude',
      sealedKey: await encrypt('claude'),
      model: 'test-model',
      chat: true,
    })
    const exit = once(server, 'exit')
    server.kill()
    await exit
    server = await start()
    assert.deepEqual(await call(login), { state: 'connected' })
    await call(login + '/disconnect', {})
    assert.deepEqual(await call(login), { state: 'disconnected' })
    await call('owner/ai/report', aiDraft, 409)
    const reply = (await ask()).answer
    assert.match(reply, /Reviewed navigation/)
    assert.doesNotMatch(reply, /Other work|Unrelated|Private work|fixture-/)
    await call('owner/ai/disconnect', {})
    assert.equal((await db.query('select secret from ' + schema + '.hub_ai')).rows[0].secret, null)
    assert.match((await ask()).answer, /Live AI is unavailable/)
  },
)
