import { useEffect, useRef, useState } from 'react'
import { ArrowUp, ChevronRight, Copy, Folder, FolderOpen, Monitor, RefreshCw } from 'lucide-react'
import type { FolderItem, FolderRequest, FolderReply } from '../../../packages/core/folders'
import type { Machine, Offer } from '../../../packages/core/hub'

function DriveAccess({ name, refresh }: { name: string; refresh: () => void }) {
  const [cmd, setCmd] = useState(true)
  const [copied, setCopied] = useState('')
  const command = cmd
    ? 'node "%USERPROFILE%\\.wdhd\\worker\\worker.cjs" browse on'
    : 'node "$HOME/.wdhd/worker/worker.cjs" browse on'
  return (
    <div className="wh-drive-access">
      <strong>Browse drives without a popup</strong>
      <small>
        Run this once on {name} to let the owner browse local folder names. Only folders added to a project
        are tracked.
      </small>
      <select
        aria-label="Terminal on worker"
        value={cmd ? 'cmd' : 'shell'}
        onChange={(e) => {
          setCmd(e.target.value === 'cmd')
          setCopied('')
        }}
      >
        <option value="cmd">Windows Command Prompt</option>
        <option value="shell">PowerShell, macOS or Linux</option>
      </select>
      <code>{command}</code>
      <div className="between wrap">
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(command)
              setCopied('Copied')
            } catch {
              setCopied('Select the command above')
            }
          }}
        >
          <Copy />
          {copied || 'Copy command'}
        </button>
        <button type="button" onClick={refresh}>
          <RefreshCw />
          Refresh drives
        </button>
      </div>
    </div>
  )
}

export function FolderPicker({
  machine,
  request,
  onSelect,
  tracking,
  disabled,
  back,
}: {
  machine: Machine
  request: (req: FolderRequest) => Promise<FolderReply>
  onSelect: (item: Offer) => Promise<void | string>
  tracking?: React.ReactNode
  disabled?: boolean
  back?: () => void
}) {
  const [trail, setTrail] = useState<FolderItem[]>([])
  const [items, setItems] = useState<FolderItem[]>([])
  const [page, setPage] = useState(0)
  const [more, setMore] = useState(false)
  const [query, setQuery] = useState('')
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')
  const mounted = useRef(false)
  const current = trail.at(-1)
  const blocked =
    machine.revoked || machine.local || machine.paused || machine.ack || Date.now() - machine.seen > 35000
  const supported = machine.version && machine.version !== 'desktop' && !/^0\.[012]\./.test(machine.version)
  const legacyPicker = machine.version === '0.3.0'
  const dialogActive = useRef(false)
  const [waiting, setWaiting] = useState(false)
  const [refreshAfterPick, setRefreshAfterPick] = useState(false)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  function send(req: FolderRequest) {
    const next = queue.current.then(() => request(req))
    queue.current = next.catch(() => {})
    return next
  }
  async function load(path: FolderItem[], action: FolderRequest['action'] = 'list', index = 0) {
    if (pending || blocked || !supported) return
    setError('')
    setPending(
      action === 'select'
        ? 'Selecting folder…'
        : action === 'pick'
          ? legacyPicker
            ? 'Choose a folder in the desktop window on ' +
              machine.name +
              ' within 50 seconds. If it is behind another window, use the app switcher.'
            : 'Opening picker…'
          : action === 'cancel'
            ? 'Cancelling…'
            : 'Loading folders…',
    )
    try {
      if (action === 'pick') dialogActive.current = !legacyPicker
      const key = path.at(-1)?.key
      const r = await send(
        action === 'list'
          ? { action, key, page: index }
          : action === 'select'
            ? { action, key: key! }
            : { action },
      )
      if (!mounted.current) return
      if (r.kind === 'picker') {
        dialogActive.current = r.state === 'waiting'
        setWaiting(r.state === 'waiting')
        if (r.state === 'ready') setRefreshAfterPick(true)
        else if (r.state === 'denied' || r.state === 'unavailable')
          setError('The computer could not open this location. See Enable drive browsing.')
      } else if (r.kind === 'error') {
        setError(
          {
            cancelled: 'Folder selection cancelled.',
            unavailable:
              'The worker did not respond. Close any old folder dialog on the computer and refresh.',
            denied: 'This location is unavailable or protected. Choose another folder.',
            expired: 'Folder access changed. Open Locations to refresh.',
            busy: 'A folder request is already open. Try again in a moment.',
          }[r.error],
        )
      } else if (r.kind === 'selected') {
        const message = await onSelect(r.source)
        if (message) setError(message)
      } else {
        setItems((old) => (index ? [...old, ...r.items] : r.items))
        setTrail(path)
        setMore(r.more)
        setPage(index)
        if (!index) setQuery('')
      }
    } catch {
      setError('Could not reach this computer. Check its connection and try again.')
    } finally {
      if (mounted.current) setPending('')
    }
  }
  useEffect(() => {
    mounted.current = true
    if (!blocked && supported) void load([])
    return () => {
      mounted.current = false
      if (dialogActive.current) {
        dialogActive.current = false
        void send({ action: 'cancel' }).catch(() => {})
      }
    }
  }, [machine.id, blocked, !!supported])
  useEffect(() => {
    if (!waiting || blocked || pending || legacyPicker) return
    let live = true
    let timer: number
    async function check() {
      try {
        const r = await send({ action: 'status' })
        if (!live) return
        if (r.kind === 'picker' && r.state === 'waiting') {
          timer = window.setTimeout(check, 1800)
          return
        }
        dialogActive.current = false
        setWaiting(false)
        if (r.kind === 'picker' && r.state === 'ready') setRefreshAfterPick(true)
        else if (r.kind !== 'picker' || r.state !== 'cancelled')
          setError('No folder was chosen. You can use the drive command instead.')
      } catch {
        if (live) {
          setWaiting(false)
          setError('Could not reach this computer. Refresh to retry.')
        }
      }
    }
    timer = window.setTimeout(check, 1200)
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [waiting, blocked, pending, legacyPicker])
  useEffect(() => {
    if (!refreshAfterPick || pending || blocked) return
    setRefreshAfterPick(false)
    void load([])
  }, [refreshAfterPick, pending, blocked])
  const visible = items.filter((item) => item.label.toLowerCase().includes(query.trim().toLowerCase()))
  return (
    <div className="wh-folders">
      <div className="between wrap">
        <strong>
          <Monitor size={16} /> {machine.name}
        </strong>
        {back && (
          <button type="button" className="plain" onClick={back}>
            Back to sources
          </button>
        )}
      </div>
      {blocked ? (
        <p role="status">Connect and resume this worker to browse its folders.</p>
      ) : !supported ? (
        <p role="status">
          Folder browsing requires standalone worker 0.3.0 or later. Installed workers check for updates
          hourly.
        </p>
      ) : (
        <>
          <div className="wh-folder-nav">
            <button
              type="button"
              className="icon"
              title="Up one folder"
              disabled={!current || !!pending}
              onClick={() => void load(trail.slice(0, -1))}
            >
              <ArrowUp />
            </button>
            <div aria-label="Folder path">
              <button type="button" className="plain" disabled={!!pending} onClick={() => void load([])}>
                Locations
              </button>
              {trail.map((item, i) => (
                <span key={item.key}>
                  <ChevronRight size={13} />
                  <button
                    type="button"
                    className="plain"
                    disabled={!!pending}
                    onClick={() => void load(trail.slice(0, i + 1))}
                  >
                    {item.label}
                  </button>
                </span>
              ))}
            </div>
            <button
              type="button"
              className="icon"
              title="Refresh folders"
              disabled={!!pending}
              onClick={() => void load(trail)}
            >
              <RefreshCw />
            </button>
          </div>
          {items.length > 5 && (
            <input
              type="search"
              aria-label="Filter folders"
              placeholder="Filter folders…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          )}
          {(current || items.length > 0 || pending) && (
            <div
              className="wh-folder-list"
              key={current?.key || 'root'}
              aria-label="Folders"
              aria-busy={!!pending}
            >
              {pending ? (
                <p role="status">{pending}</p>
              ) : (
                <>
                  {visible.map((item) => (
                    <button key={item.key} type="button" onClick={() => void load([...trail, item])}>
                      <Folder />
                      <span>{item.label}</span>
                      <ChevronRight />
                    </button>
                  ))}
                  {!visible.length && (
                    <p>
                      {query
                        ? 'No matching folders.'
                        : current
                          ? 'No subfolders to show.'
                          : 'Choose a location on this computer to start browsing.'}
                    </p>
                  )}
                  {more && (
                    <button type="button" onClick={() => void load(trail, 'list', page + 1)}>
                      Load more folders
                    </button>
                  )}
                </>
              )}
            </div>
          )}
          {error && <small role="alert">{error}</small>}
          {current?.selectable && tracking}
          {current?.selectable && (
            <button
              type="button"
              className="primary"
              disabled={!!pending || disabled}
              onClick={() => void load(trail, 'select')}
            >
              <FolderOpen /> {tracking ? 'Add this folder' : 'Select this folder'}
            </button>
          )}
          {waiting ? (
            <div className="wh-wait-picker">
              <small role="status">Check the desktop on {machine.name} for the folder window.</small>
              <button type="button" disabled={!!pending} onClick={() => void load([], 'cancel')}>
                Cancel picker
              </button>
            </div>
          ) : (
            !current && (
              <button type="button" disabled={!!pending} onClick={() => void load([], 'pick')}>
                <FolderOpen /> Open folder picker on {machine.name}
              </button>
            )
          )}
          {!current && (
            <details>
              <summary>Enable drive browsing</summary>
              <DriveAccess name={machine.name} refresh={() => void load([])} />
            </details>
          )}
          {current && !tracking && (
            <small>
              Open a subfolder or select this folder. Tracking begins after you add it to a project.
            </small>
          )}
        </>
      )}
    </div>
  )
}
