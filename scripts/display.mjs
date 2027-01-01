import { build } from 'esbuild'
import { copyFileSync } from 'node:fs'
await build({
  entryPoints: ['apps/web/tablet.tsx'],
  outfile: 'src-tauri/resources/desk.js',
  platform: 'browser',
  target: 'safari15',
  bundle: true,
  minify: true,
  jsx: 'automatic',
  loader: { '.woff2': 'dataurl' },
  define: { 'process.env.NODE_ENV': '"production"' },
})
copyFileSync('apps/web/fonts/LICENSE.txt', 'src-tauri/resources/LICENSE.txt')
