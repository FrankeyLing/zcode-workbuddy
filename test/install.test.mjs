import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  mkdirSync,
  copyFileSync,
  writeFileSync,
  readFileSync,
  rmSync,
  realpathSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { runtimeFiles } from '../install.mjs'

test('first run with an empty catalog installs the hook and keeps existing providers', async (t) => {
  const temp = realpathSync(tmpdir())
  const home = mkdtempSync(join(temp, 'wb-first-run-'))
  const folder = join(home, '.zcode', 'workbuddy-local')
  const providerFile = join(home, '.zcode', 'v2', 'provider_config.json')
  t.after(() => {
    assert.equal(dirname(realpathSync(home)), temp)
    rmSync(home, { recursive: true, force: true })
  })
  mkdirSync(folder, { recursive: true })
  mkdirSync(dirname(providerFile), { recursive: true })
  for (const file of runtimeFiles) copyFileSync(join(import.meta.dirname, '../src', file), join(folder, file))
  const prev = JSON.stringify({
    config: { defaultModelSelection: { providerId: 'original', modelId: 'example' } },
  })
  writeFileSync(providerFile, prev)
  const key = randomBytes(32).toString('hex')
  const server = createServer((req, res) => {
    assert.equal(req.headers.authorization, 'Bearer ' + key)
    assert.ok(['/catalog', '/health'].includes(req.url))
    res.end(
      JSON.stringify(
        req.url === '/health'
          ? { service: 'ZCodeWorkBuddy', ready: true, mode: 'current', active: 0 }
          : { models: [] }
      )
    )
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  writeFileSync(
    join(folder, 'state.json'),
    JSON.stringify({ mode: 'current', key, port: server.address().port })
  )
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    LOCALAPPDATA: home,
    APPDATA: home,
    NODE_OPTIONS: '',
  }
  const guard = "if(require('node:os').homedir()!==process.env.USERPROFILE)throw Error('non-isolated test')"
  writeFileSync(join(folder, 'guard.cjs'), guard)
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ['--require', './guard.cjs', 'manage.mjs', 'install'],
    { cwd: folder, env, timeout: 12000, windowsHide: true }
  )
  assert.match(stdout, /添加账号/)
  assert.equal(readFileSync(providerFile, 'utf8'), prev)
  const hooks = JSON.parse(readFileSync(join(home, '.zcode', 'cli', 'config.json'), 'utf8')).hooks
  assert.equal(hooks.events.SessionStart[0].hooks[0].args[0], join(folder, 'activate.mjs'))
})
