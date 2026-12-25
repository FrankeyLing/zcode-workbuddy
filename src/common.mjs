import { join } from 'node:path'
import { readFileSync, writeFileSync, renameSync, existsSync, unlinkSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

export const dir = import.meta.dirname
export const statePath = join(dir, 'state.json')
export const usagePath = join(dir, 'usage.jsonl')
export const providerId = 'workbuddy-local-dsh'
export const readJson = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
export function saveJson(file, obj, previous) {
  const text = JSON.stringify(obj, null, 2) + '\n'
  const temp = file + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(temp, text, { flag: 'wx', mode: 0o600 })
    if (previous !== undefined && readFileSync(file, 'utf8') !== previous)
      throw new Error('配置刚刚发生变化，为保留你的修改，本次未写入。')
    renameSync(temp, file)
  } finally {
    if (existsSync(temp)) unlinkSync(temp)
  }
}
export function state() {
  const s = readJson(statePath)
  if (
    !Number.isInteger(s.port) ||
    s.port < 1024 ||
    s.port > 65535 ||
    !/^[0-9a-f]{64}$/.test(s.key) ||
    !['current', 'login', 'key'].includes(s.mode)
  )
    throw new Error('本机连接配置无效。')
  return s
}
export const url = (s) => 'http://127.0.0.1:' + s.port
export async function local(s, resource, method = 'GET', timeout = 1000) {
  const r = await fetch(url(s) + resource, {
    method,
    redirect: 'error',
    headers: { Authorization: 'Bearer ' + s.key },
    signal: AbortSignal.timeout(timeout),
  })
  if (!r.ok) throw new Error('本机服务请求失败（' + r.status + '）。')
  return r.json()
}
