import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { sandbox, admin, headers, packet } from './harness.js'

const fixtureMs = 350
const shed = process.argv.includes('--shed')
const workers = Number(process.env.BURST_WORKERS || 2)
const { root, dir, close } = await sandbox(17880, {
  GATEWAY_WORKERS: String(workers),
  QUEUE_CAPACITY: shed ? '0' : '512',
  TEAM_QUEUE_CAPACITY: '32',
  QUEUE_TIMEOUT_MS: '12000',
  FIXTURE_DELAY: String(fixtureMs),
  EMBED_PATH: '',
  MAX_IN_FLIGHT: '96',
  TEAM_MAX_IN_FLIGHT: '64',
  TRACE_CAPACITY: '4096'
})
const db = new DatabaseSync(join(dir, 'relay.sqlite'), { readOnly: true })
const p95 = (times) => times.toSorted((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1]
const keys = []
async function chat(i) {
  const start = performance.now()
  const res = await fetch(root + '/v1/chat/completions', {
    method: 'POST',
    headers: headers(keys[i % keys.length]),
    body: JSON.stringify(
      packet('Burst sample ' + i, { stream: true, stream_options: { include_usage: true } })
    ),
    signal: AbortSignal.timeout(15000)
  })
  const body = await res.text()
  const ms = Math.round(performance.now() - start)
  if (res.ok) {
    assert.match(body, /data: \[DONE\]/)
    assert.match(body, /completion_tokens/)
  } else {
    assert.equal(res.status, 503)
    assert.equal(JSON.parse(body).error.message, 'gateway_busy')
    assert.equal(res.headers.get('retry-after'), '1')
  }
  return {
    id: res.headers.get('x-request-id'),
    status: res.status,
    ms,
    worker: res.headers.get('x-relay-worker'),
    wait: Number(res.headers.get('x-relay-queue-ms') || 0)
  }
}

try {
  for (let n = 0; n < 40; n++) {
    const res = await fetch(root + '/api/admin/team', {
      method: 'POST',
      headers: headers(admin),
      body: JSON.stringify({ name: 'Burst team ' + n, ttl: 0 })
    })
    assert.equal(res.status, 200)
    keys.push((await res.json()).api_key)
  }
  const start = performance.now()
  const results = await Promise.all(Array.from({ length: 500 }, (_, i) => chat(i)))
  const wall = Math.round(performance.now() - start)
  const completed = results.filter((r) => r.status === 200)
  const rejected = results.filter((r) => r.status === 503)
  if (shed) assert.ok(completed.length && rejected.length)
  else assert.equal(completed.length, 500)
  const distribution = Object.groupBy(results, (r) => r.worker)
  assert.equal(Object.keys(distribution).length, workers)

  await sleep(1000)
  const recovery = await chat(500)
  assert.equal(recovery.status, 200)
  // Same volume, with a client-side pool of 50 and ten dashboard readers.
  const pacedStart = performance.now()
  const paced = []
  const views = []
  async function worker(workerId) {
    for (let i = workerId; i < 500; i += 50) {
      const result = await chat(501 + i)
      assert.equal(result.status, 200)
      paced.push(result)
    }
  }
  async function dashboard() {
    for (let i = 0; i < 10; i++) {
      await sleep(300)
      const started = performance.now()
      const view = await fetch(root + '/api/snapshot', { signal: AbortSignal.timeout(15000) })
      assert.equal(view.status, 200)
      assert.ok((await view.json()).traces.length)
      views.push(Math.round(performance.now() - started))
    }
  }
  const viewers = Array.from({ length: 10 }, dashboard)
  await Promise.all(Array.from({ length: 50 }, (_, i) => worker(i)))
  const pacedWall = Math.round(performance.now() - pacedStart)
  await Promise.all(viewers)
  const expected = [...results, recovery, ...paced]
  const traces = db.prepare('SELECT id,status,cost,tokens FROM traces')
  for (let i = 0; i < 100 && traces.all().length < expected.length; i++) await sleep(50)
  const ledger = new Map(traces.all().map((row) => [row.id, row]))
  assert.equal(ledger.size, 1001)
  for (const r of expected) {
    const trace = ledger.get(r.id)
    assert.equal(trace.status, r.status)
    if (r.status === 503) {
      assert.equal(trace.tokens, 0)
      assert.equal(trace.cost, 0)
    }
  }
  assert.equal(db.prepare('SELECT count(*) AS n FROM holds').get().n, 0)
  const { capacity } = await (await fetch(root + '/api/snapshot', { headers: headers(admin) })).json()
  assert.ok(capacity.peak <= 96)
  if (!shed) {
    assert.ok(capacity.queued > 0)
    assert.ok(capacity.maxDepth > 0)
  }
  assert.equal(capacity.waiting, 0)
  assert.equal(capacity.workers, workers)
  assert.ok(capacity.maxDepth <= capacity.queueLimit)
  console.log(
    JSON.stringify(
      {
        simulated: true,
        fixture_ms: fixtureMs,
        mode: shed ? 'shed' : 'fair-queue',
        by_worker: Object.fromEntries(Object.entries(distribution).map(([key, rows]) => [key, rows.length])),
        queue_p95_ms: p95(results.map((r) => r.wait)),
        queued: capacity.queued,
        queue_peak: capacity.maxDepth,
        teams: keys.length,
        burst: results.length,
        wall_ms: wall,
        peak_in_flight: capacity.peak,
        completed: completed.length,
        completed_p95_ms: p95(completed.map((r) => r.ms)),
        rejected_503: rejected.length,
        rejected_p95_ms: rejected.length ? p95(rejected.map((r) => r.ms)) : null,
        recovery_status: recovery.status,
        paced_concurrency: 50,
        paced_completed: paced.length,
        paced_wall_ms: pacedWall,
        paced_p95_ms: p95(paced.map((r) => r.ms)),
        dashboard_reads: views.length,
        dashboard_p95_ms: p95(views),
        recorded: ledger.size,
        outstanding_holds: 0
      },
      null,
      2
    )
  )
} finally {
  db.close()
  await close()
}
