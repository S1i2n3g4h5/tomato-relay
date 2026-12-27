// Exercises a disposable Redis service. The application generates a fresh namespace per run.
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { admin, headers, sandbox, packet, service } from './harness.js'

assert.ok(process.env.TEST_REDIS_URL, 'Set TEST_REDIS_URL to a private test instance')
const { root, close } = await sandbox(18380, {
  REDIS_URL: process.env.TEST_REDIS_URL,
  GATEWAY_WORKERS: '2',
  EMBED_PATH: ''
})
async function post(path, body, key = admin, extra = {}) {
  const res = await fetch(root + path, {
    method: 'POST',
    headers: { ...headers(key), ...extra },
    body: JSON.stringify(body)
  })
  const reply = await res.json()
  return {
    res,
    reply,
    worker: res.headers.get('x-relay-worker'),
    layer: res.headers.get('x-relay-cache-layer')
  }
}
const ask = (key, text = 'Explain the refund policy.', extra = {}) =>
  post('/v1/chat/completions', packet(text), key, extra)
try {
  const status = async () =>
    (await (await fetch(root + '/api/snapshot', { headers: headers(admin) })).json()).capacity
  let stats
  for (let i = 0; i < 100; i++) {
    stats = await status()
    if (stats?.pool.length === 2 && stats.pool.every((w) => w.cache.state === 'ready')) break
    await sleep(100)
  }
  assert.equal(stats?.pool.filter((w) => w.cache.state === 'ready').length, 2)
  const tenant = (await post('/api/admin/team', { name: 'Hot', ttl: 4 })).reply
  const first = await ask(tenant.api_key)
  assert.equal(first.layer, 'miss')
  const hits = await Promise.all(Array.from({ length: 12 }, () => ask(tenant.api_key)))
  assert.ok(
    hits.every((h) => h.res.status === 200 && h.layer === 'redis' && h.reply.usage.total_tokens === 0)
  )
  assert.equal(new Set(hits.map((h) => h.worker)).size, 2)
  assert.equal((await ask(service)).layer, 'miss')
  assert.equal((await ask(tenant.api_key, 'What is the refund policy?')).layer, 'semantic')
  assert.equal((await ask(tenant.api_key, 'Please email user@example.com')).layer, 'bypass')
  assert.equal((await ask(tenant.api_key, undefined, { 'X-Tomato-Cache': 'bypass' })).layer, 'bypass')
  await post('/api/admin/policy', { id: tenant.id, blocked_topics: ['refund'] })
  assert.equal((await ask(tenant.api_key)).res.status, 403)
  await post('/api/admin/policy', { id: tenant.id, blocked_topics: [] })
  await sleep(4100)
  assert.equal((await ask(tenant.api_key)).layer, 'miss')
  await post('/api/admin/policy', { id: tenant.id, ttl: 0 })
  assert.equal((await ask(tenant.api_key)).layer, 'bypass')
  assert.equal(
    (await status()).pool.reduce((n, w) => n + w.cache.hits, 0),
    12
  )
  console.log(
    'PASS · 12 exact hits across 2 gateways, isolation, semantic fallback, PII, policy, bypass, expiry and disable'
  )
} finally {
  await close()
}
