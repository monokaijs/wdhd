import { registerAI } from './ai'
import { registerAdmin } from './admin'
import { registerHub, reports } from './hub'
import { WebSocketServer, WebSocket } from 'ws'
import { remember, reply } from './conversations'
import Fastify from 'fastify'
import rateLimit from '@fastify/rate-limit'
import files from '@fastify/static'
import { Pool } from 'pg'
import { App } from '@slack/bolt'
import { randomBytes, createHmac, scryptSync, timingSafeEqual, createHash } from 'node:crypto'
import { z } from 'zod'
import { defaults, reportSchema, Report, day, minute, calendar } from '../../packages/core/index'
import { api, facts, chatPrompt, fallback } from '../../packages/core/ai'
import { syncSchema, shareSchema, Sync } from '../../packages/core/sync'
import path from 'node:path'

const key = process.env.OWNER_KEY
if (!key || key.length < 32 || !process.env.DATABASE_URL)
  throw Error('Set a random OWNER_KEY (32+ characters) and DATABASE_URL')
const sql = new Pool({ connectionString: process.env.DATABASE_URL })
await sql.query(`
 CREATE TABLE IF NOT EXISTS reports(id uuid,device uuid,rev bigint,body jsonb NOT NULL,updated timestamptz DEFAULT now(),PRIMARY KEY(id,device));
 CREATE TABLE IF NOT EXISTS projects(id uuid PRIMARY KEY, channel text UNIQUE,digest text,ai jsonb,token text UNIQUE,pass text,last_digest text);
 ALTER TABLE projects ADD COLUMN IF NOT EXISTS link_seed text;
 ALTER TABLE projects ADD COLUMN IF NOT EXISTS controller uuid;
 CREATE TABLE IF NOT EXISTS jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),project uuid,payload jsonb,answer text,created timestamptz DEFAULT now(),claimed uuid);
`)
const server = Fastify({ bodyLimit: 16 * 1024 * 1024, trustProxy: process.env.TRUST_PROXY === 'true' })
await server.register(rateLimit, {
  max: 120,
  timeWindow: 60000,
  // Computers behind one router should not use up the owner's dashboard request budget.
  keyGenerator(req) {
    const route = req.routeOptions.url || ''
    const group = route.startsWith('/v1/worker/')
      ? 'worker'
      : route.startsWith('/v1/owner/')
        ? 'owner'
        : route.startsWith('/v1/')
          ? 'api'
          : 'static'
    return req.ip + ':' + group
  },
})
server.setErrorHandler((e: any, _req, res) =>
  res
    .code(e.statusCode || 400)
    .send({ error: e.code === '23505' ? 'Channel is already bound' : 'Request rejected' }),
)
server.addHook('onSend', async (req, res, payload) => {
  res
    .header('Referrer-Policy', 'no-referrer')
    .header('X-Frame-Options', 'DENY')
    .header('X-Content-Type-Options', 'nosniff')
    .header('Cache-Control', 'no-store')
  return payload
})
const digest = (s: string) => createHash('sha256').update(s).digest()
const owner = (req: any) =>
  timingSafeEqual(digest(req.headers.authorization || ''), digest('Bearer ' + key))
const legacyRoutes = new Set(['sync', 'claim', 'answer', 'share'].map((op) => '/v1/owner/' + op))
server.addHook('onRequest', async (req, res) => {
  const route = req.routeOptions.url
  if (route?.startsWith('/v1/owner/') && !(legacyRoutes.has(route) && owner(req)) && !(await session(req)))
    return res.code(401).send({ error: 'Unauthorized' })
})
const session = await registerAdmin(server, sql)
await registerHub(server, sql, session)
const hubAI = await registerAI(server, sql, process.env.HUB_AI_SECRET || key, project)
const wake = new WebSocketServer({ noServer: true, maxPayload: 128 })
server.server.on('upgrade', (req, socket, head) => {
  if (req.url !== '/v1/wake' || !owner(req)) {
    socket.destroy()
    return
  }
  wake.handleUpgrade(req, socket, head, (s) => {
    s.on('error', () => s.terminate())
  })
})
const derive = (seed: string) =>
  createHmac('sha256', key)
    .update('report/' + seed)
    .digest('base64url')
async function project(id: string) {
  return reportSchema.parse((await reports(sql, id))[0])
}
async function share(token: string, passcode: string) {
  const r = (await sql.query('select * from projects where token=$1', [digest(token).toString('hex')]))
    .rows[0]
  if (!r || (r.pass && !timingSafeEqual(scryptSync(passcode, token, 32), Buffer.from(r.pass, 'hex'))))
    return
  return r
}
server.get('/health', async () => {
  await sql.query('select 1')
  return { ok: true }
})
server.post('/v1/owner/sync', async (req) => {
  const b = syncSchema.parse(req.body),
    conn = await sql.connect()
  try {
    await conn.query('begin')
    const result = await conn.query(
      'insert into reports(id,device,rev,body) values($1,$2,$3,$4) on conflict(id,device) do update set body=excluded.body,updated=now(),rev=excluded.rev where reports.rev<excluded.rev',
      [b.report.id, b.device, b.rev, b.report],
    )
    if (result.rowCount)
      await conn.query(
        'insert into projects(id,channel,digest,ai,controller) values($1,$2,$3,$4,$5) on conflict(id) do update set channel=excluded.channel,digest=excluded.digest,ai=excluded.ai,controller=excluded.controller where projects.controller is null or projects.controller=excluded.controller',
        [b.report.id, b.channel || null, b.digest, b.ai, b.device],
      )
    await conn.query('commit')
    return { ok: true }
  } catch (e) {
    await conn.query('rollback')
    throw e
  } finally {
    conn.release()
  }
})
server.post('/v1/owner/share', async (req) => {
  const { id, mode, passcode } = shareSchema.parse(req.body)
  if (mode === 'guarded' && passcode.length < 8) throw Error()
  const seed = randomBytes(32).toString('hex')
  const token = mode === 'off' ? '' : derive(seed)
  const r = await sql.query('update projects set token=$2,pass=$3,link_seed=$4 where id=$1', [
    id,
    token ? digest(token).toString('hex') : null,
    mode === 'guarded' ? scryptSync(passcode, token, 32).toString('hex') : null,
    token ? seed : null,
  ])
  if (!r.rowCount) throw Error()
  return { token }
})
server.post('/v1/owner/claim', async (req) => {
  const { device } = z.object({ device: z.string().uuid() }).parse(req.body)
  const job = await sql.query(
    "update jobs set claimed=$1 where id=(select id from jobs where claimed is null and created>now()-interval '15 seconds' and project in (select id from reports where device=$1) order by created limit 1 for update skip locked) returning id,project,payload",
    [device],
  )
  return job.rows[0] || {}
})
server.post('/v1/owner/answer', async (req) => {
  const v = z
    .object({ device: z.string().uuid(), id: z.string().uuid(), answer: z.string().max(6000) })
    .parse(req.body)
  await sql.query('update jobs set answer=$1 where id=$2 and claimed=$3', [v.answer, v.id, v.device])
  return { ok: true }
})
type Binding = {
  id: string
  ai: Sync['ai']
  channel: string
  digest: string
  profile?: unknown
  controller?: string | null
}
async function ask(binding: Binding, question: string, thread = '') {
  const p = await project(binding.id),
    settings = { ...defaults, ...binding.ai }
  const payload = { report: facts(p), previousQuestions: remember(p.id, thread, question), question }
  try {
    if (binding.profile && !binding.controller) {
      const config = await hubAI()
      if (config === null) return fallback(p)
      if (config)
        return await api(
          { ...defaults, provider: config.provider, model: config.model },
          config.key,
          chatPrompt(defaults.chat),
          JSON.stringify(payload),
        )
    }
    if (settings.provider === 'codex') {
      const { id } = (
        await sql.query('insert into jobs(project,payload) values($1,$2) returning id', [p.id, payload])
      ).rows[0]
      try {
        for (const socket of wake.clients) if (socket.readyState === WebSocket.OPEN) socket.send('ready')
        for (let i = 0; i < 120; i++) {
          await new Promise((r) => setTimeout(r, 500))
          const job = (await sql.query('select answer,claimed from jobs where id=$1', [id])).rows[0]
          if (job?.answer) return job.answer
          if (i > 12 && !job?.claimed) break
        }
      } finally {
        await sql.query('delete from jobs where id=$1', [id])
      }
    } else if (settings.provider !== 'off') {
      const secret =
        settings.provider === 'openai' ? process.env.OPENAI_API_KEY : process.env.ANTHROPIC_API_KEY
      return await api(settings, secret || '', chatPrompt(settings.chat), JSON.stringify(payload))
    }
  } catch {
    /* Answer with verified totals even if the provider is offline. */
  }
  return fallback(p)
}
const access = z.object({
  token: z.string().min(20).max(100),
  passcode: z.string().max(128).default(''),
  thread: z.string().uuid().optional(),
  question: z.string().trim().min(1).max(3000).optional(),
})
server.post('/v1/report', { config: { rateLimit: { max: 20, timeWindow: 60000 } } }, async (req, res) => {
  const { token, passcode, thread, question } = access.parse(req.body)
  const r = await share(token, passcode)
  if (!r) return res.code(401).send({ error: 'Link unavailable or passcode required' })
  if (!question) return project(r.id)
  const answer = await ask(r, question, thread ? token + thread : '')
  if (!(await share(token, passcode))) return res.code(401).send()
  return { answer }
})
await server.register(files, { root: path.resolve('apps/web/out') })
await server.listen({ host: process.env.HOST || '127.0.0.1', port: Number(process.env.PORT || 8787) })
console.log('WDHD reporting server ready')
setInterval(
  () => void sql.query("delete from jobs where created<now()-interval '3 minutes'").catch(() => {}),
  60000,
)
if (process.env.SLACK_BOT_TOKEN && process.env.SLACK_APP_TOKEN) {
  const bot = new App({
    token: process.env.SLACK_BOT_TOKEN,
    appToken: process.env.SLACK_APP_TOKEN,
    socketMode: true,
  })
  const clean = (s: string) =>
    s.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]!).slice(0, 3900)
  bot.event('app_mention', async ({ event, body, say }) => {
    const channel = body.team_id + ':' + event.channel
    const find = async () => (await sql.query('select * from projects where channel=$1', [channel])).rows[0]
    const question = event.text
      .replace(/<@[^>]+>/g, '')
      .trim()
      .slice(0, 2000)
    const thread = event.thread_ts || event.ts
    await reply(
      {
        channel,
        question,
        thread,
        send: async (answer) => {
          await say({ text: clean(answer), thread_ts: thread, unfurl_links: false, unfurl_media: false })
        },
      },
      find,
      async (b, q, t) => {
        if (/^(chart|timechart)$/i.test(q)) return chart(await project(b.id))
        if (/^(link|report|dashboard)$/i.test(q)) {
          if (!b.link_seed || !process.env.PUBLIC_URL) return 'No web report is enabled.'
          const token = derive(b.link_seed)
          if (digest(token).toString('hex') !== b.token)
            return 'Ask the project owner to regenerate the link.'
          return process.env.PUBLIC_URL + '/#report/' + token
        }
        return ask(b, q, t)
      },
    )
  })
  function chart(p: Report) {
    return (
      p.name +
      ' · Last 7 days\n' +
      facts(p)
        .days.slice(-7)
        .map(
          (d) =>
            d.date +
            '  ' +
            '▰'.repeat(d.total.includes('h') ? Math.min(18, parseInt(d.total)) : 0) +
            ' ' +
            d.total +
            ' (' +
            d.estimated +
            ' estimated)',
        )
        .join('\n')
    )
  }
  await bot.start()
  setInterval(async () => {
    try {
      for (const b of (
        await sql.query("select * from projects where channel is not null and digest<>'off'")
      ).rows) {
        const p = await project(b.id),
          now = Date.now(),
          today = day(now, p.zone),
          start = calendar(p.zone, 1)[0].start
        if (
          now - start < 17 * 60 * minute ||
          b.last_digest === today ||
          (b.digest === 'weekly' && new Date(today).getUTCDay() !== 5)
        )
          continue
        if (
          !(await sql.query('select 1 from projects where id=$1 and channel=$2', [b.id, b.channel]))
            .rowCount
        )
          continue
        await bot.client.chat.postMessage({
          channel: b.channel.split(':')[1],
          text: clean(chart(p) + '\n' + (p.updates[0]?.text || '')),
        })
        await sql.query('update projects set last_digest=$1 where id=$2', [today, b.id])
      }
    } catch {
      console.warn('Slack digest unavailable')
    }
  }, 60000)
}
