import { spawn } from 'node:child_process'
import { join, basename } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { dir, state, local } from './common.mjs'

export async function ensure(s = state()) {
  let child,
    seen = false
  const end = Date.now() + 48000
  while (Date.now() < end) {
    let h
    try {
      h = await local(s, '/health', 'GET', 1200)
    } catch {}
    if (h?.service === 'ZCodeWorkBuddy') {
      seen = true
      if (h.mode !== s.mode) throw new Error('本机连接方式已改变，请重新启动 WorkBuddy 服务。')
      if (h.ready) return h
    } else if (!child && !seen) {
      const runtime =
        basename(process.execPath).toLowerCase() === 'node.exe'
          ? process.execPath
          : join(process.env.ProgramFiles || 'C:\\Program Files', 'nodejs', 'node.exe')
      child = spawn(runtime, [join(dir, 'server.mjs')], {
        cwd: dir,
        windowsHide: true,
        stdio: 'ignore',
        detached: true,
        env: { ...process.env, NODE_OPTIONS: '', NODE_PATH: '', NODE_DEBUG: '' },
      })
      child.on('error', () => {
        child.failed = true
      })
      child.unref()
    } else if (seen || child?.failed || (child?.exitCode != null && child.exitCode !== 2)) break
    await wait(150)
  }
  throw new Error('WorkBuddy 启动失败。请检查网络、插件登录状态和本机端口。')
}
if (import.meta.main) {
  // Hooks never print the input event or append text to the conversation.
  process.stdin.resume()
  try {
    await ensure()
  } catch {
    process.stderr.write('WorkBuddy 未连接，可运行“启动与检查”查看状态。\n')
  }
  process.exit(0)
}
