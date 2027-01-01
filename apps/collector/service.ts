import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { homedir } from 'node:os'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  closeSync,
  writeFileSync,
  readFileSync,
  rmSync,
  renameSync,
} from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { newer, version } from './updates'

const label = 'com.monokaijs.wdhd.worker'
function login(home: string, enable: boolean) {
  if (process.env.WDHD_HOME) return false // custom profiles run independently of the user's login service
  const node = process.execPath,
    file = join(home, 'worker.cjs')
  const run = (program: string, ...args: string[]) =>
    execFileSync(program, args, { stdio: 'ignore', timeout: 15000 })
  if (process.platform === 'darwin') {
    const dir = join(homedir(), 'Library/LaunchAgents')
    const plist = join(dir, label + '.plist')
    const domain = 'gui/' + process.getuid!()
    if (!enable) {
      if (existsSync(plist)) {
        try {
          run('/bin/launchctl', 'bootout', domain + '/' + label)
        } catch {}
        rmSync(plist)
      }
      return false
    }
    mkdirSync(dir, { recursive: true })
    const escape = (v: string) => v.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    writeFileSync(
      plist,
      `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array><string>${escape(node)}</string><string>${escape(file)}</string><string>service</string></array>
<key>RunAtLoad</key><true/>
</dict></plist>`,
      { mode: 0o600 },
    )
    run('/bin/launchctl', 'bootstrap', domain, plist)
    return true
  }
  if (process.platform === 'win32') {
    const task = 'WDHD Worker'
    if (!enable) {
      try {
        run('schtasks.exe', '/Delete', '/TN', task, '/F')
      } catch {}
      return false
    }
    run(
      'schtasks.exe',
      '/Create',
      '/SC',
      'ONLOGON',
      '/RL',
      'LIMITED',
      '/TN',
      task,
      '/TR',
      `"${node}" "${file}" service`,
      '/IT',
      '/F',
    )
    run('schtasks.exe', '/Run', '/TN', task)
    return true
  }
  if (process.platform === 'linux') {
    const dir = join(homedir(), '.config/systemd/user'),
      service = 'wdhd-worker.service',
      unit = join(dir, service)
    if (!enable) {
      if (existsSync(unit)) {
        try {
          run('systemctl', '--user', 'disable', '--now', service)
        } catch {}
        rmSync(unit)
      }
      return false
    }
    mkdirSync(dir, { recursive: true })
    const quote = (v: string) => JSON.stringify(v.replaceAll('%', '%%').replaceAll('$', '$$$$'))
    writeFileSync(
      unit,
      `[Unit]
Description=WDHD activity worker
[Service]
ExecStart=${quote(node)} ${quote(file)} service
[Install]
WantedBy=default.target
`,
      { mode: 0o600 },
    )
    run('systemctl', '--user', 'daemon-reload')
    run('systemctl', '--user', 'enable', '--now', service)
    return true
  }
  return false
}

function running(home: string) {
  try {
    const pid = Number(readFileSync(join(home, 'service.pid'), 'utf8'))
    if (!Number.isSafeInteger(pid) || pid <= 0) return false
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
export async function stop(home: string) {
  writeFileSync(join(home, 'stop'), '')
  for (let i = 0; i < 60 && running(home); i++) await sleep(100)
  if (running(home)) throw Error('Worker is still stopping. Retry in a few seconds.')
  login(home, false)
}
export async function install(home: string) {
  const installed = join(home, 'worker.cjs')
  await stop(home)
  rmSync(join(home, 'stop'), { force: true })
  rmSync(join(home, 'ready'), { force: true })
  let replace = true
  if (existsSync(installed)) {
    const previous = execFileSync(process.execPath, [installed, 'version'], {
      encoding: 'utf8',
      timeout: 10000,
    }).trim()
    replace = !newer(previous, version)
  }
  if (replace && process.argv[1] !== installed) {
    copyFileSync(process.argv[1], installed + '.tmp')
    renameSync(installed + '.tmp', installed)
  }
  let enabled = false
  try {
    enabled = login(home, true)
  } catch {
    console.warn('Login startup unavailable. Running for this session only.')
  }
  if (!enabled) {
    const log = openSync(join(home, 'service.log'), 'a', 0o600)
    const p = spawn(process.execPath, [installed, 'service'], {
      cwd: home,
      detached: true,
      stdio: ['ignore', log, log],
      windowsHide: true,
    })
    closeSync(log)
    p.unref()
  }
  for (let i = 0; i < 150; i++) {
    if (running(home) && existsSync(join(home, 'ready'))) {
      console.log(
        'WDHD is running in the background.' +
          (enabled ? ' Starts at login.' : '') +
          ' Automatic updates enabled.',
      )
      console.log('Open Projects → Sources in your hub. Close this terminal whenever you like.')
      console.log(
        'Local controls: node "' +
          installed +
          '" pause | resume | workspace PATH | folder PATH | uninstall',
      )
      return
    }
    await sleep(150)
  }
  throw Error('Worker startup was not confirmed. Check the worker profile and run install again.')
}

// A user-level supervisor keeps the installed file independent of the temporary npx directory.
export async function supervise(home: string) {
  const pid = join(home, 'service.pid'),
    ready = join(home, 'ready'),
    file = join(home, 'worker.cjs'),
    previous = join(home, 'previous.cjs')
  if (running(home)) return
  rmSync(pid, { force: true })
  writeFileSync(pid, String(process.pid), { flag: 'wx' })
  try {
    let upgrading = false
    while (!existsSync(join(home, 'stop'))) {
      rmSync(ready, { force: true })
      const child = spawn(process.execPath, [file, 'run'], {
        cwd: home,
        stdio: 'inherit',
        windowsHide: true,
      })
      const terminate = () => child.kill()
      const interval = setInterval(() => {
        if (existsSync(join(home, 'stop'))) terminate()
      }, 400)
      process.once('SIGTERM', terminate)
      const [code] = await once(child, 'exit')
      clearInterval(interval)
      process.off('SIGTERM', terminate)
      if (code === 75) {
        upgrading = true
        continue
      }
      if (upgrading && !existsSync(ready) && existsSync(previous) && !existsSync(join(home, 'stop'))) {
        renameSync(previous, file)
        upgrading = false
        continue
      }
      break
    }
  } finally {
    rmSync(ready, { force: true })
    rmSync(pid, { force: true })
  }
}
