import { TZDate } from '@date-fns/tz'
import { addMonths, format, startOfMonth } from 'date-fns'
import { calendar, Report } from './index'
export function rangeFor(projects: Report[], zone: string, count: number) {
  if (count) return calendar(zone, count)
  const today = Date.now()
  const start = projects.reduce(
    (first, p) => p.sessions.reduce((t, s) => Math.min(t, s.start), first),
    today,
  )
  if (today - start < 90 * 86400000)
    return calendar(zone, Math.max(7, Math.ceil((today - start) / 86400000) + 1))
  const months: ReturnType<typeof calendar> = []
  for (let d = startOfMonth(new TZDate(start, zone)); +d <= today; d = addMonths(d, 1)) {
    months.push({
      start: +d,
      end: +addMonths(d, 1),
      key: format(d, 'yyyy-MM-dd'),
      label: format(d, 'MMM yy'),
    })
  }
  return months
}
