<p align="center">
  <a href="https://relay-production-35c8df25.up.railway.app/#lab"><img src="docs/relay.png" width="100%" alt="Tomato Relay, an LLM gateway. In this failure drill Groq returns 503 and Gemini answers with 200."></a>
</p>

<p align="center">
  <strong><a href="https://relay-production-35c8df25.up.railway.app/">Open the live dashboard</a> &nbsp; · &nbsp; <a href="https://relay-production-35c8df25.up.railway.app/#lab">Run a failover drill</a> &nbsp; · &nbsp; <a href="https://relay-production-35c8df25.up.railway.app/#verify">Run 11 checks</a> &nbsp; · &nbsp; <a href="docs/api.md">API examples</a></strong>
</p>

<p align="center">
  <a href="https://github.com/S1i2n3g4h5/tomato-relay/actions/workflows/verify.yml"><img alt="Contract and Docker checks" src="https://github.com/S1i2n3g4h5/tomato-relay/actions/workflows/verify.yml/badge.svg"></a>
  <a href="https://relay-production-35c8df25.up.railway.app/health"><img alt="Railway health endpoint" src="https://img.shields.io/badge/Railway-health-19191f?logo=railway&logoColor=white"></a>
  <a href="https://nodejs.org/"><img alt="Node.js 24.15 or higher" src="https://img.shields.io/badge/Node.js-24.15%2B-287451?logo=nodedotjs&logoColor=white"></a>
</p>

[![M8ven Score](https://m8ven.ai/badge/mcp/s1i2n3g4h5-tomato-relay-mxkfp8?v=859f28d6d17ff6de6d99b9561b46e4bb)](https://m8ven.ai/mcp/s1i2n3g4h5-tomato-relay-mxkfp8?s=readme)

Tomato Relay gives product teams one OpenAI-compatible endpoint for **Groq and Gemini**. Each team gets its own keys, routing policy, cache and spending limits. Follow a request ID through retries, streamed tokens and the final charge in rupees.

## Can you spot the outage?

Open the [Routing lab](https://relay-production-35c8df25.up.railway.app/#lab). Leave the support prompt in place, choose **Fail Groq** under *Failure injection*, then click **Compare streams**. On your first run, the lab creates a capped evaluation key automatically. Both lanes bypass the cache.

[![Routing lab result. The left lane recovers from two injected Groq failures through Gemini. The right lane calls Gemini directly.](docs/routing.png)](docs/live-recovery.png)

**In this run, both replies finished on Gemini.** Click **Inspect trace** under the recovered reply. You’ll see two failures, a successful third attempt and a single request ID.

[![Two Railway traces. Groq returned two injected 503s before Gemini succeeded. The second trace reverses the failure and Groq succeeds. Each trace shows the provider attempts and cumulative timing.](docs/failover.png)](https://relay-production-35c8df25.up.railway.app/#traces)

*Two requests from the public Railway deployment. The 503s were injected. The successful completions came from the live providers. The [routing screenshot](docs/live-recovery.png) above is a separate local live run.*

**Why stop retrying once text appears?** If the first provider has already streamed half a sentence or a tool argument, replaying the request can duplicate output. Relay switches providers only before the first streamed event. If a stream breaks later, it reports the interruption and records the attempt. [See the regression tests](tests/upstream.test.js).

> [!TIP]
> [Verification](https://relay-production-35c8df25.up.railway.app/#verify) exercises authentication, blocked topics, budget and rate limits, cache isolation, PII handling, outages in both directions, tool use and trace delivery. The public demo uses live quota. Stick to sample data. After an idle period, the first request may take a few seconds to wake the service.

## Try it without a provider key

With [Node.js 24.15+](https://nodejs.org/) and npm installed, start a local simulation. It uses deterministic model responses while exercising the real HTTP handler, policies, accounting and trace writer.

~~~sh
git clone https://github.com/S1i2n3g4h5/tomato-relay.git
cd tomato-relay
npm ci --ignore-scripts
npm run demo
~~~

Open [localhost:8080](http://127.0.0.1:8080). The demo signs you in as an administrator. The demo can run without downloading model weights. It uses a sparse encoder when MiniLM is absent. Run `npm run setup` to download and verify the model files and create a local `.env`.

### Make Gemini fail from your terminal

Run this in a second terminal with Bash and curl. Use the built-in simulation key below. The hosted service requires its own evaluation key.

~~~bash
curl -iN http://127.0.0.1:8080/v1/chat/completions \
  -H 'Authorization: Bearer local-demo-support' \
  -H 'Content-Type: application/json' \
  -H 'X-Tomato-Chaos: fail-provider=gemini' \
  -d '{"model":"gemini","stream":true,"messages":[{"role":"user","content":"Hello!"}]}'
~~~

Look for **`X-Tomato-Provider: groq`**, **`X-Tomato-Fallback: true`** and a final `data: [DONE]`. Find the `X-Request-Id` in [Traces](http://127.0.0.1:8080/#traces) to see the retry history.

<details>
<summary><strong>Use live models locally or run the Docker image</strong></summary>

1. Run `npm run setup`. Add `GROQ_API_KEY` and `GEMINI_API_KEY` to the ignored `.env`. Keep the generated admin and service tokens private.
2. Run `npm run check`, then `npm run live`. Open [localhost:8081](http://127.0.0.1:8081). Use the workspace menu and your own `ADMIN_TOKEN` for admin actions.
3. For Docker, run `docker compose up -d --build`. Open [localhost:8082](http://127.0.0.1:8082). Compose keeps a separate durable ledger.
4. Run the [live probes](docs/live.md#reproduce) against the instance you started. They consume model quota.

On Windows, use `npm.cmd` if PowerShell blocks `npm.ps1`. [First run](docs/first-run.md) · [Deployment guide](DEPLOY.md) · [Environment settings](.env.example)

</details>

## What happens when 500 requests arrive at once?

At 96 active requests, the gateway can reject the next caller immediately or make them wait. Both runs used **40 teams, two gateway workers, the same 96-slot ceiling and a 350 ms simulated upstream**.

| 500 simultaneous streams | Completed | Rejected | Completion p95 |
| :--- | ---: | ---: | ---: |
| Reject at capacity | 165 | 335 | 1.22 s |
| Queue by team | **500** | **0** | **2.48 s** |

Queueing let 335 more requests finish. The trade-off was a longer wait. In the queued run, 404 calls waited, queue p95 was 1.54 s, and the ledger ended with **zero outstanding holds**. Both runs also completed 500 paced requests alongside 100 dashboard reads. [Raw measurements](public/measurements.js) · [Reproduce both runs](docs/benchmarks.md)

[![Animated local drill. Of 144 streams, 96 started immediately, 48 queued and all 144 finished across two workers.](docs/drill.gif)](https://relay-production-35c8df25.up.railway.app/#scale)

*The animation shows a separate 144-stream simulation. Green tiles started immediately. Amber tiles waited. Run it in the local demo under [Capacity → Run 144 streams](http://127.0.0.1:8080/#scale). The public [Capacity page](https://relay-production-35c8df25.up.railway.app/#scale) shows the recorded comparison.*

### Where the work happens

| While the client waits | After the response |
| :--- | :--- |
| Authenticate the key, admit a team, apply policy and look up an eligible answer. | The trace worker commits a batch and returns its slots to the gateways. |
| On a miss, reserve funds and tokens atomically. Release the database write lock before calling a model. | The dashboard computes spend, provider attempts and latency percentiles from committed traces. |
| Forward deltas as they arrive. Reconcile provider usage and release the hold. | A separate runner picks up evaluations and eligible shadow comparisons. |

The [supervisor](start.js) balances new connections across gateway processes. The [scheduler](admission.js) enforces per-key limits across workers and rotates between waiting teams. **SQLite WAL** owns the ledger on one host. **Redis** is optional for exact cache hits. MiniLM handles eligible paraphrases after exact misses.

A [second host](ARCHITECTURE.md#gateway-pool) would need shared budget transactions and admission state. Each gateway currently tracks its own provider latency and circuit breakers.

## “Where is my refund?” is a status check

Both providers classified **“Where is my refund?”** as a request for a new refund. The customer was asking about an existing payment. Version 3 of the prompt made that distinction explicit. Here’s what happened when both models reran the same six support messages.

| Pinned model | v2 correct | v3 correct | Estimated cost for six calls, v2 → v3 |
| :--- | ---: | ---: | ---: |
| Groq | 5/6 | **6/6** | ₹0.02387 → ₹0.03378 |
| Gemini | 5/6 | **6/6** | ₹0.00553 → ₹0.00862 |

V3 cost more on both providers. The evaluator pins each candidate so a fallback can’t earn credit for the model under test. These are six regression cases per version and provider. [Read the experiment](docs/live.md) · [See the scorecards](docs/live-scores.png)

The [refund agent](https://relay-production-35c8df25.up.railway.app/#agent) also checks the order before issuing a mock payment. Ask it to refund **T101** twice in the same tab, then try **T102**. Look for the same receipt on the repeat and a manual review for the delivered order.

<details>
<summary><strong>See the tool calls and the mock refund receipt</strong></summary>

![Refund agent displaying the order lookup, issue_refund tool call and ₹349 receipt for T101.](docs/live-agent.png)

The model proposes a tool call. The [order service](agent.js) checks the lookup, eligibility and receipt ledger. The sandbox uses fictional orders and tab-scoped receipts.

</details>

## Code and evidence

| Question | Try it | Inspect it |
| :--- | :--- | :--- |
| Can two keys spend the same last rupee? | [Teams & keys](https://relay-production-35c8df25.up.railway.app/#teams) | [Concurrent holds](tests/policies.test.js) |
| Can a cache hit cross teams or reverse a negation? | [Playground](https://relay-production-35c8df25.up.railway.app/#playground) | [Cache rules](privacy.js) · [Isolation tests](tests/contract.test.js) |
| What reaches an upstream after PII filtering? | [Guardrails](https://relay-production-35c8df25.up.railway.app/#guardrails) | [Input processing](privacy.js) · [Schema validation](gateway.js) |
| Can I compare prompt versions without a release? | [Evaluations](https://relay-production-35c8df25.up.railway.app/#evals) | [Prompt registry](control.js) · [Evaluation worker](runner.js) |
| What did a fallback cost in rupees? | [Spend](https://relay-production-35c8df25.up.railway.app/#spend) | [Usage and pricing](providers.js) · [Trace batches](traces.js) |
| How do I run a shadow or A/B experiment? | [Experiments](https://relay-production-35c8df25.up.railway.app/#experiments) | [Routing and comparison](runner.js) |

Visitors can view the dashboard and run capped evaluation requests. Changes to policies, keys and prompt versions require the workspace admin token. [The local simulation](#try-it-without-a-provider-key) gives you the admin controls.

<details>
<summary><strong>Test commands, measurements and limitations</strong></summary>

~~~sh
npm test
npm run load
npm run burst:shed
npm run burst
npm run smoke -- http://127.0.0.1:8080 --simulation
~~~

The 50-stream simulation measured **23.2 ms p95** inside the handler after subtracting the provider interval. Client overhead was **51.79 ms p95**, 1.79 ms over the target. The [test report](docs/benchmarks.md) describes both clocks, upstream fixtures, trace reconciliation and how to rerun them.

Public evaluation keys share a deployment spending cap. Model availability and quotas can change. The gateway estimates INR from configured rates. A process crash can lose uncommitted trace metadata. [Deployment limits](DEPLOY.md) · [Verification record](docs/verification.md)

</details>

---

**Project guide** · [API & judging contract](docs/api.md) · [Architecture](ARCHITECTURE.md) · [Walkthrough](WALKTHROUGH.md) · [Research](RESEARCH.md) · [AI usage](AI_USAGE.md) · [Third-party assets](THIRD_PARTY.md)
