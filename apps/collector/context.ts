import fs from 'node:fs'
import path from 'node:path'
import { Project } from '../../packages/core/index'
import { allowed, excluded } from './privacy'

// Reads are brokered by the collector. Chat jobs never call these helpers.
export function readEvidence(p: Project, rel: string) {
  if (!p.root || path.isAbsolute(rel) || !rel || excluded(p, rel)) return ''
  const file = path.resolve(p.root, rel)
  try {
    if (!allowed(p, file)) return ''
    const stat = fs.lstatSync(file)
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1_000_000) return ''
    const data = fs.readFileSync(file)
    return data.includes(0) ? '' : data.toString('utf8').slice(0, 8000)
  } catch {
    return ''
  }
}
export function directory(p: Project, rel = '.') {
  if (!p.root || path.isAbsolute(rel)) return []
  const file = path.resolve(p.root, rel)
  if (!allowed(p, file)) return []
  try {
    return fs
      .readdirSync(file, { withFileTypes: true })
      .filter((x) => !x.isSymbolicLink() && !excluded(p, x.name))
      .slice(0, 100)
      .map((x) => path.relative(p.root, path.join(file, x.name)) + (x.isDirectory() ? '/' : ''))
  } catch {
    return []
  }
}
export function scrub(text: string, blocked: string[]) {
  return text
    .split(/\\n|\n/)
    .filter(
      (line) =>
        !/(password|credential|secret|api[_-]?key|bearer |sk-|glpat-|ghp_|private key|xox[baprs]-|AKIA[0-9A-Z]{16})/i.test(
          line,
        ) && !blocked.some((d) => line.toLowerCase().includes(d.toLowerCase())),
    )
    .join('\n')
}
