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
export const offer = z.object({
  key: z.string().regex(/^[a-f0-9-]{24,64}$/),
  label: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .regex(/^[^\\/\p{C}]+$/u),
  kind: z.enum(['Folder', 'Local Git', 'GitHub', 'GitLab', 'Desktop']),
  since: z.string().date().optional(),
})
export type Offer = z.infer<typeof offer>
export const sourceRequest = z.object({
  device: z.string().uuid(),
  project: z.string().uuid(),
  source: offer.shape.key,
  start: z.string().date(),
  exclude: z.string().trim().max(2000).default(''),
})
export const binding = sourceRequest.extend({
  id: z.string().uuid(),
  zone: identity.shape.zone,
  label: offer.shape.label,
  kind: offer.shape.kind,
})
export type Binding = z.infer<typeof binding>
export const instruction = z.object({
  paused: z.boolean(),
  scan: z.number().int().nonnegative(),
  bindings: z.array(binding).optional(),
})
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
  catalog: Offer[]
  version: string
  scanPending: boolean
  issue: boolean
}
export type HubData = {
  username: string
  sources: { device: string; report: Report }[]
  projects: (Report & { sharing: string })[]
  machines: Machine[]
  bindings: Binding[]
  manual: Manual[]
  display: boolean
}
