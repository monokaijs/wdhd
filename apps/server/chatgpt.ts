import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import type { FastifyInstance } from 'fastify'

type Challenge = { verificationUrl: string; userCode: string }
type State = 'disconnected' | 'waiting' | 'connected' | 'failed' | 'unavailable'
type Action = 'read' | 'login' | 'logout' | 'report'

// The CLI owns its own account and refresh tokens. Only a short-lived device challenge
// leaves the hub. The child does not inherit the hub's keys, database URL or working tree.
function invoke(
  home: string,
  action: Action,
  options: {
    prompt?: string
    input?: string
    onChallenge?: (challenge: Challenge) => void
    signal?: AbortSignal
  } = {},
): Promise<string> {
  const cwd = join(home, 'empty')
  mkdirSync(cwd, { recursive: true, mode: 0o700 })
  const proc = spawn(
    process.env.WDHD_CODEX_BIN || 'codex',
    [
      'app-server',
      '--stdio',
      '--forced-login-method',
      'chatgpt',
      '-c',
      'cli_auth_credentials_store="file"',
      '-c',
      'web_search="disabled"',
      ...[
        'shell_tool',
        'unified_exec',
        'multi_agent',
        'hooks',
        'plugins',
        'apps',
        'memories',
        'shell_snapshot',
      ].flatMap((name) => ['-c', 'features.' + name + '=false']),
    ],
    {
      cwd,
      env: {
        NODE_ENV: 'production',
        HOME: home,
        CODEX_HOME: home,
        PATH: process.env.PATH,
        SSL_CERT_FILE: process.env.SSL_CERT_FILE,
        SystemRoot: process.env.SystemRoot,
        TEMP: process.env.TEMP,
        TMP: process.env.TMP,
      },
    },
  )
  proc.stderr.resume()
  proc.stdin.on('error', () => {})
  return new Promise((resolve, reject) => {
    let done = false,
      loginId = '',
      answer = ''
    const send = (id: number | undefined, method: string, params: unknown = {}) => {
      proc.stdin.write(JSON.stringify({ id, method, params }) + '\n')
    }
    const finish = (value?: string) => {
      if (done) return
      done = true
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', cancel)
      proc.kill()
      if (value === undefined) reject(Error('Codex request failed'))
      else resolve(value)
    }
    const cancel = () => {
      if (!loginId) return finish()
      send(6, 'account/login/cancel', { loginId })
      setTimeout(() => finish(), 1500).unref()
    }
    const timer = setTimeout(cancel, action === 'login' ? 15 * 60000 : action === 'report' ? 90000 : 15000)
    proc.on('error', () => finish())
    proc.on('exit', () => finish())
    options.signal?.addEventListener('abort', cancel, { once: true })
    createInterface({ input: proc.stdout }).on('line', (line) => {
      if (done) return
      try {
        const m = JSON.parse(line),
          r = m.result
        if (m.error || (m.id !== undefined && m.method) || options.signal?.aborted) return finish()
        if (m.id === 1) {
          send(undefined, 'initialized')
          if (action === 'login') send(2, 'account/login/start', { type: 'chatgptDeviceCode' })
          else if (action === 'logout') send(2, 'account/logout')
          else send(3, 'account/read', { refreshToken: false })
        } else if (m.id === 2 && action === 'logout') finish('disconnected')
        else if (m.id === 2 && action === 'login') {
          const url = new URL(r.verificationUrl)
          if (
            r.type !== 'chatgptDeviceCode' ||
            url.origin !== 'https://auth.openai.com' ||
            url.username ||
            url.password ||
            !r.loginId ||
            !/^[A-Za-z0-9-]{4,32}$/.test(r.userCode)
          )
            return finish()
          loginId = r.loginId
          options.onChallenge?.({ verificationUrl: url.href, userCode: r.userCode })
        } else if (m.method === 'account/login/completed' && loginId && m.params.loginId === loginId) {
          if (!m.params.success) return finish()
          send(3, 'account/read', { refreshToken: false })
        } else if (m.id === 3) {
          if (r.account?.type !== 'chatgpt') return finish(action === 'read' ? 'disconnected' : undefined)
          if (action !== 'report') return finish('connected')
          send(4, 'thread/start', {
            cwd,
            ephemeral: true,
            approvalPolicy: 'never',
            sandbox: 'read-only',
            baseInstructions:
              options.prompt + ' Use only the supplied data. Do not use tools or open files.',
          })
        } else if (m.id === 4) {
          send(5, 'turn/start', {
            threadId: r.thread.id,
            input: [{ type: 'text', text: options.input, text_elements: [] }],
          })
        } else if (m.id === 6) finish()
        else if (m.method === 'item/completed' && m.params.item.type === 'agentMessage')
          answer = m.params.item.text
        else if (m.method === 'turn/completed') {
          finish(m.params.turn.status === 'completed' && answer?.trim() ? answer : undefined)
        } else if (m.id !== undefined && m.method) finish() // Decline all server-initiated tool/approval requests.
      } catch {
        finish()
      }
    })
    send(1, 'initialize', { clientInfo: { name: 'wdhd', version: '0.1.0' } })
  })
}

export function registerChatGPT(server: FastifyInstance) {
  const home = resolve(process.env.WDHD_CODEX_HOME || join(homedir(), '.wdhd', 'hub-codex'))
  let state: State | undefined
  let checking: Promise<void> | undefined
  let pending: { controller: AbortController; challenge?: Challenge; finished: Promise<void> } | undefined
  let reporting = false
  async function status(): Promise<State> {
    if (!state) {
      checking ??= Promise.resolve()
        .then(() => invoke(home, 'read'))
        .then((r) => {
          state = r === 'connected' ? 'connected' : 'disconnected'
        })
        .catch(() => {
          state = 'unavailable'
        })
        .finally(() => {
          checking = undefined
        })
      await checking
    }
    return state || 'unavailable'
  }
  async function cancel() {
    const current = pending
    if (!current) return
    current.controller.abort()
    await current.finished
  }
  server.addHook('onClose', cancel)
  const limit = { config: { rateLimit: { max: 6, timeWindow: 60000 } } }
  server.get('/v1/owner/ai/chatgpt', async () => ({ state: await status() }))
  server.post('/v1/owner/ai/chatgpt/start', limit, async (_, res) => {
    const current = await status()
    if (current === 'connected') return { state: current }
    if (pending?.challenge) return { state: 'waiting', ...pending.challenge }
    if (pending || reporting) return res.code(409).send({ error: 'A request is already running.' })
    const controller = new AbortController()
    let release!: (challenge: Challenge | undefined) => void
    const ready = new Promise<Challenge | undefined>((resolve) => {
      release = resolve
    })
    state = 'waiting'
    const timer = setTimeout(() => controller.abort(), 20000)
    const finished = Promise.resolve()
      .then(() =>
        invoke(home, 'login', {
          signal: controller.signal,
          onChallenge(challenge) {
            clearTimeout(timer)
            if (pending) pending.challenge = challenge
            release(challenge)
          },
        }),
      )
      .then(() => {
        state = 'connected'
      })
      .catch(() => {
        state = controller.signal.aborted ? 'disconnected' : 'failed'
      })
      .finally(() => {
        clearTimeout(timer)
        pending = undefined
        release(undefined)
      })
    pending = { controller, finished }
    const challenge = await ready
    if (!challenge)
      return res
        .code(502)
        .send({ error: 'Could not start ChatGPT sign-in. Check Codex on the hub and try again.' })
    return { state: 'waiting', ...challenge }
  })
  server.post('/v1/owner/ai/chatgpt/disconnect', limit, async (_, res) => {
    if (reporting) return res.code(409).send({ error: 'Wait for the current report to finish.' })
    await cancel()
    try {
      await invoke(home, 'logout')
      state = 'disconnected'
      return { state }
    } catch {
      state = undefined
      return res.code(502).send({ error: 'Could not verify sign-out. Try again.' })
    }
  })
  return {
    status,
    async draft(prompt: string, input: string) {
      if ((await status()) !== 'connected' || reporting) throw Error('Not ready')
      reporting = true
      try {
        return await invoke(home, 'report', { prompt, input })
      } catch {
        state = undefined
        throw Error('ChatGPT unavailable')
      } finally {
        reporting = false
      }
    },
  }
}
