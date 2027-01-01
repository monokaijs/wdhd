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
import { canonical, contains } from './privacy'

const projects = z.array(
  z.object({
    id: z.string().uuid(),
    name: z.string().optional(),
    root: z.string(),
    start: z.string().date(),
    identities: z.string(),
    exclude: z.string(),
  }),
)

async function configure(store: Storage, file: string, server: string, interactive: boolean) {
  let c: Connection | undefined = store.get('connection')
  if ((c || existsSync(file)) && (!interactive || !c || c.server !== server || c.revoked))
    throw Error('This folder already has a worker. Use a new WDHD_HOME for another pairing.')
  const terminal = createInterface({ input: process.stdin, output: process.stdout })
  const lines = terminal[Symbol.asyncIterator]()
  async function ask(prompt: string) {
    process.stdout.write(prompt)
    const line = await lines.next()
    if (line.done) throw Error('Setup interrupted. Run the command again to continue.')
    return line.value.trim()
  }
  try {
    if (!c) {
      console.log('Pairing with ' + server)
      c = await pair(server, await ask('One-time pairing code: '))
      store.put('connection', c)
    }
    if (!existsSync(file)) {
      const template = c.projects.map((p) => ({
        id: p.id,
        name: p.name,
        root: '',
        start: day(Date.now(), p.zone),
        identities: '',
        exclude: '',
      }))
      writeFileSync(file, JSON.stringify(template, null, 2), { flag: 'wx', mode: 0o600 })
    }
    if (!interactive) {
      console.log('Paired. Edit ' + file + ' to choose local folders and start dates, then run start.')
      return
    }
    const config = projects.parse(JSON.parse(readFileSync(file, 'utf8')))
    console.log('Local settings: ' + file)
    if (config.some((p) => p.root.trim())) return
    const profile = canonical(path.dirname(file))
    console.log('Only choose folders for the named projects. Press Enter to skip a project.')
    for (const entry of config) {
      const project = c.projects.find((p) => p.id === entry.id)
      if (!project) throw Error('Unassigned project in ' + file)
      const name = project.name.replace(/[^\p{L}\p{M}\p{N}\p{P}\p{S} ]/gu, '')
      while (!entry.root) {
        const input = (await ask(name + ' — project folder: ')).replace(/^(['"])(.*)\1$/, '$2')
        if (!input) break
        try {
          const dir = canonical(path.resolve(input.replace(/^~(?=[/\\]|$)/, () => homedir())))
          if (contains(dir, canonical(homedir())) || contains(dir, profile) || contains(profile, dir))
            throw Error('Choose a project folder separate from the worker profile and your home directory.')
          if (config.some((p) => p.root && (contains(dir, p.root) || contains(p.root, dir))))
            throw Error('Choose a folder that does not overlap another project.')
          entry.root = dir
        } catch (error) {
          console.error(error instanceof Error ? error.message : 'Invalid folder')
        }
      }
      if (!entry.root) continue
      const today = day(Date.now(), project.zone)
      while (true) {
        const start = (await ask('Track from YYYY-MM-DD [' + today + ']: ')) || today
        if (z.string().date().safeParse(start).success && start <= today) {
          entry.start = start
          break
        }
        console.error('Choose today or an earlier date.')
      }
    }
    if (!config.some((p) => p.root))
      throw Error('No folders selected. Run the command again to choose folders.')
    writeFileSync(file, JSON.stringify(config, null, 2))
  } finally {
    terminal.close()
  }
}

async function main() {
  process.umask(0o077)
  const root = path.join(homedir(), '.wdhd')
  const folder = path.resolve(process.env.WDHD_HOME || path.join(root, 'worker'))
  const file = path.join(folder, 'projects.json'),
    key = path.join(folder, 'local.key')
  const cmd = process.argv[2] || 'start'
  if (!['pair', 'setup', 'start'].includes(cmd) || (cmd !== 'start' && !process.argv[3]))
    throw Error('Use setup SERVER_ORIGIN, pair SERVER_ORIGIN or start')
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  if (!existsSync(key)) writeFileSync(key, randomBytes(32), { mode: 0o600, flag: 'wx' })
  const store = new Storage(path.join(folder, 'activity.db'), readFileSync(key))
  if (cmd !== 'start') {
    await configure(store, file, process.argv[3], cmd === 'setup')
    if (cmd === 'pair') return
  }
  const c: Connection = store.get('connection')
  if (!c || c.revoked) throw Error('Pair this worker first. Use a new WDHD_HOME if previously revoked.')
  const entries = projects.parse(JSON.parse(readFileSync(file, 'utf8'))).filter((p) => p.root.trim())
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
      project: { ...entry, ...project, repo: '', digest: 'off', sharing: 'off', channel: '' },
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
