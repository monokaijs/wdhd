import { createHash } from 'node:crypto'

export interface Messenger {
  channel: string
  thread: string
  question: string
  send: (text: string) => Promise<void>
}

// Only retain recent questions. Retracted evidence never survives as a cached answer.
const questions = new Map<string, { expires: number; items: string[] }>()
export function remember(project: string, thread: string, question: string) {
  if (!thread) return []
  const key = createHash('sha256')
    .update(JSON.stringify([project, thread]))
    .digest('hex')
  const now = Date.now()
  for (const [id, v] of questions) if (v.expires < now) questions.delete(id)
  if (questions.size > 500) questions.clear()
  const previous = questions.get(key)?.items || []
  questions.set(key, { expires: now + 15 * 60_000, items: [...previous, question].slice(-3) })
  return previous
}
export async function reply(
  message: Messenger,
  lookup: (channel: string) => Promise<any>,
  ask: (b: any, q: string, thread: string) => Promise<string>,
) {
  const binding = await lookup(message.channel)
  if (!binding) return
  const text = await ask(binding, message.question, message.channel + ':' + message.thread)
  if ((await lookup(message.channel))?.id === binding.id) await message.send(text)
}
