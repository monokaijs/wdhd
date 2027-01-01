import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, realpathSync, writeFileSync, rmSync, mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes, randomUUID } from 'node:crypto'
import { Project } from '../packages/core/index'
test(
  'desktop collector IPC, editor events, privacy pause and encrypted restart',
  { timeout: 12000 },
  async (t) => {
    const home = mkdtempSync(join(realpathSync(tmpdir()), 'wdhd-desktop'))
    t.after(() => rmSync(home, { recursive: true, force: true }))
    const root = join(home, 'mapped')
    mkdirSync(root)
    const cwd = join(root, 'index.ts')
    writeFileSync(cwd, '// updated')
    const config = { dir: home, token: randomUUID(), key: randomBytes(32).toString('hex') }
    async function start() {
      const child = spawn(process.execPath, ['--import', 'tsx', 'apps/collector/main.ts'], {
        env: { ...process.env, HOME: home, USERPROFILE: home },
        stdio: ['pipe', 'pipe', 'inherit'],
      })
      child.stdin.write(JSON.stringify(config) + '\n')
      const url = (await once(child.stdout, 'data'))[0].toString().trim()
      const call = async (payload: any, token: string = config.token, route = '/desktop') => {
        const r = await fetch(url + route, {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
        if (!r.ok) return r.status
        return (await r.json()) as any
      }
      return {
        call,
        stop: async () => {
          child.stdin.end()
          await once(child, 'exit')
        },
      }
    }
    const project: Project = {
      id: randomUUID(),
      name: 'Activity test',
      zone: 'UTC',
      start: '2022-01-01',
      root,
      color: '#b29aff',
      repo: '',
      identities: '',
      exclude: '',
      digest: 'off',
      sharing: 'off',
      channel: '',
    }
    const first = await start()
    try {
      assert.equal(await first.call({ op: 'state' }, 'bad'), 403)
      await first.call({ op: 'project', project })
      const { hook } = JSON.parse(readFileSync(join(home, '.wdhd', 'signal.json'), 'utf8'))
      await first.call({ source: 'Editor', event: 'tick', cwd }, hook, '/signal')
      await first.call({ op: 'idle', idle: 0 })
      const state = await first.call({ op: 'state' })
      assert.ok(state.projects[0].sessions.some((s: any) => s.source === 'Editor'))
      assert.equal((await first.call({ op: 'toggle' })).paused, true)
    } finally {
      await first.stop()
    }
    const next = await start()
    try {
      const state = await next.call({ op: 'state' })
      assert.equal(state.paused, true)
      assert.equal(state.projects[0].id, project.id)
    } finally {
      await next.stop()
    }
  },
)
