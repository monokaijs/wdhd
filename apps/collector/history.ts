import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'
import { Project, Session, dateAt, minute, Span, day } from '../../packages/core/index'
import { words, excluded, contains } from './privacy'
import fs from 'node:fs'
import path from 'node:path'
const run = promisify(execFile)
export const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 24)
export type Evidence = { id: string; at: number; title: string; kind: string; sha?: string }
export function repoInfo(url: string) {
  const u = new URL(url)
  const slug = u.pathname.slice(1).replace(/\.git\/?$|\/$/, '')
  if (
    !['github.com', 'gitlab.com'].includes(u.host) ||
    u.protocol !== 'https:' ||
    u.username ||
    u.password ||
    !/^([\w.-]+\/)+[\w.-]+$/.test(slug)
  )
    throw Error('Use a GitHub.com or GitLab.com repository URL')
  const gh = u.host === 'github.com'
  return {
    gh,
    base: gh
      ? 'https://api.github.com/repos/' + slug
      : 'https://gitlab.com/api/v4/projects/' + encodeURIComponent(slug),
  }
}
async function git(p: Project, args: string[], signal: AbortSignal) {
  if (
    !p.root ||
    !fs.existsSync(path.join(p.root, '.git')) ||
    !contains(p.root, fs.realpathSync(path.join(p.root, '.git'))) ||
    !fs.statSync(path.join(p.root, '.git')).isDirectory()
  )
    return ''
  return (
    await run('git', ['-C', p.root, '--no-pager', '-c', 'core.fsmonitor=false', ...args], {
      maxBuffer: 32 * 1024 * 1024,
      signal,
      timeout: 30000,
    })
  ).stdout.trim()
}
export async function local(p: Project, signal: AbortSignal) {
  const ids = words(p.identities)
  if (!ids.length) {
    const email = await git(p, ['config', 'user.email'], signal).catch(() => '')
    if (email) ids.push(email.toLowerCase())
  }
  const log = await git(
    p,
    [
      'log',
      '--branches',
      '--remotes',
      '--no-merges',
      '--since=' + new Date(dateAt(p.start, p.zone)).toISOString(),
      '--format=%H%x09%at%x09%ae%x09%an%x09%s',
    ],
    signal,
  )
  return log.split('\n').flatMap((line) => {
    const [sha, at, email, user, title] = line.split('\t')
    return sha && [email, user].some((v) => ids.includes(v.toLowerCase()))
      ? [{ id: sha, sha, at: Number(at) * 1000, title: title || '', kind: 'Commit' }]
      : []
  })
}
export async function diff(p: Project, sha: string, signal: AbortSignal) {
  if (!/^[a-f0-9]{40,64}$/.test(sha)) return ''
  const args = ['show', '--format=', '--no-ext-diff', '--no-textconv', '--no-renames']
  const files = (await git(p, [...args, '--name-only', sha], signal))
    .split('\n')
    .filter((f) => f && !excluded(p, f) && !f.startsWith(':') && !/[?*\[\]]/.test(f))
    .slice(0, 8)
  return files.length ? (await git(p, [...args, '-U1', sha, '--', ...files], signal)).slice(0, 8500) : ''
}
export async function remote(p: Project, token: string, signal: AbortSignal) {
  const { gh, base } = repoInfo(p.repo),
    ids = words(p.identities)
  const since = new Date(dateAt(p.start, p.zone)).toISOString()
  if (!ids.length) throw Error('Add a Git username or email for remote history')
  const out: Evidence[] = []
  const read = async (route: string, consume: (item: any) => void) => {
    for (let page = 1; ; page++) {
      const url = new URL(base + '/' + route)
      url.searchParams.set('page', String(page))
      url.searchParams.set('per_page', '100')
      const res = await fetch(url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
        redirect: 'error',
        headers: token ? (gh ? { Authorization: 'Bearer ' + token } : { 'PRIVATE-TOKEN': token }) : {},
      })
      if (!res.ok) throw Error('Repository provider returned ' + res.status)
      const data: any = await res.json()
      data.forEach(consume)
      if (data.length < 100) break
    }
  }
  const mine = (...v: any[]) => v.some((x) => x && ids.includes(String(x).toLowerCase()))
  await read(
    (gh ? 'commits?' : 'repository/commits?all=true&') + 'since=' + encodeURIComponent(since),
    (c) => {
      if (!mine(c.author?.login, c.commit?.author?.email, c.author_email, c.author_name)) return
      const sha = c.sha || c.id
      out.push({
        id: sha,
        sha,
        at: Date.parse(c.commit?.author.date || c.authored_date),
        title: (c.commit?.message || c.title || '').split('\n')[0],
        kind: 'Commit',
      })
    },
  )
  const reviews: string[] = []
  for (const route of gh
    ? ['issues?state=all&since=']
    : ['issues?scope=all&updated_after=', 'merge_requests?scope=all&updated_after=']) {
    await read(route + encodeURIComponent(since), (v) => {
      const pr = gh ? !!v.pull_request : route.startsWith('merge')
      if (mine(v.user?.login, v.author?.username))
        out.push({
          id: hash(v.web_url || v.html_url),
          at: Date.parse(v.created_at),
          kind: pr ? 'Merge request' : 'Issue',
          title: v.title,
        })
      if (pr) reviews.push(gh ? 'pulls/' + v.number + '/reviews' : 'merge_requests/' + v.iid + '/notes')
    })
  }
  for (const route of reviews)
    await read(route, (r) => {
      if (!r.system && mine(r.user?.login, r.author?.username))
        out.push({
          id: hash(route + '/' + r.id),
          at: Date.parse(r.submitted_at || r.created_at),
          kind: 'Review',
          title: 'Code review',
        })
    })
  return out
}
export function clusters(p: Project, events: Evidence[], privacy: Span[], now = Date.now()) {
  const start = dateAt(p.start, p.zone)
  const sorted = [...new Map(events.map((e) => [e.id, e])).values()]
    .filter((e) => e.at >= start && e.at <= now && !privacy.some((b) => e.at >= b.start && e.at < b.end))
    .sort((a, b) => a.at - b.at)
  const groups: Evidence[][] = []
  for (const e of sorted) {
    const last = groups.at(-1)
    if (
      !last ||
      e.at - last.at(-1)!.at > 45 * minute ||
      e.at - last[0].at > 3 * 60 * minute ||
      day(e.at, p.zone) !== day(last[0].at, p.zone) ||
      privacy.some((b) => b.start < e.at && b.end > last.at(-1)!.at)
    )
      groups.push([e])
    else last.push(e)
  }
  return groups.map((group) => {
    const end = group.at(-1)!.at,
      id = hash(p.id + '|' + group[0].id)
    const ms = group.length === 1 ? (group[0].sha ? 20 : 0) * minute : end - group[0].at + 15 * minute
    const session: Session = {
      id,
      start: Math.max(start, end - ms),
      end,
      kind: 'estimated',
      source: 'History',
      confidence: group.length > 1 ? 'medium' : 'low',
    }
    return { group, id, session }
  })
}

// Non-Git folders provide last-modified evidence, never a complete edit history.
export async function folderHistory(p: Project, signal: AbortSignal) {
  if (!p.root || p.repo || fs.existsSync(path.join(p.root, '.git'))) return []
  const after = dateAt(p.start, p.zone),
    out: Evidence[] = []
  async function visit(dir: string) {
    for (const f of await fs.promises.readdir(dir, { withFileTypes: true })) {
      signal.throwIfAborted()
      const file = path.join(dir, f.name),
        rel = path.relative(p.root, file)
      if (f.isSymbolicLink() || excluded(p, rel) || !contains(p.root, fs.realpathSync.native(file)))
        continue
      if (f.isDirectory()) {
        await visit(file)
        continue
      }
      if (!f.isFile()) continue
      const at = Math.floor((await fs.promises.stat(file)).mtimeMs)
      if (at >= after)
        out.push({ id: hash(rel + '|' + at), at, title: 'File edited', kind: 'File modification' })
    }
  }
  await visit(p.root)
  return out
}
