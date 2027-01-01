import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  folderRequest,
  folderAnswer,
  type FolderRequest,
  type FolderReply,
} from '../../packages/core/folders'

// One short-lived rendezvous per computer. Directory listings are never written to the database.
export function registerFolders(server: FastifyInstance, sql: Pool, auth: (req: FastifyRequest) => string) {
  type Job = { id: string; request: FolderRequest }
  type Waiting = { job: Job; sent: boolean; finish: (reply: FolderReply) => void }
  const pending = new Map<string, Waiting>()
  const workers = new Map<string, (job?: Job) => void>()
  function deliver(device: string) {
    const worker = workers.get(device),
      caller = pending.get(device)
    if (!worker || !caller || caller.sent) return
    caller.sent = true
    worker(caller.job)
  }
  server.post('/v1/owner/browse', async (req, res) => {
    const { device, request } = z
      .object({ device: z.string().uuid(), request: folderRequest })
      .strict()
      .parse(req.body)
    const active = await sql.query(
      "select version from workers where id=$1 and token is not null and not paused and not local and not ack and seen>now()-interval '35 seconds'",
      [device],
    )
    if (!active.rowCount) return res.code(409).send()
    if (pending.has(device)) return { kind: 'error', error: 'busy' }
    const reply = await new Promise<FolderReply>((resolve) => {
      const job = { id: randomUUID(), request }
      const finish = (answer: FolderReply) => {
        clearTimeout(timer)
        res.raw.off('close', cancel)
        pending.delete(device)
        resolve(answer)
      }
      const cancel = () => finish({ kind: 'error', error: 'unavailable' })
      // 0.3.0 replies after the native dialog closes (up to 50s). Newer workers reply immediately.
      const legacyPicker = request.action === 'pick' && active.rows[0].version === '0.3.0'
      const timer = setTimeout(cancel, legacyPicker ? 58000 : 9500)
      res.raw.once('close', cancel)
      pending.set(device, { job, sent: false, finish })
      deliver(device)
    })
    if (reply.kind === 'selected') {
      const updated = await sql.query(
        `update workers set catalog=case when catalog @> $2::jsonb then catalog else $2::jsonb || catalog end
        where id=$1 and token is not null and not paused and not local and not ack`,
        [device, JSON.stringify([reply.source])],
      )
      if (!updated.rowCount) return res.code(409).send()
    }
    return reply
  })
  server.post('/v1/worker/folders', async (req, res) => {
    const { answer } = z.object({ answer: folderAnswer.optional() }).parse(req.body)
    const row = (
      await sql.query('select id from workers where token=$1 and not paused and not local and not ack', [
        auth(req),
      ])
    ).rows[0]
    if (!row) return res.code(403).send()
    const device = row.id
    const caller = pending.get(device)
    if (answer && caller?.sent && caller.job.id === answer.id) {
      if (
        answer.reply.kind === 'selected' &&
        (caller.job.request.action !== 'select' || caller.job.request.key !== answer.reply.source.key)
      )
        return res.code(400).send()
      caller.finish(answer.reply)
    }
    workers.get(device)?.()
    const job = await new Promise<Job | undefined>((resolve) => {
      const done = (value?: Job) => {
        clearTimeout(timer)
        res.raw.off('close', cancel)
        workers.delete(device)
        resolve(value)
      }
      const cancel = () => done()
      const timer = setTimeout(cancel, 20000)
      res.raw.once('close', cancel)
      workers.set(device, done)
      deliver(device)
    })
    if (!job) return res.code(204).send()
    const active = await sql.query(
      'select managed_drives from workers where id=$1 and token=$2 and not paused and not local and not ack',
      [device, auth(req)],
    )
    if (!active.rowCount) return res.code(403).send()
    // This per-device deployment setting is never taken from the browser request.
    if (active.rows[0].managed_drives) return { ...job, managedDrives: true }
    return job
  })
}
