import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import Fastify from 'fastify'
import { Pool } from 'pg'
import { registerAdmin } from '../apps/server/admin'

const database = process.env.WDHD_TEST_DB
test(
  'owner sessions survive hub replacement and legacy handoff respects revocation',
  { skip: !database },
  async (t) => {
    const schema = 'sessions_' + randomBytes(8).toString('hex')
    const sql = new Pool({ connectionString: database, max: 1 })
    await sql.query('create schema ' + schema)
    t.after(async () => {
      await sql.query('drop schema ' + schema + ' cascade')
      await sql.end()
    })
    await sql.query('set search_path to ' + schema)
    const start = async (handoff = false) => {
      const app = Fastify()
      const session = await registerAdmin(app, sql, handoff ? Date.now() + 60000 : 0)
      app.addHook('onRequest', async (req, res) => {
        if (req.url.startsWith('/v1/owner/') && !(await session(req))) return res.code(401).send()
      })
      app.get('/v1/owner/hub', async (req) => session(req))
      return app
    }
    const credentials = { username: 'owner', password: 'test' }
    let app = await start()
    const login = await app.inject({ method: 'POST', url: '/v1/auth/setup', payload: credentials })
    assert.equal(login.statusCode, 200)
    const token = login.json().token
    const read = (value: string) =>
      app.inject({ url: '/v1/owner/hub', headers: { authorization: 'Bearer ' + value } })
    const logout = (value: string) =>
      app.inject({ method: 'POST', url: '/v1/owner/logout', headers: { authorization: 'Bearer ' + value } })
    assert.notEqual((await sql.query('select token_hash from hub_sessions')).rows[0].token_hash, token)
    await app.close()
    const legacy = randomBytes(32).toString('base64url')
    const other = randomBytes(32).toString('base64url')
    t.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
      assert.equal(url, 'http://wdhd-hub:8787/v1/owner/hub')
      assert.equal(opts.method, 'HEAD')
      const valid = [legacy, other].some(
        (v) => new Headers(opts.headers).get('authorization') === 'Bearer ' + v,
      )
      return new Response(null, { status: valid ? 200 : 401 })
    })
    app = await start(true)
    assert.deepEqual((await read(token)).json(), { username: 'owner' })
    assert.equal((await read(randomBytes(32).toString('base64url'))).statusCode, 401)
    assert.equal((await read(legacy)).statusCode, 200)
    await app.close()
    app = await start()
    assert.equal((await read(legacy)).statusCode, 200)
    assert.equal((await logout(legacy)).statusCode, 200)
    await app.close()
    app = await start(true)
    assert.equal((await read(legacy)).statusCode, 401)
    const change = await app.inject({
      method: 'POST',
      url: '/v1/owner/account',
      headers: { authorization: 'Bearer ' + token },
      payload: { ...credentials, currentPassword: credentials.password, password: 'replacement' },
    })
    assert.equal(change.statusCode, 200)
    assert.equal((await read(other)).statusCode, 401)
    assert.equal((await read(token)).statusCode, 401)
    assert.equal((await read(change.json().token)).statusCode, 200)
    await sql.query("update hub_sessions set expires_at=now()-interval '1 minute'")
    assert.equal((await read(change.json().token)).statusCode, 401)
    await app.close()
  },
)
