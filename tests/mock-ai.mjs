// Loaded only by the reporting integration test in its own hub process.
const original = globalThis.fetch
globalThis.fetch = async (url, options) => {
  const host = new URL(url).hostname
  if (!['api.openai.com', 'api.anthropic.com'].includes(host)) return original(url, options)
  const claude = host === 'api.anthropic.com'
  const header = claude ? options.headers['x-api-key'] : options.headers.Authorization
  if (header !== (claude ? 'fixture-claude' : 'Bearer fixture-openai'))
    return new Response(null, { status: 401 })
  if (url.endsWith('/models')) return Response.json({ data: [{ id: 'test-model' }] })
  const data = JSON.parse(options.body)
  if (data.model !== 'test-model') return new Response(null, { status: 404 })
  const input = claude ? data.messages[0].content : data.input
  const text = input === 'Connection test' ? 'OK' : input
  return Response.json(
    claude ? { content: [{ type: 'text', text }] } : { output: [{ type: 'message', content: [{ text }] }] },
  )
}
