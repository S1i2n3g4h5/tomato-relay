// Redis is optional and disposable. Policy, charging, and durable cache rows stay local.
import { createClient } from '@redis/client'

let client
const stats = { hits: 0, misses: 0, writes: 0, errors: 0 }
if (process.env.REDIS_URL) {
  client = createClient({
    url: process.env.REDIS_URL,
    socket: { connectTimeout: 1000, reconnectStrategy: (attempt) => Math.min(5000, 200 * (attempt + 1)) },
    disableOfflineQueue: true,
    commandsQueueMaxLength: 256
  })
  client.on('error', () => {
    stats.errors++
  })
  client.connect().catch(() => {
    stats.errors++
  })
}

export function cacheStatus() {
  return { ...stats, state: !client ? 'disabled' : client.isReady ? 'ready' : 'fallback' }
}

export async function readHot(key) {
  if (!client?.isReady) return
  try {
    const raw = await client.withCommandOptions({ timeout: 35 }).get(key)
    if (raw) {
      const entry = JSON.parse(raw)
      if (
        entry.expires > Date.now() &&
        typeof entry.answer?.message?.content === 'string' &&
        entry.answer.finish === 'stop' &&
        !entry.answer.message.tool_calls
      ) {
        stats.hits++
        return entry.answer
      }
    }
    stats.misses++
  } catch {
    stats.errors++
  }
}
export async function writeHot(key, answer, expires) {
  if (!client?.isReady || expires <= Date.now()) return
  try {
    await client
      .withCommandOptions({ timeout: 35 })
      .set(key, JSON.stringify({ answer, expires }), { PXAT: expires })
    stats.writes++
  } catch {
    stats.errors++
  }
}
