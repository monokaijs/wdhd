import { z } from 'zod'
import { reportSchema, type Report } from './index'

export const identity = reportSchema.pick({ id: true, name: true, color: true, zone: true })
export type Identity = z.infer<typeof identity>
export const grant = z.object({
  device: z.string().uuid(),
  token: z.string().min(32),
  projects: z.array(identity),
})
export type Grant = z.infer<typeof grant>
export const instruction = z.object({ paused: z.boolean(), scan: z.number().int().nonnegative() })
export const manualSchema = z
  .object({
    id: z.string().uuid(),
    project: z.string().uuid(),
    description: z.string().trim().min(1).max(320),
    start: z.number().int().nonnegative(),
    end: z.number().int().positive(),
    shared: z.boolean(),
  })
  .refine((v) => v.end > v.start && v.end <= Date.now() + 5000 && v.end - v.start <= 86400000)
export type Manual = z.infer<typeof manualSchema>
export type Machine = {
  id: string
  name: string
  seen: number
  paused: boolean
  local: boolean
  ack: boolean
  revoked: boolean
  projects: string[]
  scanPending: boolean
  issue: boolean
}
export type HubData = {
  username: string
  sources: { device: string; report: Report }[]
  projects: (Report & { sharing: string })[]
  machines: Machine[]
  manual: Manual[]
  display: boolean
}
