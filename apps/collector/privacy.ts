import fs from 'node:fs'
import path from 'node:path'
import { Project, Report, OwnerProject, reportSchema, normalize, Span } from '../../packages/core/index'
export const words = (s: string) =>
  s
    .split(/[,\n]/)
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean)
export function contains(root: string, f: string) {
  if (!root) return false
  const rel = path.relative(root, f)
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep)
}
export function canonical(root: string) {
  const f = fs.realpathSync.native(root)
  if (!fs.statSync(f).isDirectory() || path.dirname(f) === f)
    throw Error('Select a specific project folder')
  return f
}
export function excluded(p: Pick<Project, 'exclude'>, file: string) {
  return (
    /(^|[/\\])(?:\.|node_modules$|node_modules[/\\]|dist\b|target\b|build\b|vendor\b|coverage\b|id_rsa|id_ed25519)|credential|secret|password|token|\.(?:pem|key|pfx|p12|jks|db|sqlite|keystore|kdbx)$/i.test(
      file,
    ) || words(p.exclude).some((w) => file.toLowerCase().includes(w))
  )
}
export function allowed(p: Project, file: string) {
  try {
    const real = fs.realpathSync.native(file)
    return (
      contains(p.root, real) &&
      contains(p.root, file) &&
      !excluded(p, path.relative(p.root, real)) &&
      !excluded(p, path.relative(p.root, file))
    )
  } catch {
    return false
  }
}
const sensitive =
  /(?:[a-z]:[\\/]|[/\\][\w.-]+[/\\]|https?:|www\.|@|\b[\w.-]+\.(?:tsx?|jsx?|py|rs|env|json|yaml|md|go|sql|sh)\b|\b(?:token|password|secret|api.?key|bearer|private key)\b|sk-|gh[pousr]_|glpat-|AKIA|xox[baprs]-|[a-z0-9_-]{26,}|[<>{}`]|[\x00-\x08\x0e-\x1f])/i
export function safeText(s: string, deny: string[] = []) {
  return !sensitive.test(s) && !deny.some((w) => w && s.toLowerCase().includes(w.toLowerCase()))
}
export function projection(p: OwnerProject, deny: string[], privacy: Span[]): Report {
  if (!safeText(p.name, deny)) throw Error('Project display name blocked')
  return reportSchema.parse({
    ...p,
    sessions: normalize(p.sessions, privacy).map((s) => ({
      ...s,
      source: s.kind === 'estimated' ? 'History' : s.kind === 'manual' ? 'Manual' : 'Files',
    })),
    updates: p.updates.filter(
      (u) =>
        !u.hidden &&
        !u.held &&
        safeText(u.title + ' ' + u.text, deny) &&
        !privacy.some((b) => u.at >= b.start && u.at < b.end),
    ),
  })
}
