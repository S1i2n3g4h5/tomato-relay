import { one, run, transaction, internal, origin, hash, issue, render } from './db.js'
import { setTimeout as sleep } from 'node:timers/promises'
import { providers } from './providers.js'
run("UPDATE jobs SET state='interrupted',payload='{}' WHERE state='running'")
async function call(body, team, pinned = false) {
  const headers = { ...internal(), 'X-Relay-Job': '1', 'X-Tomato-Cache': 'bypass' }
  if (pinned) headers['X-Tomato-Pin'] = 'strict'
  if (team !== 1) headers.Authorization = 'Bearer ' + issue(team)
  const start = performance.now()
  try {
    const response = await fetch(origin + '/v1/chat/completions', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(85000)
    })
    const result = await response.json()
    const id = response.headers.get('x-request-id')
    const ms = Math.round(performance.now() - start)
    const cost = Number(response.headers.get('x-tomato-cost-inr'))
    const provider = response.headers.get('x-tomato-provider')
    return {
      id,
      ms,
      cost,
      provider,
      status: response.status,
      retry: Number(response.headers.get('retry-after')) || 0,
      text: result.choices?.[0]?.message.content || ''
    }
  } finally {
    if (team !== 1) run('DELETE FROM keys WHERE hash=?', hash(headers.Authorization.slice(7)))
  }
}
async function evaluate({ name, versions, cases, team }, job) {
  const results = []
  for (const version of versions)
    for (const p of providers) {
      const row = {
        name,
        version,
        model: p.model,
        correct: 0,
        total: cases.length,
        errors: 0,
        ms: 0,
        cost: 0,
        samples: []
      }
      results.push(row)
      for (const example of cases) {
        const prompt = render(name, version, example)
        const query = {
          model: p.model,
          messages: [{ role: 'user', content: prompt.body }],
          max_tokens: 64,
          temperature: 0
        }
        let r = await call(query, team, true)
        const prior = []
        // Retry only a rejected pinned sample. A 200 from the alternate must
        // never be scored as evidence about the pinned model.
        if (r.status === 503 && r.retry > 0 && r.retry <= 90) {
          prior.push(r.id)
          run('UPDATE jobs SET result=? WHERE id=?', JSON.stringify(results), job)
          await sleep(r.retry * 1000 + 120)
          r = await call(query, team, true)
        }
        const ok = r.status === 200 && r.provider === p.name
        const match = ok && r.text.trim().toLowerCase() === example.expected.trim().toLowerCase()
        row.correct += Number(match)
        row.errors += Number(!ok)
        row.cost += r.cost
        row.ms += r.ms / cases.length
        const label = r.text.trim().toLowerCase()
        const known = cases.some((c) => c.expected.trim().toLowerCase() === label)
        row.samples.push({
          trace: r.id,
          match,
          provider: r.provider,
          status: r.status,
          prior,
          expected: example.expected,
          observed: ok ? (known ? label : '[unrecognized label]') : null,
          ms: r.ms,
          cost: r.cost
        })
        run('UPDATE jobs SET result=? WHERE id=?', JSON.stringify(results), job)
      }
    }
  return results
}
async function shadow({ team, body, original, primary, cost, ms }) {
  const r = await call(body, team, true)
  return {
    primary,
    candidate: r.provider,
    match: r.status === 200 && hash(r.text) === original,
    ms,
    candidateMs: r.ms,
    cost,
    candidateCost: r.cost,
    status: r.status,
    trace: r.id
  }
}
while (true) {
  const job = transaction(() => {
    const j = one("SELECT * FROM jobs WHERE state='queued' ORDER BY ts LIMIT 1")
    if (j) run("UPDATE jobs SET state='running' WHERE id=?", j.id)
    return j
  })
  if (!job) {
    await sleep(250)
    continue
  }
  try {
    const payload = JSON.parse(job.payload)
    const result = job.kind === 'eval' ? await evaluate(payload, job.id) : await shadow(payload)
    run("UPDATE jobs SET state='complete',result=?,payload='{}' WHERE id=?", JSON.stringify(result), job.id)
  } catch {
    run("UPDATE jobs SET state='failed',payload='{}' WHERE id=?", job.id)
  }
}
