import WebSocket from 'ws'
import type { Agent } from './agent'

// The websocket is a wakeup only. Job claims still require authenticated HTTPS.
export function relay(agent: Agent) {
  let socket: WebSocket | undefined
  const connect = () => {
    if (agent.preview || agent.paused || !agent.settings.server || agent.settings.provider !== 'codex') {
      socket?.close()
      return
    }
    if (socket && socket.readyState !== WebSocket.CLOSED) return
    const address = agent.settings.server.replace(/^http/, 'ws') + '/v1/wake'
    const s = new WebSocket(address, {
      headers: { Authorization: 'Bearer ' + agent.store.get('owner') },
      handshakeTimeout: 8000,
      maxPayload: 128,
    })
    socket = s
    const close = () => s.terminate()
    const signal = agent.controller.signal
    signal.addEventListener('abort', close, { once: true })
    s.on('close', () => signal.removeEventListener('abort', close))
    s.on('error', () => s.terminate())
    s.on('message', () => void agent.claim())
    s.on('open', () => void agent.claim())
  }
  setInterval(connect, 2500)
  setInterval(() => void agent.claim(), 15000)
  connect()
}
