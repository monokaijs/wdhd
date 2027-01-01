import { createRoot } from 'react-dom/client'
import { Desk } from './app/desk'
import './app/desk.css'
const token = location.hash.slice(1)
async function read() {
  const r = await fetch('/snapshot', {
    headers: { Authorization: 'Bearer ' + token },
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(7000),
  })
  if (!r.ok) throw Error()
  return r.json()
}
createRoot(document.getElementById('desk')!).render(<Desk read={read} />)
