import { z } from 'zod'
import { reportSchema, configSchema, settingsSchema } from './index'
export const syncSchema = z.object({
  device: z.string().uuid(),
  rev: z.number().int().positive(),
  report: reportSchema,
  channel: configSchema.shape.channel,
  digest: configSchema.shape.digest,
  ai: settingsSchema.pick({ provider: true, model: true, chat: true }),
})
export type Sync = z.infer<typeof syncSchema>
export const shareSchema = z.object({
  id: z.string().uuid(),
  mode: configSchema.shape.sharing,
  passcode: z.string().max(128),
})
