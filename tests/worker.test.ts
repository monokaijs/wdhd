import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign, randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, mkdirSync, symlinkSync, rmSync, realpathSync } from 'node:fs'
import { newer, verified } from '../apps/collector/updates'
import { approve, catalog } from '../apps/collector/sources'
import { Storage } from '../apps/collector/storage'

test('worker accepts only authentic, newer release content', () => {
  const pair = generateKeyPairSync('ed25519')
  const key = String(pair.publicKey.export({ format: 'pem', type: 'spki' }))
  const bytes = Buffer.from('worker')
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const version = '1.10.0'
  const signature = sign(
    null,
    Buffer.from('wdhd-worker\n' + version + '\n' + sha256),
    pair.privateKey,
  ).toString('base64')
  const feed = { version, sha256, signature }
  assert.equal(verified(feed, bytes, key), version)
  assert.throws(() => verified(feed, bytes))
  assert.throws(() => verified({ ...feed, version: '2.0.0' }, bytes, key))
  assert.throws(() => verified(feed, Buffer.from('changed'), key))
  assert.ok(newer(version, '1.9.99'))
  assert.ok(!newer(version, version))
  assert.ok(!newer('1.0.1', '1.1.0'))
})

test('discovery only offers approved folders and repo labels, omits credentials and symlinks', (t) => {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'wdhd-catalog-'))
  const profile = join(dir, 'profile'),
    workspace = join(dir, 'workspace')
  const store = new Storage(':memory:', randomBytes(32))
  t.after(() => {
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  for (const d of [
    profile,
    join(workspace, 'app', '.git'),
    join(workspace, '.secret'),
    join(workspace, 'node_modules'),
  ])
    mkdirSync(d, { recursive: true })
  symlinkSync(profile, join(workspace, 'alias'), 'junction')
  assert.throws(() => approve(store, profile, 'workspace', dir))
  approve(store, profile, 'workspace', workspace)
  approve(
    store,
    profile,
    'repo',
    'https://gitlab.com/example/subgroup/alpha.git',
    'author',
    'private-token',
  )
  approve(store, profile, 'repo', 'https://github.com/example/beta', 'author')
  assert.throws(() => approve(store, profile, 'repo', 'https://example.com/a/b', 'author'))
  const offered = [...catalog(store, 'local').values()].map((v) => v.offer)
  assert.deepEqual(
    offered.map((o) => o.kind),
    ['Local Git', 'GitLab', 'GitHub'],
  )
  assert.doesNotMatch(JSON.stringify(offered), /private-token|author|workspace|secret|alias/)
  assert.ok(!catalog(store, 'another').has(offered[0].key))
})

test('browsing requires a local grant, rejects path injection and never lists files or symlinks', async (t) => {
  const { FolderBrowser } = await import('../apps/collector/folders')
  const { folderRequest } = await import('../packages/core/folders')
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'wdhd-pick-'))
  const profile = join(dir, 'profile'),
    workspace = join(dir, 'Work Items')
  const db = new Storage(':memory:', randomBytes(32))
  t.after(() => {
    db.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  for (const name of [profile, join(workspace, 'Example'), join(workspace, '.hidden')])
    mkdirSync(name, { recursive: true })
  symlinkSync(profile, join(workspace, 'redirect'), 'junction')
  const picker = new FolderBrowser(db, profile, 'local', async () => workspace)
  const signal = new AbortController().signal
  assert.equal(folderRequest.safeParse({ action: 'list', path: dir }).success, false)
  assert.deepEqual(await picker.handle({ action: 'list' }, signal), {
    kind: 'list',
    items: [],
    more: false,
    access: 'ask',
  })
  assert.deepEqual(await picker.handle({ action: 'pick' }, signal), { kind: 'picker', state: 'waiting' })
  assert.deepEqual(await picker.handle({ action: 'status' }, signal), { kind: 'picker', state: 'ready' })
  const roots = await picker.handle({ action: 'list' }, signal)
  assert.equal(roots.kind, 'list')
  if (roots.kind !== 'list') return
  assert.equal(roots.items[0].label, 'Work Items')
  const folders = await picker.handle({ action: 'list', key: roots.items[0].key }, signal)
  assert.equal(folders.kind, 'list')
  if (folders.kind !== 'list') return
  assert.deepEqual(
    folders.items.map((d) => d.label),
    ['Example'],
  )
  assert.equal(catalog(db, 'local').size, 0)
  const selected = await picker.handle({ action: 'select', key: folders.items[0].key }, signal)
  assert.equal(selected.kind, 'selected')
  assert.ok(!JSON.stringify(selected).includes(dir))
  db.put('approvals', [])
  db.put('locations', [])
  assert.equal((await picker.handle({ action: 'select', key: folders.items[0].key }, signal)).kind, 'error')
})

test(
  'an unanswered desktop dialog cannot block browsing or grant access after cancellation',
  { timeout: 2500 },
  async (t) => {
    const { FolderBrowser, allowLocation } = await import('../apps/collector/folders')
    const dir = mkdtempSync(join(realpathSync(tmpdir()), 'wdhd-cancel-'))
    const profile = join(dir, 'profile'),
      first = join(dir, 'First'),
      late = join(dir, 'Late')
    const db = new Storage(':memory:', randomBytes(32))
    t.after(() => {
      db.db.close()
      rmSync(dir, { recursive: true, force: true })
    })
    for (const sub of [profile, first, late]) mkdirSync(sub)
    allowLocation(db, profile, first)
    const controller = new AbortController()
    let close!: (value: string) => void
    let dialogSignal: AbortSignal | undefined
    let openings = 0
    const picker = new FolderBrowser(db, profile, 'local', (signal) => {
      openings++
      dialogSignal = signal
      return new Promise<string>((resolve) => {
        close = resolve
      })
    })
    for (const action of ['pick', 'pick', 'status'] as const) {
      assert.deepEqual(await picker.handle({ action }, controller.signal), {
        kind: 'picker',
        state: 'waiting',
      })
    }
    assert.equal(openings, 1)
    const locations = await picker.handle({ action: 'list' }, controller.signal)
    assert.equal(locations.kind, 'list')
    if (locations.kind !== 'list') return
    assert.equal(locations.items[0].label, 'First')
    assert.deepEqual(await picker.handle({ action: 'cancel' }, controller.signal), {
      kind: 'picker',
      state: 'cancelled',
    })
    assert.ok(dialogSignal?.aborted)
    close(late)
    await new Promise((resolve) => setImmediate(resolve))
    assert.deepEqual(db.get('locations'), [first])
  },
)

test('drive browsing needs one local approval and respects a local opt-out', async (t) => {
  const { FolderBrowser } = await import('../apps/collector/folders')
  const db = new Storage(':memory:', randomBytes(32))
  t.after(() => db.db.close())
  let prompts = 0
  const browser = new FolderBrowser(
    db,
    join(tmpdir(), 'wdhd-test-profile'),
    'test',
    undefined,
    async () => ++prompts === 2,
  )
  const signal = new AbortController().signal
  const request = () => browser.handle({ action: 'request-access' }, signal)
  await request()
  assert.deepEqual(await browser.handle({ action: 'status' }, signal), {
    kind: 'picker',
    state: 'cancelled',
  })
  assert.equal(db.get('browseDrives'), undefined)
  await request()
  assert.deepEqual(await browser.handle({ action: 'status' }, signal), { kind: 'picker', state: 'ready' })
  assert.equal(db.get('browseDrives'), true)
  const roots = await browser.handle({ action: 'list' }, signal)
  assert(roots.kind === 'list' && roots.access === 'drives' && roots.items.length >= 2)
  await request()
  db.put('browseDrives', false)
  assert.deepEqual(await request(), { kind: 'picker', state: 'denied' })
  assert.equal(prompts, 2)
  assert.deepEqual(await browser.handle({ action: 'list' }, signal), {
    kind: 'list',
    access: 'off',
    more: false,
    items: [],
  })
  assert.deepEqual(await browser.handle({ action: 'list', key: roots.items[0].key }, signal), {
    kind: 'error',
    error: 'expired',
  })
})

test('an owner-managed legacy worker opens drives directly but honors local restrictions', async (t) => {
  const { FolderBrowser } = await import('../apps/collector/folders')
  const db = new Storage(':memory:', randomBytes(32))
  t.after(() => db.db.close())
  const browser = new FolderBrowser(
    db,
    join(tmpdir(), 'wdhd-profile'),
    'test',
    async () => {
      throw Error('unexpected picker')
    },
    async () => {
      throw Error('unexpected confirmation')
    },
  )
  const signal = new AbortController().signal
  const list = async (managed = true) => {
    const reply = await browser.handle({ action: 'list' }, signal, managed)
    assert(reply.kind === 'list')
    return reply
  }
  db.put('approvals', [])
  assert.equal((await list(false)).items.length, 0)
  const roots = await list()
  assert.equal(roots.access, 'drives')
  assert(roots.items.length >= 2)
  assert.equal(db.get('browseDrives'), undefined)
  assert.equal((await list(false)).items.length, 0)
  db.put('locations', [tmpdir()])
  assert.equal((await list()).items.length, 1)
  db.put('locations', [])
  db.put('approvals', [{ type: 'workspace', value: tmpdir() }])
  assert.equal((await list()).items.length, 1)
  db.put('approvals', [])
  db.put('browseDrives', false)
  assert.equal((await list()).items.length, 0)
  assert.deepEqual(await browser.handle({ action: 'list', key: roots.items[0].key }, signal, true), {
    kind: 'error',
    error: 'expired',
  })
})
