import { createHash, verify } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { writeFileSync, renameSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import release from './worker-release.json'

export const version = release.version
const dist = 'https://raw.githubusercontent.com/monokaijs/wdhd/worker-dist/'
const manifest = z.object({
  version: z.string().regex(/^\d{1,6}\.\d{1,6}\.\d{1,6}$/),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  signature: z.string().max(128),
})
export function newer(candidate: string, current: string) {
  const a = candidate.split('.').map(Number),
    b = current.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]
  return false
}
export function verified(input: unknown, bytes: Buffer, publicKey = release.publicKey) {
  const m = manifest.parse(input)
  if (
    !verify(
      null,
      Buffer.from('wdhd-worker\n' + m.version + '\n' + m.sha256),
      publicKey,
      Buffer.from(m.signature, 'base64'),
    ) ||
    createHash('sha256').update(bytes).digest('hex') !== m.sha256
  )
    throw Error('Invalid worker update')
  return m.version
}
async function read(file: string, max: number) {
  const r = await fetch(dist + file, { redirect: 'error', signal: AbortSignal.timeout(30000) })
  if (!r.ok || !r.body) throw Error('Update unavailable')
  let size = 0
  const chunks: Uint8Array[] = []
  const reader = r.body.getReader()
  while (true) {
    const { value: chunk, done } = await reader.read()
    if (done) break
    size += chunk.length
    if (size > max) {
      await reader.cancel()
      throw Error('Update too large')
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
export async function update(home: string) {
  const m = manifest.parse(JSON.parse((await read('update.json', 4096)).toString()))
  if (!newer(m.version, version)) return false
  const bytes = await read('wdhd-worker.cjs', 16 * 1024 * 1024)
  verified(m, bytes)
  const current = join(home, 'worker.cjs'),
    next = join(home, 'next.cjs')
  writeFileSync(next, bytes, { mode: 0o600 })
  if (
    execFileSync(process.execPath, [next, 'version'], { encoding: 'utf8', timeout: 15000 }).trim() !==
    m.version
  )
    throw Error('Update preflight failed')
  copyFileSync(current, join(home, 'previous.cjs'))
  renameSync(next, current)
  return true
}
