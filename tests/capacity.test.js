import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'
import { join } from 'node:path'
import { admin, headers, packet, sandbox, service } from './harness.js'
import { beginTrace, acknowledge, capacity } from '../capacity.js'

test('trace credits stay bounded until a commit receipt arrives', () => {
  const { traceLimit } = capacity()
  for (let i = 0; i < traceLimit; i++) assert.equal(beginTrace(), true)
  assert.equal(beginTrace(), false)
  acknowledge(1)
  assert.equal(beginTrace(), true)
  acknowledge(traceLimit)
  assert.equal(capacity().outstanding, 0)
})

test('team and host overload reject before billing, then recover', async () => {
  const { root, dir, close } = await sandbox(17680, {
    QUEUE_CAPACITY: '0',
    TEAM_MAX_IN_FLIGHT: '1',
    MAX_IN_FLIGHT: '2',
    FIXTURE_DELAY: '750',
    EMBED_PATH: ''
  })
  const ledger = new DatabaseSync(join(dir, 'relay.sqlite'), { readOnly: true })
  const send = (path, body, key = admin) =>
    fetch(root + path, { method: 'POST', headers: headers(key), body: JSON.stringify(body) })
  const stream = (key) => send('/v1/chat/completions', packet('Status', { stream: true }), key)
  try {
    const secondKey = (await (await send('/api/admin/key', { id: 1 })).json()).api_key
    const other = (await (await send('/api/admin/key', { id: 2 })).json()).api_key
    const third = (await (await send('/api/admin/key', { id: 3 })).json()).api_key
    const first = stream(service)
    const another = stream(other)
    const holds = ledger.prepare('SELECT count(*) AS n FROM holds')
    for (let i = 0; i < 100 && holds.get().n < 2; i++) await sleep(5)
    assert.equal(holds.get().n, 2)
    const overflow = await stream(secondKey)
    assert.equal(overflow.status, 429)
    assert.equal(overflow.headers.get('retry-after'), '1')
    assert.equal((await overflow.json()).error.message, 'team_concurrency_exceeded')
    const busy = await stream(third)
    assert.equal(busy.status, 503)
    assert.equal(busy.headers.get('retry-after'), '1')
    assert.equal((await busy.json()).error.message, 'gateway_busy')
    for (const r of await Promise.all([first, another])) assert.match(await r.text(), /\[DONE\]/)
    const snapshot = await (await fetch(root + '/api/snapshot')).json()
    assert.equal(snapshot.capacity, undefined)
    assert.equal(snapshot.teams.find((t) => t.id === 3).spent, 0)
    assert.match(await (await stream(secondKey)).text(), /\[DONE\]/)
  } finally {
    ledger.close()
    await close()
  }
})

test('drain waits for a running call, releases its hold and commits its final trace', async () => {
  const { root, dir, stop, close } = await sandbox(17780, { FIXTURE_DELAY: '350', EMBED_PATH: '' })
  const db = new DatabaseSync(join(dir, 'relay.sqlite'), { readOnly: true })
  try {
    const response = fetch(root + '/v1/chat/completions', {
      method: 'POST',
      headers: headers(service),
      body: JSON.stringify(packet('Drain', { stream: true }))
    })
    const hold = db.prepare('SELECT id FROM holds')
    for (let n = 0; n < 200 && !hold.get(); n++) await sleep(10)
    const id = hold.get()?.id
    assert.ok(id)
    const end = stop()
    const stream = await response
    assert.equal(stream.headers.get('x-request-id'), id)
    assert.match(await stream.text(), /\[DONE\]/)
    await end
    assert.equal(hold.get(), undefined)
    assert.equal(db.prepare('SELECT status FROM traces WHERE id=?').get(id)?.status, 200)
  } finally {
    db.close()
    await close()
  }
})
