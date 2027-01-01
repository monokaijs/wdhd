import { DeskLink } from './display'
import { snapshot } from '../../packages/core/desk'
import { relay } from './relay'
import Fastify from 'fastify'
import files from '@fastify/static'
import { randomBytes, randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { Agent } from './agent'
import { Storage } from './storage'
import { calendar, hour, minute, palette } from '../../packages/core/index'
function demo(agent: Agent) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const days = calendar(zone, 140)
  const names = ['Orbit Studio', 'Forma Pay', 'Relay API', 'Field Notes']
  const tasks = [
    [
      'Refined the dashboard layout',
      'Updated the workspace navigation and added filters to the activity view.',
    ],
    [
      'Improved checkout reliability',
      'Added retry handling for interrupted payments and clearer decline messages.',
    ],
    ['Added webhook verification', 'Validated incoming signatures and expanded integration test coverage.'],
    ['Updated onboarding copy', 'Clarified setup steps and simplified the first project walkthrough.'],
    ['Built the component library', 'Consolidated shared buttons, fields, and navigation patterns.'],
    ['Tested payment flows', 'Covered expired cards, duplicate requests, and refund scenarios.'],
    ['Improved query performance', 'Reduced unnecessary requests on the usage endpoint.'],
    ['Drafted the export workflow', 'Added a preview for selected notes and date ranges.'],
  ]
  names.forEach((name, i) => {
    const id = randomUUID()
    const sessions = days.flatMap((d, j) => {
      const start = d.start + (8 + i * 3.6) * hour
      if ((j * 13 + i * 7) % 11 < 2 || (new Date(d.key).getUTCDay() === 0 && j < 139) || start > Date.now())
        return []
      const length = (40 + Math.round((1 + Math.sin(j * 8.6 + i * 9)) * 65)) * minute
      return [
        {
          id: randomUUID(),
          start,
          end: Math.min(Date.now(), start + length),
          kind: j % 9 ? ('measured' as const) : ('estimated' as const),
          confidence: 'high' as const,
          source: 'Editor' as const,
        },
      ]
    })
    const updates = sessions.slice(-12).map((s, n) => {
      const [title, text] = tasks[i + (n % 2) * 4]
      return { id: randomUUID(), at: s.end, title, text, type: 'Work' as const }
    })
    agent.data.projects.push({
      id,
      name,
      zone,
      color: palette[i],
      start: days[0].key,
      root: '',
      repo: 'https://github.com/example/' + name.replaceAll(' ', '-'),
      identities: 'demo',
      exclude: '',
      sharing: 'off',
      channel: '',
      digest: 'off',
      sessions,
      updates,
      status: 'Sample data',
      link: '',
      rev: 1,
      lastScan: 0,
      history: [],
      pending: [],
      seen: [],
      removed: [],
      lastAI: 0,
      events: 0,
      hasToken: false,
    })
  })
}
async function main() {
  process.umask(0o077)
  const preview = process.argv.includes('--preview')
  const input = createInterface({ input: process.stdin })
  const config = preview
    ? { key: randomBytes(32).toString('hex'), dir: os.tmpdir(), token: '' }
    : JSON.parse(await new Promise<string>((resolve) => input.once('line', resolve)))
  if (!preview) input.on('close', () => process.exit(0))
  const store = new Storage(
    preview ? ':memory:' : path.join(config.dir, 'local.db'),
    Buffer.from(config.key, 'hex'),
  )
  const agent = new Agent(store, path.join(config.dir, 'codex'), preview)
  const readDesk = (names: boolean, titles: boolean) =>
    snapshot(
      agent.data.projects,
      agent.paused,
      preview,
      names,
      agent.data.privacy,
      Date.now(),
      undefined,
      titles ? (i) => agent.view(agent.data.projects[i]).updates : undefined,
    )
  const display = new DeskLink(
    readDesk,
    process.argv[1].endsWith('.cjs') ? path.dirname(process.argv[1]) : path.resolve('src-tauri/resources'),
  )
  const app = Fastify({ bodyLimit: 1024 * 1024 })
  if (preview) {
    demo(agent)
    await app.register(files, { root: path.resolve('apps/web/out') })
  }
  const hook = randomBytes(32).toString('hex')
  app.post('/signal', async (req, res) => {
    if (preview || req.headers.authorization !== 'Bearer ' + hook) return res.code(403).send()
    agent.signal(req.body)
    return { ok: true }
  })
  app.post('/desktop', async (req, res) => {
    if (!preview && req.headers.authorization !== 'Bearer ' + config.token) return res.code(403).send()
    const b = req.body as any
    if (b.op === 'idle') {
      agent.idle = b.idle
      agent.tick()
      return { paused: agent.paused, localPause: agent.locallyPaused }
    }
    try {
      if (b.op === 'desk') return readDesk(true, true)
      if (['desk-link', 'desk-start', 'desk-stop'].includes(b.op)) {
        if (
          preview &&
          (req.headers.host !== '127.0.0.1:4173' ||
            req.headers.origin !== 'http://127.0.0.1:4173' ||
            !req.headers['content-type']?.startsWith('application/json'))
        )
          return res.code(403).send()
        return await display.command(b.op, b.address, b.names, b.titles)
      }
      return await agent.command(b)
    } catch (e: any) {
      return { error: e.name === 'ZodError' ? 'Check the fields and required values' : e.message }
    }
  })
  const url = await app.listen({ host: '127.0.0.1', port: preview ? 4173 : 0 })
  if (preview) {
    console.log('Sample dashboard: ' + url)
    return
  }
  fs.mkdirSync(path.join(os.homedir(), '.wdhd'), { mode: 0o700, recursive: true })
  fs.writeFileSync(path.join(os.homedir(), '.wdhd', 'signal.json'), JSON.stringify({ url, hook }), {
    mode: 0o600,
  })
  console.log(url)
  void agent.connector.poll()
  setInterval(() => agent.connector.poll(), 10000)
  agent.track()
  const scan = () => {
    for (const p of agent.data.projects)
      if (Date.now() - p.lastScan >= 15 * minute) void agent.scan(p).catch(() => {})
  }
  scan()
  setInterval(scan, minute)
  setInterval(() => agent.sync(), 10000)
  setInterval(() => agent.analyze(), 20000)
  relay(agent)
}
main().catch(() => {
  console.error('Unable to start WDHD collector')
  process.exit(1)
})
