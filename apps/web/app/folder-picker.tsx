import { useEffect, useRef, useState } from 'react'
import {
  ArrowUp,
  ChevronRight,
  Copy,
  HardDrive,
  House,
  Folder,
  FolderOpen,
  Monitor,
  RefreshCw,
} from 'lucide-react'
import type { FolderItem, FolderRequest, FolderReply } from '../../../packages/core/folders'
import type { Machine, Offer } from '../../../packages/core/hub'
import { workerPackage } from './worker-package'

function LegacyUpdate({ machine }: { machine: Machine }) {
  const [copied, setCopied] = useState<'copied' | 'manual'>()
  const update = `npx --yes --node-options=--disable-warning=ExperimentalWarning ${workerPackage} update`
  return (
    <>
      <small role="status">
        {machine.name} is on worker {machine.version}. It checks for updates hourly. To update now, run the
        copied command on that computer.
      </small>
      <button
        className="primary"
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(update)
            setCopied('copied')
          } catch {
            setCopied('manual')
          }
        }}
      >
        <Copy />
        {copied === 'copied' ? 'Copied' : 'Copy update command'}
      </button>
      {copied === 'manual' && <code style={{ userSelect: 'all', overflowWrap: 'anywhere' }}>{update}</code>}
    </>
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
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const mounted = useRef(false)
  const current = trail.at(-1)
  const blocked =
    machine.revoked || machine.local || machine.paused || machine.ack || Date.now() - machine.seen > 35000
  const supported = machine.version && machine.version !== 'desktop' && !/^0\.[012]\./.test(machine.version)
  const [access, setAccess] = useState<'ask' | 'off' | 'drives'>()
  const dialogActive = useRef(false)
  const [waiting, setWaiting] = useState(false)
  const [reloadRoots, setReloadRoots] = useState(false)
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
        : action === 'request-access'
          ? 'Requesting access…'
          : action === 'cancel'
            ? 'Cancelling…'
            : 'Loading folders…',
    )
    try {
      if (action === 'request-access') dialogActive.current = true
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
        if (r.state === 'ready') setReloadRoots(true)
        else if (r.state === 'denied' || r.state === 'unavailable')
          setError('Drive access was not granted.')
      } else if (r.kind === 'error') {
        setError(
          {
            cancelled: 'Folder selection cancelled.',
            unavailable: 'Could not reach this computer. Try refreshing.',
            denied: 'This location is unavailable or protected. Choose another folder.',
            expired: 'Folder access changed. Open Locations to refresh.',
            busy: 'A folder request is already open. Try again in a moment.',
          }[r.error],
        )
      } else if (r.kind === 'selected') {
        const message = await onSelect(r.source)
        if (message) setError(message)
      } else {
        if (!path.length) {
          setAccess(r.access)
          setLoaded(true)
        }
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
  }, [machine.id, machine.version, blocked, !!supported])
  useEffect(() => {
    if (!waiting || blocked || pending) return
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
        if (r.kind === 'picker' && r.state === 'ready') setReloadRoots(true)
        else setError('Drive access was not granted.')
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
  }, [waiting, blocked, pending])
  useEffect(() => {
    if (!reloadRoots || pending || blocked) return
    setReloadRoots(false)
    void load([])
  }, [reloadRoots, pending, blocked])
  // A local grant changes the root list without changing the worker version or catalog.
  const emptyRoots = loaded && !current && !items.length
  useEffect(() => {
    if (!emptyRoots || blocked || !supported || waiting || pending || reloadRoots) return
    let live = true
    let checking = false
    const check = async () => {
      if (document.hidden || checking) return
      checking = true
      try {
        const reply = await send({ action: 'list', page: 0 })
        if (!live || reply.kind !== 'list') return
        setAccess(reply.access)
        setItems(reply.items)
        setMore(reply.more)
        setError('')
      } catch {
        // Leave the current controls in place. The next check retries a transient failure.
      } finally {
        checking = false
      }
    }
    const interval = window.setInterval(check, 4000)
    document.addEventListener('visibilitychange', check)
    return () => {
      live = false
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', check)
    }
  }, [emptyRoots, blocked, !!supported, waiting, pending, reloadRoots, machine.id, machine.version])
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
        <p role="status">This worker does not support folder browsing yet.</p>
      ) : (
        <>
          {(loaded || !!error) && (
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
          )}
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
                      {!current && item.label === 'Home' ? (
                        <House />
                      ) : !current && (/^[A-Z]:$/i.test(item.label) || item.label === 'File system') ? (
                        <HardDrive />
                      ) : (
                        <Folder />
                      )}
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
          {emptyRoots && !access && !pending && !error && <LegacyUpdate machine={machine} />}
          {!current && !pending && access === 'off' && !items.length && (
            <small role="status">Drive browsing is disabled on {machine.name}.</small>
          )}
          {waiting ? (
            <div className="between wrap">
              <small role="status">Waiting for approval on {machine.name}…</small>
              <button type="button" disabled={!!pending} onClick={() => void load([], 'cancel')}>
                Cancel
              </button>
            </div>
          ) : (
            !current &&
            access === 'ask' &&
            !pending && (
              <>
                {!items.length && (
                  <small>
                    Allow the dashboard to browse folder names on {machine.name}. Only folders you add to a
                    project are tracked.
                  </small>
                )}
                <button
                  type="button"
                  className={items.length ? 'plain' : 'primary'}
                  onClick={() => void load([], 'request-access')}
                >
                  <HardDrive />{' '}
                  {items.length ? 'Request drive access' : 'Request drive access on ' + machine.name}
                </button>
              </>
            )
          )}
        </>
      )}
    </div>
  )
}
