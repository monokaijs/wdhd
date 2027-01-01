'use client'
import { useEffect, useState, useRef } from 'react'
import { format } from 'date-fns'
import {
  Activity,
  Download,
  FolderPlus,
  Monitor,
  Clock3,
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
  ArrowUpRight,
  FolderKanban,
  ListFilter,
  Timer,
  UserRound,
  Sparkles,
  CalendarDays,
} from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { calendar, duration, total, palette, hour, day, type State } from '../../../packages/core/index'
import type { HubData, Machine, Manual } from '../../../packages/core/hub'
import { AIReports } from './ai-reports'
import { FolderPicker } from './folder-picker'
import { workerPackage } from './worker-package'
import type { FolderRequest, FolderReply } from '../../../packages/core/folders'
import { Chart } from './charts'
import { WorkspaceFrame, Access, Password, OverviewBanner, type Page } from './workspace'
import { Desk } from './desk'
import './hub.css'

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone
const session = 'wdhd-session'
const online = (m: Machine) => !m.revoked && Date.now() - m.seen < 35000

type Modal = 'browse' | 'sources' | 'rename' | 'project' | 'invite' | 'manual' | 'display' | 'share'
async function api(route: string, token: string, body?: unknown, timeout?: number) {
  const r = await fetch('/v1/' + route, {
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    method: body ? 'POST' : 'GET',
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'error',
    cache: 'no-store',
    signal: timeout ? AbortSignal.timeout(timeout) : undefined,
  })
  if (!r.ok && route.startsWith('owner/ai') && [409, 422, 502].includes(r.status)) {
    const data = await r.json().catch(() => ({}))
    throw Error(data.error || 'AI request failed. Please try again.')
  }
  if (!r.ok)
    throw Error(
      r.status === 401
        ? route === 'login'
          ? 'Incorrect username or password.'
          : 'Sign in again'
        : r.status === 403 && route === 'auth/setup'
          ? 'Connect from the network used to deploy this hub to create the first admin.'
          : r.status === 409 && route === 'auth/setup'
            ? 'Account already created.'
            : r.status === 403 && route === 'owner/account'
              ? 'Incorrect current password.'
              : r.status === 429
                ? 'Too many requests. Try again in a minute.'
                : 'Could not save. Check the values and try again.',
    )
  return r.json()
}
export function RemoteDesk({ token }: { token: string }) {
  return <Desk read={() => api('display', token)} />
}

function PairCommand({ code }: { code: string }) {
  const [access, setAccess] = useState(' --browse')
  const [status, setStatus] = useState('')
  const origin = location.origin
  if (!/^https:\/\/[a-z0-9.:[\]-]+$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin))
    return <p>Open the hub over HTTPS to pair a worker.</p>
  if (!/^[a-f0-9]{20}$/.test(code)) return <p>Generate a new pairing command.</p>
  const command = `npx --yes --node-options=--disable-warning=ExperimentalWarning ${workerPackage} install ${origin} ${code}${access}`
  return (
    <div className="wh-pair">
      <strong>Run this once on the computer you want to pair</strong>
      <small>
        Use Terminal, Command Prompt or PowerShell with Node.js 22.13.1+ and npm. The worker starts in the
        background and updates automatically.
      </small>
      <label>
        Folder access
        <select
          value={access}
          onChange={(e) => {
            setAccess(e.target.value)
            setStatus('')
          }}
        >
          <option value="">No new folder access</option>
          <option value=" --pick">Pick a location during install</option>
          <option value=" --browse">Browse local drives from the dashboard</option>
        </select>
      </label>
      <small>
        {access === ' --browse'
          ? 'The owner can browse directory names on this computer and select project folders. File contents stay local.'
          : access === ' --pick'
            ? 'A folder picker will open on this computer. You can browse inside the location you choose.'
            : 'Drive browsing stays off until you enable it on the computer.'}
      </small>
      <code>{command}</code>
      <button
        className="primary"
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(command)
            setStatus('Copied')
          } catch {
            setStatus('Select the command to copy it')
          }
        }}
      >
        {status === 'Copied' ? <Check /> : <Copy />}
        {status || 'Copy install command'}
      </button>
      <small>
        Includes a single-use code valid for 10 minutes. Keep the command private. It may remain in your
        shell history.
      </small>
    </div>
  )
}

function ProjectSources({
  data,
  id,
  busy,
  submit,
  browse,
}: {
  browse: (device: string, request: FolderRequest) => Promise<FolderReply>
  data: HubData
  id: string
  busy: boolean
  submit: (route: string, body: unknown) => Promise<boolean>
}) {
  const [browsing, setBrowsing] = useState<boolean>()
  const [device, setDevice] = useState(''),
    [key, setKey] = useState('')
  const machines = data.machines.filter((m) => !m.revoked)
  const attached = data.bindings.filter((b) => b.project === id)
  const available = (m: Machine) =>
    m.catalog.filter((c) => !data.bindings.some((b) => b.device === m.id && b.source === c.key))
  const machine =
    machines.find((m) => m.id === device) || machines.find((m) => available(m).length) || machines[0]
  const options = machine ? available(machine) : []
  const choice = options.find((c) => c.key === key) || options[0]
  const today = day(Date.now(), data.projects.find((p) => p.id === id)!.zone)
  const [start, setStart] = useState(today)
  const [exclude, setExclude] = useState('')
  if (
    machine &&
    (browsing ?? (machines.length === 1 && machine.version !== 'desktop' && !choice && !attached.length))
  )
    return (
      <FolderPicker
        key={machine.id + ':' + machine.version}
        machine={machine}
        request={(request) => browse(machine.id, request)}
        back={() => setBrowsing(false)}
        tracking={
          <details>
            <summary>Tracking options · {start === today ? 'From today' : start}</summary>
            <label>
              Track from
              <input
                type="date"
                required
                max={today}
                value={start}
                onChange={(e) => setStart(e.target.value)}
              />
            </label>
            <label>
              Exclude paths containing
              <input
                maxLength={2000}
                value={exclude}
                onChange={(e) => setExclude(e.target.value)}
                placeholder="optional, comma-separated"
              />
            </label>
          </details>
        }
        disabled={busy || !start || start > today}
        onSelect={async (source) => {
          const bound = data.bindings.find((b) => b.device === machine.id && b.source === source.key)
          if (bound)
            return (
              'Already attached to ' +
              (data.projects.find((p) => p.id === bound.project)?.name || 'another project') +
              '.'
            )
          if (
            await submit('source', { device: machine.id, project: id, source: source.key, start, exclude })
          ) {
            setBrowsing(false)
            setStart(today)
            setExclude('')
          }
        }}
      />
    )
  return (
    <div className="wh-sources">
      {attached.map((b) => {
        const m = machines.find((m) => m.id === b.device)
        return (
          <div className="hub-line" key={b.id}>
            <FolderKanban size={18} />
            <div className="grow">
              <b>{b.label}</b>
              <small>
                {m?.name} · {b.kind} · from {b.start}
              </small>
              {!m?.catalog.some((c) => c.key === b.source) && <small>Unavailable on this computer</small>}
              {b.exclude && <small>Excludes {b.exclude}</small>}
            </div>
            <button
              className="icon"
              title={'Remove ' + b.label}
              disabled={busy}
              onClick={() =>
                confirm('Stop tracking this source? Recorded work will remain.') &&
                void submit('remove-source', { id: b.id })
              }
            >
              <Trash2 />
            </button>
          </div>
        )
      })}
      {!machine ? (
        <p>Pair a computer under Workers to add a folder or repository.</p>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!choice) return
            const form = new FormData(e.currentTarget)
            void submit('source', {
              device: machine.id,
              project: id,
              source: choice.key,
              start: choice.since || form.get('start'),
              exclude: form.get('exclude') || '',
            })
          }}
        >
          {machines.length > 1 && (
            <label>
              Computer
              <select
                value={machine.id}
                onChange={(e) => {
                  setDevice(e.target.value)
                  setBrowsing(false)
                  setStart(today)
                  setExclude('')
                  setKey('')
                }}
              >
                {machines.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} · {online(m) ? 'Online' : 'Offline'}
                  </option>
                ))}
              </select>
            </label>
          )}
          {machine.version !== 'desktop' && (
            <button
              type="button"
              onClick={() => {
                setDevice(machine.id)
                setBrowsing(true)
              }}
            >
              <FolderPlus /> Browse folders
            </button>
          )}
          {choice ? (
            <>
              <label>
                Folder or repository
                <select value={choice.key} onChange={(e) => setKey(e.target.value)}>
                  {options.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label} · {c.kind}
                    </option>
                  ))}
                </select>
              </label>
              {choice.since ? (
                <small>Uses the desktop project's settings from {choice.since}.</small>
              ) : (
                <div key={choice.key}>
                  <label>
                    Track from
                    <input name="start" type="date" required defaultValue={today} max={today} />
                  </label>
                  <label>
                    Exclude paths containing
                    <input name="exclude" maxLength={2000} placeholder="optional, comma-separated" />
                  </label>
                </div>
              )}
              <button disabled={busy} className="primary">
                <FolderPlus /> Add source
              </button>
            </>
          ) : (
            <p>
              {machine.catalog.length
                ? 'All available sources are already attached.'
                : 'No folders selected yet.'}
            </p>
          )}
          <details>
            <summary>Make more sources available</summary>
            <p>
              On this computer, run the installed worker with a folder path, a workspace containing project
              folders, or a GitHub or GitLab repository and your Git author.
            </p>
            <code>{'node "$HOME/.wdhd/worker/worker.cjs" folder "PATH"'}</code>
            <code>{'node "$HOME/.wdhd/worker/worker.cjs" workspace "PATH"'}</code>
            <code>{'node "$HOME/.wdhd/worker/worker.cjs" repo "HTTPS_URL" "AUTHOR"'}</code>
            <small>
              Only approved source names appear here. Credentials and file contents stay on the computer.
            </small>
          </details>
        </form>
      )}
    </div>
  )
}

export function Hub() {
  const [device, scope] = useState('')
  const [data, set] = useState<HubData>(),
    [error, tell] = useState(''),
    [token, auth] = useState(() => sessionStorage.getItem(session) || ''),
    [tab, select] = useState<Page>(() => (location.hash === '#ai' ? 'AI reports' : 'Overview')),
    [aiProject, chooseAIProject] = useState(''),
    [filter, filterBy] = useState(''),
    [saved, notify] = useState(false),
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
    select('Overview')
    filterBy('')
    scope('')
    notify(false)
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
    if (!modal) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        show(undefined)
        tell('')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [modal])
  useEffect(() => {
    if (!token) return
    void refresh()
    const timer = setInterval(
      () => {
        if (!document.hidden) void refresh()
      },
      modal === 'invite' ? 3000 : 10000,
    )
    return () => clearInterval(timer)
  }, [token, modal === 'invite'])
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
      if (r.code) {
        project(r.device)
        generated(r.code)
      } else if (r.token)
        generated(location.origin + (route === 'display' ? '/#display/' : '/#report/') + r.token)
      else if (route !== 'source' && route !== 'remove-source') show(undefined)
      await refresh()
      return true
    } catch (e: any) {
      tell(e.message)
      return false
    } finally {
      wait(false)
    }
  }
  function startSession(value: string) {
    sessionStorage.setItem(session, value)
    auth(value)
    tell('')
  }
  if (!token)
    return (
      <Access
        message={error}
        authenticate={async (setup, values) => {
          const r = await api(setup ? 'auth/setup' : 'login', '', values)
          startSession(r.token)
        }}
      />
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
    .filter(
      (u) =>
        u.at >= days[0].start &&
        [u.title, u.name, u.text].some((v) => v.toLowerCase().includes(filter.toLowerCase())),
    )
  const browse = (device: string, request: FolderRequest) =>
    api('owner/browse', token, { device, request }, 12500)
  const browsingMachine = machines.find((m) => m.id === target)
  const paired = modal === 'invite' && machines.find((m) => m.id === target)
  const shareProject = data.projects.find((p) => p.id === target)
  const dateInput = (t: number) => format(t, "yyyy-MM-dd'T'HH:mm")
  const add = () => open('manual')

  const go = (p: Page, projectId = '') => {
    if (p === 'AI reports' || location.hash === '#ai')
      history.replaceState(
        null,
        '',
        location.pathname + location.search + (p === 'AI reports' ? '#ai' : ''),
      )
    chooseAIProject(projectId)
    select(p)
    scope('')
    filterBy('')
    notify(false)
    tell('')
    window.scrollTo(0, 0)
  }
  const today = days.at(-1)!
  const values = days.map((d) => total(sessions, d.start, d.end))
  // Keep both the grid and labels on whole hours, even for partial-hour sessions.
  const peakHours = Math.max(4, Math.ceil(Math.max(...values) / hour))
  const tickHours = Math.ceil(peakHours / 6)
  const sum = values.reduce((a, b) => a + b, 0)
  const byKind = (kind: string) =>
    total(
      sessions.filter((s) => s.kind === kind),
      days[0].start,
    )
  const active = machines.filter(online)
  const entries = manual.filter((m) => m.end > days[0].start)
  const activeProjects = projects.filter((p) => total(p.sessions, today.start) > 0).length
  const stats = [
    {
      name: 'Today',
      icon: Clock3,
      value: duration(values.at(-1)!),
      detail: activeProjects + (activeProjects === 1 ? ' active project' : ' active projects'),
      page: 'Activity',
    },
    {
      name: 'Last ' + range + ' days',
      icon: CalendarDays,
      value: duration(sum),
      detail: duration(sum / range) + ' daily average',
      page: 'Activity',
    },
    {
      name: 'Manual time',
      icon: Timer,
      value: duration(byKind('manual')),
      detail: device
        ? 'Computer activity only'
        : entries.length + (entries.length === 1 ? ' entry' : ' entries'),
      page: 'Manual work',
    },
    {
      name: 'Workers online',
      icon: Monitor,
      value: active.length + ' / ' + machines.filter((m) => !m.revoked).length,
      detail: active.filter((m) => m.local || m.paused || m.ack).length + ' paused',
      page: 'Workers',
    },
  ] as const
  const newProject = (
    <button onClick={() => open('project')}>
      <Plus />
      New project
    </button>
  )
  const log = (
    <button onClick={add}>
      <Clock3 />
      Log work
    </button>
  )
  const periodPicker = (
    <select aria-label="Range" value={range} onChange={(e) => period(Number(e.target.value))}>
      {[7, 14, 30, 90].map((n) => (
        <option value={n} key={n}>
          Last {n} days
        </option>
      ))}
    </select>
  )
  const sourcePicker = (
    <select aria-label="Source computer" value={device} onChange={(e) => scope(e.target.value)}>
      <option value="">All computers + manual work</option>
      {devices.map((d) => (
        <option key={d} value={d}>
          {machines.find((m) => m.id === d)?.name || 'Desktop ' + d.slice(0, 6)}
        </option>
      ))}
    </select>
  )
  const projectRows = projects
    .filter((p) => p.name.toLowerCase().includes(filter.toLowerCase()))
    .sort((a, b) => total(b.sessions, days[0].start) - total(a.sessions, days[0].start))
  const projectList = (
    <section className="wh-projects">
      <div className="between">
        <h3>
          <FolderKanban />
          {tab === 'Client reports' ? 'Report access' : 'Projects'}
        </h3>
        {tab === 'Overview' ? (
          <button className="plain" onClick={() => go('Projects')}>
            View all <ArrowUpRight />
          </button>
        ) : (
          <small>
            {projectRows.length} {projectRows.length === 1 ? 'project' : 'projects'}
          </small>
        )}
      </div>
      {projectRows.slice(0, tab === 'Overview' ? 5 : undefined).map((p) => (
        <div className="hub-line wrap" key={p.id}>
          <i className="dot" style={{ background: p.color }} />
          <div className="grow">
            <b>{p.name}</b>
            <small>
              {p.sharing === 'off'
                ? 'Private'
                : p.sharing === 'guarded'
                  ? 'Passcode protected'
                  : 'Anyone with the link'}
            </small>
          </div>
          <span>{duration(total(p.sessions, days[0].start))}</span>
          {tab === 'Projects' && (
            <button title={'Sources for ' + p.name} onClick={() => open('sources', undefined, p.id)}>
              <FolderPlus /> Sources · {data.bindings.filter((b) => b.project === p.id).length}
            </button>
          )}
          {(tab === 'Projects' || tab === 'Client reports') && (
            <button title={'AI report for ' + p.name} onClick={() => go('AI reports', p.id)}>
              <Sparkles /> AI report
            </button>
          )}
          <button
            className={tab === 'Overview' ? 'icon' : ''}
            title={'Share ' + p.name}
            onClick={() => open('share', undefined, p.id)}
          >
            <Link2 />
            {tab !== 'Overview' && (p.sharing === 'off' ? 'Share' : 'Manage')}
          </button>
        </div>
      ))}
      {!projectRows.length && (
        <div className="wh-empty">
          <FolderKanban />
          {filter ? 'No matching projects' : device ? 'No projects on this computer' : 'No projects yet'}
        </div>
      )}
    </section>
  )
  const activity = (
    <section className="wh-feed">
      <div className="between">
        <h3>
          <Activity />
          Recent work
        </h3>
        {tab === 'Overview' ? (
          <button className="plain" onClick={() => go('Activity')}>
            View activity <ArrowUpRight />
          </button>
        ) : (
          <small>{latest.length} updates</small>
        )}
      </div>
      {latest.length ? (
        <div className="wh-table">
          <table>
            <thead>
              <tr>
                <th>Work</th>
                <th>Project</th>
                <th>Type</th>
                <th>Recorded</th>
              </tr>
            </thead>
            <tbody>
              {latest.slice(0, tab === 'Overview' ? 6 : undefined).map((u, i) => (
                <tr key={i}>
                  <td>
                    <b>{u.title}</b>
                    <p>{u.text}</p>
                  </td>
                  <td>
                    <span className="row">
                      <i className="dot" style={{ background: u.color }} />
                      {u.name}
                    </span>
                  </td>
                  <td>
                    <span className="wh-tag">{manual.some((m) => m.id === u.id) ? 'Manual' : u.type}</span>
                  </td>
                  <td>{format(u.at, 'MMM d, HH:mm')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="wh-note">No updates for this period.</p>
      )}
    </section>
  )
  const searchBox = (
    <label className="wh-filter">
      <ListFilter />
      <input
        type="search"
        aria-label={'Filter ' + tab}
        placeholder={'Filter ' + tab.toLowerCase()}
        value={filter}
        onChange={(e) => filterBy(e.target.value)}
      />
    </label>
  )
  return (
    <WorkspaceFrame
      username={data.username}
      page={tab}
      change={go}
      desk={() => open('display')}
      logout={() => {
        void api('owner/logout', token, {}).catch(() => {})
        forget()
      }}
    >
      <OverviewBanner title={tab} description={format(new Date(), 'EEEE, MMMM d, yyyy')}>
        <div className="row wrap">
          {tab === 'Overview' && data.projects.length > 0 && newProject}
          {(tab === 'Overview' || tab === 'Manual work') && data.projects.length > 0 && log}
          {tab === 'Manual work' && !data.projects.length && newProject}
          {(tab === 'Projects' || tab === 'Client reports') && newProject}
        </div>
      </OverviewBanner>
      {error && !modal && <div role="alert">{error}</div>}
      {(tab === 'Overview' || tab === 'Activity') && (
        <div className="between wrap wh-controls">
          <div className="row wrap">
            <b>
              {format(days[0].start, 'MMM d, yyyy')} – {format(today.start, 'MMM d, yyyy')}
            </b>
            {periodPicker}
          </div>
          <div className="row wrap">
            {tab === 'Activity' && searchBox}
            {sourcePicker}
          </div>
        </div>
      )}
      {tab === 'Overview' && (
        <>
          <div className="wh-stats">
            {stats.map(({ name, icon: Icon, value, detail, page }) => (
              <button key={name} className="mission-metric" onClick={() => go(page)}>
                <span className="row">
                  <i className="metric-icon">
                    <Icon />
                  </i>
                  {name}
                  <ArrowUpRight />
                </span>
                <strong>{value}</strong>
                <small>{detail}</small>
              </button>
            ))}
          </div>
          {!data.projects.length && (
            <section className="wh-intro">
              <div>
                <h3>Set up your workspace</h3>
                <p>Pair a computer in Workers and attach its folders in Projects, or log time manually.</p>
              </div>
              <button className="primary" onClick={() => open('project')}>
                Create project <ArrowUpRight />
              </button>
            </section>
          )}
          <div className="wh-panels">
            <section>
              <div className="between">
                <h3>
                  <Activity />
                  Combined activity
                </h3>
                <small>{duration(sum)} total</small>
              </div>
              <Chart
                height={215}
                option={{
                  animation: false,
                  grid: { top: 18, left: 14, right: 14, bottom: 12, containLabel: true },
                  tooltip: {
                    trigger: 'axis',
                    renderMode: 'richText',
                    confine: true,
                    valueFormatter: duration,
                  },
                  xAxis: {
                    type: 'category',
                    axisTick: { show: false },
                    axisLine: { show: false },
                    axisLabel: { color: '#838b8b', fontSize: 11 },
                    data: days.map((d) => (range === 7 ? format(d.start, 'EEE') : d.label)),
                  },
                  yAxis: {
                    type: 'value',
                    min: 0,
                    interval: tickHours * hour,
                    max: Math.ceil(peakHours / tickHours) * tickHours * hour,
                    axisLabel: {
                      formatter: (n: number) => Math.round(n / hour) + 'h',
                      color: '#838b8b',
                      fontSize: 11,
                    },
                    splitLine: { lineStyle: { color: '#838b8b36', type: 'dashed' } },
                  },
                  series: [
                    {
                      type: 'bar',
                      name: 'Work',
                      barMaxWidth: 38,
                      itemStyle: { borderRadius: [5, 5, 0, 0], color: '#318769' },
                      data: values,
                    },
                  ],
                }}
              />
              <div className="wh-breakdown">
                {['measured', 'manual', 'estimated'].map((k) => (
                  <div key={k}>
                    <small>{k}</small>
                    <b>{duration(byKind(k))}</b>
                  </div>
                ))}
              </div>
            </section>
            {projectList}
          </div>
          {activity}
        </>
      )}
      {tab === 'Activity' && activity}
      {(tab === 'Projects' || tab === 'Client reports') && (
        <>
          <div className="between wrap wh-controls">
            {searchBox}
            {periodPicker}
          </div>
          {tab === 'Client reports' && (
            <p>
              Each link opens a single project’s timechart and chat. You can replace or revoke it at any
              time.
            </p>
          )}
          {projectList}
        </>
      )}
      {tab === 'AI reports' && (
        <AIReports
          projects={data.projects}
          initial={aiProject}
          call={(route, body) => api('owner/' + route, token, body, 97000)}
        />
      )}
      {tab === 'Account' && (
        <section className="wh-settings">
          <h3>
            <UserRound />
            Account settings
          </h3>
          <form
            key={data.username}
            onSubmit={async (e) => {
              e.preventDefault()
              const form = e.currentTarget
              const fields = Object.fromEntries(new FormData(form)) as Record<string, string>
              if (fields.password !== fields.confirm) return tell('Passwords do not match.')
              wait(true)
              notify(false)
              tell('')
              try {
                const r = await api('owner/account', token, {
                  username: fields.username,
                  password: fields.password,
                  currentPassword: fields.currentPassword,
                })
                startSession(r.token)
                set({ ...data, username: r.username })
                form.reset()
                notify(true)
              } catch (e: any) {
                tell(e.message)
              } finally {
                wait(false)
              }
            }}
          >
            <label>
              Username
              <input
                name="username"
                autoComplete="username"
                defaultValue={data.username}
                required
                maxLength={128}
              />
            </label>
            <Password name="currentPassword" label="Current password" />
            <Password name="password" label="New password" fresh />
            <Password name="confirm" label="Confirm new password" fresh />
            <small>Saving changes signs out all other sessions.</small>
            <button className="primary" disabled={busy}>
              Save changes
            </button>
            {saved && <p role="status">Account updated.</p>}
          </form>
        </section>
      )}
      {tab === 'Workers' && (
        <section>
          <div className="between wrap">
            <h3>Computers</h3>
            <div className="row wrap">
              <button
                className="primary"
                disabled={busy}
                onClick={() => {
                  open('invite')
                  void submit('invite', {})
                }}
              >
                <Plus />
                Pair computer
              </button>
            </div>
          </div>
          <p>
            Workers check in every 10 seconds. A local privacy pause can only be cleared on the computer.
          </p>
          <details>
            <summary>Other ways to connect</summary>
            <p>
              Enter your code in the desktop app under Worker, or download the standalone file and run it
              with Node.js 22.13.1+.
            </p>
            <button onClick={download}>
              <Download />
              Download worker
            </button>
            <code>node wdhd-worker.cjs install {location.origin}</code>
          </details>
          {!machines.length && (
            <div className="wh-empty">
              <Monitor />
              No computers paired yet
            </div>
          )}
          {machines.map((m) => {
            const cmd = (action: string) => submit('control', { id: m.id, action })
            return (
              <div className="hub-line wrap" key={m.id}>
                <Monitor size={20} />
                <div className="grow">
                  <b>{m.name}</b>
                  <small>
                    {m.projects.map(projectName).join(' · ') || 'No sources attached'}
                    {m.version && ' · ' + m.version}
                  </small>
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
                    {m.version !== 'desktop' && (
                      <button onClick={() => open('browse', undefined, m.id)}>
                        <FolderPlus />
                        Browse folders
                      </button>
                    )}
                    <button title={'Rename ' + m.name} onClick={() => open('rename', undefined, m.id)}>
                      <Pencil />
                      Rename
                    </button>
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
            Log meetings, planning, site visits and other work. Entries stay private unless you share them.
          </p>
          {!manual.length && (
            <div className="wh-empty">
              <Clock3 />
              {data.projects.length ? 'No manual entries yet' : 'Create a project to log your first entry.'}
            </div>
          )}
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
      {modal && (
        <div className="overlay">
          <section role="dialog">
            <div className="between">
              <h3>
                {
                  {
                    browse: 'Browse folders',
                    sources: 'Sources · ' + shareProject?.name,
                    rename: 'Rename computer',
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
            {modal === 'browse' ? (
              result ? (
                <div className="hub-result">
                  <strong role="status">{result} is available in Projects → Sources.</strong>
                  <button
                    className="primary"
                    onClick={() => {
                      show(undefined)
                      go('Projects')
                    }}
                  >
                    Open Projects
                  </button>
                  <button onClick={() => generated('')}>Browse another folder</button>
                </div>
              ) : (
                browsingMachine && (
                  <FolderPicker
                    machine={browsingMachine}
                    request={(request) => browse(target, request)}
                    onSelect={async (source) => {
                      await refresh()
                      generated(source.label)
                    }}
                    key={target + ':' + browsingMachine.version}
                  />
                )
              )
            ) : modal === 'sources' ? (
              <ProjectSources data={data} id={target} busy={busy} submit={submit} browse={browse} />
            ) : paired ? (
              <div className="hub-result">
                <strong role="status">
                  <Check size={16} /> {paired.name} paired
                </strong>
                <small>
                  {paired.seen
                    ? 'Choose the sources to track in Projects.'
                    : 'Waiting for the worker to start in the background.'}
                </small>
                <button
                  className="primary"
                  onClick={() => {
                    show(undefined)
                    go('Projects')
                  }}
                >
                  Open Projects
                </button>
                {paired.version !== 'desktop' && (
                  <button onClick={() => open('browse', undefined, paired.id)}>
                    <FolderPlus /> Browse folders
                  </button>
                )}
                <button onClick={() => open('rename', undefined, paired.id)}>Rename computer</button>
              </div>
            ) : result && modal === 'invite' ? (
              <div className="hub-result">
                <PairCommand code={result} />
                <details>
                  <summary>Pair the desktop app manually</summary>
                  <code>{result}</code>
                  <button
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(result)
                        copy(true)
                      } catch {
                        tell('Select and copy the code above.')
                      }
                    }}
                  >
                    {copied ? 'Copied' : 'Copy code'}
                  </button>
                </details>
              </div>
            ) : result ? (
              <div className="hub-result">
                <div className="desk-qr">
                  <QRCodeSVG value={result} size={200} marginSize={4} />
                </div>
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
                  if (modal === 'invite') void submit('invite', {})
                  if (modal === 'rename') void submit('rename', { id: target, name: v.name })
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
                {modal === 'rename' && (
                  <label>
                    Computer name
                    <input
                      autoFocus
                      name="name"
                      required
                      maxLength={64}
                      defaultValue={machines.find((m) => m.id === target)?.name}
                    />
                  </label>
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
                      rename: 'Save name',
                      invite: busy ? 'Generating code…' : 'Generate code',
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
    </WorkspaceFrame>
  )
}
export function WorkerSettings({ state, act }: { state: State; act: (body: any) => Promise<boolean> }) {
  const w = state.worker
  if (!w)
    return (
      <section>
        <h3>Pair with a work hub</h3>
        <p>
          Choose Workers → Pair computer in the hub. Pairing makes your desktop project names available
          under Projects → Sources. Only attached projects send filtered activity.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void act({
              op: 'worker-pair',
              offerProjects: true,
              ...Object.fromEntries(new FormData(e.currentTarget)),
            })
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
          {w.projects.length
            ? 'Only filtered reports sync.'
            : 'Manage this computer’s sources under Projects in the hub.'}
        </small>
        <div className="row wrap">
          {w.projects.length > 0 && (
            <button disabled={w.revoked} className="primary">
              Save mapping
            </button>
          )}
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
