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
function execute(name, id, seen) {
  const order = one('SELECT * FROM orders WHERE id=?', id)
  check(order, 'unknown_order')
  if (name === 'lookup_order') {
    seen.add(id)
    return { ...order, eligible: ['missing', 'cancelled'].includes(order.state) && !order.refund }
  }
  check(name === 'issue_refund' && seen.has(id), 'lookup_required')
  if (order.refund) return { already_refunded: order.refund }
  if (!['missing', 'cancelled'].includes(order.state))
    return { denied: 'Delivered order requires manual review' }
  const ref = 'RF-' + id
  run('UPDATE orders SET refund=? WHERE id=?', ref, id)
  return { refund: ref, amount_inr: order.amount }
}
app.post('/api/refund', async (req, res) => {
  const question = req.body.message
  check(typeof question === 'string' && question.length <= 500)
  const id = question.toUpperCase().match(/\bT10[123]\b/)?.[0]
  check(id, 'include_order_T101_T102_or_T103')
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
      tools: []
    }
    steps.push(step)
    if (!msg.tool_calls?.length)
      return res.json({
        answer: redact(msg.content || ''),
        steps,
        order: one('SELECT * FROM orders WHERE id=?', id)
      })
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
      const result = transaction(() => execute(name, id, seen))
      step.tools.push({ name, result })
      messages.push({ role: 'tool', tool_call_id: tool.id, content: JSON.stringify(result) })
    }
  }
  check(false, 'tool_loop_limit', 502)
})
app.use(errors)
app.listen(Number(process.env.AGENT_PORT || 7303), '127.0.0.1')
