import { run, transaction } from './db.js'
const queue = []
process.on('message', (row) => queue.push(row))
function flush() {
  if (!queue.length) return
  const batch = queue.splice(0, 256)
  transaction(() => {
    for (const t of batch)
      run(
        'INSERT OR IGNORE INTO traces VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
        t.id,
        t.ts,
        t.team,
        t.status,
        t.provider,
        t.model,
        t.tokens,
        t.cost,
        t.ms,
        +t.hit,
        +t.fallback,
        JSON.stringify(t.detail)
      )
  })
  process.send({ committed: batch.length })
}
setInterval(flush, 40)
setInterval(() => {
  run('DELETE FROM cache WHERE expires<=?', Date.now())
  run('DELETE FROM holds WHERE ts<?', Date.now() - 600000)
  run('DELETE FROM traces WHERE ts<?', Date.now() - 30 * 86400000)
}, 60000)
