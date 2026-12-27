# API reference

[Back to the tour](../README.md) · [Live dashboard](https://relay-production-35c8df25.up.railway.app) · [Verification](https://relay-production-35c8df25.up.railway.app/#verify)

Set `ENABLE_EVAL=true` on the server for the two evaluation routes and failure injection. The examples use a Bash shell with Node available. Use the live origin for judging or keep the loopback origin to simulate both providers. The evaluation key is returned once. Keep it in the shell and out of screenshots.

```bash
BASE=http://127.0.0.1:8080
# For live inference: BASE=https://relay-production-35c8df25.up.railway.app
curl -fsS "$BASE/api/eval/providers"
TEAM=$(curl -fsS "$BASE/api/eval/team" -H 'Content-Type: application/json' \
  -d '{"rpm":60,"budget_inr":5,"blocked_topics":["gambling"]}')
KEY=$(printf %s "$TEAM" | node -p "JSON.parse(require('node:fs').readFileSync(0, 'utf8')).api_key")
curl -iN "$BASE/v1/chat/completions" -H "Authorization: Bearer $KEY" \
  -H 'Content-Type: application/json' -H 'X-Tomato-Chaos: fail-provider=gemini' \
  -d '{"model":"auto","stream":true,"messages":[{"role":"user","content":"Name a fruit."}]}'
```

The default evaluation team selects Gemini first under its price policy. The example should yield `X-Tomato-Provider: groq`, `X-Tomato-Fallback: true`, SSE deltas and a terminal `[DONE]`. Each response carries `X-Request-Id`. Chaos and team provisioning depend on ENABLE_EVAL. A positive cap on public trial funding and a deployment-wide spend ceiling bound exposure. See [deployment settings](../DEPLOY.md).

| Endpoint | Behavior |
| --- | --- |
| GET /health | Startup mode, embedding backend and provider names. |
| GET /api/eval/providers | Returns `{"providers":["groq","gemini"]}`. |
| POST /api/eval/team | Empty JSON or optional rpm, budget_inr, blocked_topics. Returns api_key once. |
| GET /v1/models | Team bearer, model IDs and owners. |
| POST /v1/chat/completions | Compatible text chat, streamed deltas, tool definitions, function arguments and tool results. |
| GET /api/snapshot | Dashboard metrics, recent metadata and job results. Admin bearer unlocks policy and key metadata. |
| POST /api/admin/:action | Admin only. See the allowlist in control.js. |
| POST /api/refund | JSON message with T101, T102 or T103. Mock orders and gateway traces. |
| POST /api/reference-eval | Fixed 24-call reference matrix, deduplicated for five minutes. |
| POST /mcp | Admin bearer. Stateless JSON-RPC with tool discovery and calls. |

## What to look for on the wire

| Header | Use |
| --- | --- |
| `X-Request-Id` | Match one response to its attempt history in Traces. |
| `X-Tomato-Provider` | Identify the provider that served the answer. |
| `X-Tomato-Fallback` | Check whether an alternate provider answered. |
| `X-Tomato-Cache` | Inspect a HIT or MISS. A bypass forces a fresh call. |
| `X-Relay-Cache-Layer` | Distinguish Redis, exact SQLite reuse, semantic lookup, a miss or a bypass. |

The streaming example below uses the evaluation key from the previous Bash block. Run `export BASE KEY` in the same shell first. Save the snippet as `stream.mjs` and run `node stream.mjs`. The default local simulation also accepts the team key from the [quick start](../README.md#make-gemini-fail-from-your-terminal).

## Fetch a streaming completion

```js
const base = process.env.BASE
const teamKey = process.env.KEY
const r = await fetch(base + '/v1/chat/completions', {
  method: 'POST',
  headers: { Authorization: 'Bearer ' + teamKey, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    model: 'gemini', stream: true, stream_options: { include_usage: true },
    messages: [{role: 'user', content: 'Say hello in Hindi.'}]
  })
})
if (!r.ok) throw Error('HTTP ' + r.status)
for await (const event of r.body.pipeThrough(new TextDecoderStream())) process.stdout.write(event)
```

Use `model=auto` or an unknown model for team routing. The aliases `groq` and `gemini` and the configured model IDs pin the primary. `X-Tomato-Route` accepts cheapest, fastest and quality. Use `X-Tomato-Cache: bypass` to force dispatch. Requests accept one choice with text content. Unsupported image/audio inputs and multiple choices return a client error.

## Registry and structured output

```json
{
  "model":"auto",
  "tomato_prompt":{"name":"refund-intent","variables":{"message":"Please reverse this charge"}},
  "messages":[{"role":"user","content":"Return the label only."}],
  "temperature":0,
  "max_tokens":30
}
```

Omit version to follow the live pointer. Set `tomato_prompt.version` to an integer to pin an earlier artifact. Try the following field on a JSON request in the same chat endpoint. Schema responses are buffered until validation succeeds. Validation includes one repair call and a final 422 if the result still fails.

```json
{"response_format":{"type":"json_schema","json_schema":{
  "name":"receipt","schema":{"type":"object","properties":{"ok":{"type":"boolean"}},"required":["ok"],"additionalProperties":false}
}}}
```
