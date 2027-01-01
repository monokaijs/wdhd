import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { desktopConfig, manifest, releaseInfo } from './assets.mjs'

const version = '1.2.0'
const repo = 'owner/wdhd'
test('release versions are numeric and updater configuration requires a key', () => {
  for (const v of ['v1.0.0', '1.2.3-rc.1', '65536.1.1', '1/2/3', '01.0.0', '1.0'])
    assert.throws(() => releaseInfo(v, repo))
  assert.throws(() => desktopConfig(version, repo, ''))
  const key = Buffer.from('untrusted comment: example').toString('base64')
  const config = desktopConfig(version, repo, key)
  assert.equal(config.plugins.updater.requireSignedVersion, true)
  assert.deepEqual(config.plugins.updater.endpoints, [
    'https://github.com/owner/wdhd/releases/latest/download/latest.json',
  ])
})
test('only a complete release with matching signature versions produces a feed', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'wdhd-assets-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const write = (file, body = 'data') => writeFileSync(join(dir, file), body)
  const signature = (v) =>
    Buffer.from('comment\nsignature\ntrusted comment: timestamp:0\tversion:' + v + '\nsignature').toString(
      'base64',
    )
  const { files } = releaseInfo(version, repo)
  for (const file of Object.values(files)) {
    write(file)
    write(file + '.sig', signature(version))
    if (file.endsWith('.tar.gz')) write(file.replace('.app.tar.gz', '.zip'))
  }
  write('WDHD-server.zip')
  write('wdhd-worker.cjs')
  assert.throws(() => manifest(dir, version, repo), /Unexpected/)
  write('WDHD-integrations.zip')
  const win = files['windows-x86_64'] + '.sig'
  write(win, signature('1.1.0'))
  assert.throws(() => manifest(dir, version, repo), /Incorrect signature version/)
  write(win, signature(version))
  manifest(dir, version, repo)
  const feed = JSON.parse(readFileSync(join(dir, 'latest.json')))
  assert.equal(feed.version, version)
  assert.equal(Object.keys(feed.platforms).length, 3)
  assert.equal(
    feed.platforms['windows-x86_64'].url,
    'https://github.com/owner/wdhd/releases/download/v1.2.0/WDHD-1.2.0-Windows-x64-setup.exe',
  )
  assert.equal(feed.platforms['darwin-aarch64'].signature, signature(version))
  assert.match(readFileSync(join(dir, 'SHA256SUMS'), 'utf8'), /  latest.json/)
})
