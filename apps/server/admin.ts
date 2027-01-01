import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'

const digest = (value: string) => createHash('sha256').update(value).digest()
const bearer = (request: FastifyRequest) => request.headers.authorization?.match(/^Bearer (.+)$/)?.[1] || ''
const sessionID = (request: FastifyRequest) => digest(bearer(request)).toString('hex')
const credentials = z.object({
  username: z.string().trim().min(1).max(128),
  password: z.string().nonempty(),
})
const limits = { config: { rateLimit: { max: 8, timeWindow: 60000 } } }
type Admin = { username: string; salt: Buffer; password_hash: Buffer }

// Hash the complete UTF-8 password, including leading and trailing whitespace.
// Bound concurrent memory use on small hosts. No password truncation.
let hashing = 0
async function passwordHash(password: string, salt: Buffer) {
  if (hashing >= 2) throw Object.assign(Error('Busy'), { statusCode: 429 })
  hashing++
  try {
    return await new Promise<Buffer>((resolve, reject) =>
      scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 48 * 1024 * 1024 }, (error, key) =>
        error ? reject(error) : resolve(key),
      ),
    )
  } finally {
    hashing--
  }
}
export async function registerAdmin(
  server: FastifyInstance,
  sql: Pool,
  deadline = Number(process.env.WDHD_SESSION_HANDOFF_UNTIL || 0),
) {
  await sql.query(`CREATE TABLE IF NOT EXISTS hub_admin(
   singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
   username text NOT NULL, salt bytea NOT NULL, password_hash bytea NOT NULL
 )`)
  await sql.query(`
    CREATE TABLE IF NOT EXISTS hub_sessions(
      token_hash text PRIMARY KEY, admin_salt bytea NOT NULL, expires_at timestamptz NOT NULL,
      revoked boolean NOT NULL DEFAULT false
    );
    ALTER TABLE hub_admin ADD COLUMN IF NOT EXISTS handoff_disabled boolean NOT NULL DEFAULT false;
  `)
  const current = async () =>
    (await sql.query<Admin>('select username,salt,password_hash from hub_admin where singleton')).rows[0]
  const authenticated = new WeakMap<FastifyRequest, { username: string }>()
  async function session(req: FastifyRequest) {
    if (authenticated.has(req)) return authenticated.get(req)
    const token = bearer(req)
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return
    const id = sessionID(req)
    const lookup = async () =>
      (
        await sql.query(
          'select a.username from hub_sessions s join hub_admin a on s.admin_salt=a.salt where s.token_hash=$1 and s.expires_at>now() and not s.revoked',
          [id],
        )
      ).rows[0]
    let item = await lookup()
    // During a rolling migration only, the previous hub can validate sessions that predate this table.
    if (!item && deadline > Date.now() && deadline - Date.now() <= 12 * 3600000) {
      const old = await fetch('http://wdhd-hub:8787/v1/owner/hub', {
        method: 'HEAD',
        headers: { authorization: 'Bearer ' + token },
        redirect: 'error',
        signal: AbortSignal.timeout(4000),
      })
      if (old.status === 200) {
        await sql.query(
          `
          insert into hub_sessions(token_hash,admin_salt,expires_at)
          select $1,salt,now()+interval '12 hours' from hub_admin where singleton and not handoff_disabled
          on conflict(token_hash) do nothing`,
          [id],
        )
        item = await lookup()
      } else if (old.status !== 401) throw Error('Previous hub unavailable')
    }
    if (item) authenticated.set(req, item)
    return item as { username: string } | undefined
  }
  async function login(username: string, salt: Buffer) {
    const token = randomBytes(32).toString('base64url')
    await sql.query('delete from hub_sessions where expires_at<=now()')
    const created = await sql.query(
      `
      insert into hub_sessions(token_hash,admin_salt,expires_at)
      select $1,salt,now()+interval '12 hours' from hub_admin where singleton and salt=$2`,
      [digest(token).toString('hex'), salt],
    )
    if (!created.rowCount) throw Object.assign(Error('Account changed'), { statusCode: 409 })
    return { token, username }
  }
  server.get('/v1/auth/status', async () => ({ setup: !(await current()) }))
  server.post('/v1/auth/setup', limits, async (req, res) => {
    if (await current()) return res.code(409).send()
    if (process.env.FIRST_ADMIN_IP && req.ip !== process.env.FIRST_ADMIN_IP) return res.code(403).send()
    const { username, password } = credentials.parse(req.body)
    const salt = randomBytes(32)
    const result = await sql.query(
      'insert into hub_admin(username,salt,password_hash) values ($1,$2,$3) on conflict do nothing',
      [username, salt, await passwordHash(password, salt)],
    )
    if (!result.rowCount) return res.code(409).send()
    return login(username, salt)
  })
  server.post('/v1/login', limits, async (req, res) => {
    const input = credentials.safeParse(req.body)
    if (!input.success) return res.code(401).send()
    const admin = await current()
    if (!admin) return res.code(401).send()
    const pass = await passwordHash(input.data.password, admin.salt)
    if (!timingSafeEqual(pass, admin.password_hash) || input.data.username !== admin.username)
      return res.code(401).send()
    return login(admin.username, admin.salt)
  })
  server.post('/v1/owner/account', limits, async (req, res) => {
    const { username, password, currentPassword } = credentials
      .extend({ currentPassword: z.string().nonempty() })
      .parse(req.body)
    const admin = await current()
    if (!admin || !timingSafeEqual(await passwordHash(currentPassword, admin.salt), admin.password_hash))
      return res.code(403).send()
    const salt = randomBytes(32)
    const result = await sql.query(
      'update hub_admin set username=$1,salt=$2,password_hash=$3,handoff_disabled=true where singleton and salt=$4',
      [username, salt, await passwordHash(password, salt), admin.salt],
    )
    if (!result.rowCount) return res.code(409).send()
    await sql.query('delete from hub_sessions where admin_salt=$1', [admin.salt])
    return login(username, salt)
  })
  server.post('/v1/owner/logout', async (req) => {
    await sql.query('update hub_sessions set revoked=true where token_hash=$1', [sessionID(req)])
    return { ok: true }
  })
  return session
}
