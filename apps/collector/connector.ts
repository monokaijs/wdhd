import { hostname } from 'node:os'
import { catalog, reconcile, type Route } from './sources'
import { offer } from '../../packages/core/hub'
import type { Agent } from './agent'
import { projection } from './privacy'
import { grant, instruction, type Grant } from '../../packages/core/hub'
import { z } from 'zod'

export type Connection = Grant & {
  server: string
  map: Record<string, string>
  scanned: number
  desktop?: boolean
  revoked?: boolean
}
export async function pair(server: string, code: string): Promise<Connection> {
  const u = new URL(server)
  if (
    u.origin !== server ||
    (u.protocol !== 'https:' &&
      !(u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname)))
  )
    throw Error('Enter an HTTPS server origin without a trailing slash')
  const response = await fetch(server + '/v1/pair', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      code: code.trim(),
      host: hostname()
        .replace(/[\p{C}]/gu, '')
        .slice(0, 64),
    }),
  })
  if (!response.ok) throw Error('Code expired or invalid. Create another pairing code in the hub.')
  return { ...grant.parse(await response.json()), server, map: {}, scanned: 0 }
}

export class Connector {
  version = ''
  private issue = false
  private initial = true
  private busy = false
  private sent = new Map<string, number>()
  private connected = false
  private connection?: Connection
  private cancel = new AbortController()
  constructor(private agent: Agent) {
    this.connection = agent.store.get('connection')
  }
  get status() {
    const c = this.connection
    return c
      ? {
          projects: c.projects.map(({ id, name }) => ({ id, name })),
          server: c.server,
          map: c.map,
          online: this.connected,
          revoked: c.revoked,
        }
      : undefined
  }
  async command(b: any) {
    const a = this.agent
    if (a.preview) throw Error('Pair from the desktop app')
    if (b.op === 'worker-pair') {
      if (this.connection || a.settings.server) throw Error('Disconnect the existing server first')
      this.connection = await pair(b.server, b.code)
      if (!this.connection.projects.length && b.offerProjects) this.connection.desktop = true
    } else if (b.op === 'worker-map') {
      const c = this.connection
      if (!c) throw Error('Pair a worker first')
      const map = z.record(z.string().uuid(), z.string().uuid()).parse(b.map)
      if (new Set(Object.values(map)).size !== Object.keys(map).length)
        throw Error('Use one project per folder')
      for (const [id, local] of Object.entries(map)) {
        a.find(local)
        if (!c.projects.some((x) => x.id === id)) throw Error('Unassigned project')
        if (c.map[id] !== local) a.mark(a.find(local))
      }
      for (const [id, local] of Object.entries(c.map))
        if (map[id] !== local) throw Error('Re-pair to change a previously assigned project')
      c.map = map
    } else if (b.op === 'worker-disconnect') {
      this.cancel.abort()
      this.cancel = new AbortController()
      this.connection = undefined
      this.connected = false
      if (a.data.remotePause) {
        a.setPause(true, false)
        a.setPause(false, true)
      }
    }
    a.store.put('connection', this.connection ?? null)
    this.sent.clear()
    void this.poll()
  }
  async poll(heartbeatOnly = false) {
    const a = this.agent,
      c = this.connection
    if (!c || c.revoked || this.busy || a.preview) return
    this.busy = true
    const abort = this.cancel.signal
    const send = async (route: string, body: any) => {
      const r = await fetch(c.server + '/v1/worker/' + route, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + c.token, 'content-type': 'application/json' },
        redirect: 'error',
        body: JSON.stringify(body),
        signal: AbortSignal.any([
          abort,
          AbortSignal.timeout(12000),
          ...(route === 'sync' ? [a.controller.signal] : []),
        ]),
      })
      abort.throwIfAborted()
      if (r.status === 401) {
        c.revoked = true
        a.store.put('connection', c)
        a.setPause(true, false)
        a.setPause(false, true)
      }
      if (!r.ok) throw Error('Worker offline')
      return r.json()
    }
    try {
      const projects: Route[] = heartbeatOnly
        ? []
        : Object.entries(c.map).map(([remote, id]) => ({ remote, p: a.find(id) }))
      const ack = !!a.data.remotePause
      const choices = this.version && !a.paused ? catalog(a.store, c.token) : new Map()
      const desktop =
        c.desktop && !a.paused
          ? a.data.projects.flatMap((p) => {
              const r = offer.safeParse({ key: p.id, label: p.name, kind: 'Desktop', since: p.start })
              return r.success ? [r.data] : []
            })
          : []
      const version = this.version || (c.desktop ? 'desktop' : undefined)
      const command = instruction.parse(
        await send('poll', {
          ack,
          local: a.locallyPaused,
          scanned: c.scanned,
          version,
          catalog:
            version && !a.paused
              ? [...desktop, ...Array.from(choices.values(), (s) => s.offer)]
              : undefined,
          issue: this.issue || projects.some(({ p }) => p.status.startsWith('Scan incomplete')),
        }),
      )
      abort.throwIfAborted()
      this.connected = true
      if (command.paused !== ack) a.setPause(command.paused, true)
      if (a.paused || ack || heartbeatOnly) return
      if (version && command.bindings) {
        const links = command.bindings.filter((b) => b.device === c.device)
        const routes = c.desktop
          ? links
              .filter((b) => desktop.some((d) => d.key === b.source))
              .map((b) => ({ remote: b.project, stream: b.id, p: a.find(b.source) }))
          : await reconcile(a, choices, links, Object.values(c.map))
        this.issue =
          routes.length !== links.length || routes.some((r) => r.p.status.startsWith('Scan incomplete'))
        projects.push(...routes)
        if (this.initial && this.version) {
          this.initial = false
          a.track()
          for (const { p } of routes) void a.scan(p).catch(() => {})
        }
      }
      if (command.scan > c.scanned && projects.length && !a.scanning.size) {
        for (const { p } of projects) {
          p.lastScan = 0
          await a.scan(p)
          if (a.paused || abort.aborted) return
        }
        c.scanned = command.scan
        a.store.put('connection', c)
      }
      for (const { p, remote, stream } of projects) {
        if (a.paused || abort.aborted) return
        if (this.sent.get(stream || remote) === p.rev) continue
        const rev = p.rev,
          report = projection(a.view(p), a.deny(p), a.data.privacy)
        await send('sync', { rev: Math.max(1, rev), stream, report: { ...report, id: remote } })
        this.sent.set(stream || remote, rev)
      }
    } catch {
      this.connected = false
    } finally {
      this.busy = false
    }
  }
}
