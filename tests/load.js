import { sandbox, service, admin, headers, packet } from './harness.js'
import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'
import http from 'node:http'
const agent = new http.Agent({ keepAlive: true, maxSockets: 50, maxFreeSockets: 50 })
const { root, close } = await sandbox(17480, {
  GATEWAY_WORKERS: process.env.BURST_WORKERS || '1',
  FIXTURE_DELAY: '100',
  EMBED_PATH: ''
})
const percentile = (values, fraction) =>
  [...values].sort((a, b) => a - b)[Math.ceil(values.length * fraction) - 1]
async function stream(i) {
  const body = JSON.stringify(
    packet('Load request ' + i, { stream: true, stream_options: { include_usage: true } })
  )
  const start = performance.now()
  const result = await new Promise((resolve, reject) => {
    const req = http.request(
      root + '/v1/chat/completions',
      { agent, method: 'POST', headers: headers(service) },
      (res) => {
        let first,
          raw = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => {
          first ??= performance.now() - start
          raw += chunk
        })
        res.on('error', reject)
        res.on('end', () =>
          resolve({
            id: res.headers['x-request-id'],
            status: res.statusCode,
            raw,
            first,
            total: performance.now() - start
          })
        )
      }
    )
    req.on('error', reject)
    req.end(body)
  })
  assert.equal(result.status, 200)
  assert.match(result.raw, /data: \[DONE\]/)
  assert.match(result.raw, /completion_tokens/)
  return result
}
try {
  await Promise.all(Array.from({ length: 50 }, (_, i) => stream('warm' + i)))
  const started = performance.now()
  const samples = await Promise.all(Array.from({ length: 50 }, (_, i) => stream(i)))
  const wall = performance.now() - started
  let stats
  for (let attempt = 0; attempt < 100; attempt++) {
    await sleep(50)
    stats = await (await fetch(root + '/api/snapshot', { headers: headers(admin) })).json()
    const recorded = new Set(stats.traces.map((t) => t.id))
    if (samples.every((s) => recorded.has(s.id))) break
  }
  const server = []
  const overhead = samples.map((s) => {
    const trace = stats.traces.find((t) => t.id === s.id)
    assert.ok(trace, 'missing trace')
    // Exclude upstream time measured around dispatch, SSE parsing and forwarding.
    const upstream = trace.detail.attempts.reduce((total, a) => total + a.ms, 0)
    server.push(trace.ms - upstream)
    return s.total - upstream
  })
  const statsOf = (ns) =>
    Object.fromEntries([0.5, 0.95, 0.99].map((n) => ['p' + 100 * n, Number(percentile(ns, n).toFixed(2))]))
  console.log(
    JSON.stringify(
      {
        concurrency: 50,
        completed: samples.length,
        wall_ms: Math.round(wall),
        node: process.version,
        platform: process.platform,
        fixture_delay_ms: 100,
        client_ttft_ms: statsOf(samples.map((s) => s.first)),
        client_total_ms: statsOf(samples.map((s) => s.total)),
        gateway_minus_provider_ms: statsOf(server),
        client_minus_provider_ms: statsOf(overhead)
      },
      null,
      2
    )
  )
} finally {
  agent.destroy()
  await close()
}
