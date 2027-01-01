'use client'
import { useEffect, useState } from 'react'
import { Copy, X, Tablet } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
type Connection = { url: string; addresses: string[] }
export function Pair({
  close,
  request,
  change,
}: {
  close: () => void
  request: (body: any) => Promise<Connection>
  change: (sharing: boolean) => void
}) {
  const [info, set] = useState<Connection>(),
    [address, select] = useState(''),
    [names, reveal] = useState(false),
    [titles, includeTitles] = useState(false),
    [busy, wait] = useState(false),
    [message, tell] = useState('')
  async function run(op: string) {
    wait(true)
    tell('')
    try {
      const response = await request({ op, address, names, titles })
      set(response)
      select(response.addresses[0] || '')
      change(!!response.url)
    } catch {
      tell('Unable to start the display. Check your network and try again.')
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    void run('desk-link')
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  return (
    <div
      className="overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section role="dialog" aria-label="Connect tablet" className="desk-pair">
        <div className="between">
          <h3 className="row">
            <Tablet size={18} />
            Connect tablet
          </h3>
          <button title="Close" className="icon" onClick={close}>
            <X />
          </button>
        </div>
        {info?.url ? (
          <>
            <div className="desk-qr">
              <QRCodeSVG value={info.url} size={204} marginSize={4} />
            </div>
            <p>
              Scan this code with the iPad camera on the same network. The link works until you stop sharing
              or quit WDHD.
            </p>
            <div className="between wrap">
              <button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(info.url)
                    tell('Display link copied')
                  } catch {
                    tell(info.url)
                  }
                }}
              >
                <Copy />
                Copy link
              </button>
              <button onClick={() => run('desk-stop')} disabled={busy}>
                Stop sharing
              </button>
            </div>
          </>
        ) : info?.addresses.length ? (
          <>
            <p>
              Display your time and activity on another screen. Use trusted Wi-Fi only. This read-only link
              uses unencrypted HTTP and anyone with it can view the display.
            </p>
            <label>
              Network address
              <select value={address} onChange={(e) => select(e.target.value)}>
                {info.addresses.map((a) => (
                  <option key={a}>{a}</option>
                ))}
              </select>
            </label>
            <label className="desk-names">
              <input
                type="checkbox"
                checked={names}
                onChange={(e) => {
                  reveal(e.target.checked)
                  includeTitles(false)
                }}
              />
              Include project names
            </label>
            {names && (
              <label className="desk-names">
                <input type="checkbox" checked={titles} onChange={(e) => includeTitles(e.target.checked)} />
                Include current work titles
              </label>
            )}
            <button className="primary" disabled={busy} onClick={() => run('desk-start')}>
              Create display link
            </button>
          </>
        ) : (
          <p>
            {busy
              ? 'Checking network…'
              : 'Connect to a private Wi-Fi or Ethernet network to create a display link.'}
          </p>
        )}
        {message && <p role="status">{message}</p>}
      </section>
    </div>
  )
}
