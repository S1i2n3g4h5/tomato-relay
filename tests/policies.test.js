import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { sandbox, headers, packet, admin } from './harness.js'
let app
before(async () => {
  app = await sandbox(17580)
})
after(async () => app?.close())
async function post(path, body, key = admin) {
  const r = await fetch(app.root + path, {
    method: 'POST',
    headers: headers(key),
    body: JSON.stringify(body)
  })
  return { status: r.status, headers: r.headers, json: await r.json() }
}
const create = (config) => post('/api/admin/team', config)
const call = (key, s, params) => post('/v1/chat/completions', packet(s, params), key)
const snapshot = async () =>
  await (await fetch(app.root + '/api/snapshot', { headers: headers(admin) })).json()

test('a budget hold is shared across two keys of the same team', async () => {
  const { id, api_key } = (await create({ name: 'Billing', token_budget: 800 })).json
  const other = (await post('/api/admin/key', { id })).json.api_key
  const responses = await Promise.all([call(api_key, 'One'), call(other, 'Two')])
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 429])
  const success = responses.find((r) => r.status === 200)
  const team = (await snapshot()).teams.find((t) => t.id === id)
  assert.equal(team.used, success.json.usage.total_tokens)
  assert.equal(team.spent, Number(success.headers.get('x-tomato-cost-inr')))
})
test('cache expiration, disable switch, English and Hindi policy revocation', async () => {
  const { id, api_key: key } = (await create({ name: 'Cache TTL', ttl: 1 })).json
  const q = 'Hello gateway'
  const ask = async () => (await call(key, q)).headers.get('x-tomato-cache')
  assert.equal(await ask(), 'MISS')
  assert.equal(await ask(), 'HIT')
  await wait(1100)
  assert.equal(await ask(), 'MISS')
  await post('/api/admin/policy', { id, ttl: 0, blocked_topics: ['gambling', 'gateway'] })
  assert.equal((await call(key, q)).status, 403)
  assert.equal((await call(key, 'सट्टा')).status, 403)
  await post('/api/admin/policy', { id, ttl: 0 })
  assert.equal((await call(key, q)).status, 403)
  await post('/api/admin/policy', { id, blocked_topics: [] })
  assert.equal(await ask(), 'MISS')
  assert.equal(await ask(), 'MISS')
})
test('registry live pointer, pinning, audit and invalid variables', async () => {
  const name = 'support-policy'
  for (const body of ['Hello {{name}}', 'Updated {{name}}']) {
    assert.equal((await post('/api/admin/prompt', { name, body })).status, 200)
  }
  const key = (await create({ name: 'Registry' })).json.api_key
  const version = (v) =>
    call(key, 'What can I do?', { tomato_prompt: { name, variables: { name: 'Tomato' }, version: v } })
  const before = await version()
  assert.equal((await post('/api/admin/promote', { name, version: 2 })).status, 200)
  const after = await version()
  const pinned = await version(1)
  assert.equal((await call(key, 'Hello', { tomato_prompt: { name } })).status, 400)
  await wait(300)
  const dashboard = await snapshot()
  const versions = [before, after, pinned].map(
    (r) => dashboard.traces.find((t) => t.id === r.headers.get('x-request-id')).detail.prompt
  )
  assert.deepEqual(versions, [name + '@1', name + '@2', name + '@1'])
  assert.ok(dashboard.audit.some((a) => a.action === 'promote'))
})
test('HTTP MCP handshakes and spend use a protected stateless endpoint', async () => {
  const call = (method, params = {}, key = admin) =>
    post('/mcp', { jsonrpc: '2.0', id: 1, method, params }, key)
  assert.equal((await call('initialize', {}, 'invalid')).status, 401)
  assert.ok((await call('initialize')).json.result.capabilities.tools)
  const name = (await call('tools/list')).json.result.tools[0].name
  const response = (await call('tools/call', { name, arguments: {} })).json
  assert.ok(Array.isArray(JSON.parse(response.result.content[0].text)))
  assert.equal((await call('unknown')).json.error.code, -32601)
})
test('pinned tool completions stream through the alternate route during chaos', async () => {
  const key = (await create({ name: 'SSE tools' })).json.api_key
  const b = packet('Lookup T103', {
    model: 'gemini',
    stream: true,
    tools: [
      {
        type: 'function',
        function: {
          name: 'lookup_order',
          parameters: { type: 'object', properties: { order_id: { type: 'string' } } }
        }
      }
    ]
  })
  const r = await fetch(app.root + '/v1/chat/completions', {
    method: 'POST',
    headers: { ...headers(key), 'X-Tomato-Chaos': 'fail-provider=gemini' },
    body: JSON.stringify(b)
  })
  assert.equal(r.headers.get('x-tomato-provider'), 'groq')
  const raw = await r.text()
  assert.match(raw, /lookup_order/)
  assert.match(raw, /\[DONE\]/)
})

test('agent sandbox scopes receipts and protects lookup-only messages', async () => {
  const session = crypto.randomUUID()
  const ask = (message, s = session) => post('/api/refund', { session: s, message }, '')
  const inquiry = await ask('Check whether T101 is eligible for a refund.')
  assert.equal(inquiry.json.resolution, 'lookup_only')
  assert.equal(inquiry.json.order.refund, null)
  const eligible = await ask('Please refund T101')
  assert.equal(eligible.json.resolution, 'issued')
  assert.ok(eligible.json.cost > 0 && eligible.json.tokens > 0)
  const again = (await ask('Please refund T101')).json
  assert.equal(again.resolution, 'already_refunded')
  assert.equal(again.order.refund, eligible.json.order.refund)
  assert.equal((await ask('Please refund T102')).json.resolution, 'manual_review')
  assert.equal((await ask('Please refund T101', crypto.randomUUID())).json.resolution, 'issued')
})
