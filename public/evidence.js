import { esc, money, time, btn, badge, table, panel, api, get, open, notice } from './app.js'

// Keep exact match and dispatch coverage separate. A fallback is useful for a
// user, but cannot prove the quality of the model that failed.
export function matrix(j) {
  const rows = j.result || []
  const expected = rows[0]?.total || 0
  const eligible = rows.filter((r) => r.samples.length === r.total && r.errors === 0)
  const finished = rows.reduce((sum, r) => sum + r.samples.length, 0)
  const winner = [...eligible].sort((a, b) => b.correct - a.correct || a.cost - b.cost || a.ms - b.ms)[0]
  const title = 'Evaluation · ' + time(j.ts)
  const state =
    j.state === 'complete' ? (eligible.length === rows.length ? 'Complete' : 'Partial coverage') : j.state
  const summary =
    winner && j.state === 'complete'
      ? '<div class="evidenceLine"><strong>Best complete run · ' +
        esc(winner.name) +
        ' v' +
        winner.version +
        ' on ' +
        esc(winner.model) +
        '</strong><div>' +
        winner.correct +
        ' of ' +
        winner.total +
        ' matched. Ties use lower spend, then lower latency. ' +
        (eligible.length < rows.length ? 'Incomplete runs are excluded.' : '') +
        '</div></div>'
      : ''
  return (
    panel(
      title,
      '<div class="evaluationProgress"><div style="width:' +
        (expected ? Math.min(100, (100 * finished) / (expected * 4)) : 0) +
        '%"></div></div>' +
        table(
          ['Version', 'Model', 'Exact match', 'Coverage', 'Mean', 'Cost', ''],
          rows.map((r, i) => {
            const count = r.samples.length
            const coverage = count - r.errors
            return [
              esc(r.name) + ' v' + r.version,
              esc(r.model),
              r.correct + ' / ' + coverage,
              badge(coverage + ' of ' + r.total, r.errors ? 'warn' : count === r.total ? 'dot' : 'pale'),
              count ? Math.round((r.ms * r.total) / count) + ' ms' : '—',
              money(r.cost),
              btn('samples:' + j.id + ',' + i, 'Review', 'list')
            ]
          })
        ) +
        summary,
      badge(state, state === 'Complete' ? 'dot' : 'warn')
    ) + '<br>'
  )
}

export async function samples(arg) {
  const [id, idx] = arg.split(',')
  const r = get().jobs.find((j) => j.id === id)?.result?.[Number(idx)]
  if (!r) return notice('Refresh the comparison')
  const ids = r.samples.map((a) => a.trace).filter(Boolean)
  const receipts = []
  while (ids.length) {
    const res = await api('/api/receipts', { ids: ids.splice(0, 8) }, '')
    receipts.push(...res.traces)
  }
  window.recentReceipts = receipts
  open(
    'Evaluation · ' + r.model,
    '<h3>' +
      esc(r.name) +
      ' · v' +
      r.version +
      '</h3><p>Click a case to review upstream attempts. Exact matching ignores case and surrounding whitespace.</p>' +
      table(
        ['Case', 'Expected', 'Observed', 'Time', 'Trace'],
        r.samples.map((s, i) => {
          const t = receipts.find((t) => t.id === s.trace)
          const label =
            s.observed || (s.match ? 'Match' : s.status === 200 ? 'Different' : 'HTTP ' + s.status)
          const value = s.provider && t && t.model !== r.model ? 'Different route' : label
          return [
            i + 1,
            esc(s.expected || '—'),
            badge(value, s.match ? 'dot' : 'warn'),
            (s.ms ?? t?.ms ?? '—') + ' ms',
            esc(s.trace?.slice(0, 8) || '—')
          ]
        }),
        r.samples.map((s) => s.trace)
      )
  )
}
