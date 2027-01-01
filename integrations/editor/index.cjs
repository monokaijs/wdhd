const vscode = require('vscode')
const { readFileSync } = require('node:fs')
const { homedir } = require('node:os')
const { join } = require('node:path')
const session = require('node:crypto').randomUUID()
function update(stop = false) {
  try {
    const doc = vscode.window.activeTextEditor?.document.uri
    const { url, hook } = JSON.parse(readFileSync(join(homedir(), '.wdhd', 'signal.json'), 'utf8'))
    if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(url)) return
    const cwd = doc?.scheme === 'file' ? doc.fsPath : ''
    fetch(url + '/signal', {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + hook },
      body: JSON.stringify({
        session,
        source: 'Editor',
        event: stop || !cwd || !vscode.window.state.focused ? 'stop' : 'tick',
        cwd,
      }),
    }).catch(() => {})
  } catch {}
}
exports.activate = (context) => {
  const timer = setInterval(() => update(), 15000)
  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor(() => update()),
    vscode.window.onDidChangeWindowState(() => update()),
    {
      dispose() {
        clearInterval(timer)
        update(true)
      },
    },
  )
  update()
}
