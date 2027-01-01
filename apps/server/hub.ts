import { readFile } from 'node:fs/promises'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { mergeReports, reportSchema, Report, hour, defaults } from '../../packages/core/index'
import { snapshot } from '../../packages/core/desk'
import { identity, manualSchema, Manual } from '../../packages/core/hub'

const hash = (s: string) => createHash('sha256').update(s).digest('hex')
const secret = () => randomBytes(32).toString('base64url')
const sessions = new Map<string, number>()
const bearer = (req: FastifyRequest) => req.headers.authorization?.match(/^Bearer (.+)$/)?.[1] || ''
export function signedIn(req: FastifyRequest) {
  return (sessions.get(hash(bearer(req))) || 0) > Date.now()
}

export async function reports(sql: Pool, id?: string, personal = false) {
  const [sources, meta, entries] = await Promise.all([
    sql.query('select body from reports where $1::uuid is null or id=$1 order by updated', [id ?? null]),
    sql.query(
      'select id,profile,token is not null as enabled,pass is not null as guarded from projects where $1::uuid is null or id=$1',
      [id ?? null],
    ),
    sql.query('select body from manual_work where ($1::uuid is null or project=$1) and ($2 or shared)', [
      id ?? null,
      personal,
    ]),
  ])
  const items: Manual[] = entries.rows.map((r) => r.body)
  return meta.rows.map((m) => {
    const list: Report[] = sources.rows.map((r) => r.body).filter((b) => b.id === m.id)
    const head = m.profile || identity.parse(list.at(-1))
    const extra: Report = { ...head, sessions: [], updates: [] }
    for (const v of items.filter((x) => x.project === m.id)) {
      extra.sessions.push({
        id: v.id,
        start: v.start,
        end: v.end,
        source: 'Manual',
        kind: 'manual',
        confidence: 'high',
      })
      extra.updates.push({ id: v.id, title: 'Manual work', text: v.description, at: v.end, type: 'Work' })
    }
    const report = mergeReports([...list, extra])
    return { ...report, sharing: m.enabled ? (m.guarded ? 'guarded' : 'public') : 'off' }
  })
}
export async function registerHub(
  server: FastifyInstance,
  sql: Pool,
  owner: (req: FastifyRequest) => boolean,
) {
  await sql.query(`
 ALTER TABLE projects ADD COLUMN IF NOT EXISTS profile jsonb;
 CREATE TABLE IF NOT EXISTS invites(code text primary key,name text not null,projects uuid[] not null,expires timestamptz);
 CREATE TABLE IF NOT EXISTS workers(id uuid primary key,token text unique,name text,projects uuid[],seen timestamptz,paused boolean default false,local boolean default false,ack boolean default false,scan integer default 0,scanned integer default 0,issue boolean default false);
 CREATE TABLE IF NOT EXISTS manual_work(id uuid primary key,project uuid references projects(id),body jsonb not null,shared boolean not null);
 CREATE TABLE IF NOT EXISTS displays(slot int primary key,token text unique,names boolean,zone text);
 ALTER TABLE displays ADD COLUMN IF NOT EXISTS titles boolean NOT NULL DEFAULT false;
 `)
  server.post('/v1/login', { config: { rateLimit: { max: 8, timeWindow: 60000 } } }, async (req, res) => {
    if (!owner(req)) return res.code(401).send()
    for (const [id, end] of sessions) if (end < Date.now()) sessions.delete(id)
    const token = secret()
    sessions.set(hash(token), Date.now() + 12 * hour)
    return { token }
  })
  server.get('/v1/owner/download', async (_, res) => {
    const file = await readFile('out/wdhd-worker.cjs')
    return res
      .header('Content-Disposition', 'attachment; filename="wdhd-worker.cjs"')
      .type('application/octet-stream')
      .send(file)
  })
  server.post('/v1/owner/logout', async (req) => {
    sessions.delete(hash(bearer(req)))
    return { ok: true }
  })
  server.get('/v1/owner/hub', async () => {
    const projects = await reports(sql, undefined, true)
    const sources = (await sql.query('select device,body from reports order by updated desc')).rows.map(
      (row) => ({ device: row.device, report: row.body }),
    )
    const machines = (
      await sql.query(
        'select id,name,projects,paused,local,ack,issue,scan>scanned as "scanPending",token is null as revoked, coalesce(floor(extract(epoch from seen)*1000),0)::float8 as seen from workers order by name',
      )
    ).rows
    const manual = (
      await sql.query("select body from manual_work order by (body->>'start')::bigint desc")
    ).rows.map((r) => r.body)
    const display = (await sql.query('select 1 from displays')).rowCount === 1
    return { projects, machines, manual, display, sources }
  })
  server.post('/v1/owner/project', async (req) => {
    const v = identity.parse(req.body)
    const ai = {
      provider: ['claude', 'openai'].includes(process.env.HUB_AI_PROVIDER || '')
        ? process.env.HUB_AI_PROVIDER
        : 'off',
      model: process.env.HUB_AI_MODEL || '',
      chat: defaults.chat,
    }
    await sql.query('insert into projects(id,profile,digest,ai) values($1,$2,$3,$4)', [v.id, v, 'off', ai])
    return v
  })
  server.post('/v1/owner/manual', async (req) => {
    const v = manualSchema.parse(req.body)
    await sql.query(
      'insert into manual_work(id,project,body,shared) values($1,$2,$3,$4) on conflict(id) do update set project=excluded.project, body=excluded.body,shared=excluded.shared',
      [v.id, v.project, v, v.shared],
    )
    return { ok: true }
  })
  server.post('/v1/owner/remove-entry', async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.body)
    await sql.query('delete from manual_work where id=$1', [id])
    return { ok: true }
  })
  server.post('/v1/owner/invite', async (req) => {
    const { name, projects } = z
      .object({
        name: z.string().trim().min(1).max(64),
        projects: z.array(z.string().uuid()).min(1).max(100),
      })
      .parse(req.body)
    if (
      (await sql.query('select id from projects where id=any($1::uuid[])', [projects])).rowCount !==
      projects.length
    )
      throw Error()
    const code = randomBytes(10).toString('hex')
    await sql.query('delete from invites where expires<now()')
    await sql.query("insert into invites values($1,$2,$3,now()+interval '10 minutes')", [
      hash(code),
      name,
      projects,
    ])
    return { code }
  })
  server.post('/v1/pair', { config: { rateLimit: { max: 10, timeWindow: 60000 } } }, async (req, res) => {
    const { code } = z.object({ code: z.string().min(12).max(128) }).parse(req.body)
    const device = randomUUID(),
      token = secret()
    const row = (
      await sql.query(
        `with claimed as (delete from invites where code=$1 and expires>now() returning name,projects)
 insert into workers(id,token,name,projects) select $2,$3,name,projects from claimed returning projects`,
        [hash(code), device, hash(token)],
      )
    ).rows[0]
    if (!row) return res.code(401).send()
    const projects = await Promise.all(
      row.projects.map(async (id: string) => identity.parse((await reports(sql, id))[0])),
    )
    return { device, token, projects }
  })
  server.post('/v1/owner/control', async (req) => {
    const { id, action } = z
      .object({ id: z.string().uuid(), action: z.enum(['pause', 'resume', 'rescan', 'revoke']) })
      .parse(req.body)
    const change = {
      pause: 'paused=true',
      resume: 'paused=false',
      rescan: 'scan=scan+1',
      revoke: 'token=null, paused=true',
    }[action]
    const r = await sql.query('update workers set ' + change + ' where id=$1 and token is not null', [id])
    if (!r.rowCount) throw Error()
    return { ok: true }
  })
  server.post('/v1/worker/poll', async (req, res) => {
    const v = z
      .object({
        local: z.boolean(),
        ack: z.boolean(),
        scanned: z.number().int().nonnegative(),
        issue: z.boolean(),
      })
      .parse(req.body)
    const r = await sql.query(
      'update workers set seen=now(),local=$2,ack=$3,scanned=least(scan,$4),issue=$5 where token=$1 returning paused,scan',
      [hash(bearer(req)), v.local, v.ack, v.scanned, v.issue],
    )
    return r.rows[0] || res.code(401).send()
  })
  server.post('/v1/worker/sync', async (req, res) => {
    const { report, rev } = z
      .object({ report: reportSchema, rev: z.number().int().positive() })
      .parse(req.body)
    const auth = hash(bearer(req))
    const row = (
      await sql.query('select id from workers where token=$1 and $2=any(projects) and not paused', [
        auth,
        report.id,
      ])
    ).rows[0]
    if (!row) return res.code(403).send()
    const profile = identity.parse((await reports(sql, report.id))[0])
    await sql.query(
      `insert into reports(id,device,rev,body)
 select $1,id,$3,$4 from workers where token=$2 and $1=any(projects) and not paused
 on conflict(id,device) do update set rev=excluded.rev,body=excluded.body,updated=now() where reports.rev<excluded.rev`,
      [report.id, auth, rev, { ...report, ...profile }],
    )
    return { ok: true }
  })
  server.post('/v1/owner/display', async (req) => {
    const data = z
      .object({
        names: z.boolean(),
        titles: z.boolean().default(false),
        enabled: z.boolean(),
        zone: identity.shape.zone,
      })
      .parse(req.body)
    if (!data.enabled) {
      await sql.query('delete from displays')
      return { token: '' }
    }
    const token = secret()
    await sql.query(
      'insert into displays(slot,token,names,zone,titles) values(1,$1,$2,$3,$4) on conflict(slot) do update set token=excluded.token,names=excluded.names,zone=excluded.zone,titles=excluded.titles',
      [hash(token), data.names, data.zone, data.names && data.titles],
    )
    return { token }
  })
  server.get('/v1/display', async (req, res) => {
    const row = (
      await sql.query('select names,zone,titles from displays where token=$1', [hash(bearer(req))])
    ).rows[0]
    if (!row) return res.code(401).send()
    const paused = (
      await sql.query('select 1 from workers where token is not null and (paused or local or ack) limit 1')
    ).rowCount
    const projects = paused ? [] : await reports(sql, undefined, true)
    return snapshot(
      projects,
      !!paused,
      false,
      row.names,
      [],
      Date.now(),
      row.zone,
      row.titles
        ? (i) => {
            const manual = new Set(projects[i].sessions.filter((s) => s.kind === 'manual').map((s) => s.id))
            return projects[i].updates.filter((u) => !manual.has(u.id))
          }
        : undefined,
    )
  })
}
