'use client'
import { useEffect, useState, useRef } from 'react'
import { format } from 'date-fns'
import {
  Activity,
  Download,
  Tablet,
  Monitor,
  Clock3,
  LogOut,
  Link2,
  Plus,
  Copy,
  Check,
  X,
  Pause,
  Play,
  RefreshCw,
  Unplug,
  Pencil,
  Trash2,
  LayoutDashboard,
  CalendarDays,
} from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { calendar, duration, total, palette, hour, type State } from '../../../packages/core/index'
import type { HubData, Machine, Manual } from '../../../packages/core/hub'
import { Bars } from './charts'
import { Desk } from './desk'
import './hub.css'

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone
const session = 'wdhd-session'
const online = (m: Machine) => !m.revoked && Date.now() - m.seen < 35000
const tabs = ['Overview', 'Workers', 'Manual work'] as const
type Modal = 'project' | 'invite' | 'manual' | 'display' | 'share'
async function api(route: string, token: string, body?: unknown) {
  const r = await fetch('/v1/' + route, {
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    method: body ? 'POST' : 'GET',
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'error',
    cache: 'no-store',
  })
  if (!r.ok)
    throw Error(
      r.status === 401
        ? 'Sign in again'
        : r.status === 429
          ? 'Too many requests. Try again in a minute.'
          : 'Could not save. Check the values and try again.',
    )
  return r.json()
}
export function RemoteDesk({ token }: { token: string }) {
  return <Desk read={() => api('display', token)} />
}

export function Hub() {
  const [device, scope] = useState('')
  const [data, set] = useState<HubData>(),
    [error, tell] = useState(''),
    [token, auth] = useState(() => sessionStorage.getItem(session) || ''),
    [tab, select] = useState<(typeof tabs)[number]>('Overview'),
    [modal, show] = useState<Modal>(),
    [displayNames, setDisplayNames] = useState(false),
    [edit, choose] = useState<Manual>(),
    [target, project] = useState(''),
    [result, generated] = useState(''),
    [busy, wait] = useState(false),
    [range, period] = useState(7),
    [copied, copy] = useState(false),
    [protection, protect] = useState('guarded')
  const generation = useRef(0)
  const forget = () => {
    generation.current++
    sessionStorage.removeItem(session)
    auth('')
    set(undefined)
    show(undefined)
    generated('')
    choose(undefined)
  }
  async function refresh() {
    const current = ++generation.current
    try {
      const d = await api('owner/hub', token)
      if (current === generation.current) set(d)
    } catch (e: any) {
      if (current === generation.current) {
        if (e.message === 'Sign in again') forget()
        tell(e.message)
      }
    }
  }
  useEffect(() => {
    if (!token) return
    void refresh()
    const timer = setInterval(refresh, 10000)
    return () => clearInterval(timer)
  }, [token])
  async function download() {
    try {
      const r = await fetch('/v1/owner/download', {
        headers: { Authorization: 'Bearer ' + token },
        redirect: 'error',
      })
      if (!r.ok) throw Error()
      const url = URL.createObjectURL(await r.blob()),
        a = document.createElement('a')
      a.href = url
      a.download = 'wdhd-worker.cjs'
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 15000)
    } catch {
      tell('The connector is unavailable. Check the worker build on the server.')
    }
  }
  function open(mode: Modal, entry?: Manual, id = '') {
    setDisplayNames(false)
    choose(entry)
    project(id)
    generated('')
    copy(false)
    protect('guarded')
    tell('')
    show(mode)
  }
  async function submit(route: string, body: unknown) {
    wait(true)
    tell('')
    try {
      const r = await api('owner/' + route, token, body)
      if (r.code) generated(r.code)
      else if (r.token)
        generated(location.origin + (route === 'display' ? '/#display/' : '/#report/') + r.token)
      else show(undefined)
      await refresh()
    } catch (e: any) {
      tell(e.message)
    } finally {
      wait(false)
    }
  }
  if (!token)
    return (
      <div className="center hub-login">
        <section>
          <div className="row">
            <Activity size={22} />
            WDHD
          </div>
          <h2>Work hub</h2>
          <p>Sign in to manage your computers and log work.</p>
          <form
            onSubmit={async (e) => {
              e.preventDefault()
              wait(true)
              try {
                const key = String(new FormData(e.currentTarget).get('key'))
                const r = await api('login', key, {})
                sessionStorage.setItem(session, r.token)
                auth(r.token)
                tell('')
              } catch {
                tell('Unable to sign in. Check your server owner key.')
              } finally {
                wait(false)
              }
            }}
          >
            <label>
              Owner key
              <input name="key" type="password" required autoComplete="current-password" />
            </label>
            <button disabled={busy} className="primary">
              Sign in
            </button>
            {error && <p role="alert">{error}</p>}
          </form>
        </section>
      </div>
    )
  if (!data) return <div className="center">{error || 'Loading workspace…'}</div>
  const { machines, manual } = data
  const reports = data.sources.filter((x) => x.device === device).map((x) => x.report)
  const projects = !device
    ? data.projects
    : reports.map((x) => ({ ...x, sharing: data.projects.find((p) => p.id === x.id)?.sharing || 'off' }))
  const devices = [...new Set(data.sources.map((x) => x.device))]
  const days = calendar(zone(), range)
  const sessions = projects.flatMap((p) => p.sessions)
  const projectName = (id: string) => data.projects.find((p) => p.id === id)?.name
  const latest = projects
    .flatMap((p) => p.updates.map((u) => ({ ...u, name: p.name, color: p.color })))
    .sort((a, b) => b.at - a.at)
    .slice(0, 12)
  const shareProject = projects.find((p) => p.id === target)
  const dateInput = (t: number) => format(t, "yyyy-MM-dd'T'HH:mm")
  const add = () => open(data.projects.length ? 'manual' : 'project')
  return (
    <div className="hub">
      <header className="between">
        <div className="row">
          <Activity />
          <b>Work hub</b>
        </div>
        <div className="row">
          <button title="Tablet display" onClick={() => open('display')}>
            <Tablet />
            <span>Desk display</span>
          </button>
          <button
            title="Sign out"
            className="icon"
            onClick={() => {
              void api('owner/logout', token, {}).catch(() => {})
              forget()
            }}
          >
            <LogOut />
          </button>
        </div>
      </header>
      <div className="content">
        <div className="between wrap">
          <h1>{tab}</h1>
          <div className="row wrap">
            <button onClick={() => open('project')}>
              <Plus />
              New project
            </button>
            <button className="primary" onClick={add}>
              <Clock3 />
              Log work
            </button>
          </div>
        </div>
        <nav className="row">
          {tabs.map((s, i) => {
            const Icon = [LayoutDashboard, Monitor, CalendarDays][i]
            return (
              <button
                key={s}
                aria-pressed={tab === s}
                onClick={() => {
                  scope('')
                  select(s)
                }}
              >
                <Icon />
                {s}
              </button>
            )
          })}
        </nav>
        {error && !modal && (
          <div className="banner" role="alert">
            {error}
          </div>
        )}
        {tab === 'Overview' && (
          <>
            {devices.length > 0 && (
              <div className="between wrap">
                <label className="hub-scope">
                  <Monitor size={17} />{' '}
                  <select
                    aria-label="Source computer"
                    value={device}
                    onChange={(e) => scope(e.target.value)}
                  >
                    <option value="">All computers + manual work</option>
                    {devices.map((d) => (
                      <option key={d} value={d}>
                        {machines.find((m) => m.id === d)?.name || 'Desktop ' + d.slice(0, 6)}
                      </option>
                    ))}
                  </select>
                </label>
                <small>{device ? 'Time from this worker' : 'Overlapping time counted once'}</small>
              </div>
            )}
            <div className="metrics">
              {[
                ['Today', duration(total(sessions, days.at(-1)!.start))],
                ['Last ' + range + ' days', duration(total(sessions, days[0].start))],
                [
                  'Workers online',
                  machines.filter(online).length + ' / ' + machines.filter((m) => !m.revoked).length,
                ],
              ].map(([label, value]) => (
                <section key={label}>
                  <div>
                    <small>{label}</small>
                    <h2>{value}</h2>
                  </div>
                </section>
              ))}
            </div>
            {!projects.length && (
              <section>
                <h3>Start with a project</h3>
                <p>
                  Create a shared project for your computers or for time away from the keyboard. You can
                  pair a worker from the Workers tab.
                </p>
                <button onClick={() => open('project')}>Create project</button>
              </section>
            )}
            {projects.length > 0 && (
              <div className="split">
                <section>
                  <div className="between">
                    <h3>Combined activity</h3>
                    <select aria-label="Range" value={range} onChange={(e) => period(+e.target.value)}>
                      {[7, 14, 30, 90].map((n) => (
                        <option value={n} key={n}>
                          {n} days
                        </option>
                      ))}
                    </select>
                  </div>
                  <Bars projects={projects} days={days} />
                  <small>Includes measured time, manual entries and estimates where available.</small>
                </section>
                <section>
                  <h3>Projects</h3>
                  {projects.map((p) => (
                    <div className="hub-line" key={p.id}>
                      <div className="row grow">
                        <i className="dot" style={{ background: p.color }} />
                        <div>
                          <b>{p.name}</b>
                          <small>{p.sharing === 'off' ? 'Private' : p.sharing + ' report'}</small>
                        </div>
                      </div>
                      <span>{duration(total(p.sessions, days[0].start))}</span>
                      <button
                        className="icon"
                        title={'Share ' + p.name}
                        onClick={() => open('share', undefined, p.id)}
                      >
                        <Link2 />
                      </button>
                    </div>
                  ))}
                </section>
              </div>
            )}
            {latest.length > 0 && (
              <section>
                <h3>Recent work</h3>
                {latest.map((u, i) => (
                  <div className="hub-line" key={i}>
                    <i className="dot" style={{ background: u.color }} />
                    <div className="grow">
                      <b>
                        {u.title} · {u.name}
                      </b>
                      <p>{u.text}</p>
                    </div>
                    <small>{format(u.at, 'MMM d, HH:mm')}</small>
                  </div>
                ))}
              </section>
            )}
          </>
        )}
        {tab === 'Workers' && (
          <section>
            <div className="between wrap">
              <h3>Computers</h3>
              <div className="row wrap">
                <button onClick={download}>
                  <Download />
                  Download worker
                </button>
                <button onClick={() => open(projects.length ? 'invite' : 'project')}>
                  <Plus />
                  Pair computer
                </button>
              </div>
            </div>
            <p>
              Workers check in every 10 seconds. A local privacy pause can only be cleared on the computer.
            </p>
            <details>
              <summary>How to connect a computer</summary>
              <p>
                Pair the desktop app from Worker, or download the standalone worker and install Node 22.16
                or later. Choose Pair computer and select its projects.
              </p>
              <code>node wdhd-worker.cjs pair {location.origin}</code>
              <p>
                Paste the code at the prompt. Set the local folders and start dates in the generated
                projects.json, then run the worker.
              </p>
              <code>node wdhd-worker.cjs start</code>
            </details>
            {machines.map((m) => {
              const cmd = (action: string) => submit('control', { id: m.id, action })
              return (
                <div className="hub-line wrap" key={m.id}>
                  <Monitor size={20} />
                  <div className="grow">
                    <b>{m.name}</b>
                    <small>{m.projects.map(projectName).join(' · ')}</small>
                    <small>
                      {m.revoked
                        ? 'Access revoked'
                        : (online(m)
                            ? 'Online'
                            : m.seen
                              ? 'Last seen ' + format(m.seen, 'MMM d, HH:mm')
                              : 'Waiting for worker') +
                          (m.local ? ' · locally paused' : '') +
                          (m.ack !== m.paused ? ' · change pending' : m.ack ? ' · paused' : '') +
                          (m.scanPending ? ' · rescan queued' : '') +
                          (m.issue ? ' · check local sources' : '')}
                    </small>
                  </div>
                  {!m.revoked && (
                    <div className="row wrap">
                      <button
                        title="View activity"
                        disabled={!devices.includes(m.id)}
                        onClick={() => {
                          scope(m.id)
                          select('Overview')
                        }}
                      >
                        <Activity />
                      </button>
                      <button disabled={busy} onClick={() => cmd(m.paused ? 'resume' : 'pause')}>
                        {m.paused ? <Play /> : <Pause />}
                        {m.paused ? 'Resume' : 'Pause'}
                      </button>
                      <button disabled={busy || m.scanPending} onClick={() => cmd('rescan')}>
                        <RefreshCw />
                        Rescan
                      </button>
                      <button
                        title="Revoke worker"
                        disabled={busy}
                        onClick={() =>
                          confirm('Disconnect this computer permanently? Its recorded work will remain.') &&
                          cmd('revoke')
                        }
                      >
                        <Unplug />
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
          </section>
        )}
        {tab === 'Manual work' && (
          <section>
            <h3>Work away from the computer</h3>
            <p>
              Log meetings, planning, site visits and other work. Entries stay private unless you share
              them.
            </p>
            {manual.map((m) => (
              <div className="hub-line" key={m.id}>
                <div className="grow">
                  <b>{m.description}</b>
                  <small>
                    {projectName(m.project)} · {format(m.start, 'MMM d, yyyy HH:mm')} –{' '}
                    {format(m.end, 'HH:mm')} · {m.shared ? 'Included in report' : 'Private'}
                  </small>
                </div>
                <span>{duration(m.end - m.start)}</span>
                <button title="Edit entry" onClick={() => open('manual', m)}>
                  <Pencil />
                </button>
                <button
                  title="Delete entry"
                  onClick={() => confirm('Delete this work entry?') && submit('remove-entry', { id: m.id })}
                >
                  <Trash2 />
                </button>
              </div>
            ))}
          </section>
        )}
      </div>
      {modal && (
        <div className="overlay">
          <section role="dialog">
            <div className="between">
              <h3>
                {
                  {
                    project: 'New project',
                    manual: edit ? 'Edit work' : 'Log work',
                    display: 'Tablet display',
                    invite: 'Pair computer',
                    share: 'Share ' + shareProject?.name,
                  }[modal]
                }
              </h3>
              <button
                className="icon"
                title="Close"
                onClick={() => {
                  show(undefined)
                  tell('')
                }}
              >
                <X />
              </button>
            </div>
            {result ? (
              <div className="hub-result">
                {modal === 'invite' ? (
                  <p>
                    Enter the one-time code in WDHD under Worker or in the standalone connector. It expires
                    in 10 minutes.
                  </p>
                ) : (
                  <div className="desk-qr">
                    <QRCodeSVG value={result} size={200} marginSize={4} />
                  </div>
                )}
                <code>{result}</code>
                <button
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(result)
                      copy(true)
                    } catch {
                      tell('Select and copy the text above.')
                    }
                  }}
                >
                  {copied ? <Check /> : <Copy />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  const form = new FormData(e.currentTarget),
                    v = Object.fromEntries(form) as Record<string, string>
                  if (modal === 'project')
                    void submit('project', {
                      id: crypto.randomUUID(),
                      name: v.name,
                      color: v.color,
                      zone: zone(),
                    })
                  if (modal === 'invite') {
                    const projects = form.getAll('projects')
                    if (!projects.length) {
                      tell('Select at least one project.')
                      return
                    }
                    void submit('invite', { name: v.name, projects })
                  }
                  if (modal === 'manual') {
                    const start = +new Date(v.start),
                      end = +new Date(v.end)
                    if (end <= start || end > Date.now() || end - start > 24 * hour) {
                      tell('Use a past interval of up to 24 hours with the end after the start.')
                      return
                    }
                    void submit('manual', {
                      id: edit?.id || crypto.randomUUID(),
                      project: v.project,
                      start,
                      end,
                      description: v.description,
                      shared: !!v.shared,
                    })
                  }
                  if (modal === 'display')
                    void submit('display', {
                      names: !!v.names,
                      titles: !!v.titles,
                      enabled: true,
                      zone: zone(),
                    })
                  if (modal === 'share')
                    void submit('share', { id: target, mode: protection, passcode: v.passcode || '' })
                }}
              >
                {modal === 'project' && (
                  <>
                    <label>
                      Project name
                      <input name="name" required maxLength={70} autoFocus />
                    </label>
                    <div className="row">
                      {palette.map((color, i) => (
                        <label className="swatch" key={color} style={{ background: color }}>
                          <input
                            type="radio"
                            name="color"
                            value={color}
                            defaultChecked={i === projects.length % palette.length}
                          />
                        </label>
                      ))}
                    </div>
                  </>
                )}
                {modal === 'invite' && (
                  <>
                    <label>
                      Computer name
                      <input autoFocus required name="name" placeholder="Office Mac" maxLength={64} />
                    </label>
                    <small>Only allow reports for these projects</small>
                    {projects.map((p) => (
                      <label key={p.id} className="desk-names">
                        <input type="checkbox" name="projects" value={p.id} />
                        {p.name}
                      </label>
                    ))}
                  </>
                )}
                {modal === 'manual' && (
                  <>
                    <label>
                      Project
                      <select name="project" defaultValue={edit?.project}>
                        {data.projects.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      What did you do?
                      <textarea
                        name="description"
                        maxLength={320}
                        required
                        defaultValue={edit?.description}
                        placeholder="Client meeting or planning session"
                      />
                    </label>
                    <label>
                      Start
                      <input
                        type="datetime-local"
                        name="start"
                        required
                        defaultValue={dateInput(edit?.start ?? Date.now() - hour)}
                      />
                    </label>
                    <label>
                      End
                      <input
                        type="datetime-local"
                        name="end"
                        required
                        defaultValue={dateInput(edit?.end ?? Date.now())}
                      />
                    </label>
                    <small>{zone()}</small>
                    <label className="desk-names">
                      <input name="shared" type="checkbox" defaultChecked={edit?.shared} />
                      Include this time and description in the client report and chat
                    </label>
                  </>
                )}
                {modal === 'display' && (
                  <>
                    <p>
                      Scan the link on a tablet to monitor all computers. It shows recorded and manual time
                      without notes. Generating a link replaces the existing one.
                    </p>
                    <label className="desk-names">
                      <input
                        type="checkbox"
                        name="names"
                        checked={displayNames}
                        onChange={(e) => setDisplayNames(e.target.checked)}
                      />
                      Include project names
                    </label>
                    {displayNames && (
                      <label className="desk-names">
                        <input type="checkbox" name="titles" />
                        Include current work titles
                      </label>
                    )}
                    {data.display && (
                      <button
                        type="button"
                        onClick={() => submit('display', { enabled: false, names: false, zone: zone() })}
                      >
                        Revoke display link
                      </button>
                    )}
                  </>
                )}
                {modal === 'share' && (
                  <>
                    <p>
                      Share a client report and chat for this project. Creating a link disables the previous
                      one.
                    </p>
                    <select value={protection} onChange={(e) => protect(e.target.value)}>
                      <option value="guarded">Passcode required</option>
                      <option value="public">Anyone with the link</option>
                    </select>
                    {protection === 'guarded' && (
                      <label>
                        Passcode
                        <input type="password" name="passcode" required minLength={8} />
                      </label>
                    )}
                    {shareProject?.sharing !== 'off' && (
                      <button
                        type="button"
                        onClick={() => submit('share', { id: target, mode: 'off', passcode: '' })}
                      >
                        Revoke link
                      </button>
                    )}
                  </>
                )}
                <button disabled={busy} className="primary">
                  {
                    {
                      project: 'Create project',
                      invite: 'Generate code',
                      manual: 'Save entry',
                      display: 'Generate display link',
                      share: 'Create report link',
                    }[modal]
                  }
                </button>
              </form>
            )}
            {error && <p role="alert">{error}</p>}
          </section>
        </div>
      )}
    </div>
  )
}
export function WorkerSettings({ state, act }: { state: State; act: (body: any) => Promise<boolean> }) {
  const w = state.worker
  if (!w)
    return (
      <section>
        <h3>Pair with a work hub</h3>
        <p>
          In your hosted dashboard, choose Workers → Pair computer. After pairing, assign a local project to
          each destination. Remote controls are limited to pausing, resuming and rescanning.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void act({ op: 'worker-pair', ...Object.fromEntries(new FormData(e.currentTarget)) })
          }}
        >
          <label>
            Server URL
            <input name="server" type="url" required placeholder="https://work.example.com" />
          </label>
          <label>
            One-time code
            <input name="code" autoComplete="off" required />
          </label>
          <button className="primary">Pair computer</button>
        </form>
      </section>
    )
  return (
    <section>
      <h3>{w.server}</h3>
      <p>{w.revoked ? 'Access revoked' : w.online ? 'Online' : 'Waiting for connection'}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void act({
            op: 'worker-map',
            map: Object.fromEntries([...new FormData(e.currentTarget)].filter(([, v]) => v)),
          })
        }}
      >
        {w.projects.map((p) => (
          <label key={p.id}>
            {p.name}
            <select name={p.id} defaultValue={w.map[p.id] || ''}>
              <option value="">No local project</option>
              {state.projects.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
        ))}
        <small>
          Only filtered reports sync. To change a saved mapping, revoke access in the hub and pair again.
        </small>
        <div className="row wrap">
          <button disabled={w.revoked} className="primary">
            Save mapping
          </button>
          <button
            type="button"
            onClick={() =>
              confirm('Remove local pairing? Revoke this worker in the hub too.') &&
              act({ op: 'worker-disconnect' })
            }
          >
            Disconnect
          </button>
        </div>
      </form>
    </section>
  )
}
