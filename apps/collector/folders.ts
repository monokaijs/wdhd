import path from 'node:path'
import { homedir } from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { realpathSync, statSync } from 'node:fs'
import { readdir, realpath, lstat } from 'node:fs/promises'
import { createHmac } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  folderJob,
  type PickerState,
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
  const opts = { encoding: 'utf8' as const, timeout: 90000, signal }
  let result: string
  if (process.platform === 'win32') {
    const script = `Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$d = New-Object System.Windows.Forms.FolderBrowserDialog
$d.Description = 'WDHD: Allow the owner dashboard to browse and select project folders inside this location'
$d.ShowNewFolderButton = $false
$owner = New-Object System.Windows.Forms.Form
$owner.Text = 'WDHD — Choose a project location'
$owner.StartPosition = 'CenterScreen'
$owner.TopMost = $true
try {
  $owner.Show()
  $owner.Activate()
  if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::WriteLine($d.SelectedPath) }
} finally {
  $d.Dispose()
  $owner.Dispose()
}`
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
  const root = realpathSync.native(input)
  if (!statSync(root).isDirectory() || contains(canonical(home), root))
    throw Error('Choose a directory outside the worker profile.')
  const saved: string[] = store.get('locations') || []
  store.put('locations', [root, ...saved.filter((item) => item !== root)])
}

// Existing installations can opt in once, on the computer that owns the folders.
// The question is fixed locally. No hub-provided text or paths enter the dialog.
async function confirmDrives(signal: AbortSignal) {
  const message =
    'Allow the paired WDHD owner to browse folder names across local drives and choose folders to track? This permission stays on until disabled on this computer.'
  const opts = { encoding: 'utf8' as const, signal, timeout: 90000 }
  if (process.platform === 'win32') {
    const script = `Add-Type -AssemblyName System.Windows.Forms
$result = [System.Windows.Forms.MessageBox]::Show('${message}', 'WDHD folder access', 'YesNo', 'Question', 'Button2', 'DefaultDesktopOnly')
[Console]::WriteLine($result)`
    return (
      (await run('powershell.exe', ['-NoProfile', '-STA', '-Command', script], opts)).stdout.trim() ===
      'Yes'
    )
  }
  if (process.platform === 'darwin') {
    const script = `activate
return button returned of (display dialog "${message}" with title "WDHD folder access" buttons {"Deny", "Allow"} default button "Deny")`
    return (await run('/usr/bin/osascript', ['-e', script], opts)).stdout.trim() === 'Allow'
  }
  try {
    await run(
      'zenity',
      ['--question', '--default-cancel', '--title=WDHD folder access', '--text', message],
      opts,
    )
    return true
  } catch (e: any) {
    if (e.code === 1) return false
    if (e.code !== 'ENOENT') throw e
    try {
      await run('kdialog', ['--yesno', message, '--defaultno'], opts)
      return true
    } catch (err: any) {
      if (err.code === 1) return false
      throw err
    }
  }
}

async function drives() {
  const roots = [await realpath(homedir())]
  if (process.platform !== 'win32') return [...roots, '/']
  const script =
    '[System.IO.DriveInfo]::GetDrives() | Where-Object { $_.IsReady -and $_.DriveType -in @("Fixed","Removable") } | ForEach-Object { $_.Name }'
  const result = await run('powershell.exe', ['-NoProfile', '-Command', script], {
    timeout: 4500,
    windowsHide: true,
  }).catch(() => ({ stdout: '' }))
  return [
    ...new Set([
      ...roots,
      path.parse(roots[0]).root,
      ...result.stdout.split(/\r?\n/).filter((v) => /^[A-Z]:\\$/i.test(v)),
    ]),
  ]
}

// The hub only receives opaque references for entries the worker has actually listed.
export class FolderBrowser {
  private dialog?: AbortController
  private state: PickerState = 'cancelled'
  private paths = new Map<string, string>()
  private roots: string[] = []
  private permissions = ''
  constructor(
    private store: Storage,
    private home: string,
    private secret: string,
    private pick = pickLocation,
    private confirm = confirmDrives,
  ) {}
  private async openPicker(signal: AbortSignal, access = false) {
    if (this.dialog) return
    if (access && this.store.get('browseDrives') !== undefined) {
      this.state = this.store.get('browseDrives') ? 'ready' : 'denied'
      return
    }
    const dialog = (this.dialog = new AbortController())
    const cancel = AbortSignal.any([signal, dialog.signal, AbortSignal.timeout(91000)])
    this.state = 'waiting'
    try {
      const choice = await (access ? this.confirm(cancel) : this.pick(cancel))
      if (cancel.aborted || !choice) {
        this.state = 'cancelled'
        return
      }
      if (choice === true) {
        if (this.store.get('browseDrives') === false) {
          this.state = 'denied'
          return
        }
        this.store.put('browseDrives', true)
      } else allowLocation(this.store, this.home, choice)
      this.state = 'ready'
    } catch {
      this.state = dialog.signal.aborted || signal.aborted ? 'cancelled' : 'unavailable'
    } finally {
      this.dialog = undefined
    }
  }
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
  async handle(req: FolderRequest, signal: AbortSignal, managedDrives = false): Promise<FolderReply> {
    try {
      signal.throwIfAborted()
      // A native dialog can outlive several hub requests. Never block the folder relay on it.
      if (
        req.action === 'request-access' ||
        req.action === 'pick' ||
        req.action === 'status' ||
        req.action === 'cancel'
      ) {
        if (req.action === 'request-access') void this.openPicker(signal, true)
        if (req.action === 'pick') void this.openPicker(signal)
        if (req.action === 'cancel') {
          this.dialog?.abort()
          this.state = 'cancelled'
        }
        return { kind: 'picker', state: this.state }
      }
      const entries = this.store.get('approvals')
      const approved: { type: string; value: string }[] = entries || []
      const locations: string[] = this.store.get('locations') || []
      const allowed: string[] = [
        ...locations,
        ...approved.filter((a) => a.type !== 'repo').map((a) => a.value),
      ]
      const policy = this.store.get('browseDrives')
      // Only unconfigured legacy installations can inherit a per-device setting.
      // Never override a local block, an explicitly shared location or a workspace.
      const inherited =
        managedDrives &&
        policy === undefined &&
        Array.isArray(entries) &&
        !locations.length &&
        approved.every((a) => a.type === 'folder') &&
        (!approved.length || this.store.get('managedSelections') === true)
      const whole = policy === true || inherited
      const permissions = JSON.stringify([allowed, whole])
      if (permissions !== this.permissions || (whole && req.action === 'list' && !req.key && !req.page)) {
        this.roots = [...new Set([...allowed, ...(whole ? await drives() : [])])]
        this.permissions = permissions
        for (const [key, dir] of this.paths)
          if (!this.roots.some((root) => contains(root, dir))) this.paths.delete(key)
      }
      const offset = req.action === 'list' ? (req.page || 0) * 250 : 0
      const items: FolderItem[] = []
      if (!req.key) {
        for (const dir of this.roots.slice(offset, offset + 250)) {
          const label =
            dir === homedir()
              ? 'Home'
              : path.basename(dir) || (process.platform === 'win32' ? dir.slice(0, 2) : 'File system')
          const item = this.entry(dir, label)
          if (item) items.push(item)
        }
        return {
          kind: 'list',
          items,
          more: this.roots.length > offset + 250,
          access: whole ? 'drives' : policy === false ? 'off' : 'ask',
        }
      }
      const dir = this.paths.get(req.key)
      if (!dir || !this.roots.some((root) => contains(root, dir)))
        return { kind: 'error', error: 'expired' }
      if ((await realpath(dir)) !== dir || (await lstat(dir)).isSymbolicLink())
        return { kind: 'error', error: 'denied' }
      if (req.action === 'select') {
        signal.throwIfAborted()
        approve(this.store, this.home, 'folder', dir)
        if (inherited && !approved.length) this.store.put('managedSelections', true)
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
      const { id, request, managedDrives } = folderJob.parse(await r.json())
      const reply = await browser.handle(request, signal, managedDrives)
      if (!signal.aborted) answer = { id, reply }
    } catch {
      await sleep(3500)
    }
  }
}
