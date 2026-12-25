import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'

// Private loopback transport for the model plugin's own local UI handlers.
// No catch-all routing and no proxy access from the public model port.
export async function pluginRoutes() {
  const prefix = '/plugins/dsh-connect-workbuddy/'
  const allowed = new Set(
    ['usage', 'account-credits', 'accounts/refresh', 'checkin', 'pool', 'oauth', '__save'].map(
      (s) => prefix + s
    )
  )
  const handlers = new Map()
  const secret = randomBytes(32).toString('hex')
  const key = Buffer.from(secret)
  const server = createServer({ requestTimeout: 12000, headersTimeout: 8000 }, async (req, res) => {
    const given = Buffer.from(req.headers['x-wb-internal'] ?? '')
    if (
      req.headers.host !== '127.0.0.1:' + server.address().port ||
      req.headers.origin ||
      given.length !== key.length ||
      !timingSafeEqual(given, key)
    ) {
      res.writeHead(403).end()
      return
    }
    const path = req.url.split('?')[0]
    const h = handlers.get(path)
    if (!h) {
      res.writeHead(404).end()
      return
    }
    try {
      await h(req, res)
    } catch {
      if (!res.headersSent) res.writeHead(500)
      res.end()
    }
  })
  server.listen({ host: '127.0.0.1', port: 0, exclusive: true })
  await once(server, 'listening')
  const addr = 'http://127.0.0.1:' + server.address().port
  const service = {
    protocol: 'http:',
    getOrigin: () => addr,
    register(entry) {
      if (entry.kind !== 'exact' || !allowed.has(entry.path)) return () => {}
      if (handlers.has(entry.path)) throw Error('Duplicate WorkBuddy UI route')
      handlers.set(entry.path, entry.handler)
      return () => {
        if (handlers.get(entry.path) === entry.handler) handlers.delete(entry.path)
      }
    },
  }
  const call = async (name, body, params = {}) => {
    if (!allowed.has(prefix + name)) throw Error('Unsupported route')
    const query = new URLSearchParams({ region: 'cn', ...params })
    const res = await fetch(addr + prefix + name + '?' + query, {
      method: body === undefined ? 'GET' : 'POST',
      redirect: 'error',
      headers: { 'X-WB-Internal': secret, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(45000),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok)
      throw Object.assign(Error('WorkBuddy ' + name + ' (' + res.status + ')'), {
        status: res.status,
        reason: data.reason,
        detail: String(data.error ?? ''),
      })
    return data
  }
  return {
    service,
    call,
    close() {
      server.close()
      server.closeAllConnections()
    },
  }
}
