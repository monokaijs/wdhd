import { sign, createHash, verify } from 'node:crypto'
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
const { version, publicKey } = JSON.parse(readFileSync('apps/collector/worker-release.json', 'utf8'))
const dir = 'out/worker-package/'
const file = dir + 'wdhd-worker.cjs'
if (process.argv.includes('--release')) {
  const pkg = JSON.parse(readFileSync(dir + 'package.json', 'utf8'))
  const sequence = (value) => {
    if (!/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(value)) throw Error('Invalid worker version')
    return value.split('.').reduce((result, n) => result * 1000000n + BigInt(n), 0n)
  }
  if (sequence(version) <= sequence(pkg.version)) {
    console.log('Worker version already published')
    process.exit(0)
  }
  copyFileSync('out/release/wdhd-worker.cjs', file)
  writeFileSync(dir + 'package.json', JSON.stringify({ ...pkg, version }, null, 2) + '\n')
}
if (execFileSync(process.execPath, [file, 'version'], { encoding: 'utf8', env: {} }).trim() !== version)
  throw Error('Build the worker package first')
const bytes = readFileSync(file)
const sha256 = createHash('sha256').update(bytes).digest('hex')
const payload = Buffer.from('wdhd-worker\n' + version + '\n' + sha256)
const signature = sign(
  null,
  payload,
  process.env.WDHD_WORKER_SIGNING_KEY || readFileSync('out/worker-signing.key'),
)
if (!verify(null, payload, publicKey, signature)) throw Error('Wrong worker signing key')
writeFileSync(
  dir + 'update.json',
  JSON.stringify({ version, sha256, signature: signature.toString('base64') }, null, 2) + '\n',
  { mode: 0o600 },
)
