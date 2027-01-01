import { randomBytes } from 'node:crypto'
import { createInterface } from 'node:readline/promises'
import { existsSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { homedir } from 'node:os'
import Fastify from 'fastify'
import { z } from 'zod'
import { day, minute } from '../../packages/core/index'
import { Storage } from './storage'
import { pair, type Connection } from './connector'
import { Agent } from './agent'

async function main() {
  process.umask(0o077)
  const root = path.join(homedir(), '.wdhd')
  const folder = path.resolve(process.env.WDHD_HOME || path.join(root, 'worker'))
  const file = path.join(folder, 'projects.json'),
    key = path.join(folder, 'local.key')
  const cmd = process.argv[2] || 'start'
  if (!['pair', 'start'].includes(cmd)) throw Error('Use pair SERVER_ORIGIN or start')
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  if (!existsSync(key)) writeFileSync(key, randomBytes(32), { mode: 0o600, flag: 'wx' })
  const store = new Storage(path.join(folder, 'activity.db'), readFileSync(key))
  if (cmd === 'pair') {
    if (existsSync(file) || store.get('connection'))
      throw Error('This folder already has a worker. Use a new WDHD_HOME for another pairing.')
    const terminal = createInterface({ input: process.stdin, output: process.stdout })
    let code: string
    try {
      code = await terminal.question('One-time pairing code: ')
    } finally {
      terminal.close()
    }
    const c = await pair(process.argv[3], code)
    store.put('connection', c)
    writeFileSync(
      file,
      JSON.stringify(
        c.projects.map((p) => ({
          id: p.id,
          name: p.name,
          root: '',
          start: day(Date.now(), p.zone),
          identities: '',
          exclude: '',
        })),
        null,
        2,
      ),
      { flag: 'wx', mode: 0o600 },
    )
    console.log('Paired. Edit ' + file + ' to choose local folders and start dates, then run start.')
    return
  }
  const c: Connection = store.get('connection')
  if (!c || c.revoked) throw Error('Pair this worker first. Use a new WDHD_HOME if previously revoked.')
  const entries = z
    .array(
      z.object({
        id: z.string().uuid(),
        root: z.string(),
        start: z.string().date(),
        identities: z.string(),
        exclude: z.string(),
      }),
    )
    .parse(JSON.parse(readFileSync(file, 'utf8')))
    .filter((p) => p.root.trim())
  if (!entries.length) throw Error('Enter at least one local folder in ' + file)
  const allowed = new Set(entries.map((v) => v.id))
  if (allowed.size !== entries.length) throw Error('Duplicate project ID')
  store.data.projects = store.data.projects.filter((p) => allowed.has(p.id))
  c.map = Object.fromEntries(entries.map((v) => [v.id, v.id]))
  store.put('connection', c)
  const a = new Agent(store, folder)
  await a.connector.poll(true)
  if (a.connector.status?.revoked) throw Error('Worker access revoked.')
  for (const entry of entries) {
    const project = c.projects.find((p) => p.id === entry.id)
    if (!project || !path.isAbsolute(entry.root))
      throw Error('Use a paired project and absolute folder path')
    await a.command({
      op: 'project',
      project: { ...project, ...entry, repo: '', digest: 'off', sharing: 'off', channel: '' },
    })
    const p = a.find(entry.id)
    p.rev = Math.max(Date.now(), p.rev + 1)
  }
  store.save()
  if (!process.env.WDHD_HOME) {
    const local = Fastify({ bodyLimit: 8192 })
    const hook = randomBytes(32).toString('hex')
    local.post('/signal', async (req, res) => {
      if (req.headers.authorization !== 'Bearer ' + hook) return res.code(403).send()
      a.signal(req.body)
      return { ok: true }
    })
    const url = await local.listen({ host: '127.0.0.1', port: 0 })
    writeFileSync(path.join(root, 'signal.json'), JSON.stringify({ url, hook }), { mode: 0o600 })
  }
  const status = () =>
    c.revoked || a.connector.status?.revoked
      ? 'revoked'
      : a.paused
        ? 'paused'
        : a.connector.status?.online
          ? 'connected'
          : 'offline'
  let previous = ''
  async function cycle() {
    await a.connector.poll()
    const state = status()
    if (previous !== state) {
      console.log('Worker ' + state)
      previous = state
    }
    if (state === 'revoked') process.exit(0)
  }
  console.log('WDHD worker running. Press Ctrl+C to quit. Type pause or resume to change local privacy.')
  if (process.stdin.isTTY)
    createInterface({ input: process.stdin }).on('line', (line) => {
      if (line === 'pause' || line === 'resume') {
        a.setPause(line === 'pause', false)
        void cycle()
      }
    })
  await cycle()
  setInterval(cycle, 10000)
  setInterval(() => a.tick(), 15000)
  setInterval(() => {
    for (const p of a.data.projects) void a.scan(p).catch(() => {})
  }, 15 * minute)
}
main().catch((e) => {
  console.error(e.message)
  process.exit(1)
})
