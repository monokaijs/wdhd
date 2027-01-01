import { DatabaseSync } from 'node:sqlite'
import { randomBytes, createCipheriv, createDecipheriv, randomUUID } from 'node:crypto'
import { defaults, Settings, OwnerProject, Span } from '../../packages/core/index'
import type { Evidence } from './history'
export type Local = OwnerProject & {
  rev: number
  lastScan: number
  history: Evidence[]
  seen: string[]
  removed: string[]
  pending: string[]
  lastAI: number
}
export type Data = {
  settings: Settings
  projects: Local[]
  device: string
  localPause?: boolean
  remotePause?: boolean
  privacy: Span[]
  audit: string[]
  errors: string[]
}
export class Storage {
  db: DatabaseSync
  data: Data
  constructor(
    file: string,
    private key: Buffer,
  ) {
    this.db = new DatabaseSync(file)
    this.db.exec(
      'PRAGMA journal_mode=WAL; PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY,v BLOB NOT NULL)',
    )
    this.data = this.get('data') ?? {
      settings: { ...defaults },
      projects: [],
      device: randomUUID(),
      privacy: [],
      audit: [],
      errors: [],
    }
  }
  get(k: string) {
    const row = this.db.prepare('SELECT v FROM kv WHERE k=?').get(k)
    if (!row) return undefined
    const buf = Buffer.from(row.v as Uint8Array)
    const cipher = createDecipheriv('aes-256-gcm', this.key, buf.subarray(0, 12))
    cipher.setAAD(Buffer.from(k))
    cipher.setAuthTag(buf.subarray(12, 28))
    return JSON.parse(Buffer.concat([cipher.update(buf.subarray(28)), cipher.final()]).toString())
  }
  put(k: string, value: unknown) {
    const nonce = randomBytes(12),
      cipher = createCipheriv('aes-256-gcm', this.key, nonce)
    cipher.setAAD(Buffer.from(k))
    const buf = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()])
    this.db
      .prepare('INSERT OR REPLACE INTO kv VALUES(?,?)')
      .run(k, Buffer.concat([nonce, cipher.getAuthTag(), buf]))
  }
  save() {
    this.put('data', this.data)
  }
}
