import { useState, useEffect } from 'react'
import { CompactEncrypt, importJWK, type JWK } from 'jose'
import { Sparkles, Copy, Plug, ShieldCheck, Check, Unplug, FileText } from 'lucide-react'
import type { Identity } from '../../../packages/core/hub'

type Provider = 'openai' | 'claude'
type Connection = {
  publicKey: JWK
  provider: Provider | null
  model: string
  chat: boolean
  available: Provider[]
}
type Draft = { report: string; from: string; through: string; total: string; estimated: string }
type Call = (route: string, body?: unknown) => Promise<any>
const providers = { openai: 'OpenAI', claude: 'Anthropic Claude' }

export function AIReports({
  projects,
  initial,
  call,
}: {
  projects: Identity[]
  initial: string
  call: Call
}) {
  const [connection, setConnection] = useState<Connection>()
  const [provider, setProvider] = useState<Provider>('openai')
  const [key, setKey] = useState('')
  const [model, setModel] = useState('')
  const [models, setModels] = useState<string[]>([])
  const [chat, setChat] = useState(false)
  const [editing, edit] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [project, choose] = useState(initial || projects[0]?.id || '')
  const [days, setDays] = useState(7)
  const [draft, setDraft] = useState<Draft>()
  const [copied, setCopied] = useState(false)
  const stored = connection?.available.includes(provider)
  function apply(c: Connection) {
    setConnection(c)
    setKey('')
    setProvider(c.provider || c.available[0] || 'openai')
    setModel(c.model)
    setModels([])
    setChat(c.chat)
    edit(!c.provider)
  }
  useEffect(() => {
    let active = true
    call('ai')
      .then((c) => {
        if (active) apply(c)
      })
      .catch(() => {
        if (active) setError('Could not load AI settings.')
      })
    return () => {
      active = false
    }
  }, [])
  async function credentials() {
    if (!key.trim()) return { provider }
    if (!crypto.subtle) throw Error('Open the hub over HTTPS to connect a provider.')
    const latest: Connection = await call('ai')
    const publicKey = await importJWK(latest.publicKey, 'ECDH-ES')
    const sealedKey = await new CompactEncrypt(new TextEncoder().encode(key.trim()))
      .setProtectedHeader({ alg: 'ECDH-ES', enc: 'A256GCM', provider })
      .encrypt(publicKey)
    return { provider, sealedKey }
  }
  async function run(action: string, fn: () => Promise<void>) {
    if (busy) return
    setBusy(action)
    setError('')
    try {
      await fn()
    } catch (e: any) {
      setError(e.message || 'Try again.')
    } finally {
      setBusy('')
    }
  }
  function clearDraft() {
    setDraft(undefined)
    setCopied(false)
    setError('')
  }
  if (!connection) return <p role={error ? 'alert' : 'status'}>{error || 'Loading AI settings…'}</p>
  return (
    <div className="wh-ai">
      <section>
        <div className="between wrap">
          <h3>
            <Plug /> AI connection
          </h3>
          <span className="ai-state" data-connected={!!connection.provider}>
            {connection.provider ? 'Connected' : 'Not connected'}
          </span>
        </div>
        {editing ? (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void run('connect', async () => {
                apply(await call('ai', { ...(await credentials()), model: model.trim(), chat }))
                clearDraft()
              })
            }}
          >
            <label>
              Provider
              <select
                aria-label="Provider"
                value={provider}
                disabled={!!busy}
                onChange={(e) => {
                  const next = e.target.value as Provider
                  setProvider(next)
                  setKey('')
                  setModels([])
                  setError('')
                  setModel(next === connection.provider ? connection.model : '')
                }}
              >
                {Object.entries(providers).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              API key
              <input
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="none"
                type="password"
                value={key}
                disabled={!!busy}
                required={!stored}
                placeholder={stored ? 'Use saved key' : 'Paste your provider API key'}
                maxLength={4096}
                onChange={(e) => {
                  setKey(e.target.value)
                  setModels([])
                }}
              />
            </label>
            <div className="ai-model">
              <label>
                Model ID
                {models.length ? (
                  <select
                    aria-label="Available models"
                    required
                    disabled={!!busy}
                    value={models.includes(model) ? model : ''}
                    onChange={(e) => setModel(e.target.value)}
                  >
                    <option value="">Choose a model</option>
                    {models.map((m) => (
                      <option key={m}>{m}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    value={model}
                    required
                    maxLength={160}
                    spellCheck={false}
                    autoComplete="off"
                    placeholder="Choose or enter a model"
                    disabled={!!busy}
                    onChange={(e) => setModel(e.target.value)}
                  />
                )}
              </label>
              {models.length ? (
                <button disabled={!!busy} type="button" onClick={() => setModels([])}>
                  Enter ID
                </button>
              ) : (
                <button
                  disabled={!!busy || (!stored && !key.trim())}
                  type="button"
                  onClick={() =>
                    void run('models', async () => {
                      const result = await call('ai/models', await credentials())
                      setModels(result.models)
                      if (!result.models.length)
                        throw Error('No models listed. Enter your model ID directly.')
                    })
                  }
                >
                  {busy === 'models' ? 'Loading…' : 'Load models'}
                </button>
              )}
            </div>
            <label className="ai-chat">
              <input
                type="checkbox"
                disabled={!!busy}
                checked={chat}
                onChange={(e) => setChat(e.target.checked)}
              />
              Use AI for client chat
            </label>
            <small>
              When enabled, questions from shared hub reports go to this provider with that project’s
              shareable data.
            </small>
            <div className="row wrap">
              <button className="primary" disabled={!!busy}>
                <Plug />
                {busy === 'connect' ? 'Testing…' : 'Test & connect'}
              </button>
              {connection.provider && (
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={() => {
                    apply(connection)
                    setError('')
                  }}
                >
                  Cancel
                </button>
              )}
            </div>
            <small>The test sends a short sample request. Provider charges may apply.</small>
          </form>
        ) : (
          <>
            <div className="ai-connection">
              <strong>{providers[connection.provider!]}</strong>
              <span>{connection.model}</span>
              <small>Client chat · {connection.chat ? 'Enabled for shared hub projects' : 'Off'}</small>
            </div>
            <div className="row wrap">
              <button
                disabled={!!busy}
                onClick={() => {
                  edit(true)
                  setError('')
                }}
              >
                Edit connection
              </button>
              <button
                className="plain"
                disabled={!!busy}
                onClick={() => {
                  if (confirm('Disconnect AI and remove the saved dashboard key?'))
                    void run('disconnect', async () => {
                      apply(await call('ai/disconnect', {}))
                      clearDraft()
                    })
                }}
              >
                <Unplug /> Disconnect
              </button>
            </div>
          </>
        )}
        {error && (editing || busy === 'disconnect') && <p role="alert">{error}</p>}
      </section>
      <section>
        <h3>
          <FileText /> Work report
        </h3>
        <div className="ai-filters">
          <label>
            Project
            <select
              aria-label="Project"
              disabled={!projects.length || !!busy}
              value={project}
              onChange={(e) => {
                choose(e.target.value)
                clearDraft()
              }}
            >
              {!projects.length && <option value="">No projects yet</option>}
              {projects.map((p) => (
                <option value={p.id} key={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Period
            <select
              aria-label="Period"
              disabled={!!busy}
              value={days}
              onChange={(e) => {
                setDays(Number(e.target.value))
                clearDraft()
              }}
            >
              <option value={1}>Today</option>
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
            </select>
          </label>
        </div>
        <button
          className="primary"
          disabled={!connection.provider || !project || editing || !!busy}
          onClick={() =>
            void run('report', async () => {
              clearDraft()
              setDraft(await call('ai/report', { project, days }))
            })
          }
        >
          <Sparkles />
          {busy === 'report' ? 'Writing report…' : 'Generate report'}
        </button>
        {error && !editing && <p role="alert">{error}</p>}
        {draft ? (
          <div className="ai-draft">
            <div className="between wrap">
              <strong>Draft</strong>
              <button
                onClick={() =>
                  void run('copy', async () => {
                    await navigator.clipboard.writeText(draft.report)
                    setCopied(true)
                  })
                }
              >
                {copied ? <Check /> : <Copy />}
                {copied ? 'Copied' : 'Copy report'}
              </button>
            </div>
            <small>
              {draft.from} – {draft.through} · {draft.total} total · {draft.estimated} estimated
            </small>
            <div role="status">{draft.report}</div>
          </div>
        ) : (
          <div className="ai-empty">
            <Sparkles />
            <b>
              {!connection.provider
                ? 'Connect a provider to draft reports'
                : !project
                  ? 'Create a project to get started'
                  : 'Ready to draft your report'}
            </b>
            <small>Review and copy the draft here. Nothing is published automatically.</small>
          </div>
        )}
        <div className="ai-privacy">
          <ShieldCheck size={17} />
          <small>
            Only the selected project’s name, dates, time totals and shareable updates go to the provider.
            Private manual entries and worker file listings stay out.
          </small>
        </div>
      </section>
    </div>
  )
}
