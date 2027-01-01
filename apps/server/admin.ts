import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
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
export async function registerAdmin(server: FastifyInstance, sql: Pool, ownerKey: string) {
  await sql.query(`CREATE TABLE IF NOT EXISTS hub_admin(
   singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
   username text NOT NULL, salt bytea NOT NULL, password_hash bytea NOT NULL
 )`)
  const sessions = new Map<string, { username: string; expires: number }>()
  const setupCode = createHmac('sha256', ownerKey).update('wdhd/first-admin').digest('base64url')
  const current = async () =>
    (await sql.query<Admin>('select username,salt,password_hash from hub_admin where singleton')).rows[0]
  const session = (req: FastifyRequest) => {
    const id = sessionID(req),
      item = sessions.get(id)
    if (item && item.expires > Date.now()) return item
    sessions.delete(id)
  }
  function login(username: string) {
    for (const [id, item] of sessions) if (item.expires <= Date.now()) sessions.delete(id)
    const token = randomBytes(32).toString('base64url')
    sessions.set(digest(token).toString('hex'), { username, expires: Date.now() + 12 * 3600000 })
    return { token, username }
  }
  server.get('/v1/auth/status', async () => ({ setup: !(await current()) }))
  server.post('/v1/auth/setup', limits, async (req, res) => {
    if (await current()) return res.code(409).send()
    const proof = digest(bearer(req))
    if (!timingSafeEqual(proof, digest(setupCode)) && !timingSafeEqual(proof, digest(ownerKey)))
      return res.code(401).send()
    const { username, password } = credentials.parse(req.body)
    const salt = randomBytes(32)
    const result = await sql.query(
      'insert into hub_admin(username,salt,password_hash) values ($1,$2,$3) on conflict do nothing',
      [username, salt, await passwordHash(password, salt)],
    )
    if (!result.rowCount) return res.code(409).send()
    return login(username)
  })
  server.post('/v1/login', limits, async (req, res) => {
    const input = credentials.safeParse(req.body)
    if (!input.success) return res.code(401).send()
    const admin = await current()
    if (!admin) return res.code(401).send()
    const pass = await passwordHash(input.data.password, admin.salt)
    if (!timingSafeEqual(pass, admin.password_hash) || input.data.username !== admin.username)
      return res.code(401).send()
    return login(admin.username)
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
      'update hub_admin set username=$1,salt=$2,password_hash=$3 where singleton and salt=$4',
      [username, salt, await passwordHash(password, salt), admin.salt],
    )
    if (!result.rowCount) return res.code(409).send()
    sessions.clear()
    return login(username)
  })
  server.post('/v1/owner/logout', async (req) => {
    sessions.delete(sessionID(req))
    return { ok: true }
  })
  return session
}
