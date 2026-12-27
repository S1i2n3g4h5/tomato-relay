import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import http from 'node:http'
import { sandbox, admin, headers, packet, service } from './harness.js'

const pool = {
  GATEWAY_WORKERS: '2',
  MAX_IN_FLIGHT: '1',
  TEAM_MAX_IN_FLIGHT: '1',
  FIXTURE_DELAY: '260',
  EMBED_PATH: ''
}
async function setup(port, env = {}) {
  const app = await sandbox(port, { ...pool, ...env })
  const ledger = new DatabaseSync(join(app.dir, 'relay.sqlite'), { readOnly: true })
  async function write(path, key, body) {
    const res = await fetch(app.root + path, {
      method: 'POST',
      headers: headers(key),
      body: JSON.stringify(body)
    })
    return { status: res.status, body: await res.json(), headers: res.headers }
  }
  const make = async (name, extra = {}) =>
    (await write('/api/admin/team', admin, { name, ttl: 0, ...extra })).body
  const chat = (key, msg = 'Health') => write('/v1/chat/completions', key, packet(msg))
  async function wait(check) {
    for (let n = 0; n < 200; n++) {
      if (check()) return
      await sleep(10)
    }
    assert.fail('Scheduler probe timed out')
  }
  const held = () => ledger.prepare('SELECT count(*) AS n FROM holds').get().n
  const stats = async () =>
    (await (await fetch(app.root + '/api/snapshot', { headers: headers(admin) })).json()).capacity
  return {
    ...app,
    write,
    make,
    chat,
    held,
    wait,
    ledger,
    stats,
    async close() {
      ledger.close()
      await app.close()
    }
  }
}

test('two workers enforce one RPM window and a shared budget across keys', async () => {
  const app = await setup(17980, { MAX_IN_FLIGHT: '8', TEAM_MAX_IN_FLIGHT: '8' })
  try {
    const a = await app.make('One window', { rpm: 1 })
    const responses = await Promise.all(Array.from({ length: 12 }, () => app.chat(a.api_key)))
    assert.deepEqual([...new Set(responses.map((r) => r.headers.get('x-relay-worker')))].sort(), ['1', '2'])
    assert.equal(responses.filter((r) => r.status === 200).length, 1)
    assert.ok(responses.filter((r) => r.status === 429).length === 11)
    const b = await app.make('Shared wallet', { token_budget: 730 })
    const second = (await app.write('/api/admin/key', admin, { id: b.id })).body.api_key
    const charges = await Promise.all([app.chat(b.api_key), app.chat(second)])
    assert.deepEqual(charges.map((r) => r.status).sort(), [200, 429])
    const row = app.ledger.prepare('SELECT used FROM teams WHERE id=?').get(b.id)
    assert.equal(row.used, charges.find((r) => r.status === 200).body.usage.total_tokens)
    assert.equal(app.held(), 0)
  } finally {
    await app.close()
  }
})

test('queue rotates between teams, preserves FIFO and rechecks revoked keys', async () => {
  const app = await setup(18080, { FIXTURE_DELAY: '420' })
  try {
    const a = await app.make('A')
    const b = await app.make('B')
    const revoked = (await app.write('/api/admin/key', admin, { id: a.id })).body.api_key
    const active = app.chat(service)
    await app.wait(app.held)
    const order = []
    const queued = (key, label) =>
      app.chat(key, label).then((r) => {
        order.push(label)
        return r
      })
    const first = queued(a.api_key, 'first')
    await sleep(40)
    const last = queued(a.api_key, 'last')
    await sleep(40)
    const other = queued(b.api_key, 'other')
    const blocked = app.chat(revoked)
    await sleep(60)
    await app.write('/api/admin/revoke', admin, { id: a.id, prefix: revoked.slice(0, 10) })
    const all = await Promise.all([active, first, last, other, blocked])
    assert.deepEqual(
      all.map((r) => r.status),
      [200, 200, 200, 200, 401]
    )
    assert.deepEqual(order, ['first', 'other', 'last'])
    assert.ok(Number(all[2].headers.get('x-relay-queue-ms')) >= 500)
    assert.equal(app.held(), 0)
  } finally {
    await app.close()
  }
})

test('waiters expire without holds, a disconnected client frees its place', async () => {
  const app = await setup(18180, { QUEUE_TIMEOUT_MS: '250', FIXTURE_DELAY: '900', QUEUE_CAPACITY: '1' })
  try {
    const t = await app.make('Timeout')
    const active = app.chat(service)
    await app.wait(app.held)
    const abandoned = http.request(app.root + '/v1/chat/completions', {
      method: 'POST',
      headers: headers(t.api_key)
    })
    abandoned.on('error', () => {})
    abandoned.end(JSON.stringify(packet('Leave')))
    await sleep(70)
    abandoned.destroy()
    await sleep(60)
    const late = await app.chat(t.api_key)
    assert.equal(late.status, 503)
    assert.equal(late.body.error.message, 'queue_timeout')
    assert.equal(app.held(), 1)
    assert.equal((await active).status, 200)
    assert.equal(app.ledger.prepare('SELECT used FROM teams WHERE id=?').get(t.id).used, 0)
    await sleep(1100)
    const cap = await app.stats()
    assert.equal(cap.cancelled, 1)
    assert.equal(cap.expired, 1)
    assert.equal(cap.running + cap.waiting, 0)
  } finally {
    await app.close()
  }
})

test('SQLite answers when the configured hot cache is unreachable', async () => {
  const app = await setup(18280, { REDIS_URL: 'redis://127.0.0.1:1', FIXTURE_DELAY: '5' })
  try {
    const request = () => app.chat(service, 'Explain the refund policy.')
    assert.equal((await request()).headers.get('x-relay-cache-layer'), 'miss')
    const second = await request()
    assert.equal(second.headers.get('x-relay-cache-layer'), 'sqlite-exact')
    assert.equal(second.body.usage.total_tokens, 0)
  } finally {
    await app.close()
  }
})

test('the admin demo drill validates 144 simulated streams across the gateway pool', async () => {
  const { root, close } = await sandbox(18480, { GATEWAY_WORKERS: '2', EMBED_PATH: '' })
  const fire = (key) => fetch(root + '/api/admin/drill', { method: 'POST', headers: headers(key) })
  try {
    assert.equal((await fire(service)).status, 401)
    const response = await fire(admin)
    assert.equal(response.status, 200)
    const rows = (await response.text())
      .trim()
      .split(String.fromCharCode(10))
      .map((line) => JSON.parse(line))
    assert.equal(rows.length, 144)
    assert.equal(new Set(rows.map((r) => r.i)).size, 144)
    assert.ok(rows.every((r) => r.ok))
    assert.equal(new Set(rows.map((r) => r.worker)).size, 2)
    assert.equal((await fetch(root + '/api/admin/capacity')).status, 401)
  } finally {
    await close()
  }
})
