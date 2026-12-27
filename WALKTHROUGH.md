# Twenty-minute technical walkthrough

Start with the public URL in a fresh browser. Keep the deployed commit open in GitHub. Use a local admin session for editing if the public console is read-only. A live walkthrough should say which environment is on screen and identify the mock orders.

## 0–3 minutes · Prove the contract

Open Verification and run the checks. Read out the mode, the isolated evaluation teams and a trace ID. Open Traces. A normal provider request has a team, provider, tokens, time and a calculated INR charge. Find a rejected request with no attempts. Explain why a policy decision saves a paid call.

If asked to show real provider independence, use the public smoke script output plus one pinned trace from each provider. The pinned model must match the requested adapter. In simulation both replies come from deterministic fixtures.

## 3–6 minutes · Break the primary

In Playground create a team key, pin Groq, enable streaming and simulate a Groq failure. Send a short user message. Inspect the response provider and fallback badge. In Traces, open the matching request. Explain how injected attempts and a successful alternate share a request ID. Repeat for Gemini after clearing the previous failure.

Open providers.js. Walk through routing, expiry, single probe, transient backoff and the first emitted delta. An outage affects future requests through the breaker. A partial function call could already have triggered an external action. A replay after the first emitted chunk could duplicate that action. The adapter tests cover that interruption.

## 6–9 minutes · Account for contention

Open gateway.js at the reserve and settle functions. Explain the race between two keys trying to use the same final rupees. The hold is created inside an immediate transaction. The upstream call holds no database write lock. Usage replaces the hold upon completion. A failed repair still consumes its reported usage. The concurrency test demonstrates exactly one admission from two keys.

Explain the difference between token usage from the provider, rupee estimates from the price table, and the temporary capacity hold. Locate the two usage sources in providers.js. Explain why a missing stream terminator is billed conservatively when a delta has already reached the client.

## 9–12 minutes · Challenge the cache

Turn streaming off. Use one team and model. Ask “What is the refund policy?” followed by “Explain the refund policy.” Compare cache headers and provider usage. Try a different key from another team, followed by “What is not the refund policy?” and a question about ₹500. Each should miss. A force-fail request skips cache even when the phrase is identical.

In privacy.js point to redaction, per-team topics, message count, TTL and cosine score. The measured negation example in RESEARCH.md had higher similarity than a valid paraphrase. Explain why semantic distance cannot establish answer equivalence. Mention the 100-row query limit.

## 12–15 minutes · Compare and promote

Open Evaluations and run the reference comparison. Two versions × two provider models × six labeled cases means 24 paid predictions. The runner disables reuse. A fallback response counts as a provider error for that comparison. Inspect mean latency, total cost and exact label matches. Simulation scores are scripted. Describe the trade-off from the actual run on the screen.

In a local administrator session open Prompts. Promote v3 and show the live badge moving. Pin v1 on one request with tomato_prompt.version=1. The trace identifies the actual revision. Restore the original live version after the walkthrough. Explain how the Experiment page reports A/B arm metrics and how shadowing incurs an additional inference.

## 15–17 minutes · Show the agent

Ask for a refund on T101 and expand the tool receipts. The order tool supplies the amount and state. The model proposes the action, while server code checks that the order was read, matches the user’s order ID and is eligible. Repeat T101 to show the same ledger reference. T102 requires human review. T103 represents cancellation. Each turn is an authenticated request to the same gateway.

The order database is intentionally shared by visitors. A prior visitor may have already resolved a case. Use the existing receipt as evidence of idempotency and run tests/contract.test.js against a new isolated ledger for the complete first-run scenario.

## 17–20 minutes · Draw the boundary

1. **Where does the hot path end?** Follow the gateway handler through admission, optional embedding, reservation, upstream work, settlement and the final response. In finally it queues metadata. The trace writer batches SQL writes. Shadow work enqueues a small job on a miss. Control queries, comparisons and trace aggregation happen in separate processes.
2. **How does the circuit recover?** Three consecutive failed attempts open it for 15 seconds. Later calls skip it. After cooldown, one request can probe. Success clears failures and a failed probe restarts the timer. Injected chaos has a distinct test circuit.
3. **How do you avoid wrong answers?** Scope by team, model and generation settings. Check policy before lookup. Restrict the eligible subset, preserve the order of content words, refuse dynamic or private questions and require high similarity. TTL bounds staleness and per-team disablement is immediate.
4. **What breaks first at ten times traffic?** Check provider throttles, local embedding time, write contention and queue age. The present gateway uses a single WAL writer, process-local sliding counters and in-memory circuit state. The next step is shared admission and billing state, then a durable trace queue and time-bucketed metrics. Explain the trade-off in your own words.
5. **Which benchmark do you defend?** Quote both p95 figures and the timer boundaries from the README. The provider interval includes gateway stream forwarding. Connection waiting outside the handler still affects the user.

Finish in API docs. Use the admin MCP action to show yesterday’s IST spend ranking. A fresh live instance can correctly return an empty list until it has traffic on a previous calendar day.


### The strongest two-minute addition

Run the same message in Routing lab on Groq and Gemini. Compare first visible text against the per-trace first event. Set Fail Groq, run again and inspect the two attempts and the recovery. Select Export evidence and verify that the report excludes the prompt, generated answer and trial key.

Show [the paired live comparison](docs/live.md). V2 treated “Where is my refund?” as another disbursement request. Both adapters made that exact error. V3 clarified status versus action. The fixture has only six known samples. Explain why this is a regression check and why customer eligibility remains enforced by code. Rerun T101 within one sandbox, then use New sandbox so the next reviewer can exercise a fresh order.

## Capacity demo

Open Capacity in the local admin simulation. Run the 144-stream drill. Each tile reflects a real SSE completion using the built-in provider fixture. Show the worker split and the number that waited. Show a queued trace with the admission interval. Compare the two 500-call Docker measurements. Queueing improved completion while increasing latency. The primary process distributes TCP connections, applies the shared RPM window and rotates between teams. SQLite serializes short wallet transactions and the trace worker commits batches. Redis is optional and holds only eligible exact answers. The next constraint is single-host write contention or vendor quota, depending on workload.
