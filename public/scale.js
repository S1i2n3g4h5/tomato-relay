import { api, badge, btn, fmt, get, panel } from './app.js'
import { burst, shed } from './measurements.js'

let last
const size = 144
const html = (id, body) => {
  const el = document.getElementById(id)
  if (el) el.innerHTML = body
}
const row = (label, value) =>
  '<div class="line split"><span>' + label + '</span><strong>' + value + '</strong></div>'
function pool(s) {
  if (!s?.pool.length) return '<div class="empty">Waiting for the first gateway sample</div>'
  const sum = (key) => s.pool.reduce((n, w) => n + w.cache[key], 0)
  const total = s.pool.reduce((n, w) => n + w.handled, 0)
  const workers = s.pool
    .map((w) => {
      const share = total ? (100 * w.handled) / total : 0
      return (
        '<div class="worker"><div class="split"><strong>Gateway ' +
        w.workerId +
        '</strong><span>' +
        fmt(w.handled) +
        ' requests</span></div>' +
        '<meter aria-label="Share of traffic on gateway ' +
        w.workerId +
        '" min="0" max="100" value="' +
        share +
        '"></meter></div>'
      )
    })
    .join('')
  const state = s.pool.every((w) => w.cache.state === 'ready')
    ? 'Redis + SQLite'
    : s.pool.some((w) => w.cache.state === 'fallback')
      ? 'SQLite · Redis offline'
      : 'SQLite'
  return (
    '<div class="capacity-pad">' +
    workers +
    row('In flight', s.running + ' / ' + s.globalLimit) +
    row('Waiting', s.waiting + ' / ' + s.queueLimit) +
    row('Cache', state) +
    row('Redis hits', fmt(sum('hits'))) +
    row('Traces awaiting commit', fmt(s.outstanding)) +
    '</div>'
  )
}
function tiles(states) {
  return (
    '<div class="stream-grid" aria-hidden="true">' +
    states.map((state) => '<i class="' + state + '"></i>').join('') +
    '</div>'
  )
}
function results(r) {
  if (!r)
    return (
      '<div class="drill-status"><strong>Ready for ' +
      size +
      ' streams</strong><span>Three teams · 48 calls each · 700 ms simulated upstream</span></div>' +
      tiles(Array(size).fill('idle'))
    )
  return (
    '<div class="drill-status" role="status"><strong>' +
    r.done +
    ' / ' +
    size +
    ' completed</strong><span>' +
    (r.finished ? 'Finished in ' + (r.wall / 1000).toFixed(2) + ' s' : 'Receiving streamed responses…') +
    '</span></div>' +
    tiles(r.states) +
    '<div class="drill-legend"><span>Direct ' +
    (r.done - r.queued) +
    '</span><span>Queued ' +
    r.queued +
    '</span><span>Failed ' +
    r.failed +
    '</span></div>' +
    (r.finished
      ? row('Completion p95', fmt(r.p95) + ' ms') +
        row('Queue p95', fmt(r.wait) + ' ms') +
        row('Gateways used', r.workers.size)
      : '')
  )
}
function compare(r, label) {
  return (
    '<div class="bench-line"><div class="split"><strong>' +
    label +
    '</strong><span>' +
    r.completed +
    ' / ' +
    r.burst +
    ' completed</span></div>' +
    '<div class="bench-meter"><div style="width:' +
    (100 * r.completed) / r.burst +
    '%"></div></div>' +
    '<div class="split"><span>' +
    r.rejected_503 +
    ' rejected</span><span>Completion p95 · ' +
    fmt(r.completed_p95_ms) +
    ' ms</span></div></div>'
  )
}
export function scale(d) {
  const run = d.demo && d.admin && d.enabled
  const drill = run
    ? panel(
        'Stream drill',
        '<div class="capacity-pad" id="streams">' + results(last) + '</div>',
        btn('burst', 'Run 144 streams', 'play', 'primary')
      )
    : ''
  const benchmark = panel(
    '500 simultaneous streams',
    '<div class="capacity-pad">' +
      compare(shed, 'Reject at capacity') +
      compare(burst, 'Queue by team') +
      '<p class="bench-note">Recorded in Docker with ' +
      burst.teams +
      ' teams, ' +
      Object.keys(burst.by_worker).length +
      ' workers and a ' +
      burst.fixture_ms +
      ' ms simulated provider. Waiting increases latency. The second run recorded ' +
      fmt(burst.recorded) +
      ' traces with zero outstanding holds.</p>' +
      '<div class="bench-links"><a href="/measurements.js" target="_blank" rel="noopener">View measurements ↗</a><a href="#traces">Inspect traces →</a></div></div>',
    badge('Recorded run', 'pale')
  )
  const current = d.admin
    ? panel('Gateway pool', '<div id="pool">' + pool(d.capacity) + '</div>', badge('Since startup', 'dot'))
    : ''
  return [
    'See how teams share gateway slots and how long requests wait under load.',
    (run ? '<div class="grid">' + drill + current + '</div>' : '') +
      '<div class="grid">' +
      benchmark +
      (run || !current
        ? panel(
            'Load test receipts',
            '<div class="capacity-pad">' +
              row('Active call ceiling', burst.peak_in_flight) +
              row('Queue p95', fmt(burst.queue_p95_ms) + ' ms') +
              row('Paced streams at 50 concurrent', burst.paced_completed + ' / 500') +
              row('Paced completion p95', fmt(burst.paced_p95_ms) + ' ms') +
              row('Dashboard reads', burst.dashboard_reads) +
              row('Dashboard p95', burst.dashboard_p95_ms + ' ms') +
              row('Budget holds left', burst.outstanding_holds) +
              '</div>',
            badge('Fixture', 'pale')
          )
        : current) +
      '</div>',
    d.admin ? btn('refresh', 'Refresh', 'refresh-cw') : undefined
  ]
}
const p95 = (values) => values.toSorted((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1]
export async function burstDrill() {
  const d = get()
  if (!d.demo || !d.admin || !d.enabled) return
  const response = await fetch('/api/admin/drill', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + sessionStorage.admin }
  })
  if (!response.ok) throw Error('Stream drill unavailable')
  const r = { states: Array(size).fill('pending'), done: 0, queued: 0, failed: 0, workers: new Set() }
  last = r
  const durations = [],
    waits = []
  function draw() {
    html('streams', results(r))
  }
  draw()
  const tick = setInterval(draw, 150)
  try {
    let buffer = ''
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      const lines = (buffer + chunk).split('\n')
      buffer = lines.pop()
      for (const line of lines) {
        const sample = JSON.parse(line)
        const { i, ok, worker, queued, ms, wait } = sample
        r.states[i] = ok ? (queued ? 'waited' : 'complete') : 'failed'
        if (worker) r.workers.add(worker)
        if (ok) {
          r.done++
          r.queued += Number(queued)
          durations.push(ms)
          waits.push(wait)
        } else r.failed++
      }
    }
  } finally {
    clearInterval(tick)
    r.failed = size - r.done
    r.finished = true
    r.wall = Math.max(...durations, 0)
    r.p95 = Math.round(p95(durations) || 0)
    r.wait = p95(waits) || 0
    draw()
  }
}
let reading = false
setInterval(async () => {
  if (reading || document.hidden || !document.getElementById('pool')) return
  reading = true
  try {
    const info = await api('/api/admin/capacity')
    html('pool', pool(info))
  } catch {
    html('pool', '<div class="empty">Capacity unavailable</div>')
  } finally {
    reading = false
  }
}, 1500)
