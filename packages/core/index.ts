import { z } from 'zod'
import { TZDate } from '@date-fns/tz'
import { format, startOfDay, addDays } from 'date-fns'

export const minute = 60000,
  hour = 60 * minute
export const palette = ['#b29aff', '#79dcbf', '#f6b574', '#87bbff', '#f18fae', '#d4e982']
export const settingsSchema = z.object({
  provider: z.enum(['off', 'codex', 'openai', 'claude']),
  model: z.string().max(160),
  analysis: z.string().max(4000),
  estimate: z.string().max(4000),
  writing: z.string().max(4000),
  chat: z.string().max(4000),
  server: z.string().max(500),
  blocked: z.string().max(4000),
})
export type Settings = z.infer<typeof settingsSchema>
export const defaults: Settings = {
  provider: 'off',
  model: '',
  analysis: 'Identify the main feature, fix or investigation, and what changed.',
  estimate: 'Estimate focused work conservatively. Use zero when the evidence is insufficient.',
  writing:
    'Write a short, plain-language progress update for a client. Mention outcomes and avoid implementation details.',
  chat: 'Be friendly, concise and answer in the language of the customer.',
  server: '',
  blocked: '',
}
const id = z.string().uuid()
const ts = z.number().int().nonnegative().max(8640000000000000)
export const configSchema = z.object({
  id,
  name: z.string().trim().min(1).max(70),
  color: z.enum(palette as [string, ...string[]]),
  start: z.string().date(),
  zone: z.string().refine((s) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: s })
      return true
    } catch {
      return false
    }
  }),
  root: z.string().max(2048),
  repo: z.string().max(1000),
  identities: z.string().max(1000),
  exclude: z.string().max(2000),
  sharing: z.enum(['off', 'public', 'guarded']),
  channel: z.string().regex(/^(?:T[A-Z0-9]+:[CG][A-Z0-9]+)?$/),
  digest: z.enum(['off', 'daily', 'weekly']),
})
export type Project = z.infer<typeof configSchema>
export const sessionSchema = z
  .object({
    id: z.string().max(128),
    start: ts,
    end: ts,
    kind: z.enum(['measured', 'estimated', 'manual']),
    confidence: z.enum(['low', 'medium', 'high']),
    source: z.enum(['Editor', 'Terminal', 'Codex', 'Files', 'History', 'Manual']),
  })
  .refine((s) => s.end > s.start)
export type Session = z.infer<typeof sessionSchema>
export const updateSchema = z.object({
  id: z.string().max(128),
  at: ts,
  title: z.string().max(100),
  text: z.string().max(600),
  type: z.enum(['Work', 'Milestone', 'Daily', 'Weekly']),
})
export type Update = z.infer<typeof updateSchema>
export const reportSchema = z.object({
  id,
  name: configSchema.shape.name,
  color: configSchema.shape.color,
  zone: configSchema.shape.zone,
  sessions: z.array(sessionSchema),
  updates: z.array(updateSchema),
})
export type Report = z.infer<typeof reportSchema>
export type OwnerProject = Project & {
  sessions: Session[]
  updates: (Update & { held?: boolean; hidden?: boolean })[]
  link: string
  status: string
  events: number
  hasToken: boolean
  evidence?: { at: number; kind: string; title: string }[]
}
export type State = {
  projects: OwnerProject[]
  settings: Settings
  paused: boolean
  worker?: {
    server: string
    projects: { id: string; name: string }[]
    map: Record<string, string>
    online: boolean
    revoked?: boolean
  }
  remotePause?: boolean
  localPause?: boolean
  preview: boolean
  connected: boolean
  hasKey: boolean
  hasServerKey: boolean
  device: string
  errors: string[]
  audit: string[]
  url?: string
}
export type Span = { start: number; end: number }
export function day(t: number, zone?: string) {
  return format(zone ? new TZDate(t, zone) : new Date(t), 'yyyy-MM-dd')
}
export function dateAt(d: string, zone: string) {
  let [y, m, n] = d.split('-').map(Number)
  return +new TZDate(y, m - 1, n, zone)
}
export function duration(n: number) {
  const m = Math.round(Math.max(0, n) / minute)
  return m >= 60 ? Math.floor(m / 60) + 'h ' + (m % 60) + 'm' : m + 'm'
}
export function union(spans: Span[]) {
  const out: Span[] = []
  for (const { start, end } of [...spans].sort((a, b) => a.start - b.start)) {
    if (end <= start) continue
    const prev = out.at(-1)
    if (prev && start <= prev.end) prev.end = Math.max(prev.end, end)
    else out.push({ start, end })
  }
  return out
}
export function total(spans: Span[], from = 0, to = Infinity) {
  return union(spans).reduce(
    (sum, s) => sum + Math.max(0, Math.min(to, s.end) - Math.max(from, s.start)),
    0,
  )
}
export function subtract(s: Span, blocks: Span[]) {
  let start = s.start
  const out: Span[] = []
  for (const b of blocks) {
    if (b.end <= start) continue
    if (b.start >= s.end) break
    if (b.start > start) out.push({ start, end: b.start })
    start = Math.max(start, b.end)
  }
  if (start < s.end) out.push({ start, end: s.end })
  return out
}
export function normalize(sessions: Session[], privacy: Span[] = []) {
  const safe: Session[] = []
  let blocked = union(privacy)
  for (const kind of ['manual', 'measured', 'estimated']) {
    const group: Session[] = []
    for (const s of sessions
      .filter((s) => s.kind === kind)
      .sort((a, b) => a.start - b.start || b.end - a.end)) {
      const start = Math.max(group.at(-1)?.end ?? 0, s.start)
      for (const [i, part] of subtract({ start, end: s.end }, blocked).entries())
        group.push({ ...s, ...part, id: i ? s.id + '-' + i : s.id })
    }
    safe.push(...group)
    blocked = union([...blocked, ...group])
  }
  return safe.sort((a, b) => b.start - a.start)
}
export function calendar(zone: string, n: number, now = Date.now()) {
  const today = startOfDay(new TZDate(now, zone))
  return Array.from({ length: n }, (_, i) => {
    const d = addDays(today, i - n + 1)
    return { label: format(d, 'MMM d'), key: format(d, 'yyyy-MM-dd'), start: +d, end: +addDays(d, 1) }
  })
}
export function mergeReports(all: Report[]): Report {
  const latest = all.at(-1)!
  const updates = [...new Map(all.flatMap((p) => p.updates).map((u) => [u.id, u])).values()].sort(
    (a, b) => b.at - a.at,
  )
  return { ...latest, sessions: normalize(all.flatMap((p) => p.sessions)), updates }
}
