import { TZDate } from '@date-fns/tz'
import { memo } from 'react'
import type { DeskData } from '../../../packages/core/desk'

// Each tick is ten real minutes. A short or long local day gets the corresponding
// number of ticks. Merge work by testing intersection instead of adding durations.
export function dialMarks(data: DeskData) {
  const day = data.days.at(-1)!
  const count = Math.round((day.end - day.start) / 600000)
  const work = data.projects.flatMap((p) => p.today)
  return Array.from({ length: count }, (_, i) => {
    const start = day.start + i * 600000
    return { angle: (360 * i) / count, worked: work.some((s) => s.start < start + 600000 && s.end > start) }
  })
}

const Dial = memo(function Dial({ data }: { data: DeskData }) {
  const day = data.days.at(-1)!
  const now = (360 * (Math.floor(data.at / 60000) * 60000 - day.start)) / (day.end - day.start)
  return (
    <svg className="ds-dial" viewBox="-300 -300 600 600" aria-hidden="true">
      {dialMarks(data).map(({ angle, worked }, i) => {
        const major = i % 6 === 0
        return (
          <line
            key={i}
            transform={'rotate(' + angle + ')'}
            x1="0"
            x2="0"
            y1="-266"
            y2={worked ? -240 : major ? -248 : -257}
            strokeWidth={worked ? 3 : major ? 2 : 1.7}
            strokeLinecap="round"
            stroke={worked ? 'var(--ember)' : major ? '#656569' : '#333336'}
          />
        )
      })}
      {[0, 1, 2, 3].map((i) => {
        const labelTime = new TZDate(day.start, data.zone)
        labelTime.setHours(i * 6, 0, 0, 0)
        const angle = (2 * Math.PI * (+labelTime - day.start)) / (day.end - day.start)
        return (
          <text key={i} x={Math.sin(angle) * 289} y={-Math.cos(angle) * 289} dy=".34em" textAnchor="middle">
            {String(i * 6).padStart(2, '0')}
          </text>
        )
      })}
      <g transform={'rotate(' + now + ')'} fill="var(--ember)">
        <circle cy="-273" r="3.8" />
        <rect x="-1.6" y="-269" width="3.2" height="34" rx="1.6" />
      </g>
    </svg>
  )
})

export function ClockFace({ data, hide }: { data: DeskData; hide: boolean }) {
  const clock = new Date(data.at)
  const time = clock.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: data.zone,
  })
  const date = clock.toLocaleDateString('en-US', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: data.zone,
  })
  const today = data.days.at(-1)!
  const minutes = Math.round(today.time / 60000)
  const session = data.latest?.live ? data.latest : null
  const elapsed = session ? Math.floor((session.end - session.start) / 60000) : 0
  const duration =
    elapsed < 1
      ? '<1m'
      : elapsed < 60
        ? elapsed + 'm'
        : Math.floor(elapsed / 60) + 'h' + (elapsed % 60 ? ' ' + (elapsed % 60) + 'm' : '')
  return (
    <div className="ds-board ds-face">
      <Dial data={data} />
      <div className="ds-face-date">{date}</div>
      <time className="ds-digits" dateTime={time} aria-label={time}>
        <span>{time.slice(0, 2)}</span>
        <i aria-hidden="true" />
        <span>{time.slice(3)}</span>
      </time>
      <div className="ds-face-work">
        <span>
          {Math.floor(minutes / 60)}h {String(minutes % 60).padStart(2, '0')}m
        </span>{' '}
        today
      </div>
      {session && (
        <section className="ds-current" aria-label="Current work">
          <div className="ds-face-project">
            <i />
            <span>{hide ? 'Working' : data.projects[session.project].name}</span>
            <small>· {duration}</small>
          </div>
          {!hide && session.title && <div className="ds-brief">{session.title}</div>}
        </section>
      )}
    </div>
  )
}
