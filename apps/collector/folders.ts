import path from 'node:path'
import { homedir } from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readdir, realpath, lstat } from 'node:fs/promises'
import { createHmac } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  folderJob,
  type FolderItem,
  type FolderRequest,
  type FolderReply,
} from '../../packages/core/folders'
import { offer } from '../../packages/core/hub'
import type { Agent } from './agent'
import type { Connection } from './connector'
import type { Storage } from './storage'
import { canonical, contains, excluded } from './privacy'
import { approve, catalog } from './sources'

const run = promisify(execFile)
export async function pickLocation(signal?: AbortSignal): Promise<string | undefined> {
  const opts = { encoding: 'utf8' as const, timeout: 50000, windowsHide: true, signal }
  let result: string
  if (process.platform === 'win32') {
    const script = `Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$d = New-Object System.Windows.Forms.FolderBrowserDialog
$d.Description = 'WDHD: Allow the owner dashboard to browse and select project folders inside this location'
$d.ShowNewFolderButton = $false
if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::WriteLine($d.SelectedPath) }
$d.Dispose()`
    result = (await run('powershell.exe', ['-NoProfile', '-STA', '-Command', script], opts)).stdout
  } else if (process.platform === 'darwin') {
    result = (
      await run(
        '/usr/bin/osascript',
        [
          '-e',
          `try
return POSIX path of (choose folder with prompt "WDHD: Allow the owner dashboard to browse and select project folders inside this location")
on error number -128
return ""
end try`,
        ],
        opts,
      )
    ).stdout
  } else {
    const title = 'WDHD: Allow browsing and project selection inside this folder'
    try {
      result = (await run('zenity', ['--file-selection', '--directory', '--title=' + title], opts)).stdout
    } catch (e: any) {
      if (e.code === 1) return
      if (e.code !== 'ENOENT') throw e
      result = (await run('kdialog', ['--title', title, '--getexistingdirectory', homedir()], opts)).stdout
    }
  }
  const value = result.replace(/[\r\n]+$/, '')
  return value && path.isAbsolute(value) ? path.normalize(value) : undefined
}

export function allowLocation(store: Storage, home: string, input: string) {
  const root = canonical(input)
  if (
    contains(root, canonical(homedir())) ||
    contains(root, canonical(home)) ||
    contains(canonical(home), root)
  )
    throw Error('Choose a project directory outside the worker profile.')
  store.put('locations', [...new Set<string>([...(store.get('locations') || []), root])])
}

async function drives() {
  const roots = [await realpath(homedir())]
  if (process.platform !== 'win32') return [...roots, '/']
  const script =
    '[System.IO.DriveInfo]::GetDrives() | Where-Object { $_.IsReady -and $_.DriveType -in @("Fixed","Removable") } | ForEach-Object { $_.Name }'
  const result = await run('powershell.exe', ['-NoProfile', '-Command', script], {
    timeout: 6000,
    windowsHide: true,
  })
  return [...roots, ...result.stdout.split(/\r?\n/).filter((v) => /^[A-Z]:\\$/i.test(v))]
}

// The hub only receives opaque references for entries the worker has actually listed.
export class FolderBrowser {
  private paths = new Map<string, string>()
  private roots: string[] = []
  private permissions = ''
  constructor(
    private store: Storage,
    private home: string,
    private secret: string,
    private pick = pickLocation,
  ) {}
  private entry(dir: string, label: string): FolderItem | undefined {
    if (!offer.shape.label.safeParse(label).success || contains(this.home, dir)) return
    const key = createHmac('sha256', this.secret).update(dir).digest('hex')
    if (this.paths.size >= 20000) this.paths.delete(this.paths.keys().next().value!)
    this.paths.set(key, dir)
    return {
      key,
      label,
      selectable: path.dirname(dir) !== dir && !contains(dir, homedir()) && !contains(dir, this.home),
    }
  }
  async handle(req: FolderRequest, signal: AbortSignal): Promise<FolderReply> {
    try {
      signal.throwIfAborted()
      if (req.action === 'pick') {
        const dir = await this.pick(signal)
        if (!dir || signal.aborted) return { kind: 'error', error: 'cancelled' }
        allowLocation(this.store, this.home, dir)
        req = { action: 'list' }
      }
      const approved: { type: string; value: string }[] = this.store.get('approvals') || []
      const allowed: string[] = [
        ...(this.store.get('locations') || []),
        ...approved.filter((a) => a.type !== 'repo').map((a) => a.value),
      ]
      const whole = !!this.store.get('browseDrives')
      const permissions = JSON.stringify([allowed, whole])
      if (permissions !== this.permissions) {
        this.paths.clear()
        this.permissions = permissions
        this.roots = []
      }
      const offset = req.action === 'list' ? (req.page || 0) * 250 : 0
      const items: FolderItem[] = []
      if (!req.key) {
        this.roots = [...new Set([...allowed, ...(whole ? await drives() : [])])]
        for (const dir of this.roots.slice(offset, offset + 250)) {
          const label =
            dir === homedir()
              ? 'Home'
              : path.basename(dir) || (process.platform === 'win32' ? dir.slice(0, 2) : 'File system')
          const item = this.entry(dir, label)
          if (item) items.push(item)
        }
        return { kind: 'list', items, more: this.roots.length > offset + 250 }
      }
      const dir = this.paths.get(req.key)
      if (!dir || !this.roots.some((root) => contains(root, dir)))
        return { kind: 'error', error: 'expired' }
      if ((await realpath(dir)) !== dir || (await lstat(dir)).isSymbolicLink())
        return { kind: 'error', error: 'denied' }
      if (req.action === 'select') {
        signal.throwIfAborted()
        approve(this.store, this.home, 'folder', dir)
        const selected = catalog(this.store, this.secret).get(req.key)
        return selected ? { kind: 'selected', source: selected.offer } : { kind: 'error', error: 'denied' }
      }
      const dirs = (await readdir(dir, { withFileTypes: true }))
        .filter(
          (d) =>
            d.isDirectory() &&
            !d.isSymbolicLink() &&
            !excluded({ exclude: '' }, d.name) &&
            !/^\$|^(Windows|ProgramData|Program Files( \(x86\))?|System Volume Information)$/i.test(
              d.name,
            ) &&
            !(
              dir === '/' &&
              /^(proc|sys|dev|run|etc|private|var|System|bin|sbin|usr|boot|root)$/.test(d.name)
            ),
        )
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
      for (const d of dirs.slice(offset, offset + 250)) {
        const child = path.join(dir, d.name)
        const item = this.entry(child, d.name)
        if (item) items.push(item)
      }
      return { kind: 'list', items, more: dirs.length > offset + 250 }
    } catch {
      return { kind: 'error', error: req.action === 'pick' ? 'unavailable' : 'denied' }
    }
  }
}

export async function serveFolders(agent: Agent, c: Connection) {
  const browser = new FolderBrowser(agent.store, agent.home, c.token)
  let answer: { id: string; reply: FolderReply } | undefined
  while (!agent.connector.status?.revoked) {
    if (agent.paused) {
      answer = undefined
      await sleep(1500)
      continue
    }
    const signal = agent.controller.signal
    try {
      const r = await fetch(c.server + '/v1/worker/folders', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(27000)]),
        headers: { authorization: 'Bearer ' + c.token, 'content-type': 'application/json' },
        body: JSON.stringify({ answer }),
      })
      if (!r.ok) throw Error()
      answer = undefined
      if (r.status === 204) continue
      const { id, request } = folderJob.parse(await r.json())
      const reply = await browser.handle(request, signal)
      if (!signal.aborted) answer = { id, reply }
    } catch {
      await sleep(3500)
    }
  }
}
