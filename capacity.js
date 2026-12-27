function positive(name, fallback) {
  const value = Number(process.env[name] ?? fallback)
  if (!Number.isSafeInteger(value) || value < 1) throw Error('Invalid ' + name)
  return value
}

export const workerId = Number(process.env.GATEWAY_ID || 1)
const workers = Number(process.env.GATEWAY_WORKERS || 1)
const traceLimit = Math.floor(positive('TRACE_CAPACITY', 4096) / workers)
if (!traceLimit) throw Error('TRACE_CAPACITY must cover each worker')
const requests = new Map()
let handled = 0
let outstanding = 0
let committed = 0
let traceBusy = 0

// Reserve space before dispatch. One slot covers the entire IPC path until commit.
export function beginTrace() {
  if (outstanding >= traceLimit) {
    traceBusy++
    return false
  }
  outstanding++
  handled++
  return true
}

export function acknowledge(count) {
  outstanding -= count
  committed += count
}

function ask(message, signal) {
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const cancel = () => process.send({ op: 'cancel', id: message.id })
    signal?.addEventListener('abort', cancel, { once: true })
    requests.set(message.id, (reply) => {
      signal?.removeEventListener('abort', cancel)
      if (reply.status) reject(Object.assign(new Error(reply.code), reply))
      else resolve(reply)
    })
    process.send(message)
  })
}

process.on('message', (message) => {
  if (!message.admission) return
  const finish = requests.get(message.admission)
  requests.delete(message.admission)
  finish?.(message.result)
})
export function acquire(team, id, signal) {
  return ask({ op: 'enter', id, team: team.id, key: team.hash, rpm: team.rpm }, signal)
}
export function release(id) {
  process.send({ op: 'release', id })
}
export function limit(key, rpm) {
  return ask({ op: 'meter', id: crypto.randomUUID(), key, rpm })
}
export function capacity() {
  return { workerId, handled, outstanding, traceLimit, committed, traceBusy }
}
