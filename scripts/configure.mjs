import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
const name = process.argv[2]
if (!name || !/^(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$/i.test(name))
  throw Error('Supply a DNS hostname, e.g. node scripts/configure.mjs work.example.com')
const source = readFileSync('.env.example', 'utf8')
const value = source
  .replace('work.example.com', name)
  .replace('HUB_AI_SECRET=', 'HUB_AI_SECRET=' + randomBytes(32).toString('hex'))
  .replace('OWNER_KEY=', 'OWNER_KEY=' + randomBytes(32).toString('hex'))
  .replace('POSTGRES_PASSWORD=', 'POSTGRES_PASSWORD=' + randomBytes(32).toString('hex'))
writeFileSync('.env', value, { flag: 'wx', mode: 0o600 })
console.log('Created .env. Store the OWNER_KEY in your password manager before launching Docker Compose.')
