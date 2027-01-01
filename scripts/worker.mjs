import { build } from 'esbuild'
import { chmodSync, readFileSync, copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
await build({
  entryPoints: ['apps/collector/worker.ts'],
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  bundle: true,
  banner: { js: '#!/usr/bin/env node' },
  outfile: 'out/wdhd-worker.cjs',
})
chmodSync('out/wdhd-worker.cjs', 0o600)

if (process.argv.includes('--package')) {
  const dir = 'out/worker-package'
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  copyFileSync('out/wdhd-worker.cjs', dir + '/wdhd-worker.cjs')
  writeFileSync(
    dir + '/package.json',
    JSON.stringify(
      {
        name: 'wdhd-worker',
        version: JSON.parse(readFileSync('apps/collector/worker-release.json', 'utf8')).version,
        private: true,
        engines: { node: '>=22.13.1' },
        bin: { 'wdhd-worker': './wdhd-worker.cjs' },
      },
      null,
      2,
    ) + '\n',
    { mode: 0o600 },
  )
}
