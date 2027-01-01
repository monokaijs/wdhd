import Fastify, { type FastifyInstance } from 'fastify'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import path from 'node:path'
import type { DeskData } from '../../packages/core/desk'

export function addresses() {
  return [
    ...new Set(
      Object.values(networkInterfaces())
        .flatMap((entries) => entries || [])
        .filter(
          (e) =>
            !e.internal &&
            e.family === 'IPv4' &&
            /^(?:192\.168\.|10\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(e.address),
        )
        .map((e) => e.address),
    ),
  ]
}

export function createDisplay(token: string, read: () => DeskData, folder: string) {
  const app = Fastify({ bodyLimit: 512, forceCloseConnections: true })
  app.addHook('onSend', async (_, res, payload) => {
    res
      .header('Cache-Control', 'no-store')
      .header('Referrer-Policy', 'no-referrer')
      .header(
        'Content-Security-Policy',
        "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
      )
    return payload
  })
  app.get('/', async (_, res) =>
    res
      .type('text/html')
      .send(
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="robots" content="noindex"><meta name="theme-color" content="#000"><title>WDHD Desk</title><link rel="stylesheet" href="/desk.css"></head><body style="margin:0;background:#000"><div id="desk"></div><script src="/desk.js"></script></body></html>`,
      ),
  )
  for (const file of ['desk.js', 'desk.css', 'LICENSE.txt']) {
    const data = readFileSync(path.join(folder, file))
    app.get('/' + file, async (_, res) =>
      res
        .type(
          file.endsWith('js') ? 'application/javascript' : file.endsWith('css') ? 'text/css' : 'text/plain',
        )
        .send(data),
    )
  }
  app.get('/snapshot', async (req, res) => {
    if (req.headers.authorization !== 'Bearer ' + token) return res.code(403).send()
    return read()
  })
  return app
}

export class DeskLink {
  private app?: FastifyInstance
  private busy = false
  private link = ''
  constructor(
    private read: (names: boolean, titles: boolean) => DeskData,
    private folder: string,
  ) {}
  async command(op: string, address: string, names: boolean, titles = false) {
    if (this.busy) throw Error('Display is starting. Try again.')
    if (op === 'desk-start' || op === 'desk-stop') {
      this.busy = true
      try {
        if (this.app) await this.app.close()
        this.app = undefined
        this.link = ''
        if (op === 'desk-start') {
          if (!addresses().includes(address)) throw Error('Choose a private Wi-Fi or Ethernet address.')
          const token = randomBytes(32).toString('base64url')
          const app = createDisplay(token, () => this.read(names === true, titles === true), this.folder)
          this.link = (await app.listen({ host: address, port: 0 })) + '/#' + token
          this.app = app
        }
      } finally {
        this.busy = false
      }
    }
    return { addresses: addresses(), url: this.link }
  }
}
