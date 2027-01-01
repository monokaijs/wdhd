'use client'
import { Hub, RemoteDesk, WorkerSettings } from './hub'
import { Desk } from './desk'
import { Pair } from './pair'
import './desk.css'
import React, { useState, useEffect, useRef } from 'react'
import {
  LayoutDashboard,
  Monitor,
  Unplug,
  FolderKanban,
  History,
  Settings2,
  ShieldCheck,
  ChartNoAxesColumn,
  UsersRound,
  Clock3,
  ArrowUpRight,
  ArrowRight,
  ExternalLink,
  ChevronRight,
  CalendarDays,
  Plus,
  Pause,
  Play,
  RefreshCw,
  LockKeyhole,
  Send,
  Copy,
  X,
  Sparkles,
  Menu,
  Layers3,
  Globe,
  MessageCircle,
  Check,
  ChevronDown,
  FolderOpen,
  Pencil,
  Radio,
} from 'lucide-react'
import {
  Report,
  OwnerProject,
  State,
  Settings,
  calendar,
  day,
  total,
  duration,
  minute,
  hour,
  Session,
  palette,
} from '../../../packages/core/index'
import { rangeFor } from '../../../packages/core/ranges'
import { Bars, Donut, Spark } from './charts'
import { format } from 'date-fns'
const navigation = [
  { name: 'Overview', Icon: LayoutDashboard },
  { name: 'Timeline', Icon: ChartNoAxesColumn },
  { name: 'Projects', Icon: FolderKanban },
  { name: 'Activity feed', Icon: History },
  { name: 'Clients', Icon: UsersRound },
  { name: 'Worker', Icon: Unplug },
  { name: 'AI & server', Icon: Settings2 },
  { name: 'Privacy', Icon: ShieldCheck },
]
const inApp = () => !!(window as any).__TAURI_INTERNALS__
async function rpc(body: any) {
  const data = inApp()
    ? await (await import('@tauri-apps/api/core')).invoke('request', { body })
    : await (
        await fetch('/desktop', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
      ).json()
  if (data.error) throw Error(data.error)
  return data
}
const time = (n: number, zone?: string) =>
  new Date(n).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone })
const stamp = (n: number, zone?: string) =>
  new Date(n).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: zone }) +
  ' · ' +
  time(n, zone)
function Logo() {
  return (
    <span className="logo">
      <svg width="30" height="30" viewBox="0 0 32 32">
        <path
          d="M5 10v9q0 8 5 5l6-5 6 5q5 3 5-5V8M16 19V7"
          fill="none"
          stroke="currentColor"
          strokeWidth="4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      wdhd
    </span>
  )
}
function Dot({ color }: { color: string }) {
  return <i className="dot" style={{ background: color }} />
}
function Status({ on, text }: { on: boolean; text?: string }) {
  return (
    <span className={'status ' + (on ? 'live' : '')}>
      <i />
      {text || (on ? 'Tracking on' : 'Paused')}
    </span>
  )
}
function Range({ n, set }: { n: number; set: (n: number) => void }) {
  return (
    <label className="range">
      <CalendarDays size={15} />
      <select aria-label="Date range" value={n} onChange={(e) => set(+e.target.value)}>
        {[7, 14, 30, 90].map((k) => (
          <option key={k} value={k}>
            Last {k} days
          </option>
        ))}
        <option value="0">All history</option>
      </select>
      <ChevronDown size={14} />
    </label>
  )
}
type Modal = {
  type: 'project' | 'session' | 'update' | 'share'
  p?: OwnerProject
  s?: Session
  u?: OwnerProject['updates'][number]
}
type Act = (body: any) => Promise<boolean>
function Feed({
  projects,
  limit = 100,
  onEdit,
}: {
  projects: Report[]
  limit?: number
  onEdit?: (m: Modal) => void
}) {
  const list = projects
    .flatMap((p) => p.updates.map((u) => ({ u: u as OwnerProject['updates'][number], p })))
    .sort((a, b) => b.u.at - a.u.at)
    .slice(0, limit)
  return (
    <div>
      {!list.length && <p className="empty">Progress updates will appear here as work is recorded.</p>}
      {list.map(({ u, p }, i) => (
        <div className="entry" key={p.id + u.id}>
          <div className="glyph" style={{ color: p.color, background: p.color + '16' }}>
            <Layers3 size={17} />
          </div>
          <div className="grow">
            <div className="row wrap">
              <b>
                {!onEdit && '[' + (i + 1) + '] '}
                {u.title}
              </b>
              <span className="tag" style={{ color: p.color, background: p.color + '13' }}>
                {p.name}
              </span>
              {u.hidden
                ? 'Retracted'
                : u.held
                  ? 'Private'
                  : u.type === 'Daily' || u.type === 'Weekly'
                    ? u.type
                    : ''}
            </div>
            <p>{u.text}</p>
          </div>
          <small>{stamp(u.at, p.zone)}</small>
          {onEdit && (
            <button
              className="icon"
              title="Edit update"
              onClick={() => onEdit({ type: 'update', p: p as OwnerProject, u })}
            >
              <Pencil />
            </button>
          )}
        </div>
      ))}
    </div>
  )
}
function Summary({ projects, n, zone }: { projects: Report[]; n: number; zone: string }) {
  const days = rangeFor(projects, zone, n),
    sessions = projects.flatMap((p) => p.sessions),
    start = days[0].start,
    end = days.at(-1)!.end
  const measured = sessions.filter((s) => s.kind !== 'estimated'),
    sum = total(sessions, start, end)
  const stats = [
    {
      label: 'Total time',
      Icon: Clock3,
      value: duration(sum),
      color: '#b49aff',
      data: days.map((d) => total(sessions, d.start, d.end)),
    },
    {
      label: 'Measured',
      Icon: Radio,
      value: duration(total(measured, start, end)),
      color: '#78dfb6',
      data: days.map((d) => total(measured, d.start, d.end)),
    },
    {
      label: 'Estimated',
      Icon: History,
      value: duration(sum - total(measured, start, end)),
      color: '#f4b67e',
      data: days.map((d) =>
        total(
          sessions.filter((s) => s.kind === 'estimated'),
          d.start,
          d.end,
        ),
      ),
    },
  ]
  return (
    <div className="metrics">
      {stats.map(({ label, Icon, value, color, data }) => (
        <section key={label}>
          <div>
            <div className="row muted">
              <Icon size={16} color={color} />
              {label}
            </div>
            <h2>{value}</h2>
          </div>
          <Spark color={color} data={data} />
        </section>
      ))}
    </div>
  )
}
function Distribution({ projects, days }: { projects: Report[]; days: ReturnType<typeof calendar> }) {
  const from = days[0].start,
    to = days.at(-1)!.end
  return (
    <section>
      <h3>Time by project</h3>
      <Donut projects={projects} from={from} to={to} />
      <div className="legend">
        {projects.map((p) => (
          <div key={p.id} className="row">
            <Dot color={p.color} />
            <span className="grow">{p.name}</span>
            <span>{duration(total(p.sessions, from, to))}</span>
          </div>
        ))}
      </div>
    </section>
  )
}
function Heat({ projects, zone }: { projects: Report[]; zone: string }) {
  const sessions = projects.flatMap((p) => p.sessions),
    days = calendar(zone, 7 * 48)
  return (
    <section>
      <div className="between">
        <h3>Activity history</h3>
        <small>Less ▫ ▪ ◼ More</small>
      </div>
      <div className="heat">
        {days.map((d) => {
          const n = total(sessions, d.start, d.end)
          return (
            <i
              key={d.key}
              title={d.key + ' · ' + duration(n)}
              style={{
                background: n ? 'rgba(175,150,255,' + Math.min(1, 0.23 + n / (10 * hour)) + ')' : '',
              }}
            />
          )
        })}
      </div>
    </section>
  )
}
function Owner({ initial, openDesk }: { initial: State; openDesk: () => void }) {
  const [state, set] = useState(initial),
    [page, go] = useState('Overview'),
    [n, range] = useState(7),
    [project, filter] = useState(''),
    [modal, show] = useState<Modal>(),
    [notice, msg] = useState(''),
    [menu, toggle] = useState(false),
    [busy, setBusy] = useState(false),
    [count, more] = useState(60)
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone,
    all = state.projects,
    projects = all.filter((p) => !project || p.id === project),
    days = rangeFor(projects, zone, n),
    sessions = projects
      .flatMap((p) => p.sessions.map((s) => ({ p, s })))
      .filter(({ s }) => s.end > days[0].start)
      .sort((a, b) => b.s.start - a.s.start)
  const nav = (s: string) => {
    go(s)
    filter('')
    toggle(false)
    more(60)
  }
  const action: Act = async (body) => {
    setBusy(true)
    try {
      set(await rpc(body))
      show(undefined)
      msg(body.op === 'toggle' ? 'Tracking state updated' : 'Saved')
      return true
    } catch (e) {
      msg(String(e))
      return false
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    const t = setInterval(
      () =>
        rpc({ op: 'state' })
          .then(set)
          .catch(() => msg('Collector unavailable')),
      6000,
    )
    return () => clearInterval(t)
  }, [])
  useEffect(() => {
    if (notice) {
      const t = setTimeout(() => msg(''), 4500)
      return () => clearTimeout(t)
    }
  }, [notice])
  const add = () => show({ type: 'project' })
  return (
    <div className={'shell ' + (menu ? 'open' : '')}>
      <aside>
        <Logo />
        <div className="navlabel">Workspace</div>
        {navigation.map(({ name, Icon }, i) => (
          <React.Fragment key={name}>
            {i === 5 && <div className="navlabel">Settings</div>}
            <button onClick={() => nav(name)} className={'nav ' + (name === page ? 'selected' : '')}>
              <Icon />
              {name}
            </button>
          </React.Fragment>
        ))}
        <button className="nav" onClick={openDesk}>
          <Monitor />
          Desk display
        </button>
        <div className="navlabel between">
          Projects
          <button title="Add project" className="icon" onClick={add}>
            <Plus />
          </button>
        </div>
        <div className="projectnav">
          {all.map((p) => (
            <button
              key={p.id}
              className={'nav ' + (project === p.id ? 'selected' : '')}
              onClick={() => {
                nav('Timeline')
                filter(p.id)
              }}
            >
              <Dot color={p.color} />
              {p.name}
            </button>
          ))}
        </div>
        <div className="foot">
          <div className="between">
            <Status on={!state.paused} text={state.preview ? 'Sample workspace' : undefined} />
            <button
              title={state.localPause ? 'Clear local pause' : 'Pause locally'}
              className="icon"
              onClick={() => action({ op: 'toggle' })}
            >
              {state.localPause ? <Play /> : <Pause />}
            </button>
          </div>
          <small>
            {state.preview
              ? 'Changes reset on restart'
              : state.worker
                ? state.worker.online
                  ? 'Worker connected'
                  : 'Worker offline'
                : state.connected
                  ? 'Server connected'
                  : 'Local workspace'}
          </small>
        </div>
      </aside>
      <main>
        <header className="between">
          <div className="row">
            <button className="icon mobile" onClick={() => toggle(!menu)}>
              <Menu />
            </button>
            <span className="crumb">Workspace</span>
            <ChevronRight className="crumb" size={15} />
            {page}
          </div>
          <div className="row">
            <button className="plain" disabled={state.remotePause} onClick={() => action({ op: 'toggle' })}>
              <Status
                on={!state.paused}
                text={state.preview ? (state.paused ? 'Paused' : 'Preview') : undefined}
              />
            </button>
            <button className="icon" title="Open desk display" onClick={openDesk}>
              <Monitor />
            </button>
            <button className="primary" onClick={add}>
              <Plus />
              New project
            </button>
          </div>
        </header>
        <div className="content">
          <div className="between heading">
            <div>
              <h1>{project ? projects[0]?.name : page}</h1>
              <p>
                {page === 'Overview'
                  ? format(new Date(), 'EEEE, MMMM d, yyyy')
                  : (
                      {
                        Timeline: 'Inspect, adjust or split your work sessions.',
                        Projects: 'Manage folders, repositories and history.',
                        Clients: 'Publish a report or connect a Slack channel.',
                        'Activity feed': 'Review generated summaries and client-visible updates.',
                        'AI & server': 'One model for analysis, estimates and customer chat.',
                        Privacy: 'Control collection and review publication events.',
                      } as any
                    )[page]}
              </p>
            </div>
            {['Overview', 'Timeline'].includes(page) && <Range n={n} set={range} />}
          </div>
          {state.paused && (
            <div className="banner">
              {state.remotePause
                ? 'Paused from the work hub. Local privacy controls stay independent.'
                : 'Privacy mode is on. Collection, analysis and publishing are paused on this device.'}
            </div>
          )}
          {!all.length && ['Overview', 'Projects', 'Timeline', 'Clients'].includes(page) ? (
            <section className="empty start">
              <FolderKanban size={36} />
              <h2>Connect your first project</h2>
              <p>
                Choose a local folder or a Git repository, then set the date to begin reconstructing your
                timeline.
              </p>
              <button className="primary" onClick={add}>
                <Plus />
                Add project
              </button>
            </section>
          ) : (
            <>
              {page === 'Overview' && (
                <>
                  <Summary projects={projects} n={n} zone={zone} />
                  <div className="split">
                    <section>
                      <div className="between">
                        <h3>Work activity</h3>
                        <button className="plain" onClick={() => nav('Timeline')}>
                          View timeline <ArrowUpRight />
                        </button>
                      </div>
                      <Bars projects={projects} days={days} />
                      <div className="row wrap keys">
                        {projects.map((p) => (
                          <span className="row" key={p.id}>
                            <Dot color={p.color} />
                            {p.name}
                          </span>
                        ))}
                      </div>
                    </section>
                    <Distribution projects={projects} days={days} />
                  </div>
                  <section>
                    <div className="between">
                      <h3>Recent activity</h3>
                      <button className="plain" onClick={() => nav('Activity feed')}>
                        View all <ArrowRight />
                      </button>
                    </div>
                    <Feed projects={projects} limit={5} onEdit={show} />
                  </section>
                  <Heat projects={projects} zone={zone} />
                </>
              )}
              {['Activity feed', 'Timeline'].includes(page) && (
                <div className="between">
                  <select value={project} onChange={(e) => filter(e.target.value)}>
                    <option value="">All projects</option>
                    {all.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  {page === 'Timeline' && (
                    <button onClick={() => show({ type: 'session', p: projects[0] })}>
                      <Plus />
                      Add time
                    </button>
                  )}
                </div>
              )}
              {page === 'Timeline' && (
                <>
                  <section>
                    <h3>Time recorded</h3>
                    <Bars projects={projects} days={days} zoom />
                  </section>
                  <section>
                    <h3>Work sessions</h3>
                    {!sessions.length && <p className="empty">No sessions in this period.</p>}
                    {sessions.slice(0, count).map(({ s, p }) => (
                      <button
                        className="session"
                        key={p.id + s.id}
                        onClick={() => show({ type: 'session', s, p })}
                      >
                        <span className="row">
                          <Dot color={p.color} />
                          {p.name}
                        </span>
                        <span>
                          {stamp(s.start)} – {time(s.end)}
                        </span>
                        <small>
                          {s.source} · {s.kind === 'estimated' ? s.confidence + ' confidence' : s.kind}
                        </small>
                        <b>{duration(s.end - s.start)}</b>
                        <Pencil size={14} />
                      </button>
                    ))}
                    {sessions.length > count && <button onClick={() => more(count + 60)}>Show more</button>}
                  </section>
                  <Heat projects={projects} zone={zone} />
                </>
              )}
              {page === 'Activity feed' && (
                <section>
                  <Feed projects={projects} limit={count} onEdit={show} />
                  {projects.flatMap((p) => p.updates).length > count && (
                    <button onClick={() => more(count + 60)}>Show more</button>
                  )}
                </section>
              )}
              {['Projects', 'Clients'].includes(page) &&
                all.map((p) => (
                  <section key={p.id}>
                    <div className="between">
                      <h3 className="row">
                        <Dot color={p.color} />
                        {p.name}
                      </h3>
                      <button onClick={() => show({ type: page === 'Clients' ? 'share' : 'project', p })}>
                        {page === 'Clients' ? <Globe /> : <Settings2 />}
                        {page === 'Clients' ? 'Web access' : 'Configure'}
                      </button>
                    </div>
                    {page === 'Projects' ? (
                      <>
                        <p>{[p.root, p.repo].filter(Boolean).join(' · ')}</p>
                        <div className="between wrap">
                          <small>
                            {p.start} onwards · {duration(total(p.sessions))} · {p.events} events ·{' '}
                            {p.status}
                          </small>
                          <button
                            disabled={busy || state.paused}
                            onClick={() => action({ op: 'scan', id: p.id })}
                          >
                            <RefreshCw />
                            Rescan
                          </button>
                        </div>
                        <details>
                          <summary>Evidence and device pairing</summary>
                          <p>Project ID · {p.id}</p>
                          <small>Use the same ID when adding this project on another device.</small>
                          {p.evidence?.map((e, i) => (
                            <p key={i}>
                              {stamp(e.at, p.zone)} · {e.kind} · {e.title}
                            </p>
                          ))}
                        </details>
                      </>
                    ) : (
                      <>
                        <p>
                          {p.sharing === 'off'
                            ? 'Web access disabled'
                            : p.sharing === 'public'
                              ? 'Anyone with the link'
                              : 'Passcode protected'}{' '}
                          · {p.channel ? 'Slack ' + p.channel : 'No Slack channel'}
                        </p>
                        <div className="row wrap">
                          {p.link && (
                            <button
                              onClick={() =>
                                navigator.clipboard.writeText(p.link).then(() => msg('Link copied'))
                              }
                            >
                              <Copy />
                              Copy link
                            </button>
                          )}
                          <button onClick={() => show({ type: 'project', p })}>
                            <MessageCircle />
                            Slack settings
                          </button>
                        </div>
                      </>
                    )}
                  </section>
                ))}
            </>
          )}
          {page === 'Worker' && <WorkerSettings state={state} act={action} />}
          {page === 'AI & server' && <Preferences state={state} act={action} msg={msg} />}
          {page === 'Privacy' && (
            <>
              <section>
                <div className="between">
                  <h3>Privacy mode</h3>
                  <button onClick={() => action({ op: 'toggle' })}>
                    {state.localPause ? 'Resume tracking' : 'Pause tracking'}
                  </button>
                </div>
                <p>
                  Paused intervals are excluded from future history scans on this device. Published reports
                  stay available. Add private filenames and terms in each project’s settings.
                </p>
              </section>
              <section>
                <h3>Blocked terms across projects</h3>
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    action({
                      op: 'settings',
                      settings: {
                        ...state.settings,
                        blocked: new FormData(e.currentTarget).get('blocked'),
                      },
                    })
                  }}
                >
                  <textarea
                    name="blocked"
                    defaultValue={state.settings.blocked}
                    placeholder="Names, internal terms or identifiers, separated by commas"
                  />
                  <button>Save filters</button>
                </form>
              </section>
              {[
                ['Publication log', state.audit],
                ['Diagnostics', state.errors],
              ].map(([title, list]) => (
                <section key={String(title)}>
                  <h3>{title}</h3>
                  {list.length ? (
                    (list as string[]).map((s, i) => <p key={i}>{s}</p>)
                  ) : (
                    <p>No events yet.</p>
                  )}
                </section>
              ))}
            </>
          )}
        </div>
      </main>
      {modal && (
        <Dialog modal={modal} close={() => show(undefined)} state={state} act={action} busy={busy} />
      )}
      {notice && (
        <div role="status" className="toast">
          {notice}
        </div>
      )}
    </div>
  )
}
function Preferences({ state, act, msg }: { state: State; act: Act; msg: (s: string) => void }) {
  const [s, set] = useState(state.settings),
    [key, secret] = useState(''),
    [owner, server] = useState(''),
    [models, list] = useState<string[]>([])
  function field(k: keyof Settings) {
    return { value: s[k], onChange: (e: any) => set({ ...s, [k]: e.target.value }) }
  }
  async function connect(op: string) {
    try {
      const r = await rpc({ op, settings: s, key })
      if (r.url) await (await import('@tauri-apps/plugin-opener')).openUrl(r.url)
      else {
        list(r.models)
        msg('Connected · ' + r.models.length + ' models')
      }
    } catch (e) {
      msg(String(e))
    }
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        act({ op: 'settings', settings: s, key, owner }).then((ok) => {
          if (ok) {
            secret('')
            server('')
          }
        })
      }}
    >
      <section>
        <h3>Model provider</h3>
        <label>
          Provider
          <select
            value={s.provider}
            onChange={(e) => {
              set({ ...s, provider: e.target.value as Settings['provider'], model: '' })
              list([])
              secret('')
            }}
          >
            <option value="off">Off · time tracking only</option>
            <option value="codex">Codex CLI · ChatGPT sign-in</option>
            <option value="openai">OpenAI API</option>
            <option value="claude">Claude API</option>
          </select>
        </label>
        {s.provider !== 'off' && (
          <>
            {s.provider === 'codex' ? (
              <button type="button" onClick={() => connect('login')}>
                Sign in with ChatGPT <ExternalLink />
              </button>
            ) : (
              <label>
                API key
                <input
                  type="password"
                  placeholder={
                    state.hasKey && state.settings.provider === s.provider
                      ? 'Saved · leave blank to keep'
                      : 'Enter API key'
                  }
                  value={key}
                  onChange={(e) => secret(e.target.value)}
                />
              </label>
            )}
            <label>
              Model
              <input list="models" required {...field('model')} placeholder="Select or enter model ID" />
            </label>
            <datalist id="models">
              {models.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </datalist>
            <button type="button" onClick={() => connect('models')}>
              <RefreshCw />
              Test connection & load models
            </button>
            <p>
              The selected provider may receive project files, diffs and history for analysis. Chat uses
              published reports only. Codex runs through a connected desktop. API chat requires a provider
              key on the server.
            </p>
          </>
        )}
      </section>
      <section>
        <h3>System prompts</h3>
        {(['analysis', 'estimate', 'writing', 'chat'] as const).map((k, i) => (
          <label key={k}>
            {['Private analysis', 'History estimation', 'Progress writing', 'Customer assistant'][i]}
            <textarea {...field(k)} />
          </label>
        ))}
      </section>
      <section>
        <h3>Reporting server</h3>
        <label>
          Server URL
          <input {...field('server')} placeholder="https://work.example.com" />
        </label>
        <label>
          Owner key
          <input
            type="password"
            value={owner}
            placeholder={
              state.hasServerKey ? 'Saved · leave blank to keep' : 'From your server configuration'
            }
            onChange={(e) => server(e.target.value)}
          />
        </label>
        <p>
          Connecting syncs filtered reports for all projects. Enable web and Slack access separately under
          Clients. Revoke existing links before changing servers.
        </p>
      </section>
      <button className="primary">
        <Check />
        Save settings
      </button>
    </form>
  )
}
function Dialog({
  modal,
  close,
  state,
  act,
  busy,
}: {
  modal: Modal
  close: () => void
  state: State
  act: Act
  busy: boolean
}) {
  const { type, p, s, u } = modal
  const [root, folder] = useState(p?.root || ''),
    [mode, access] = useState(p?.sharing === 'public' ? 'public' : 'guarded')
  const id = p?.id
  const localTime = (n: number) => format(n, "yyyy-MM-dd'T'HH:mm:ss")
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
  }, [close])
  return (
    <div
      className="overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section role="dialog">
        <div className="between">
          <h3>
            {
              {
                project: p ? 'Project settings' : 'New project',
                session: 'Work session',
                share: 'Web access',
                update: 'Progress update',
              }[type]
            }
          </h3>
          <button className="icon" onClick={close}>
            <X />
          </button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const v: any = Object.fromEntries(new FormData(e.currentTarget)),
              button = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value')
            if (type === 'project')
              act({
                op: type,
                token: v.token,
                project: {
                  ...v,
                  root,
                  id: id || v.pair?.trim() || crypto.randomUUID(),
                  zone: p?.zone || Intl.DateTimeFormat().resolvedOptions().timeZone,
                  sharing: p?.sharing || 'off',
                },
              })
            if (type === 'share')
              act({ op: type, id, mode: button === 'off' ? 'off' : mode, passcode: v.passcode || '' })
            if (type === 'update')
              act({
                op: type,
                id,
                update: { ...u, title: v.title, text: v.text },
                hidden: button === 'hide',
              })
            if (type === 'session')
              act({
                op: type,
                id,
                target: v.target,
                session: {
                  ...s,
                  id: s?.id || crypto.randomUUID(),
                  start: +new Date(v.start),
                  end: +new Date(v.end),
                  kind: s?.kind || 'manual',
                  source: s?.source || 'Manual',
                  confidence: s?.confidence || 'high',
                },
                split: v.split ? +new Date(v.split) : 0,
                remove: button === 'remove',
              })
          }}
        >
          {type === 'project' && (
            <>
              <label>
                Client-visible project name
                <input
                  name="name"
                  defaultValue={p?.name}
                  maxLength={70}
                  autoFocus
                  required
                  placeholder="Project name"
                />
              </label>
              <div className="row">
                {palette.map((color, i) => (
                  <label className="swatch" key={color} style={{ background: color }}>
                    <input
                      type="radio"
                      name="color"
                      value={color}
                      defaultChecked={p ? p.color === color : i === state.projects.length % palette.length}
                    />
                  </label>
                ))}
              </div>
              <label>
                Local project folder
                <div className="row">
                  <input
                    value={root}
                    readOnly={!!p}
                    placeholder="/path/to/project"
                    onChange={(e) => folder(e.target.value)}
                  />
                  {!p && inApp() && (
                    <button
                      type="button"
                      onClick={async () => {
                        const dir = await (
                          await import('@tauri-apps/plugin-dialog')
                        ).open({ directory: true })
                        if (dir) folder(dir)
                      }}
                    >
                      <FolderOpen />
                    </button>
                  )}
                </div>
              </label>
              <label>
                GitHub or GitLab repository
                <input
                  name="repo"
                  type="url"
                  readOnly={!!p}
                  defaultValue={p?.repo}
                  placeholder="https://github.com/owner/repository"
                />
              </label>
              <label>
                Git usernames or emails
                <input
                  name="identities"
                  readOnly={!!p}
                  defaultValue={p?.identities}
                  placeholder="Your username, developer@example.com"
                />
              </label>
              <label>
                Repository token
                <input
                  name="token"
                  type="password"
                  placeholder={
                    p?.hasToken ? 'Saved · leave blank to keep' : 'Optional for public repositories'
                  }
                />
              </label>
              <label>
                Track from
                <input
                  type="date"
                  max={day(Date.now())}
                  name="start"
                  required
                  readOnly={!!p}
                  defaultValue={p?.start}
                />
              </label>
              <label>
                Excluded paths and terms
                <input name="exclude" defaultValue={p?.exclude} placeholder="Separate with commas" />
              </label>
              <details open={!!p}>
                <summary>Slack and device settings</summary>
                <label>
                  Slack workspace ID and channel ID
                  <input name="channel" defaultValue={p?.channel} placeholder="T012345:C012345" />
                </label>
                <label>
                  Slack updates
                  <select name="digest" defaultValue={p?.digest}>
                    <option value="off">On request</option>
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                  </select>
                </label>
                {!p && (
                  <label>
                    Existing project ID on another device
                    <input name="pair" placeholder="Leave blank for new project" />
                  </label>
                )}
              </details>
              <small>
                Linked sources are scanned automatically from your start date. Shared reports include time
                estimates and filtered updates. Raw files and paths stay out of reports.
              </small>
            </>
          )}
          {type === 'share' && (
            <>
              <p>
                {p?.name} · Anyone with access can read the timeline and ask about published work.
                Generating a new link invalidates the previous link.
              </p>
              <label>
                Protection
                <select value={mode} onChange={(e) => access(e.target.value)}>
                  <option value="guarded">Passcode required</option>
                  <option value="public">Anyone with link</option>
                </select>
              </label>
              {mode === 'guarded' && (
                <label>
                  New passcode
                  <input
                    name="passcode"
                    required
                    minLength={8}
                    type="password"
                    placeholder="At least 8 characters"
                  />
                </label>
              )}
              {p?.link && (
                <button value="off" formNoValidate>
                  Revoke current link
                </button>
              )}
            </>
          )}
          {type === 'session' && (
            <>
              <label>
                Project
                <select name="target" defaultValue={id}>
                  {state.projects.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </select>
              </label>
              {['start', 'end', 'split'].map((k, i) => (
                <label key={k}>
                  {['Start', 'End', 'Split at (optional)'][i]}
                  <input
                    type="datetime-local"
                    step="1"
                    name={k}
                    defaultValue={
                      i === 0
                        ? localTime(s?.start || Date.now() - hour)
                        : i === 1
                          ? localTime(s?.end || Date.now())
                          : ''
                    }
                    required={i < 2}
                  />
                </label>
              ))}
              {s && <button value="remove">Remove session</button>}
            </>
          )}
          {type === 'update' && (
            <>
              <label>
                Title
                <input name="title" defaultValue={u?.title} required maxLength={100} />
              </label>
              <label>
                Summary
                <textarea name="text" defaultValue={u?.text} maxLength={600} required />
              </label>
              {!u?.hidden && <button value="hide">Retract from clients</button>}
            </>
          )}
          <button className="primary" disabled={busy}>
            {busy ? 'Saving…' : type === 'share' ? 'Generate link' : 'Save changes'}
          </button>
        </form>
      </section>
    </div>
  )
}
async function client(token: string, passcode: string, question?: string, thread?: string) {
  const r = await fetch('/v1/report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, passcode, question, thread }),
  })
  if (!r.ok)
    throw Error(
      r.status === 429 ? 'Too many requests. Try again shortly.' : 'Check your link and passcode.',
    )
  return r.json()
}
function Client({ token }: { token: string }) {
  const [p, load] = useState<Report>(),
    [passcode, pass] = useState(''),
    [n, range] = useState(14),
    [error, fail] = useState(''),
    [messages, set] = useState<string[]>([]),
    [q, write] = useState(''),
    [busy, wait] = useState(false),
    [checked, ready] = useState(false)
  const [thread] = useState(() => crypto.randomUUID())
  const history = useRef<HTMLDivElement>(null)
  async function enter(first = false) {
    try {
      load(await client(token, passcode))
      fail('')
    } catch (e: any) {
      load(undefined)
      set([])
      if (!first) fail(e.message)
    } finally {
      ready(true)
    }
  }
  useEffect(() => {
    void enter(true)
  }, [])
  useEffect(() => {
    if (!p) return
    const t = setTimeout(() => enter(), 60000)
    return () => clearTimeout(t)
  }, [p])
  useEffect(() => {
    if (history.current) history.current.scrollTop = history.current.scrollHeight
  }, [messages, busy])
  async function ask(question: string) {
    if (busy || !question.trim()) return
    wait(true)
    write('')
    set([...messages, question])
    try {
      const r = await client(token, passcode, question, thread)
      set([...messages, question, r.answer])
    } catch {
      set([...messages, question, 'Unable to answer. Check your access or try again shortly.'])
    } finally {
      wait(false)
    }
  }
  if (!checked)
    return (
      <div className="center">
        <Logo />
      </div>
    )
  if (!p)
    return (
      <div className="center">
        <section>
          <Logo />
          <h2>Project report</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              enter()
            }}
          >
            <label>
              Passcode
              <input autoFocus type="password" value={passcode} onChange={(e) => pass(e.target.value)} />
            </label>
            <button className="primary">
              <LockKeyhole />
              View report
            </button>
            <small>{error}</small>
          </form>
        </section>
      </div>
    )
  const last = p.sessions.find((s) => s.kind === 'measured')?.end || 0,
    live = Date.now() - last < 2 * minute
  return (
    <div className="client">
      <header className="between">
        <Logo />
        <Status
          on={live}
          text={live ? 'Active now' : last ? 'Last active ' + stamp(last, p.zone) : 'Project report'}
        />
      </header>
      <div className="content">
        <div className="between heading">
          <div>
            <h1>{p.name}</h1>
            <p>Project progress · {p.zone}</p>
          </div>
          <Range n={n} set={range} />
        </div>
        <Summary projects={[p]} n={n} zone={p.zone} />
        <div className="split clientgrid">
          <div className="stack">
            <section>
              <h3>Work activity</h3>
              <Bars
                projects={[
                  { ...p, name: 'Recorded', sessions: p.sessions.filter((s) => s.kind !== 'estimated') },
                  {
                    ...p,
                    name: 'Estimated',
                    color: '#e9b778',
                    sessions: p.sessions.filter((s) => s.kind === 'estimated'),
                  },
                ]}
                days={rangeFor([p], p.zone, n)}
                zoom
              />
              <div className="row keys">
                <Dot color={p.color} />
                Recorded <Dot color="#e9b778" />
                Estimated
              </div>
            </section>
            <section>
              <h3>Progress feed</h3>
              <Feed projects={[p]} />
            </section>
          </div>
          <section className="chat">
            <h3 className="row">
              <Sparkles size={18} />
              Ask about this project
            </h3>
            <div ref={history} className="messages">
              <p>What would you like to know about {p.name}?</p>
              {!messages.length &&
                [
                  'What changed this week?',
                  'How much time was recorded?',
                  'Summarize the latest milestone',
                ].map((q) => (
                  <button key={q} onClick={() => ask(q)}>
                    {q}
                  </button>
                ))}
              {messages.map((m, i) => (
                <div className={i % 2 ? 'answer' : 'question'} key={i}>
                  {m}
                </div>
              ))}
              {busy && <small>Checking the report…</small>}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault()
                ask(q)
              }}
            >
              <div className="row">
                <input
                  value={q}
                  onChange={(e) => write(e.target.value)}
                  placeholder="Ask a question…"
                  maxLength={2000}
                />
                <button disabled={busy} className="primary" aria-label="Send">
                  <Send />
                </button>
              </div>
            </form>
          </section>
        </div>
      </div>
    </div>
  )
}
export default function Page() {
  const [hosted, hub] = useState(false),
    [monitor, remote] = useState('')
  const [desk, display] = useState(false),
    [pair, connect] = useState(false),
    [sharing, share] = useState(false)
  const [state, set] = useState<State>(),
    [token, link] = useState(''),
    [failed, fail] = useState(false)
  useEffect(() => {
    if (!inApp() && location.hash.startsWith('#display/')) remote(location.hash.slice(9))
    else if (
      location.hash === '#desk' &&
      (inApp() || (location.hostname === '127.0.0.1' && location.port === '4173'))
    )
      display(true)
    else if (!inApp() && location.hash.startsWith('#report/')) link(location.hash.slice(8))
    else if (inApp() || (location.port === '4173' && location.hostname === '127.0.0.1'))
      rpc({ op: 'state' })
        .then(set)
        .catch(() => fail(true))
    else hub(true)
    window.onhashchange = () => location.reload()
  }, [])
  if (monitor) return <RemoteDesk token={monitor} />
  if (hosted) return <Hub />
  if (token) return <Client token={token} />
  if (desk)
    return (
      <>
        <Desk
          read={() => rpc({ op: 'desk' })}
          exit={() => {
            if (document.fullscreenElement) void document.exitFullscreen()
            if (location.hash === '#desk') location.hash = ''
            else {
              rpc({ op: 'state' }).then(set)
              display(false)
            }
          }}
          pair={() => connect(true)}
          sharing={sharing}
        />
        {pair && <Pair close={() => connect(false)} request={rpc} change={share} />}
      </>
    )
  if (state) return <Owner initial={state} openDesk={() => display(true)} />
  return (
    <div className="center">
      <Logo />
      {failed && <p>Open the project link provided by your workspace owner.</p>}
    </div>
  )
}
