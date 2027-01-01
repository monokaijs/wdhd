import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { mkdirSync } from 'node:fs'
import path from 'node:path'

// Dedicated profile, no workspace, integrations, memory or shell. Application supplies evidence.
export function codex(
  home: string,
  action: 'models' | 'login' | 'ask',
  model = '',
  system = '',
  input = '',
  signal?: AbortSignal,
): Promise<any> {
  const cwd = path.join(home, 'empty')
  mkdirSync(cwd, { recursive: true, mode: 0o700 })
  const args = [
    'app-server',
    '--stdio',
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
    ].flatMap((f) => ['-c', 'features.' + f + '=false']),
  ]
  const proc = spawn('codex', args, {
    cwd,
    windowsHide: true,
    env: {
      NODE_ENV: 'production',
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      USERPROFILE: process.env.USERPROFILE,
      SystemRoot: process.env.SystemRoot,
      TEMP: process.env.TEMP,
      TMP: process.env.TMP,
      CODEX_HOME: home,
    },
  })
  proc.stderr.resume()
  proc.stdin.on('error', () => {})
  return new Promise((resolve, reject) => {
    let answer = '',
      logged = false
    const stop = () => {
      proc.kill()
      reject(Error('Codex stopped or timed out'))
    }
    const timer = setTimeout(stop, action === 'login' ? 240000 : 100000)
    signal?.addEventListener('abort', stop, { once: true })
    proc.on('error', () => reject(Error('Install Codex CLI and add it to PATH')))
    proc.on('exit', () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', stop)
      reject(Error('Codex exited. Check the CLI version and sign-in.'))
    })
    const send = (method: string, params: any, id?: number) =>
      proc.stdin.write(JSON.stringify({ method, params, id }) + '\n')
    send('initialize', { clientInfo: { name: 'wdhd', version: '0.1.0' } }, 1)
    createInterface({ input: proc.stdout }).on('line', (line) => {
      try {
        const m = JSON.parse(line),
          r = m.result
        if (m.error) throw Error()
        if (m.id === 1) {
          send('initialized', {})
          if (action === 'models') send('model/list', { limit: 100 }, 2)
          else if (action === 'login') send('account/login/start', { type: 'chatgpt' }, 3)
          else
            send(
              'thread/start',
              {
                model,
                cwd,
                ephemeral: true,
                approvalPolicy: 'never',
                sandbox: 'read-only',
                baseInstructions: system + ' Do not use any tools.',
              },
              4,
            )
        }
        if (m.id === 2) {
          resolve(r.data.map((v: any) => v.model))
          proc.kill()
        }
        if (m.id === 3) {
          const u = new URL(r.authUrl)
          if (u.protocol !== 'https:' || u.host !== 'auth.openai.com') throw Error()
          resolve(u.href)
          logged = true
        }
        if (logged && m.method === 'account/login/completed') proc.kill()
        if (m.id === 4)
          send(
            'turn/start',
            { threadId: r.thread.id, input: [{ type: 'text', text: input, text_elements: [] }] },
            5,
          )
        if (m.method === 'item/completed' && m.params.item.type === 'agentMessage')
          answer = m.params.item.text
        if (m.method === 'turn/completed') {
          if (!answer) throw Error()
          resolve(answer)
          proc.kill()
        }
      } catch {
        reject(Error('Codex request failed. Verify your sign-in and model.'))
        proc.kill()
      }
    })
  })
}
