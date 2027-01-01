import { test } from 'node:test'
import assert from 'node:assert/strict'
import { realpathSync, mkdtempSync, writeFileSync, symlinkSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { randomUUID, randomBytes } from 'node:crypto'
import { normalize, calendar, total, Project, Session, mergeReports, hour } from '../packages/core/index'
import { clusters, local } from '../apps/collector/history'
import { allowed, projection } from '../apps/collector/privacy'
import { Agent } from '../apps/collector/agent'
import { Storage } from '../apps/collector/storage'
const p: Project = {
  name: 'One',
  id: randomUUID(),
  color: '#b29aff',
  start: '2022-01-01',
  zone: 'UTC',
  root: '',
  repo: '',
  exclude: 'private',
  identities: 'owner@example.test',
  sharing: 'off',
  channel: '',
  digest: 'off',
}
const sample: Session = {
  id: randomUUID(),
  kind: 'measured',
  start: 100,
  end: 200,
  source: 'Editor',
  confidence: 'high',
}
test('overlap, devices and private intervals', () => {
  const sessions = normalize(
    [sample, sample, { ...sample, kind: 'estimated', start: 50, end: 250 }],
    [{ start: 120, end: 130 }],
  )
  assert.equal(total(sessions), 190)
  assert.equal(total(sessions.filter((s) => s.kind === 'estimated')), 100)
  const r = { ...p, sessions, updates: [] }
  assert.deepEqual(mergeReports([r, r]).sessions, sessions)
})
test('day boundaries follow daylight saving', () => {
  const d = calendar('America/New_York', 1, Date.parse('2026-03-08T15:30:00Z'))[0]
  assert.equal(d.end - d.start, 23 * hour)
})
test('repository deduplication, ownership, private gaps and sparse estimates', async (t) => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'wdhd'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { stdio: 'pipe' })
  git('init')
  git('config', 'user.email', p.identities)
  git('config', 'user.name', 'Test')
  git('config', 'commit.gpgsign', 'false')
  git('commit', '--allow-empty', '-m', 'Feature')
  git('commit', '--allow-empty', '--author=Another <other@example.test>', '-m', 'Other')
  const events = await local({ ...p, root }, new AbortController().signal)
  assert.equal(events.length, 1)
  assert.equal(events[0].title, 'Feature')
  const g = clusters(p, [...events, ...events], [])
  assert.equal(g.length, 1)
  assert.equal(g[0].group.length, 1)
  assert.equal(g[0].session.confidence, 'low')
  assert.equal(clusters(p, events, [{ start: events[0].at, end: Date.now() + 1000 }]).length, 0)
  const single = clusters(p, [{ ...events[0], sha: undefined }], [])[0].session
  assert.equal(single.start, single.end)
})
test('path isolation, private vault, pause persistence and filtered output', async (t) => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'wdhd'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'app')
  mkdirSync(dir)
  const project = { ...p, root: dir }
  for (const file of ['.env', 'normal.ts', 'private.txt']) writeFileSync(join(dir, file), '')
  writeFileSync(join(root, 'outside'), '')
  symlinkSync(join(root, 'outside'), join(dir, 'link'))
  for (const file of ['.env', 'private.txt', 'link']) assert.equal(allowed(project, join(dir, file)), false)
  assert.ok(allowed(project, join(dir, 'normal.ts')))
  const key = randomBytes(32),
    db = join(root, 'store.db')
  const store = new Storage(db, key),
    a = new Agent(store, root)
  t.after(() => store.db.close())
  await a.command({ op: 'project', project })
  a.signal({ source: 'Editor', cwd: join(dir, 'normal.ts'), event: 'tick' })
  a.tick()
  assert.equal(a.view(a.find(p.id)).sessions.length, 1)
  const pr = a.find(p.id)
  pr.updates = ['Allowed', 'OtherClient', '/Users/me/file', 'ghp_example', 'private'].map((text, i) => ({
    text,
    title: 'Work',
    at: 1,
    id: String(i),
    type: 'Work',
  }))
  const report = projection(a.view(pr), ['OtherClient', 'private'], [])
  assert.equal(report.updates.length, 1)
  assert.ok(!JSON.stringify(report).includes(dir))
  await a.command({ op: 'toggle' })
  a.tick()
  assert.equal(a.active.size, 0)
  const b = new Agent(new Storage(db, key), root)
  assert.equal(b.paused, true)
  b.store.db.close()
  assert.throws(() => new Storage(db, randomBytes(32)))
})
import { reply, remember } from '../apps/server/conversations'
import { readEvidence, directory, scrub } from '../apps/collector/context'
import { folderHistory } from '../apps/collector/history'
test('Slack routing cannot switch projects mid-answer, memory is project scoped', async () => {
  const sent: string[] = []
  const message = {
    channel: 'T1:C2',
    thread: '123',
    question: 'progress?',
    send: async (text: string) => {
      sent.push(text)
    },
  }
  let project = 'one'
  const lookup = async () => ({ id: project })
  await reply(message, lookup, async () => {
    project = 'two'
    return 'private to one'
  })
  await reply(
    message,
    async () => undefined,
    async () => 'unbound',
  )
  await reply(message, lookup, async (b) => b.id)
  assert.deepEqual(sent, ['two'])
  assert.deepEqual(remember('one', 't', 'first'), [])
  assert.deepEqual(remember('two', 't', 'second'), [])
  assert.deepEqual(remember('one', 't', 'followup'), ['first'])
})
test('analysis context enforces folder boundaries and ignores private files', async (t) => {
  const tmp = mkdtempSync(join(realpathSync(tmpdir()), 'wdhd'))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  const root = join(tmp, 'client')
  mkdirSync(root)
  const project = { ...p, root }
  writeFileSync(join(tmp, 'unrelated.txt'), 'private')
  writeFileSync(join(root, 'notes.txt'), 'safe')
  writeFileSync(join(root, '.env'), 'private')
  symlinkSync(join(tmp, 'unrelated.txt'), join(root, 'alias'))
  assert.deepEqual(directory(project), ['notes.txt'])
  assert.equal(readEvidence(project, 'notes.txt'), 'safe')
  for (const s of ['../unrelated.txt', '.env', 'alias']) assert.equal(readEvidence(project, s), '')
  assert.equal(scrub('safe\npassword = test\nother-client', ['other-client']), 'safe')
  const history = await folderHistory(project, new AbortController().signal)
  assert.equal(history.length, 1)
})
test('agent requests are restricted to the linked project and unsafe results are held', async (t) => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'wdhd'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'project')
  mkdirSync(dir)
  writeFileSync(join(root, 'other.txt'), 'leak-marker')
  const store = new Storage(':memory:', randomBytes(32)),
    a = new Agent(store, root)
  t.after(() => store.db.close())
  await a.command({ op: 'project', project: { ...p, root: dir } })
  while (a.scanning.size) await new Promise((resolve) => setTimeout(resolve, 10))
  const pr = a.find(p.id)
  pr.pending.push('feature.ts')
  store.data.settings.provider = 'openai'
  const prompts: string[] = []
  a.complete = async (_, input) => {
    prompts.push(input)
    return JSON.stringify(
      prompts.length === 1
        ? { read: ['../other.txt'] }
        : { title: 'Summary', text: 'Leaked /Users/me/project.txt' },
    )
  }
  await a.analyze()
  assert.equal(prompts.length, 2)
  assert.ok(!prompts.join('').includes('leak-marker'))
  assert.ok(a.view(pr).updates[0].held)
  assert.equal(projection(a.view(pr), [], []).updates.length, 0)
  await a.command({ op: 'toggle' })
})
