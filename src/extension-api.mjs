import { join } from 'node:path'
import { readJson, state, url, dir } from './common.mjs'
import { ensure } from './activate.mjs'
const names = new Set([
  'status',
  'overview',
  'refresh',
  'select',
  'auto',
  'checkin',
  'login',
  'reopenLogin',
  'cancelLogin',
  'loginStatus',
  'remove',
  'catalog',
])
export async function call(action, payload = {}) {
  if (!names.has(action)) throw new Error('不支持此操作。')
  const s = state()
  await ensure(s)
  const { key } = readJson(join(dir, 'control.json'))
  if (!/^[0-9a-f]{64}$/.test(key)) throw new Error('本机管理面板尚未初始化。')
  const res = await fetch(url(s) + '/workbuddy/control', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + key,
    },
    body: JSON.stringify({ action, payload }),
    redirect: 'error',
    signal: AbortSignal.timeout(70000),
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.message || '读取 WorkBuddy 账号信息失败，请重试。')
  return data
}
