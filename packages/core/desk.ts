import {
  calendar,
  normalize,
  total,
  union,
  type Span,
  type Session,
  type OwnerProject,
  minute,
} from './index'

export type DeskProject = { name: string; color: string; sessions: Session[] }
export type DeskDay = { key: string; start: number; end: number; time: number }
export type DeskData = {
  at: number
  zone: string
  preview: boolean
  paused: boolean
  days: DeskDay[]
  projects: { name: string; color: string; daily: number[]; today: Span[] }[]
  latest: (Span & { project: number; live: boolean; title?: string }) | null
}

// An allowlist for the display. Never forward the owner state, project IDs or work descriptions.
export function snapshot(
  sources: DeskProject[],
  paused: boolean,
  preview: boolean,
  names: boolean,
  privacy: Span[] = [],
  at = Date.now(),
  zone = Intl.DateTimeFormat().resolvedOptions().timeZone,
  workUpdates?: (sourceIndex: number) => OwnerProject['updates'],
): DeskData {
  const result: DeskData = { at, zone, preview, paused, days: [], projects: [], latest: null }
  if (paused) return result
  const days = calendar(zone, 30, at),
    start = days.at(-1)!.start
  const spans: Span[] = []
  let activeIndex = -1
  for (const [index, p] of sources.entries()) {
    const data = normalize(
      p.sessions.filter((s) => s.kind !== 'estimated' && s.end > days[0].start && s.start < at),
      privacy,
    )
    if (!data.length) continue
    const intervals = union(data)
    spans.push(...intervals)
    const today = intervals
      .filter((s) => s.end > start)
      .map((s) => ({ start: Math.max(s.start, start), end: Math.min(at, s.end) }))
    const recent = data.find((s) => s.kind === 'measured' && s.end > start)
    if (recent && recent.end > (result.latest?.end || 0)) {
      activeIndex = index
      const block = union(data.filter((s) => s.kind === 'measured')).find(
        (s) => s.start < recent.end && s.end >= recent.end,
      )!
      result.latest = {
        start: Math.max(start, block.start),
        end: Math.min(at, recent.end),
        live: at - recent.end < 60_000,
        project: result.projects.length,
      }
    }
    result.projects.push({
      name: names ? p.name : 'Project ' + (index + 1),
      color: p.color,
      today,
      daily: days.map((d) => total(intervals, d.start, Math.min(d.end, at))),
    })
  }
  // Only resolve the active project's screened titles when explicitly enabled.
  const live = result.latest
  if (names && live?.live && workUpdates) {
    const since = Math.max(live.start, at - 30 * minute)
    const update = workUpdates(activeIndex)
      .filter(
        (u) =>
          u.type === 'Work' &&
          !u.hidden &&
          !u.held &&
          u.at >= since &&
          u.at <= at &&
          u.title.trim() &&
          !privacy.some((p) => u.at >= p.start && u.at < p.end),
      )
      .sort((a, b) => b.at - a.at)[0]
    if (update) live.title = update.title.trim().slice(0, 100)
  }
  result.days = days.map(({ key, start, end }) => ({
    key,
    start,
    end,
    time: total(spans, start, Math.min(end, at)),
  }))
  return result
}
