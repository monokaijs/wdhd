import { randomBytes } from 'node:crypto'
import { createInterface } from 'node:readline/promises'
import { rmSync, existsSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { homedir } from 'node:os'
import Fastify from 'fastify'
import { z } from 'zod'
import { day, minute } from '../../packages/core/index'
import { Storage } from './storage'
import { pair, type Connection } from './connector'
import { approve } from './sources'
import { allowLocation, pickLocation, serveFolders } from './folders'
import { install, stop, supervise } from './service'
import { update, version } from './updates'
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

async function configure(
  store: Storage,
  file: string,
  server: string,
  interactive: boolean,
  background = false,
  code?: string,
  access?: string,
  workspace?: string,
) {
  let c: Connection | undefined = store.get('connection')
  if ((c || existsSync(file)) && (!interactive || !c || c.server !== server || c.revoked))
    throw Error('This folder already has a worker. Use a new WDHD_HOME for another pairing.')
  const terminal = code ? undefined : createInterface({ input: process.stdin, output: process.stdout })
  const lines = terminal?.[Symbol.asyncIterator]()
  async function ask(prompt: string) {
    if (!lines) throw Error('Unexpected interactive prompt')
    process.stdout.write(prompt)
    const line = await lines.next()
    if (line.done) throw Error('Setup interrupted. Run the command again to continue.')
    return line.value.trim()
  }
  try {
    if (!c) {
      console.log('Pairing with ' + server)
      c = await pair(server, code ?? (await ask('One-time pairing code: ')))
      store.put('connection', c)
      if (background && access !== '--browse') store.put('browseDrives', false)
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
    if (background) {
      if (code) {
        if (!store.get('approvals')) store.put('approvals', [])
        if (access === '--browse') {
          store.put('browseDrives', true)
          console.log(
            'Owner dashboard can browse local folder names. Only selected project folders are monitored.',
          )
        } else if (access === '--pick') {
          try {
            const location = await pickLocation()
            if (location) allowLocation(store, path.dirname(file), location)
          } catch {
            console.warn('Folder picker unavailable. Choose a location later in Projects → Sources.')
          }
        } else if (workspace) {
          try {
            approve(store, path.dirname(file), 'workspace', workspace)
          } catch {
            console.warn('Workspace unavailable. You can approve a folder later under Projects → Sources.')
          }
        }
        return
      }
      if (!store.get('approvals')) {
        console.log(
          'Choose a workspace whose immediate folder names can appear in your private hub. Only folders you attach in Projects will be monitored.',
        )
        while (true) {
          const dir = await ask('Workspace directory (Enter to skip): ')
          if (!dir) {
            store.put('approvals', [])
            break
          }
          try {
            approve(store, path.dirname(file), 'workspace', dir)
            break
          } catch {
            console.error('Choose a valid workspace separate from your home and worker profile.')
          }
        }
      }
      return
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
    terminal?.close()
  }
}

async function main() {
  process.umask(0o077)
  const root = path.join(homedir(), '.wdhd')
  const folder = path.resolve(process.env.WDHD_HOME || path.join(root, 'worker'))
  const file = path.join(folder, 'projects.json'),
    key = path.join(folder, 'local.key')
  const cmd = process.argv[2] || 'start'
  if (cmd === 'version') return console.log(version)
  if (
    ![
      'pair',
      'setup',
      'start',
      'install',
      'update',
      'service',
      'run',
      'pause',
      'resume',
      'uninstall',
      'folder',
      'workspace',
      'repo',
      'browse',
      'clear-sources',
    ].includes(cmd) ||
    (['pair', 'setup', 'install'].includes(cmd) && !process.argv[3])
  )
    throw Error(
      'Use install SERVER_ORIGIN, workspace PATH, folder PATH, repo URL AUTHOR, clear-sources, pause, resume or uninstall',
    )
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const control = path.join(folder, 'privacy')
  if (cmd === 'service') return supervise(folder)
  if (cmd === 'uninstall') {
    if (!existsSync(path.join(folder, 'worker.cjs'))) throw Error('No installed worker in this profile.')
    await stop(folder)
    for (const name of ['worker.cjs', 'previous.cjs', 'next.cjs'])
      rmSync(path.join(folder, name), { force: true })
    console.log('Worker stopped and login startup removed. Local history and pairing retained in ' + folder)
    return
  }
  if (cmd === 'pause' || cmd === 'resume') {
    writeFileSync(control, cmd)
    console.log('Local ' + cmd + ' requested.')
    return
  }
  if (cmd === 'update') {
    if (
      !existsSync(key) ||
      !existsSync(path.join(folder, 'worker.cjs')) ||
      !existsSync(path.join(folder, 'activity.db'))
    )
      throw Error('No installed worker in this profile.')
    if (process.argv.length > 3) throw Error('Use update without arguments.')
    const existing = new Storage(path.join(folder, 'activity.db'), readFileSync(key))
    const connection: Connection | undefined = existing.get('connection')
    existing.db.close()
    if (!connection || connection.revoked) throw Error('No active pairing in this profile.')
    console.log('Updating WDHD to ' + version + ' with your existing pairing and local settings.')
    return install(folder)
  }
  if (!existsSync(key)) writeFileSync(key, randomBytes(32), { mode: 0o600, flag: 'wx' })
  const store = new Storage(path.join(folder, 'activity.db'), readFileSync(key))
  if (cmd === 'browse') {
    if (!store.get('connection')) throw Error('Install the worker first.')
    const setting = process.argv[3]
    if (setting === 'on' || setting === 'off') store.put('browseDrives', setting === 'on')
    else if (setting) allowLocation(store, folder, setting)
    else {
      const dir = await pickLocation()
      if (!dir) return
      allowLocation(store, folder, dir)
    }
    console.log('Updated folder browsing permissions in the owner dashboard.')
    return
  }
  if (cmd === 'folder' || cmd === 'workspace' || cmd === 'repo' || cmd === 'clear-sources') {
    if (!store.get('connection')) throw Error('Install the worker first.')
    if (cmd === 'clear-sources') {
      writeFileSync(control, 'pause')
      store.put('approvals', [])
      store.put('locations', [])
      store.put('browseDrives', false)
      console.log('Local pause requested. Resume after approving replacement sources.')
    } else
      approve(
        store,
        folder,
        cmd,
        process.argv[3] || '',
        process.argv[4],
        cmd === 'repo' ? process.env.WDHD_REPO_TOKEN : undefined,
      )
    console.log('Source permissions updated. Refresh Projects after the next check-in.')
    return
  }
  if (cmd !== 'start' && cmd !== 'run') {
    if (cmd === 'install')
      console.log(
        'Installing WDHD for this user with background monitoring, login startup and signed automatic updates.',
      )
    const code = cmd === 'install' ? process.argv[4] : undefined
    if (
      code !== undefined &&
      (!/^[a-f0-9]{20}$/.test(code) ||
        (process.argv.length !== 5 &&
          !(process.argv.length === 6 && ['--pick', '--browse'].includes(process.argv[5])) &&
          !(process.argv.length === 7 && process.argv[5] === '--workspace' && process.argv[6])))
    )
      throw Error('Copy a fresh install command from Workers → Pair computer.')
    await configure(
      store,
      file,
      process.argv[3],
      cmd !== 'pair',
      cmd === 'install',
      code,
      process.argv[5],
      process.argv[6],
    )
    if (cmd === 'install') {
      store.db.close()
      return install(folder)
    }
    if (cmd === 'pair') return
  }
  const c: Connection = store.get('connection')
  if (!c || c.revoked) throw Error('Pair this worker first. Use a new WDHD_HOME if previously revoked.')
  const entries = projects.parse(JSON.parse(readFileSync(file, 'utf8'))).filter((p) => p.root.trim())
  if (cmd !== 'run' && !entries.length) throw Error('Enter at least one local folder in ' + file)
  const allowed = new Set(entries.map((v) => v.id))
  if (allowed.size !== entries.length) throw Error('Duplicate project ID')
  const oldIds = new Set(Object.values(c.map))
  store.data.projects = store.data.projects.filter(
    (p) => allowed.has(p.id) || (cmd === 'run' && !oldIds.has(p.id)),
  )
  c.map = Object.fromEntries(entries.map((v) => [v.id, v.id]))
  store.put('connection', c)
  const a = new Agent(store, folder)
  if (cmd === 'run') {
    a.connector.version = version
    const privacy = () => {
      if (!existsSync(control)) return
      const action = readFileSync(control, 'utf8')
      if (action === 'pause' || action === 'resume') {
        a.setPause(action === 'pause', false)
        rmSync(control, { force: true })
      }
    }
    privacy()
    setInterval(privacy, 500)
  }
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
  if (cmd !== 'run')
    console.log('WDHD worker running. Press Ctrl+C to quit. Type pause or resume to change local privacy.')
  if (process.stdin.isTTY)
    createInterface({ input: process.stdin }).on('line', (line) => {
      if (line === 'pause' || line === 'resume') {
        a.setPause(line === 'pause', false)
        void cycle()
      }
    })
  if (cmd === 'run') {
    writeFileSync(path.join(folder, 'ready'), version)
    let updating = false
    async function check() {
      if (updating || a.scanning.size) return
      updating = true
      try {
        if (await update(folder)) {
          store.save()
          process.exit(75)
        }
      } catch {
        console.warn('Worker update unavailable. Keeping the current version.')
      } finally {
        updating = false
      }
    }
    setTimeout(check, 60000)
    setInterval(check, 3600000)
  }
  await cycle()
  if (cmd === 'run') void serveFolders(a, c)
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
