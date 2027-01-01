#!/usr/bin/env node
// Test-only app-server process. No credentials or network access.
import { createInterface } from 'node:readline'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const file = (name) => join(process.env.CODEX_HOME, name)
assert(!process.env.OWNER_KEY && !process.env.OPENAI_API_KEY && !process.env.DATABASE_URL)
const send = (value) => console.log(JSON.stringify(value))
const event = (method, params) => send({ method, params })
const loginId = 'example'
let timer
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line)
  const ok = (result) => send({ id, result })
  if (method === 'initialize') ok({})
  if (method === 'account/read')
    ok({
      account: existsSync(file('connected')) ? { type: 'chatgpt', email: 'fixture@example.org' } : null,
    })
  if (method === 'account/login/start') {
    assert.equal(params.type, 'chatgptDeviceCode')
    ok({
      loginId,
      type: params.type,
      verificationUrl: 'https://auth.openai.com/codex/device',
      userCode: 'TEST-ONLY',
    })
    timer = setInterval(() => {
      if (!existsSync(file('approve'))) return
      clearInterval(timer)
      writeFileSync(file('connected'), 'ok')
      event('account/login/completed', { loginId, success: true })
    }, 20)
  }
  if (method === 'account/login/cancel') {
    clearInterval(timer)
    ok({ status: 'canceled' })
  }
  if (method === 'account/logout') {
    rmSync(file('connected'), { force: true })
    ok({})
  }
  if (method === 'thread/start') {
    assert.equal(params.ephemeral, true)
    assert.equal(params.sandbox, 'read-only')
    assert.equal(params.approvalPolicy, 'never')
    assert(existsSync(file('connected')))
    ok({ thread: { id: 'fixture' } })
  }
  if (method === 'turn/start') {
    ok({})
    event('item/completed', {
      item: { type: 'agentMessage', text: 'ChatGPT draft ' + params.input[0].text },
    })
    event('turn/completed', { turn: { status: 'completed' } })
  }
})
