import { build } from 'esbuild'
import { chmodSync } from 'node:fs'
await build({
  entryPoints: ['apps/collector/worker.ts'],
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  bundle: true,
  outfile: 'out/wdhd-worker.cjs',
})
chmodSync('out/wdhd-worker.cjs', 0o600)
