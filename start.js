import { fork } from 'node:child_process'

import { existsSync } from 'node:fs'
const demo = process.argv.includes('--demo')
if (!process.env.EMBED_PATH && existsSync('./data/mini/onnx/model_quantized.onnx'))
  process.env.EMBED_PATH = './data/mini'
if (demo) {
  process.env.SIMULATE = 'true'
  process.env.ENABLE_EVAL = 'true'
  process.env.ADMIN_TOKEN ||= 'local-demo-admin'
  process.env.SERVICE_TOKEN ||= 'local-demo-support'
  if (!process.env.DATA_DIR || process.env.DATA_DIR === './data/live') process.env.DATA_DIR = './data/demo'
  // Authorization and accounting state live in the selected directory.
}
if (
  !process.env.ADMIN_TOKEN ||
  !process.env.SERVICE_TOKEN ||
  process.env.ADMIN_TOKEN === process.env.SERVICE_TOKEN
)
  throw Error('Set distinct ADMIN_TOKEN and SERVICE_TOKEN. Use npm run demo for offline testing.')
if (!demo && (!process.env.GROQ_API_KEY || !process.env.GEMINI_API_KEY))
  throw Error('Set GROQ_API_KEY and GEMINI_API_KEY')
if (
  !demo &&
  [process.env.ADMIN_TOKEN, process.env.SERVICE_TOKEN].some(
    (t) => t.length < 32 || t.startsWith('local-demo-')
  )
)
  throw Error('Use long random workspace tokens. Run npm run setup to create local tokens.')
if (!demo) {
  for (const name of ['GLOBAL_BUDGET_INR', 'MAX_TEAMS_PER_MINUTE', 'GLOBAL_RPM', 'PROVIDER_TIMEOUT_MS']) {
    if (
      process.env[name] !== undefined &&
      (!Number.isFinite(Number(process.env[name])) || Number(process.env[name]) <= 0)
    )
      throw Error('Invalid ' + name)
  }
}
if (
  !demo &&
  process.env.USD_INR !== undefined &&
  !(Number(process.env.USD_INR) > 0 && Number.isFinite(Number(process.env.USD_INR)))
)
  throw Error('Invalid USD_INR')
process.env.SIMULATE = String(demo)
process.env.BIND = demo || process.env.RELAY_LOCAL === '1' ? '127.0.0.1' : '0.0.0.0'
const { seed, seedCandidate, hash, run, transaction, one } = await import('./db.js')
run('CREATE TABLE IF NOT EXISTS workspace(k TEXT PRIMARY KEY,v TEXT)')
const mode = demo ? 'simulation' : 'live'
transaction(() => {
  run("INSERT OR IGNORE INTO workspace VALUES('mode',?)", mode)
  if (one("SELECT v FROM workspace WHERE k='mode'").v !== mode)
    throw Error('Pick separate DATA_DIR locations for demo and live')
})
seed()
seedCandidate()
if (demo && process.env.DEMO_HISTORY !== 'false') {
  const { history } = await import('./fixtures.js')
  history()
}
transaction(() => {
  const previous = one("SELECT v FROM workspace WHERE k='service'")
  if (previous) run('UPDATE keys SET active=0 WHERE hash=?', previous.v)
  run("INSERT OR REPLACE INTO workspace VALUES('service',?)", hash(process.env.SERVICE_TOKEN))
  run(
    'INSERT OR REPLACE INTO keys(hash,team,prefix,active) VALUES(?,?,?,1)',
    hash(process.env.SERVICE_TOKEN),
    1,
    process.env.SERVICE_TOKEN.slice(0, 10)
  )
})
const children = new Map()
function send(name, message) {
  const child = children.get(name)
  if (child?.connected)
    child.send(message, (err) => {
      if (err && !stopping) stop(1)
    })
}
function terminate() {
  for (const child of children.values()) child.kill()
}
let stopping = false
function stop(code) {
  if (stopping) return
  stopping = true
  process.exitCode = code
  if (code) return terminate()
  // IPC is ordered. The gateway's closing marker follows its last trace.
  send('gateway', { drain: true })
  setTimeout(() => {
    console.error('Drain deadline exceeded')
    process.exitCode = 1
    terminate()
  }, 25000).unref()
}
for (const service of ['traces', 'control', 'agent', 'runner', 'gateway']) {
  const env = { ...process.env }
  // The local profile and the host pass tokens explicitly, without loading .env in workers.
  if (demo) {
    delete env.GEMINI_API_KEY
    delete env.GROQ_API_KEY
  }
  if (service !== 'gateway') {
    delete env.GROQ_API_KEY
    delete env.GEMINI_API_KEY
  }
  if (service !== 'control') delete env.ADMIN_TOKEN
  if (!['control', 'agent', 'runner'].includes(service)) delete env.SERVICE_TOKEN
  const child = fork('./' + service + '.js', [], { env, execArgv: [] })
  children.set(service, child)
  child.on('exit', () => {
    children.delete(service)
    if (!stopping) stop(1)
  })
  if (service === 'gateway')
    child.on('message', (row) => {
      if (row.capacity) send('control', row)
      else if (row.drained) terminate()
      else send('traces', row)
    })
  if (service === 'traces') child.on('message', (receipt) => send('gateway', receipt))
}
if (process.send) process.on('disconnect', () => stop(0))
process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))
