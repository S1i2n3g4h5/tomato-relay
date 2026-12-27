# Tomato Relay

[![Contract and Docker checks](https://github.com/S1i2n3g4h5/tomato-relay/actions/workflows/verify.yml/badge.svg)](https://github.com/S1i2n3g4h5/tomato-relay/actions/workflows/verify.yml) · [Latest source ZIP](https://github.com/S1i2n3g4h5/tomato-relay/archive/refs/heads/main.zip) · [Deployment checklist](DEPLOY.md)

An OpenAI-compatible chat gateway backed by Groq and Gemini for the Tomato AI Platform challenge. One dashboard shows where a request went, what it cost, whether its answer came from cache, and how the gateway recovered when a provider failed.

**Try it in the browser.** Open **Verification → Run checks**. Each row comes from an HTTP request to the running instance. The report includes trace IDs, observed status codes and elapsed time. Open **Traces** and select a fallback row for the attempt timeline.

[Start locally in Windows](docs/first-run.md) · [Live model evidence](docs/live.md) · [Three-line submission](SUBMISSION.md)

![Gateway overview from the live local workspace](docs/overview.png)

[View all 11 observed results in the simulation screenshot](docs/verification.png) · [Read the verification record](docs/verification.md)

[Architecture](ARCHITECTURE.md) · [Deployment and submission](DEPLOY.md) · [Walkthrough](WALKTHROUGH.md) · [Engineering notes and sources](RESEARCH.md) · [AI usage](AI_USAGE.md)

## Start here

Use Node 24.15+ and npm. The repo includes a lockfile. Run commands from the repository root. Windows PowerShell can use `npm.cmd` in place of `npm`.

```sh
npm ci --ignore-scripts
npm run setup
npm run demo
```

Open [localhost:8080](http://127.0.0.1:8080). The loopback simulation signs into the admin workspace automatically. Its test admin token is `local-demo-admin` and the support key is `local-demo-support`. The Simulation indicator covers deterministic model replies and illustrative request history. Every request from the playground still crosses the gateway and writes an actual local trace. Start with `DEMO_HISTORY=false` and a fresh data directory to see only your requests.

Setup generates random administrator and service tokens once and verifies four local MiniLM files. It preserves an existing .env. Offline demo works with a sparse concept encoder when the model is absent. The production Docker image includes MiniLM. No Python, Redis or external database process is required.

### Connect both providers

1. Put **GROQ_API_KEY** and **GEMINI_API_KEY** in the ignored local .env created above. Leave the generated SERVICE_TOKEN private. Use billable projects with access to the configured models.
2. Run `npm run check` and then `npm run live`. Open [localhost:8081](http://127.0.0.1:8081). Open the workspace menu at the bottom left and enter ADMIN_TOKEN from your own .env to manage policies. The public viewer can create a scoped evaluation key from Playground.
3. In a separate terminal, run `npm run smoke -- http://127.0.0.1:8081`. The probe requires live mode, checks both providers independently, exercises tool calls and forces failover in both directions. It consumes provider quota. If either pinned model falls back, the smoke test fails.
4. For the same live image used by the deployment, run `docker compose up -d --build` and open [localhost:8082](http://127.0.0.1:8082). The Compose volume has a separate ledger. For a native single-service host use `npm start` with a persistent DATA_DIR and the model path configured.

Two adapters run with Groq and Gemini. The local live smoke test pinned both independently. The production container passed the same check. See [actual measurements](docs/live.md) and [release steps](DEPLOY.md).

## Walkthrough with evidence

1. Open **Routing lab**. Send the same support request through both providers. Compare first text, total latency, usage and estimated spend. Inject a failure, rerun, inspect upstream attempts and export the receipts.
2. Open **Evaluations**. Compare refund-intent v2 and v3. Review the status check that both older prompts classified incorrectly. Only fully covered runs enter the ranking.
3. In **Refund agent**, try T101 twice and then T102. The first order has one ledger reference. The delivered order requires human review. Select a turn to inspect its trace.
4. Open **Verification** and run the contract in a signed-out browser. The suite uses provider quota in live mode.

![Two real upstreams compared with first-text timing, actual usage and estimated spend](docs/live-routing.png)

[Live browser checks](docs/live-checks.png) · [Injected Groq outage](docs/live-recovery.png) · [Measured evaluation](docs/live.md)

## Judge contract

Set ENABLE_EVAL=true. The examples use a Bash shell with Node available. Change BASE to the public origin for judging.

```bash
BASE=http://127.0.0.1:8080
curl -fsS "$BASE/api/eval/providers"
TEAM=$(curl -fsS "$BASE/api/eval/team" -H 'Content-Type: application/json' \
  -d '{"rpm":60,"budget_inr":5,"blocked_topics":["gambling"]}')
KEY=$(node -p "JSON.parse(process.argv[1]).api_key" "$TEAM")
curl -iN "$BASE/v1/chat/completions" -H "Authorization: Bearer $KEY" \
  -H 'Content-Type: application/json' -H 'X-Tomato-Chaos: fail-provider=gemini' \
  -d '{"model":"auto","stream":true,"messages":[{"role":"user","content":"Name a fruit."}]}'
```

The default evaluation team selects Gemini first under its price policy. The example should yield `X-Tomato-Provider: groq`, `X-Tomato-Fallback: true`, SSE deltas and a terminal `[DONE]`. Each response carries `X-Request-Id`. Chaos and team provisioning depend on ENABLE_EVAL. A positive cap on public trial funding and a deployment-wide spend ceiling bound exposure. See [deployment settings](DEPLOY.md).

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

### Fetch a streaming completion

```js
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

### Registry and structured output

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

## Three decisions the reviewer can reproduce

- **Model routing.** Stream the same prompt twice in Routing lab. Run one stream directly and inject a failure into the other. Export the metadata and compare provider attempts. The new traces show cumulative processing time separately from first visible text.
- **Evaluation correctness.** Set the header X-Tomato-Pin to strict on an explicit provider to disable benchmark spillover. A model that is throttled cannot receive credit for a successful response from its alternate. The runner honors short Retry-After windows and records the initial request ID.
- **Action safety.** A refund-status request can produce a classification error without releasing a second payment. The sandbox checks intent, order ID, eligibility, lookup and a unique receipt. See [the live six-case comparison and ledger](docs/live.md).

## Coverage and evidence

| Area | How to exercise it |
| --- | --- |
| M1 Gateway | Playground streaming, Verification tool call, tests/contract.test.js. Two cloud adapters require live credentials. |
| M2 Resilience | Providers → Test failover. Inspect attempt errors, retry and alternate route in Traces. |
| M3 Limits | Verification checks 401/403/429. tests/policies.test.js races two keys sharing a token budget. |
| M4 Semantic cache | Send “What is the refund policy?” and “Explain the refund policy.” with temperature zero, streaming off and identical model and team. Inspect similarity. Try a negation or a number. |
| M5 Guardrails | Guardrails shows Unicode-normalized PII. The schema test proves paid usage aggregation and bounded repair. |
| M6 Registry and evals | Evaluations → run reference comparison. Compare labels, spend and latency. Admin can add cases, save a version and promote or roll back. |
| M7 Observability | Overview, Spend, Traces and trace detail. SQLite events arrive asynchronously. Server retains metadata for 30 days. |
| M8 Agent | Refund agent → request T101 for an eligible order, T102 for a delivered order. The tool ledger records one refund per order. |
| G1 Administration | Teams & keys, routing policies, guardrails, key issuance and revocation. |
| G2 Load | Run npm run load. Results and measurement boundary below. |
| G3 Shadow | Admin enables shadow in team policy. Send an uncached, nonstreamed single user turn. Inspect Experiments for both latency and cost figures. |
| Bonus | A/B arm metrics, Devanagari digits and Hindi blocking, JSON-over-HTTP MCP tools top_spend_yesterday and recent_failures. |

The [verification record](docs/verification.md) includes the container, browser and official Python SDK checks. Use [the interview guide](WALKTHROUGH.md) to rehearse the four design questions.

## Reproducible measurements

```sh
npm test
npm run load
npm run smoke -- http://127.0.0.1:8080 --simulation
# With both keys in the host and a live server running
node scripts/wire.js http://127.0.0.1:8081
```

The suite uses isolated temporary databases. HTTP adapter tests supply synthetic upstream responses including fragmented SSE, timeouts, throttling, a broken stream and a half-open circuit. The separate live workflow exercises the external service URL.

Docker Linux, Node 24.24.0, 50 warmed connections followed by **50 simultaneous streams**, 50 completed in 278 ms. The deterministic fixture waits 100 ms then emits text deltas. One run on the development workstation produced these timings in milliseconds.

| Interval | p50 | p95 | p99 |
| --- | ---: | ---: | ---: |
| Gateway handler minus provider interval | 1.10 | 3.00 | 5.80 |
| Client elapsed minus provider interval | 41.38 | 65.36 | 67.06 |
| Client time to first event | 144.89 | 181.95 | 182.15 |
| Client to final event | 229.78 | 268.43 | 268.86 |

The gateway timer starts after Express parses JSON. The excluded interval starts at provider dispatch and includes reading, parsing and forwarding its stream. The client-side measure includes connection scheduling, queueing, parsing and transport. Only the handler measure met the 50 ms target on this run. Rerun before citing a result on another machine. No external model quota was spent on the load test.

A repeat run on the migrated Linux image completed 50/50 in 254 ms. Handler p95 after the adapter interval was 1.4 ms. Client elapsed minus the same interval was 58.13 ms at p95. Connection queueing is still visible. These two measurements use the same simulated load driver. The live comparison in Routing lab measures the two network calls separately.

## Evidence and limits

- The isolated test suite passed 21 checks. Both live adapters also passed eleven browser checks, pinned function selection, SSE failure recovery, schema validation and streamed tool arguments. A second smoke probe passed against the production Docker image. Public hosting is pending.
- Cost is a configurable INR conversion of reported usage and configured list rates. Missing usage on an interrupted stream is marked estimated. Model overrides need an accompanying price review in providers.js.
- One host and one durable disk. RPM and circuit state reset on restart. Dashboard rollups use up to the most recent 50,000 traces and show the latest 100 rows. A hard process loss can drop queued trace metadata.
- The public evaluator can mint capped keys and view team metrics and built-in examples. Use synthetic prompts and mock orders. Keep all admin credentials in the local environment or host settings.
- Read [AI_USAGE.md](AI_USAGE.md) before the interview. The brief requires the entrant to understand the submitted code.
