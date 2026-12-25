;(() => {
  'use strict'
  const allow = new Set([
    'status',
    'overview',
    'refresh',
    'select',
    'checkin',
    'auto',
    'login',
    'reopenLogin',
    'cancelLogin',
    'loginStatus',
    'remove',
    'catalog',
  ])
  let next = 0,
    ready,
    closed = false
  const pending = new Map()
  function send(packet) {
    window.parent.postMessage({ jsonrpc: '2.0', ...packet }, '*')
  }
  function request(method, params, wait = 60000) {
    if (closed || window.parent === window)
      return Promise.reject(new Error('请在 ZCode 的 WorkBuddy 面板中使用此功能。'))
    return new Promise((resolve, reject) => {
      const id = ++next
      const timeout = setTimeout(() => {
        pending.delete(id)
        reject(new Error('等待 ZCode 响应超时，请刷新面板确认结果。'))
      }, wait)
      pending.set(id, { resolve, reject, timeout })
      try {
        send({ id, method, params })
      } catch (e) {
        clearTimeout(timeout)
        pending.delete(id)
        reject(e)
      }
    })
  }
  function close() {
    closed = true
    for (const op of pending.values()) {
      clearTimeout(op.timeout)
      op.reject(new Error('WorkBuddy 面板已关闭。'))
    }
    pending.clear()
  }
  window.addEventListener('message', (event) => {
    if (event.source !== window.parent) return
    const msg = event.data
    if (!msg || msg.jsonrpc !== '2.0') return
    if (msg.method) {
      if (msg.id == null) return
      if (msg.method === 'ping' || msg.method === 'ui/resource-teardown') {
        send({ id: msg.id, result: {} })
        if (msg.method === 'ui/resource-teardown') close()
      } else send({ id: msg.id, error: { code: -32601, message: 'Method not found' } })
      return
    }
    const op = pending.get(msg.id)
    if (!op) return
    pending.delete(msg.id)
    clearTimeout(op.timeout)
    if (msg.error) op.reject(new Error(msg.error.message || 'ZCode 请求失败。'))
    else op.resolve(msg.result)
  })
  window.addEventListener('pagehide', close, { once: true })
  function connect() {
    const init = request(
      'ui/initialize',
      {
        appInfo: { name: 'zcode-workbuddy', version: '1.0.5' },
        appCapabilities: {},
        protocolVersion: '2026-01-26',
      },
      12000
    )
    init.then(
      () => send({ method: 'ui/notifications/initialized', params: {} }),
      () => {
        if (ready === init) ready = null
      }
    )
    return init
  }
  ready = connect()
  window.wb = Object.freeze({
    async call(action, payload = {}) {
      if (!allow.has(action)) throw new Error('WorkBuddy 不支持该操作。')
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('参数格式无效。')
      if (!ready) ready = connect()
      await ready
      const result = await request(
        'tools/call',
        { name: action, arguments: payload },
        action === 'login' ? 180000 : 75000
      )
      const text = result?.content?.find((block) => block.type === 'text')?.text
      if (result?.isError) throw new Error(text || 'WorkBuddy 操作失败。')
      if (result?.structuredContent != null) return result.structuredContent
      if (text != null) {
        try {
          return JSON.parse(text)
        } catch {
          return text
        }
      }
      throw new Error('WorkBuddy 未返回结果。')
    },
  })
})()
