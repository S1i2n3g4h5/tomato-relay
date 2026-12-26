import { run, one, transaction } from './db.js'
import { price, providers } from './providers.js'
import { randomUUID } from 'node:crypto'
// Local simulation only. Populate historical bins for the dashboard.
export function history() {
  if (process.env.SIMULATE !== 'true') throw Error('Demo fixtures require simulation')
  if (one('SELECT 1 FROM traces LIMIT 1')) return
  const counts = [
    95, 89, 108, 87, 83, 60, 73, 42, 58, 74, 67, 88, 115, 158, 139, 174, 196, 163, 146, 153, 132, 125, 160,
    191, 179, 222, 277, 216, 205, 174, 199, 169, 145, 126, 156, 148, 172, 222, 198, 229, 208, 180, 230, 274,
    247, 226, 260, 231
  ]
  const now = Date.now()
  transaction(() => {
    for (const [i, count] of counts.entries()) {
      for (let j = 0; j < count; j++) {
        const ts = now - 86400000 + Math.floor((i + 0.01 + (0.98 * j) / count) * 1800000)
        const team = 1 + Math.floor(Math.random() ** 1.8 * 6)
        const provider = providers[Number(Math.random() < 0.57)]
        const hit = Math.random() < 0.15 + i * 0.005
        const status = !hit && Math.random() < 0.008 ? 503 : 200
        const fallback = !hit && status === 200 && Math.random() < 0.027
        const ms = hit
          ? 3 + Math.random() * 5
          : Math.round(172 + Math.random() ** 2 * 1100 + Math.random() * i * 7)
        const input = hit || status !== 200 ? 0 : Math.floor(450 + Math.random() * 2400)
        const output = input ? Math.floor(50 + Math.random() * 540) : 0
        const cost = price(provider, input, output)
        const attempts = hit ? [] : [{ provider: provider.name, status, ms, input, output, cost }]
        if (fallback)
          attempts.unshift({ provider: providers.find((p) => p !== provider).name, status: 503, ms: 20 })
        run(
          'INSERT INTO traces VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
          randomUUID(),
          ts,
          team,
          status,
          provider.name,
          provider.model,
          input + output,
          cost,
          ms,
          +hit,
          +fallback,
          JSON.stringify({ attempts, simulation: true, policy: 'fastest' })
        )
      }
    }
    run(
      'UPDATE teams SET spent=(SELECT sum(cost) FROM traces WHERE team=teams.id),used=(SELECT sum(tokens) FROM traces WHERE team=teams.id),tokens=20000000,budget=1000'
    )
  })
}
