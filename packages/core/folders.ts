import { z } from 'zod'
import { offer } from './hub'

const key = z.string().regex(/^[0-9a-f]{64}$/)
const item = z.object({ key, label: offer.shape.label, selectable: z.boolean() })
export const folderRequest = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('list'),
      key: key.optional(),
      page: z.number().int().min(0).max(10000).optional(),
    })
    .strict(),
  z.object({ action: z.literal('select'), key }).strict(),
  z.object({ action: z.literal('pick') }).strict(),
  z.object({ action: z.literal('request-access') }).strict(),
  z.object({ action: z.literal('cancel') }).strict(),
  z.object({ action: z.literal('status') }).strict(),
])
export const folderJob = z.object({
  id: z.string().uuid(),
  request: folderRequest,
  managedDrives: z.literal(true).optional(),
})
export const pickerState = z.enum(['waiting', 'cancelled', 'ready', 'unavailable', 'denied'])
export type PickerState = z.infer<typeof pickerState>
export const folderReply = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('list'),
    items: z.array(item).max(250),
    more: z.boolean(),
    access: z.enum(['ask', 'off', 'drives']).optional(),
  }),
  z.object({ kind: z.literal('selected'), source: offer }),
  z.object({ kind: z.literal('picker'), state: pickerState }),
  z.object({
    kind: z.literal('error'),
    error: z.enum(['cancelled', 'unavailable', 'denied', 'expired', 'busy']),
  }),
])
export const folderAnswer = z.object({ id: z.string().uuid(), reply: folderReply })
export type FolderItem = z.infer<typeof item>
export type FolderRequest = z.infer<typeof folderRequest>
export type FolderReply = z.infer<typeof folderReply>
