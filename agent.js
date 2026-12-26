import express from 'express'
import { one, run, transaction, origin, internal, check, errors } from './db.js'
import { redact } from './privacy.js'
const app = express()
app.use(express.json({ limit: '4kb' }))
const tools = ['lookup_order', 'issue_refund'].map((name, i) => ({
  type: 'function',
  function: {
    name,
    description: i
      ? 'Refund an eligible order once. Requires prior lookup.'
      : 'Find order details and eligibility before any refund.',
    parameters: {
      type: 'object',
      properties: { order_id: { type: 'string' } },
      required: ['order_id'],
      additionalProperties: false
    }
  }
}))
// Sandbox orders are shared immutable fixtures. Money movements are scoped
// to one support case and serialized by the transaction in the tool loop.
run(
  'CREATE TABLE IF NOT EXISTS receipts(scope TEXT,orderId TEXT,receipt TEXT,ts INTEGER,PRIMARY KEY(scope,orderId))'
)
run('DELETE FROM receipts WHERE ts<?', Date.now() - 30 * 86400000)
function readOrder(id, scope) {
  const order = one('SELECT * FROM orders WHERE id=?', id)
  if (order && scope)
    order.refund = one('SELECT receipt FROM receipts WHERE scope=? AND orderId=?', scope, id)?.receipt || null
  return order
}
function execute(name, id, seen, scope, requested) {
  const order = readOrder(id, scope)
  check(order, 'unknown_order')
  if (name === 'lookup_order') {
    seen.add(id)
    return {
      ...order,
      eligible: requested && ['missing', 'cancelled'].includes(order.state) && !order.refund
    }
  }
  check(name === 'issue_refund' && seen.has(id), 'lookup_required')
  if (!requested) return { denied: 'A customer must explicitly request a refund' }
  if (order.refund) return { already_refunded: order.refund }
  if (!['missing', 'cancelled'].includes(order.state))
    return { denied: 'Delivered order requires manual review' }
  const ref = 'RF-' + id
  if (scope) run('INSERT INTO receipts VALUES(?,?,?,?)', scope, id, ref, Date.now())
  else run('UPDATE orders SET refund=? WHERE id=?', ref, id)
  return { refund: ref, amount_inr: order.amount }
}
app.post('/api/refund', async (req, res) => {
  const question = req.body.message
  check(typeof question === 'string' && question.length <= 500)
  const id = question.toUpperCase().match(/\bT10[123]\b/)?.[0]
  check(id, 'include_order_T101_T102_or_T103')
  const scope = req.body.session || ''
  check(typeof scope === 'string' && (!scope || /^[a-f0-9-]{36}$/.test(scope)), 'bad_session')
  const requested =
    /\b(refund|reimburse|money back|reverse the charge)\b|रिफंड|पैसे वापस/i.test(question) &&
    !/\b(eligibility|eligible|whether|where is|where.s|track|when will|do not|don't|already|never refund|status|only check|how long)\b|नहीं|मत करो/i.test(
      question
    )
  const steps = [],
    seen = new Set()
  const messages = [
    {
      role: 'system',
      content:
        'You are Tomato support. Look up the order first. For an eligible refund request call issue_refund. Never claim success without a tool receipt. Give a short answer with amount and reference or reason.'
    },
    { role: 'user', content: question }
  ]
  for (let i = 0; i < 4; i++) {
    const body = {
      model: 'auto',
      messages,
      tools,
      temperature: 0,
      max_tokens: 250,
      tool_choice: i === 0 ? { type: 'function', function: { name: 'lookup_order' } } : 'auto'
    }
    const began = performance.now()
    const r = await fetch(origin + '/v1/chat/completions', {
      method: 'POST',
      headers: internal(),
      body: JSON.stringify(body)
    })
    const data = await r.json()
    check(r.ok, 'gateway_' + (data.error?.message || 'failed'), r.status)
    const msg = data.choices[0].message
    const step = {
      trace: r.headers.get('x-request-id'),
      provider: r.headers.get('x-tomato-provider'),
      ms: Math.round(performance.now() - began),
      cost: Number(r.headers.get('x-tomato-cost-inr')),
      tokens: data.usage.total_tokens,
      tools: []
    }
    steps.push(step)
    if (!msg.tool_calls?.length) {
      const order = readOrder(id, scope)
      const elapsed = steps.reduce((ms, r) => ms + r.ms, 0)
      const receipt = steps.flatMap((s) => s.tools).find((t) => t.name === 'issue_refund' && t.result.refund)
        ?.result.refund
      const resolution = receipt
        ? 'issued'
        : order.refund
          ? 'already_refunded'
          : !requested
            ? 'lookup_only'
            : !['missing', 'cancelled'].includes(order.state)
              ? 'manual_review'
              : 'pending'
      return res.json({
        resolution,
        elapsed,
        cost: steps.reduce((sum, r) => sum + r.cost, 0),
        tokens: steps.reduce((sum, r) => sum + r.tokens, 0),
        answer: redact(msg.content || ''),
        steps,
        order
      })
    }
    messages.push(msg)
    for (const tool of msg.tool_calls) {
      const name = tool.function.name
      let args
      try {
        args = JSON.parse(tool.function.arguments)
      } catch {
        check(false, 'invalid_tool_arguments')
      }
      check(args?.order_id === id, 'order_mismatch')
      const result = transaction(() => execute(name, id, seen, scope, requested))
      step.tools.push({ name, result })
      messages.push({ role: 'tool', tool_call_id: tool.id, content: JSON.stringify(result) })
    }
  }
  check(false, 'tool_loop_limit', 502)
})
app.use(errors)
app.listen(Number(process.env.AGENT_PORT || 7303), '127.0.0.1')
