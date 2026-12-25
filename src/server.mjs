import { createServer } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { appendFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { once } from 'node:events'
import { execFile } from 'node:child_process'
import { createHost } from './host.mjs'
import { toGenerate, toChat } from './codec.mjs'
import { accountManager } from './accounts.mjs'
import { resolveModelId, withAliases } from './alias.mjs'
import { configureProvider } from './config.mjs'
import { dir, state, usagePath, saveJson } from './common.mjs'

const settings = state()
const auth = Buffer.from('Bearer ' + settings.key)
const controlKey = randomBytes(32).toString('hex')
const control = Buffer.from('Bearer ' + controlKey)
let accounts,
  host,
  active = 0,
  refreshing,
  catalog = [],
  closing = false,
  missingSince = 0
const diagnostics = join(dir, 'service.json')
const service = (phase, code = '') =>
  writeFileSync(diagnostics, JSON.stringify({ at: new Date().toISOString(), pid: process.pid, phase, code }))
const codeOf = (e) => (/^[a-zA-Z0-9_-]{1,44}$/.test(e?.code) ? e.code : 'upstream_error')
function authorized(req, expected = auth) {
  const value = Buffer.from(req.headers.authorization || '')
  return (
    req.headers.host === '127.0.0.1:' + settings.port &&
    !req.headers.origin &&
    value.length === expected.length &&
    timingSafeEqual(expected, value)
  )
}
function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(data))
}
function invalid(status, message) {
  return Object.assign(new Error(message), { status, code: 'invalid_request_error' })
}
async function readBody(req) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] || ''))
    throw invalid(415, '请求须使用标准的对话消息格式。')
  const parts = []
  let n = 0
  for await (const part of req) {
    n += part.length
    if (n > 64 * 1024 * 1024) throw invalid(413, '消息和图片的总大小超过 64 兆字节。')
    parts.push(part)
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8'))
  } catch {
    throw invalid(400, '请求正文格式无效。')
  }
}
async function refresh() {
  if (!refreshing)
    refreshing = host
      .catalog()
      .then((data) => {
        catalog = data
        return data
      })
      .finally(() => {
        refreshing = null
      })
  return refreshing
}
function messageFor(e, status) {
  if (e.code === 'invalid_request_error') return e.message
  if (e.code === 'MISSING_CREDENTIAL' || status === 401 || status === 403)
    return 'WorkBuddy 拒绝了本次请求，请检查登录状态和模型使用权限。'
  if (status === 429) return 'WorkBuddy 限制了请求频率或当前账号可用额度不足。'
  if (status === 504) return 'WorkBuddy 响应超时。'
  if (status === 400 || /CONTEXT|OVERFLOW/.test(e.code))
    return 'WorkBuddy 拒绝了当前对话或参数，请检查消息长度和模型支持的输入格式。'
  return 'WorkBuddy 调用失败（' + codeOf(e) + '）。'
}
async function handle(req, res) {
  if (req.method === 'POST' && req.url === '/workbuddy/control') {
    if (!authorized(req, control)) return json(res, 403, { message: '管理面板未授权。' })
    if (!accounts || closing) return json(res, 503, { message: '本机服务尚未就绪。' })
    if (Number(req.headers['content-length']) > 4096) return json(res, 413, { message: '参数过长。' })
    try {
      const { action, payload } = await readBody(req)
      return json(res, 200, await accounts.call(action, payload))
    } catch (e) {
      return json(res, 400, { message: e.ui ? e.message : 'WorkBuddy 暂未完成操作，请检查网络或重新授权。' })
    }
  }
  if (!authorized(req)) return json(res, 401, { error: { message: '本机服务验证失败。' } })
  const route = req.method + ' ' + req.url.split('?')[0]
  if (route === 'GET /health')
    return json(res, 200, {
      service: 'ZCodeWorkBuddy',
      pid: process.pid,
      ready: !!host,
      mode: settings.mode,
      active,
      count: catalog.length,
    })
  if (route === 'POST /shutdown') {
    if (active) return json(res, 409, { error: { message: '有模型请求正在执行。' } })
    json(res, 200, { ok: true })
    void shutdown()
    return
  }
  if (!host || closing) return json(res, 503, { error: { message: 'WorkBuddy 服务尚未就绪。' } })
  const controller = new AbortController()
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30 * 60 * 1000)])
  res.once('close', () => {
    if (!res.writableEnded) controller.abort()
  })
  const start = Date.now()
  let usage,
    model,
    ok = false,
    tools = 0,
    code = ''
  active++
  try {
    if (route === 'POST /catalog') return json(res, 200, { source: host.provider, models: await refresh() })
    if (route === 'GET /catalog') return json(res, 200, { source: host.provider, models: catalog })
    if (route === 'GET /v1/models')
      return json(res, 200, {
        object: 'list',
        data: withAliases(catalog).map((m) => ({
          id: m.id,
          object: 'model',
          created: 0,
          owned_by: 'WorkBuddy',
        })),
      })
    if (route !== 'POST /v1/chat/completions') throw invalid(404, '本机服务没有此接口。')
    const body = await readBody(req)
    if (accounts?.changing) throw invalid(409, '正在切换账号，请稍后再发起请求。')
    const requested = resolveModelId(body?.model, catalog)
    const entry = catalog.find((m) => m.id === requested)
    if (!entry) throw invalid(400, '当前 WorkBuddy 目录中没有这个模型，请刷新模型列表。')
    model = entry.id
    const { ctx, provider } = host
    const info = await ctx.llm.resolveModelInfo(provider, model, signal)
    const request = await toGenerate(body, {
      provider,
      model,
      info: { ...info, maxTokens: entry.maxTokens },
      signal,
      attachments: ctx.get('attachments'),
    })
    const stream = body.stream === true
    const chunks = toChat(ctx.llm.stream(request), { model: body.model, stream, includeUsage: true })
    for await (const c of chunks) {
      signal.throwIfAborted()
      if (c.usage) usage = c.usage
      const choice = c.choices[0]
      tools += (choice?.message?.tool_calls ?? choice?.delta?.tool_calls ?? []).length
      if (!stream) {
        json(res, 200, c)
        continue
      }
      if (!c.choices.length && !body.stream_options?.include_usage) continue
      if (!res.headersSent)
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'X-Accel-Buffering': 'no',
        })
      if (!res.write('data: ' + JSON.stringify(c) + '\n\n')) await once(res, 'drain', { signal })
    }
    if (stream) res.end('data: [DONE]\n\n')
    ok = true
  } catch (e) {
    code = signal.aborted ? 'cancelled' : codeOf(e)
    if (res.destroyed || res.writableEnded) return
    const status = signal.aborted
      ? 504
      : Number.isInteger(e.status) && e.status >= 400 && e.status < 600
        ? e.status
        : 502
    const err = { error: { message: messageFor(e, status), type: 'workbuddy_error', code } }
    if (res.headersSent) res.end('data: ' + JSON.stringify(err) + '\n\ndata: [DONE]\n\n')
    else json(res, status, err)
  } finally {
    active--
    if (model) {
      accounts?.invalidate()
      const row = {
        at: new Date(start).toISOString(),
        model,
        ms: Date.now() - start,
        ok,
        tools,
        prompt: usage?.prompt_tokens ?? null,
        completion: usage?.completion_tokens ?? null,
        ...(code && { code }),
      }
      try {
        appendFileSync(usagePath, JSON.stringify(row) + '\n')
      } catch {}
    }
  }
}
const server = createServer({ requestTimeout: 120000, headersTimeout: 15000 }, (req, res) => {
  handle(req, res).catch(() => {
    if (!res.destroyed) res.destroy()
  })
})
async function shutdown(exit = 0) {
  if (closing) return
  closing = true
  const force = setTimeout(() => process.exit(exit), 5000)
  force.unref()
  server.close()
  try {
    await host?.close()
  } finally {
    if (!exit) service('stopped')
    process.exit(exit)
  }
}
process.on('SIGINT', () => void shutdown())
process.on('SIGTERM', () => void shutdown())
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') process.exit(2)
  service('failed', codeOf(e))
  process.exit(1)
})
server.listen({ host: '127.0.0.1', port: settings.port, exclusive: true }, async () => {
  service('starting')
  try {
    const instance = await createHost(settings.mode)
    try {
      catalog = await instance.catalog()
    } catch (e) {
      if (!instance.ui) throw e
    }
    const sync = async () => {
      const next = await refresh()
      configureProvider(settings, next)
      return next
    }
    accounts = accountManager({
      host: instance,
      models: () => catalog,
      refreshModels: sync,
      busy: () => active > 0,
    })
    saveJson(join(dir, 'control.json'), { key: controlKey })
    host = instance
    service('ready')
    accounts.init().catch((e) => service('ready', 'ACCOUNT_REFRESH_FAILED'))
    setInterval(async () => {
      if (!active && !accounts.changing && !closing)
        try {
          await sync()
          accounts.invalidate()
        } catch {
          service('ready', 'CATALOG_REFRESH_FAILED')
        }
    }, 3600000).unref()
  } catch (e) {
    service('failed', codeOf(e))
    await shutdown(1)
  }
  // The user hook can bring the service up again when the next ZCode session starts.
  setInterval(() => {
    if (active) {
      missingSince = 0
      return
    }
    execFile(
      join(process.env.SystemRoot, 'System32', 'tasklist.exe'),
      ['/FI', 'IMAGENAME eq ZCode.exe', '/NH', '/FO', 'CSV'],
      { windowsHide: true, timeout: 8000 },
      (err, out) => {
        if (err) return
        if (/"ZCode\.exe"/i.test(out)) {
          missingSince = 0
          return
        }
        missingSince ||= Date.now()
        if (!active && Date.now() - missingSince >= 120000) void shutdown()
      }
    )
  }, 60000).unref()
})
