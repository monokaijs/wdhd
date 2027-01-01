'use client'
import { useEffect, useRef, useState } from 'react'
import { ClockFace } from './clock-face'
import {
  ArrowLeft,
  CalendarDays,
  Timer,
  Clock3,
  SunDim,
  Sun,
  ChartNoAxesCombined,
  Ellipsis,
  Maximize,
  Minimize,
  Tablet,
  LockKeyhole,
  WifiOff,
  Eye,
  EyeOff,
} from 'lucide-react'
import type { DeskData, DeskDay } from '../../../packages/core/desk'

const hour = 3600000
const ms = (v: number) => Math.round(v / 60000)
function span(v: number) {
  const m = ms(v)
  return m >= 60 ? Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm' : m + 'm'
}
function Duration({ value }: { value: number }) {
  const m = ms(value)
  return (
    <strong>
      {Math.floor(m / 60)}
      <em>h</em> {String(m % 60).padStart(2, '0')}
      <em>m</em>
    </strong>
  )
}
function weekday(d: DeskDay, n: number) {
  return new Date(d.key + 'T12:00').toLocaleDateString(
    'en-US',
    n === 7 ? { weekday: 'short' } : { month: 'short', day: 'numeric' },
  )
}
function Trend({ days, n, setN }: { days: DeskDay[]; n: number; setN: (n: number) => void }) {
  const [hover, set] = useState<number>()
  const peak = Math.max(...days.map((d) => d.time))
  const top = Math.max(4, Math.ceil(peak / (4 * hour)) * 4)
  const points = days.map((d, i) => ({
    x: (600 * i) / (days.length - 1),
    y: 200 - (200 * d.time) / (top * hour),
  }))
  const curve = points
    .map(({ x, y }, i) => {
      if (!i) return 'M0 ' + y
      const prev = points[i - 1],
        delta = (x - prev.x) * 0.38
      return 'C' + (prev.x + delta) + ' ' + prev.y + ' ' + (x - delta) + ' ' + y + ' ' + x + ' ' + y
    })
    .join(' ')
  const focus = hover ?? days.length - 1
  return (
    <div className="ds-card ds-trend">
      <div className="ds-row">
        <h2>Work activity</h2>
        <div className="ds-select">
          {[7, 14, 30].map((k) => (
            <button
              key={k}
              aria-pressed={n === k}
              onClick={() => {
                setN(k)
                set(undefined)
              }}
            >
              {k}d
            </button>
          ))}
        </div>
      </div>
      <div
        className="ds-plot"
        role="img"
        aria-label={days.map((d) => d.key + ' ' + span(d.time)).join(', ')}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          set(
            Math.max(
              0,
              Math.min(days.length - 1, Math.round(((e.clientX - r.left) / r.width) * (days.length - 1))),
            ),
          )
        }}
        onPointerLeave={() => set(undefined)}
        onPointerCancel={() => set(undefined)}
      >
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="ds-gridline" style={{ top: i * 25 + '%' }}>
            <span>{top * (1 - i / 4)}h</span>
          </div>
        ))}
        <svg viewBox="0 0 600 200" preserveAspectRatio="none" aria-hidden>
          <defs>
            <linearGradient id="ds-area" x1="0" x2="0" y1="0" y2="1">
              <stop stopColor="currentColor" stopOpacity=".27" />
              <stop offset="1" stopColor="currentColor" stopOpacity=".015" />
            </linearGradient>
          </defs>
          <path d={curve + ' L600 200 L0 200 Z'} fill="url(#ds-area)" />
          <path
            d={curve}
            fill="none"
            stroke="currentColor"
            strokeWidth="2.6"
            vectorEffect="non-scaling-stroke"
            strokeLinecap="round"
          />
        </svg>
        {points.map(({ x, y }, i) => (
          <div key={i} className="ds-col" style={{ left: x / 6 + '%' }}>
            {(n === 7 || i === focus) && (
              <i className={i === focus ? 'selected-point' : ''} style={{ top: y / 2 + '%' }} />
            )}
            {(n === 7 ||
              i === days.length - 1 ||
              (i % (n === 14 ? 3 : 6) === 0 && i < days.length - 2)) && (
              <span>{i === days.length - 1 ? 'Today' : weekday(days[i], n)}</span>
            )}
          </div>
        ))}
        {hover !== undefined && (
          <div className="ds-tip" style={{ left: 'clamp(56px,' + points[focus].x / 6 + '%,100% - 56px)' }}>
            {weekday(days[focus], n)} · {span(days[focus].time)}
          </div>
        )}
      </div>
    </div>
  )
}
function Timeline({ data, labels }: { data: DeskData; labels: string[] }) {
  const d = data.days.at(-1)!,
    width = d.end - d.start
  const clock = (t: number) =>
    new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: data.zone })
  const x = (t: number) => (100 * (t - d.start)) / width + '%'
  const times = Array.from({ length: 9 }, (_, i) => Math.round(((width / hour) * i) / 8) * hour + d.start)
  const blocks = data.projects
    .flatMap((p, i) => p.today.map((s) => ({ ...s, i, color: p.color })))
    .sort((a, b) => a.start - b.start)
  const lanes: number[] = []
  return (
    <div className="ds-card ds-timeline">
      <div className="ds-row">
        <h2>Today’s timeline</h2>
        <span className="ds-caption">
          {blocks.length
            ? blocks.length + ' work block' + (blocks.length === 1 ? '' : 's')
            : 'No time recorded'}
        </span>
      </div>
      <div className="ds-track">
        {times.map((t, i) => (
          <span className="ds-tick" key={i} style={{ left: x(t) }}>
            {i === 8 ? '24:00' : clock(t)}
          </span>
        ))}
        {blocks
          .map(({ start, end, i, color }, j) => {
            let lane = lanes.findIndex((t) => t <= start)
            if (lane === -1) lane = lanes.length
            lanes[lane] = end
            return { start, end, i, color, lane, j }
          })
          .map(({ start, end, i, color, lane, j }) => (
            <div
              className="ds-block"
              key={j}
              title={labels[i] + '  ' + clock(start) + ' – ' + clock(end)}
              style={{
                background: color,
                left: x(start),
                width: (100 * (end - start)) / width + '%',
                top: (lane * 100) / lanes.length + '%',
                height: 100 / lanes.length + '%',
              }}
            />
          ))}
        <i className="ds-needle" style={{ left: x(data.at) }} />
      </div>
    </div>
  )
}
function Board({ data, hide }: { data: DeskData; hide: boolean }) {
  const [n, setN] = useState(7)
  const days = data.days.slice(-n),
    week = data.days.slice(-7),
    today = days.at(-1)!,
    yesterday = days.at(-2)!
  const sum = week.reduce((a, d) => a + d.time, 0),
    diff = today.time - yesterday.time
  const latest = data.latest
  const labels = data.projects.map((p, i) => (hide ? 'Project ' + (i + 1) : p.name))
  const projects = data.projects
    .map((p, i) => ({
      name: labels[i],
      color: p.color,
      time: p.daily.slice(-n).reduce((a, b) => a + b, 0),
    }))
    .filter((p) => p.time > 0)
    .sort((a, b) => b.time - a.time)
  const combined = projects.reduce((a, p) => a + p.time, 0)
  const active = latest?.live
  return (
    <div className="ds-board">
      <div className="ds-stats">
        <div className="ds-card">
          <div className="ds-row">
            Today
            <Clock3 />
          </div>
          <Duration value={today.time} />
          <div className="ds-caption">
            {ms(Math.abs(diff)) === 0
              ? 'Same as yesterday'
              : span(Math.abs(diff)) + (diff > 0 ? ' more' : ' less') + ' than yesterday'}
          </div>
        </div>
        <div className="ds-card">
          <div className="ds-row">
            {active ? 'Current session' : 'Last session'}
            <Timer />
          </div>
          <Duration value={latest ? latest.end - latest.start : 0} />
          <div className="ds-caption">
            {latest ? (
              <>
                <i style={{ background: data.projects[latest.project].color }} />
                <span>{labels[latest.project]}</span>
              </>
            ) : (
              'No sessions today'
            )}
          </div>
        </div>
        <div className="ds-card">
          <div className="ds-row">
            Last 7 days
            <CalendarDays />
          </div>
          <Duration value={sum} />
          <div className="ds-caption">{span(sum / 7)} daily average</div>
        </div>
      </div>
      <Trend days={days} n={n} setN={setN} />
      <div className="ds-card ds-projects">
        <div className="ds-row">
          <h2>Projects</h2>
          <span className="ds-caption">{n} days</span>
        </div>
        <div className="ds-list">
          {projects.length ? (
            projects.map((p, i) => (
              <div key={i}>
                <div className="ds-row">
                  <span>{p.name}</span>
                  <b>{span(p.time)}</b>
                </div>
                <div className="ds-rail">
                  <i style={{ background: p.color, width: (100 * p.time) / combined + '%' }} />
                </div>
              </div>
            ))
          ) : (
            <div className="ds-caption">No recorded work yet</div>
          )}
        </div>
      </div>
      <Timeline data={data} labels={labels} />
    </div>
  )
}
type Props = { read: () => Promise<DeskData>; exit?: () => void; pair?: () => void; sharing?: boolean }
export function Desk({ read, exit, pair, sharing }: Props) {
  const [data, set] = useState<DeskData>(),
    [offline, failed] = useState(false),
    [details, setDetails] = useState(false),
    [controls, setControls] = useState(false),
    [dim, setDim] = useState(() => localStorage.getItem('desk-dim') === 'true'),
    [hide, mask] = useState(() => localStorage.getItem('desk-mask') === 'true'),
    [full, fullscreen] = useState(false)
  const reader = useRef(read)
  reader.current = read
  useEffect(() => {
    let done = false,
      waiting = false
    async function refresh() {
      if (waiting) return
      waiting = true
      try {
        const result = await reader.current()
        if (!done) {
          set(result)
          failed(false)
        }
      } catch {
        if (!done) {
          failed(true)
          set(undefined)
        }
      } finally {
        waiting = false
      }
    }
    // Align snapshot requests with minute changes so the clock needs no separate timer.
    let poll: ReturnType<typeof setTimeout>
    const onVisible = () => {
      clearTimeout(poll)
      if (document.hidden || done) return
      void refresh()
      poll = setTimeout(onVisible, 5000 - (Date.now() % 5000))
    }
    const onFull = () => fullscreen(!!document.fullscreenElement)
    onVisible()
    document.addEventListener('visibilitychange', onVisible)
    document.addEventListener('fullscreenchange', onFull)
    return () => {
      done = true
      clearTimeout(poll)
      document.removeEventListener('visibilitychange', onVisible)
      document.removeEventListener('fullscreenchange', onFull)
    }
  }, [])
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const trigger = useRef<HTMLButtonElement>(null)
  const toolbar = useRef<HTMLDivElement>(null)
  function dismiss() {
    setControls(false)
    clearTimeout(hideTimer.current)
  }
  function scheduleHide() {
    clearTimeout(hideTimer.current)
    hideTimer.current = setTimeout(() => {
      if (!toolbar.current?.querySelector(':focus-visible')) dismiss()
    }, 6500)
  }
  useEffect(() => () => clearTimeout(hideTimer.current), [])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('[role="dialog"]')) return
      if (controls) {
        dismiss()
        trigger.current?.focus()
      } else if (details) setDetails(false)
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [details, controls])
  useEffect(() => {
    let lock: WakeLockSentinel | undefined,
      done = false
    async function keepAwake() {
      if (document.hidden || !navigator.wakeLock) return
      try {
        const l = await navigator.wakeLock.request('screen')
        if (done) await l.release()
        else lock = l
      } catch {}
    }
    void keepAwake()
    document.addEventListener('visibilitychange', keepAwake)
    return () => {
      done = true
      document.removeEventListener('visibilitychange', keepAwake)
      void lock?.release()
    }
  }, [])
  const ready = data && !data.paused
  const expanded = details && ready
  const compact = !expanded
  return (
    <div className={'ds-screen' + (compact ? ' ds-ambient' : '') + (dim ? ' ds-dim' : '')}>
      {compact && (
        <button
          ref={trigger}
          type="button"
          className="ds-trigger"
          title="Display controls"
          aria-expanded={controls}
          onClick={(e) => {
            if (controls) {
              dismiss()
              return
            }
            setControls(true)
            scheduleHide()
            if (e.detail === 0)
              requestAnimationFrame(() => toolbar.current?.querySelector('button')?.focus())
          }}
        >
          {!controls && <Ellipsis />}
        </button>
      )}
      {(expanded || controls) && (
        <div
          className="ds-header"
          role="group"
          aria-label="Display controls"
          ref={toolbar}
          onClick={scheduleHide}
          onBlur={scheduleHide}
        >
          {exit && (
            <button title="Back to dashboard" onClick={exit}>
              <ArrowLeft />
            </button>
          )}
          {expanded && (
            <span className="ds-summary">
              {new Date(data.at).toLocaleTimeString('en-GB', {
                timeZone: data.zone,
                hour: '2-digit',
                minute: '2-digit',
              })}
            </span>
          )}
          {data?.preview && <span className="ds-demo">Preview</span>}
          {ready && (
            <button
              className="ds-swap"
              title={expanded ? 'Show clock' : 'Show details'}
              onClick={() => {
                setDetails(!details)
                dismiss()
              }}
            >
              {expanded ? <Clock3 /> : <ChartNoAxesCombined />}
              <span>{expanded ? 'Clock' : 'Details'}</span>
            </button>
          )}
          {pair && (
            <button
              title="Connect tablet"
              className={sharing ? 'ds-sharing' : ''}
              onClick={() => {
                dismiss()
                pair()
              }}
            >
              <Tablet />
            </button>
          )}
          <button
            title={hide ? 'Show project names' : 'Hide project names'}
            onClick={() => {
              localStorage.setItem('desk-mask', String(!hide))
              mask(!hide)
            }}
          >
            {hide ? <EyeOff /> : <Eye />}
          </button>
          <button
            title={dim ? 'Restore brightness' : 'Dim display'}
            aria-pressed={dim}
            onClick={() => {
              localStorage.setItem('desk-dim', String(!dim))
              setDim(!dim)
            }}
          >
            {dim ? <Sun /> : <SunDim />}
          </button>
          {typeof document !== 'undefined' && document.fullscreenEnabled && (
            <button
              title={full ? 'Exit full screen' : 'Full screen'}
              onClick={() =>
                void (
                  full ? document.exitFullscreen() : document.documentElement.requestFullscreen()
                ).catch(() => {})
              }
            >
              {full ? <Minimize /> : <Maximize />}
            </button>
          )}
        </div>
      )}
      {ready ? (
        details ? (
          <Board data={data} hide={hide} />
        ) : (
          <ClockFace data={data} hide={hide} />
        )
      ) : (
        <div className="ds-blank">
          {offline ? <WifiOff /> : <LockKeyhole />}
          {offline ? 'Display disconnected · reconnecting…' : data ? 'Privacy mode' : 'Connecting…'}
        </div>
      )}
    </div>
  )
}
