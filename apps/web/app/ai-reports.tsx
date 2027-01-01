import { useState, useEffect } from 'react'
import { CompactEncrypt, importJWK, type JWK } from 'jose'
import {
  Sparkles,
  Copy,
  Plug,
  ShieldCheck,
  Check,
  Unplug,
  FileText,
  ExternalLink,
  UserRound,
} from 'lucide-react'
import type { Identity } from '../../../packages/core/hub'

type Account = 'loading' | 'connected' | 'waiting' | 'failed' | 'disconnected' | 'unavailable'
type Challenge = { userCode: string; verificationUrl: string }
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
  const [mode, setMode] = useState<'chatgpt' | 'api'>('chatgpt')
  const [account, setAccount] = useState<Account>('loading')
  const [challenge, setChallenge] = useState<Challenge>()
  const [codeCopied, copyCode] = useState(false)
  const signedIn = account === 'connected'
  const ready = mode === 'chatgpt' ? signedIn : !!connection?.provider && !editing
  useEffect(() => {
    let active = true
    let timer: number
    async function poll() {
      try {
        const { state } = await call('ai/chatgpt')
        if (!active) return
        setAccount(state)
        if (state === 'waiting') timer = window.setTimeout(poll, 2200)
        else setChallenge(undefined)
      } catch {
        if (active) setAccount('unavailable')
      }
    }
    if (account === 'loading') void poll()
    if (account === 'waiting') timer = window.setTimeout(poll, 1800)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [account])
  function switchMode(next: 'chatgpt' | 'api') {
    setMode(next)
    setKey('')
    setError('')
    clearDraft()
    if (connection) apply(connection)
  }
  function signIn() {
    void run('login', async () => {
      copyCode(false)
      const r = await call('ai/chatgpt/start', {})
      if (r.state === 'waiting') setChallenge(r)
      setAccount(r.state)
    })
  }
  function signOut() {
    void run('logout', async () => {
      const r = await call('ai/chatgpt/disconnect', {})
      setAccount(r.state)
      setChallenge(undefined)
      clearDraft()
    })
  }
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
          <span className="ai-state" data-connected={mode === 'chatgpt' ? signedIn : !!connection.provider}>
            {mode === 'chatgpt'
              ? signedIn
                ? 'Connected'
                : account === 'waiting'
                  ? 'Waiting'
                  : account === 'loading'
                    ? 'Checking…'
                    : 'Not connected'
              : connection.provider
                ? 'Connected'
                : 'Not connected'}
          </span>
        </div>
        <div className="ai-modes" role="group" aria-label="Connection method">
          <button aria-pressed={mode === 'chatgpt'} disabled={!!busy} onClick={() => switchMode('chatgpt')}>
            ChatGPT account
          </button>
          <button aria-pressed={mode === 'api'} disabled={!!busy} onClick={() => switchMode('api')}>
            API key
          </button>
        </div>
        {mode === 'chatgpt' ? (
          <>
            {signedIn ? (
              <>
                <div className="ai-connection">
                  <strong>ChatGPT</strong>
                  <span>Codex · Automatic model</span>
                  <small>Your account is connected to this hub for work reports.</small>
                </div>
                <button disabled={!!busy} onClick={signOut}>
                  <Unplug /> Sign out of ChatGPT
                </button>
              </>
            ) : account === 'waiting' && challenge ? (
              <div className="ai-device">
                <strong>Finish signing in on OpenAI</strong>
                <small>Enter this one-time code on OpenAI’s page. Keep the code private.</small>
                <button
                  className="ai-code"
                  onClick={() =>
                    void run('code', async () => {
                      await navigator.clipboard.writeText(challenge.userCode)
                      copyCode(true)
                    })
                  }
                  title="Copy sign-in code"
                >
                  <span>{challenge.userCode}</span>
                  {codeCopied ? <Check /> : <Copy />}
                </button>
                <a
                  className="primary"
                  href={challenge.verificationUrl}
                  onClick={() => {
                    navigator.clipboard
                      ?.writeText(challenge.userCode)
                      .then(() => copyCode(true))
                      .catch(() => copyCode(false))
                  }}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Copy code & open OpenAI <ExternalLink size={16} />
                </a>
                <small role="status">Waiting for approval… This page updates automatically.</small>
                <button className="plain" disabled={!!busy} onClick={signOut}>
                  Cancel sign-in
                </button>
              </div>
            ) : (
              <>
                <div className="ai-connection">
                  <strong>Use your OpenAI account</strong>
                  <small>
                    Generate work reports with your ChatGPT plan through Codex. No API key required.
                  </small>
                </div>
                <button className="primary" disabled={!!busy || account === 'loading'} onClick={signIn}>
                  <UserRound />
                  {busy === 'login'
                    ? 'Starting sign-in…'
                    : account === 'waiting'
                      ? 'Resume ChatGPT sign-in'
                      : 'Sign in with ChatGPT'}
                </button>
                {account === 'failed' && (
                  <small role="alert">
                    Sign-in expired or was declined. Check device code login in ChatGPT security settings
                    and retry.
                  </small>
                )}
                {account === 'unavailable' && (
                  <small role="alert">Cannot reach Codex on this hub. Retry or use an API key.</small>
                )}
                <small>
                  OpenAI will ask for a one-time code. Your session stays on this hub until you sign out or
                  it expires.
                </small>
              </>
            )}
            <div className="ai-privacy">
              <ShieldCheck size={17} />
              <small>
                Only you can use this account for drafts. Client chat uses a separate API connection.
              </small>
            </div>
          </>
        ) : editing ? (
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
        {error && <p role="alert">{error}</p>}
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
          disabled={!ready || !project || !!busy}
          onClick={() =>
            void run('report', async () => {
              clearDraft()
              try {
                setDraft(await call('ai/report', { project, days, source: mode }))
              } catch (e) {
                if (mode === 'chatgpt') setAccount('loading')
                throw e
              }
            })
          }
        >
          <Sparkles />
          {busy === 'report' ? 'Writing report…' : 'Generate report'}
        </button>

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
              {!ready
                ? mode === 'chatgpt'
                  ? 'Sign in to draft reports'
                  : 'Connect a provider to draft reports'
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
