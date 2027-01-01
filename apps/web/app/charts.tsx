'use client'
import { useEffect, useRef } from 'react'
import { init, use } from 'echarts/core'
import { BarChart, PieChart, LineChart } from 'echarts/charts'
import { GridComponent, TooltipComponent, DataZoomComponent } from 'echarts/components'
import { SVGRenderer } from 'echarts/renderers'
import { Report, calendar, duration, total, hour } from '../../../packages/core/index'
use([BarChart, PieChart, LineChart, GridComponent, TooltipComponent, DataZoomComponent, SVGRenderer])
export function Chart({ option, height = 236 }: { option: any; height?: number }) {
  const el = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const chart = init(el.current!, undefined, { renderer: 'svg' })
    chart.setOption(option)
    const obs = new ResizeObserver(() => chart.resize())
    obs.observe(el.current!)
    return () => {
      obs.disconnect()
      chart.dispose()
    }
  }, [option])
  return <div ref={el} style={{ height, width: '100%', minWidth: 0 }} />
}
const tooltip = {
  renderMode: 'richText',
  backgroundColor: '#27292e',
  borderColor: '#404247',
  textStyle: { color: '#fff', fontSize: 12 },
  confine: true,
}
export function Bars({
  projects,
  days,
  zoom = false,
}: {
  projects: Report[]
  days: ReturnType<typeof calendar>
  zoom?: boolean
}) {
  const peak = Math.max(
    0,
    ...days.map((d) => projects.reduce((sum, p) => sum + total(p.sessions, d.start, d.end), 0)),
  )
  const step = hour * Math.max(1, Math.ceil(peak / (6 * hour)))
  return (
    <Chart
      height={zoom ? 300 : 226}
      option={{
        animationDuration: 450,
        grid: { left: 36, right: 12, top: 13, bottom: zoom ? 67 : 32 },
        tooltip: {
          ...tooltip,
          trigger: 'axis',
          axisPointer: { type: 'shadow', shadowStyle: { color: '#ffffff04' } },
          valueFormatter: duration,
        },
        dataZoom: zoom
          ? [
              {
                type: 'slider',
                bottom: 6,
                height: 18,
                borderColor: '#383b41',
                textStyle: { color: '#aaa' },
              },
            ]
          : [],
        xAxis: {
          type: 'category',
          axisTick: { show: false },
          axisLine: { show: false },
          axisLabel: {
            margin: 14,
            color: '#939599',
            fontSize: 11,
            interval: days.length <= 7 ? 0 : 'auto',
          },
          data: days.map((d) =>
            days.length <= 7 && d.end - d.start < 2 * 24 * hour
              ? new Date(d.key + 'T12:00').toLocaleDateString('en', { weekday: 'short' })
              : d.label,
          ),
        },
        yAxis: {
          type: 'value',
          interval: step,
          max: Math.max(4, Math.ceil(peak / step)) * step,
          axisLabel: { color: '#888b92', formatter: (n: number) => +(n / hour).toFixed(1) + 'h' },
          splitLine: { lineStyle: { type: 'dashed', color: '#303237' } },
        },
        series: projects.map((p) => ({
          type: 'bar',
          name: p.name,
          stack: 'work',
          barMaxWidth: days.length <= 7 ? 42 : 26,
          itemStyle: { color: p.color, borderRadius: 4, borderWidth: 1, borderColor: '#1b1d20' },
          data: days.map((d) => total(p.sessions, d.start, d.end)),
        })),
      }}
    />
  )
}
export function Donut({ projects, from, to }: { projects: Report[]; from: number; to: number }) {
  const sum = total(
    projects.flatMap((p) => p.sessions),
    from,
    to,
  )
  return (
    <div className="donut">
      <Chart
        height={150}
        option={{
          tooltip: { ...tooltip, valueFormatter: duration },
          series: [
            {
              type: 'pie',
              radius: ['77%', '96%'],
              padAngle: 2,
              label: { show: false },
              itemStyle: { borderRadius: 4 },
              data: projects
                .map((p) => ({
                  name: p.name,
                  value: total(p.sessions, from, to),
                  itemStyle: { color: p.color },
                }))
                .filter((v) => v.value),
            },
          ],
        }}
      />
      <div>
        <strong>{(sum / hour).toFixed(1)}h</strong>
        <small>Total time</small>
      </div>
    </div>
  )
}
export function Spark({ data, color }: { data: number[]; color: string }) {
  const h = Math.max(1, ...data)
  const pts = data.map((v, i) => [(i * 96) / (data.length - 1), 34 - (v / h) * 30])
  const line = pts.map(([x, y], i) => (i ? 'L' + x + ',' + y : 'M' + x + ',' + y)).join(' ')
  return (
    <svg width="96" height="40" viewBox="0 0 96 40" aria-hidden>
      <defs>
        <linearGradient id={'s' + color.slice(1)} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor={color} stopOpacity=".23" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={line + ' L96,40 L0,40Z'} fill={'url(#s' + color.slice(1) + ')'} />
      <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" />
    </svg>
  )
}
