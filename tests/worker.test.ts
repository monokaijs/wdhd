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
