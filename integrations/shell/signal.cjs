const { readFileSync } = require('node:fs')
const { homedir } = require('node:os')
const { join } = require('node:path')
try {
  const { url, hook } = JSON.parse(readFileSync(join(homedir(), '.wdhd', 'signal.json'), 'utf8'))
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(url)) process.exit(0)
  const codex = process.argv[2] === 'codex'
  const input = codex ? JSON.parse(readFileSync(0, 'utf8')) : {}
  const session = codex ? input.session_id : process.argv[3]
  const event = codex
    ? ['Stop', 'SessionEnd'].includes(input.hook_event_name)
      ? 'stop'
      : 'start'
    : process.argv[2]
  const body = { cwd: input.cwd || process.cwd(), session, source: codex ? 'Codex' : 'Terminal', event }
  fetch(url + '/signal', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(700),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + hook },
    body: JSON.stringify(body),
  }).catch(() => {})
} catch {}
