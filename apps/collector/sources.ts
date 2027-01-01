import { createHmac } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { palette } from '../../packages/core/index'
import { offer, type Binding, type Offer } from '../../packages/core/hub'
import type { Agent } from './agent'
import type { Storage, Local } from './storage'
import { repoInfo } from './history'
import { canonical, contains, excluded } from './privacy'

type Approval = { type: 'workspace' | 'folder' | 'repo'; value: string; identities: string; token?: string }
type Candidate = { offer: Offer; root: string; repo: string; identities: string; token?: string }
export type Route = { remote: string; stream?: string; p: Local }
export function approve(
  store: Storage,
  home: string,
  type: Approval['type'],
  input: string,
  identities = '',
  token?: string,
) {
  let value = input.trim().replace(/^(['"])(.*)\1$/, '$2')
  if (!value) throw Error('Enter a folder or repository URL')
  if (type === 'repo') {
    repoInfo(value)
    const u = new URL(value)
    if (u.search || u.hash || !identities.trim())
      throw Error('Use a clean repository URL and a Git author or email')
    value = u.origin + u.pathname.replace(/\.git\/?$|\/$/, '')
  } else {
    value = canonical(path.resolve(value.replace(/^~(?=[/\\]|$)/, () => homedir())))
    if (
      contains(value, canonical(homedir())) ||
      contains(value, canonical(home)) ||
      contains(canonical(home), value)
    )
      throw Error('Choose a specific workspace outside the worker profile.')
  }
  const approvals: Approval[] = store.get('approvals') || []
  store.put('approvals', [
    ...approvals.filter((a) => a.value !== value || a.type !== type),
    { type, value, identities, token },
  ])
}

// Only an opaque key and display label cross the wire. A hub cannot supply a filesystem path.
export function catalog(store: Storage, secret: string) {
  const choices = new Map<string, Candidate>()
  function add(a: Approval, value: string) {
    if (choices.size >= 1000) return
    const repo = a.type === 'repo' ? value : ''
    const root = repo ? '' : value
    if (root && canonical(root) !== root) return
    const kind = repo
      ? repoInfo(repo).gh
        ? 'GitHub'
        : 'GitLab'
      : existsSync(path.join(root, '.git'))
        ? 'Local Git'
        : 'Folder'
    const label = repo ? new URL(repo).pathname.slice(1).replaceAll('/', ' · ') : path.basename(root)
    const key = createHmac('sha256', secret).update(value).digest('hex')
    const item = offer.safeParse({ key, label, kind })
    if (item.success)
      choices.set(key, { offer: item.data, root, repo, identities: a.identities, token: a.token })
  }
  const approved: Approval[] = store.get('approvals') || []
  for (const a of approved.sort((a, b) => Number(b.type === 'folder') - Number(a.type === 'folder'))) {
    try {
      if (a.type !== 'workspace') {
        add(a, a.value)
        continue
      }
      if (canonical(a.value) !== a.value) continue
      for (const f of readdirSync(a.value, { withFileTypes: true })) {
        if (!f.isDirectory() || f.isSymbolicLink() || excluded({ exclude: '' }, f.name)) continue
        try {
          add(a, path.join(a.value, f.name))
        } catch {
          /* folder removed during discovery */
        }
      }
    } catch {
      /* A disconnected drive is unavailable until the next heartbeat. */
    }
  }
  return choices
}

export async function reconcile(
  a: Agent,
  choices: ReturnType<typeof catalog>,
  bindings: Binding[],
  legacy: string[],
) {
  const active = bindings.filter((b) => choices.has(b.source))
  const keep = new Set([...legacy, ...active.map((b) => b.id)])
  if (a.data.projects.some((p) => !keep.has(p.id))) {
    a.controller.abort()
    a.controller = new AbortController()
    for (const p of a.data.projects) {
      if (keep.has(p.id)) continue
      if (bindings.some((b) => b.id === p.id)) a.store.put('unavailable:' + p.id, p)
      a.store.put(p.id, null)
    }
    a.data.projects = a.data.projects.filter((p) => keep.has(p.id))
    a.track()
    a.store.save()
  }
  const routes: Route[] = []
  for (const b of active) {
    const src = choices.get(b.source)!
    try {
      let p = a.data.projects.find((p) => p.id === b.id)
      if (!p) {
        await a.command({
          op: 'project',
          token: src.token,
          project: {
            id: b.id,
            name: 'Source ' + b.id.slice(0, 12),
            color: palette[0],
            zone: b.zone,
            root: src.root,
            repo: src.repo,
            identities: src.identities,
            start: b.start,
            exclude: b.exclude,
            sharing: 'off',
            digest: 'off',
            channel: '',
          },
        })
        p = a.find(b.id)
        const prior: Local | undefined = a.store.get('unavailable:' + b.id)
        if (prior && prior.root === p.root && prior.repo === p.repo) {
          Object.assign(p, {
            updates: prior.updates,
            sessions: prior.sessions,
            history: prior.history,
            rev: prior.rev + 1,
          })
          a.store.save()
          a.store.put('unavailable:' + b.id, null)
        }
      }
      if (p.root !== src.root || p.repo !== src.repo) continue
      routes.push({ remote: b.project, stream: b.id, p })
    } catch {
      /* Other approved sources can still sync. */
    }
  }
  return routes
}
