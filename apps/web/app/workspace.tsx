'use client'
import { useState, useEffect, useRef, type ReactNode } from 'react'
import {
  Activity,
  ChevronRight,
  ChevronsUpDown,
  Clock3,
  Eye,
  EyeOff,
  FolderKanban,
  LayoutDashboard,
  Link2,
  LogOut,
  Monitor,
  Moon,
  PanelLeft,
  Search,
  Sun,
  Tablet,
  UserRound,
  X,
} from 'lucide-react'

export const pages = {
  Overview: LayoutDashboard,
  Projects: FolderKanban,
  Activity: Activity,
  'Manual work': Clock3,
  Workers: Monitor,
  'Client reports': Link2,
  Account: UserRound,
}
export type Page = keyof typeof pages
const pageNames = Object.keys(pages) as Page[]
function Brand() {
  return (
    <div className="wh-brand">
      <svg viewBox="0 0 40 40" aria-hidden>
        <rect width="40" height="40" rx="11" fill="currentColor" />
        <path
          d="M8 13v10q0 10 6 6l6-6 6 6q6 4 6-6V13M20 23V10"
          stroke="var(--on-primary)"
          strokeWidth="4.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      </svg>
      <span>WDHD</span>
    </div>
  )
}
export function Password({ name, label, fresh = false }: { name: string; label: string; fresh?: boolean }) {
  const [shown, reveal] = useState(false)
  return (
    <div className="wh-secret">
      <label htmlFor={name}>{label}</label>
      <input
        id={name}
        name={name}
        type={shown ? 'text' : 'password'}
        autoComplete={fresh ? 'new-password' : 'current-password'}
        required
      />
      <button
        type="button"
        className="icon"
        aria-label={shown ? 'Hide password' : 'Show password'}
        aria-pressed={shown}
        onClick={() => reveal(!shown)}
      >
        {shown ? <EyeOff /> : <Eye />}
      </button>
    </div>
  )
}
export function Access({
  authenticate,
  message,
}: {
  authenticate: (
    setup: boolean,
    proof: string,
    values: { username: string; password: string },
  ) => Promise<void>
  message: string
}) {
  const [setup, setSetup] = useState<boolean>(),
    [busy, wait] = useState(false),
    [error, tell] = useState('')
  const [proof, clearProof] = useState(() =>
    location.hash.startsWith('#setup/') ? location.hash.slice(7) : '',
  )
  useEffect(() => {
    if (proof) history.replaceState(null, '', location.pathname)
    fetch('/v1/auth/status', { cache: 'no-store' })
      .then(async (r) => {
        if (!r.ok) throw Error()
        setSetup((await r.json()).setup)
      })
      .catch(() => tell('Could not reach the hub. Reload to try again.'))
  }, [proof])
  return (
    <div className="hub hub-login">
      <section>
        <Brand />
        {setup === undefined ? (
          <p>{error || 'Connecting…'}</p>
        ) : (
          <>
            <h2>{setup ? 'Create your admin account' : 'Sign in'}</h2>
            <p>{setup ? 'Choose the credentials for your work hub.' : 'Access your WDHD workspace.'}</p>
            <form
              onSubmit={async (e) => {
                e.preventDefault()
                if (busy) return
                const form = new FormData(e.currentTarget)
                const password = String(form.get('password'))
                if (setup && password !== form.get('confirm')) return tell('Passwords do not match.')
                wait(true)
                tell('')
                try {
                  await authenticate(setup, proof || String(form.get('proof') || ''), {
                    username: String(form.get('username')).trim(),
                    password,
                  })
                } catch (e: any) {
                  if (setup) clearProof('')
                  if (e.message === 'Account already created.') setSetup(false)
                  tell(e.message)
                } finally {
                  wait(false)
                }
              }}
            >
              {setup && !proof && (
                <label>
                  Setup code
                  <input name="proof" required type="password" autoComplete="off" />
                  <small>Use the private setup link or enter the server owner key once.</small>
                </label>
              )}
              <label>
                Username
                <input
                  autoFocus={!setup || !!proof}
                  name="username"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                  maxLength={128}
                />
              </label>
              <Password name="password" label="Password" fresh={setup} />
              {setup && <Password name="confirm" label="Confirm password" fresh />}
              {(error || message) && <p role="alert">{error || message}</p>}
              <button className="primary" disabled={busy}>
                {busy ? 'Please wait…' : setup ? 'Create admin account' : 'Sign in'}
              </button>
            </form>
          </>
        )}
      </section>
    </div>
  )
}

function QuickFind({ navigate, close }: { navigate: (p: Page) => void; close: () => void }) {
  const [query, search] = useState(''),
    [index, focus] = useState(0)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    dialog.current?.showModal()
    dialog.current?.querySelector('input')?.focus()
  }, [])
  const matches = pageNames.filter((n) => n.toLowerCase().includes(query.trim().toLowerCase()))
  return (
    <dialog
      aria-label="Find page"
      ref={dialog}
      onCancel={close}
      className="wh-search"
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div>
        <div className="row">
          <Search size={18} />
          <input
            aria-label="Find page"
            placeholder="Find page…"
            autoFocus
            value={query}
            onChange={(e) => {
              search(e.target.value)
              focus(0)
            }}
            onKeyDown={(e) => {
              if (!matches.length) return
              if (e.key === 'Enter') {
                e.preventDefault()
                navigate(matches[index])
              }
              if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
                e.preventDefault()
                focus((index + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length)
              }
            }}
          />
          <button title="Close search" className="icon" onClick={close}>
            <X />
          </button>
        </div>
        {matches.map((n, i) => {
          const Icon = pages[n]
          return (
            <button key={n} data-current={index === i} onClick={() => navigate(n)}>
              <Icon />
              {n}
            </button>
          )
        })}
        {!matches.length && <p>No matching pages</p>}
      </div>
    </dialog>
  )
}

export function WorkspaceFrame({
  username,
  page,
  change,
  logout,
  desk,
  children,
}: {
  username: string
  page: Page
  change: (p: Page) => void
  logout: () => void
  desk: () => void
  children: ReactNode
}) {
  const [collapsed, collapse] = useState(() => localStorage.getItem('wdhd-rail') === 'true'),
    [mobile, drawer] = useState(false),
    [dark, theme] = useState(() => localStorage.getItem('wdhd-theme') === 'dark'),
    [search, find] = useState(false),
    [account, menu] = useState(false)
  function toggle() {
    if (matchMedia('(max-width:767px)').matches) {
      drawer(!mobile)
      return
    }
    localStorage.setItem('wdhd-rail', String(!collapsed))
    collapse(!collapsed)
  }
  function navigate(p: Page) {
    drawer(false)
    menu(false)
    find(false)
    change(p)
    window.scrollTo(0, 0)
  }
  useEffect(() => {
    document.title = page + ' · WDHD'
    function keyboard(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        menu(false)
        drawer(false)
        return
      }
      if (document.querySelector('[role=dialog],dialog[open]')) return
      if (e.metaKey || e.ctrlKey) {
        if (e.key.toLowerCase() === 'k') {
          e.preventDefault()
          find(true)
        }
        if (e.key.toLowerCase() === 'b') {
          e.preventDefault()
          toggle()
        }
      }
    }
    document.addEventListener('keydown', keyboard)
    return () => {
      document.removeEventListener('keydown', keyboard)
      document.title = 'WDHD · Work dashboard'
    }
  }, [page, collapsed, mobile])
  return (
    <div
      className="hub wh-frame"
      data-theme={dark ? 'dark' : 'light'}
      data-collapsed={collapsed}
      data-mobile={mobile}
    >
      {mobile && (
        <button className="wh-scrim" aria-label="Close navigation" onClick={() => drawer(false)} />
      )}
      <div className="wh-rail">
        <div className="wh-brand-row">
          <Brand />
          <button className="icon" title="Close sidebar" onClick={() => drawer(false)}>
            <X />
          </button>
        </div>
        <div className="wh-find">
          <button onClick={() => find(true)} title="Find page">
            <Search />
            <span>Find page</span>
            <kbd>⌘ K</kbd>
          </button>
        </div>
        <nav aria-label="Workspace">
          {pageNames.slice(0, -1).map((n) => {
            const Icon = pages[n]
            return (
              <button
                key={n}
                title={n}
                aria-current={n === page ? 'page' : undefined}
                onClick={() => navigate(n)}
              >
                <Icon />
                <span>{n}</span>
              </button>
            )
          })}
        </nav>
        <div
          className="wh-footer"
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) menu(false)
          }}
        >
          {account && (
            <div className="wh-popover">
              <button onClick={() => navigate('Account')}>
                <UserRound />
                Account settings
              </button>
              <button onClick={logout}>
                <LogOut />
                Sign out
              </button>
            </div>
          )}
          <button
            className="wh-account"
            onClick={() => menu(!account)}
            title="Account menu"
            aria-expanded={account}
          >
            <b>{username.slice(0, 2).toUpperCase()}</b>
            <span>
              <strong>{username}</strong>
              <small>Administrator</small>
            </span>
            <ChevronsUpDown />
          </button>
        </div>
      </div>
      <div className="wh-workspace">
        <div className="wh-top">
          <button className="icon" title="Toggle sidebar" onClick={toggle}>
            <PanelLeft />
          </button>
          <i />
          <span>Workspace</span>
          <ChevronRight size={14} />
          <h1>{page}</h1>
          <button
            className="icon"
            title={dark ? 'Light theme' : 'Dark theme'}
            onClick={() => {
              localStorage.setItem('wdhd-theme', dark ? 'light' : 'dark')
              theme(!dark)
            }}
          >
            {dark ? <Sun /> : <Moon />}
          </button>
          <button className="wh-desk" title="Tablet display" onClick={desk}>
            <Tablet />
            <span>Desk display</span>
          </button>
        </div>
        <div className="wh-inset">{children}</div>
      </div>
      {search && <QuickFind navigate={navigate} close={() => find(false)} />}
    </div>
  )
}
export function OverviewBanner({
  title,
  description,
  children,
}: {
  title: string
  description: string
  children: ReactNode
}) {
  return (
    <div className="overview-banner">
      <svg viewBox="0 0 560 120" preserveAspectRatio="none" aria-hidden="true">
        {Array.from({ length: 32 }, (_, i) => (
          <path
            key={i}
            d={`M0 ${120 - i * 0.7} C180 ${145 - i * 3.7} 190 ${-116 + i * 6} 348 ${34 + i * 3.4} S492 ${77 - i * 4} 580 ${-36 + i * 3}`}
            fill="none"
            stroke="currentColor"
            strokeWidth=".85"
          />
        ))}
      </svg>
      <div>
        <h2>{title}</h2>
        <p>{description}</p>
      </div>
      {children}
    </div>
  )
}
