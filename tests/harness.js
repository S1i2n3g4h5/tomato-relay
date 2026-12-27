import { fork } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
export const admin = 'test-only-administrator'
export const service = 'test-only-support'
export async function sandbox(port, overrides = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'tomato-test-'))
  const env = {
    ...process.env,
    PORT: port,
    AGENT_PORT: port + 1,
    CONTROL_PORT: port + 2,
    ADMIN_TOKEN: admin,
    SERVICE_TOKEN: service,
    DATA_DIR: dir,
    DEMO_HISTORY: 'false',
    GROQ_API_KEY: '',
    GEMINI_API_KEY: '',
    FIXTURE_DELAY: '5',
    REDIS_URL: '',
    GATEWAY_WORKERS: '1',
    ...overrides
  }
  const child = fork('./start.js', ['--demo'], { env })
  const root = 'http://127.0.0.1:' + port
  async function stop() {
    if (child.connected) {
      const end = once(child, 'exit')
      child.disconnect()
      const [code] = await end
      if (code !== 0) throw Error('Unclean exit: ' + code)
    }
  }
  async function close() {
    await stop()
    await rm(dir, { recursive: true, force: true, maxRetries: 5 })
  }
  for (let n = 0; n < 180; n++) {
    try {
      if ((await fetch(root + '/api/snapshot')).ok) return { root, close, dir, stop }
    } catch {}
    if (child.exitCode !== null) break
    await sleep(100)
  }
  await close()
  throw Error('Sandbox failed to start')
}
export const headers = (key) => ({ 'Content-Type': 'application/json', Authorization: 'Bearer ' + key })
export const packet = (content = 'Hello', extra = {}) => ({
  model: 'auto',
  messages: [{ role: 'user', content }],
  ...extra
})
