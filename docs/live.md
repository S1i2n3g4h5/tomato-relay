# Groq and Gemini · live verification

These observations came from the native live server on port 8081 and its Docker counterpart on port 8082. Both health endpoints reported live mode, local MiniLM embeddings, and the provider names **groq** and **gemini**. The local challenges incur provider usage. Public uptime and the external judging origin are separate deployment checks.

[Full routing comparison](live-routing.png) · [Failure drill](live-recovery.png) · [Live contract checks](live-checks.png) · [Evaluation evidence](live-scores.png) · [Refund receipt](live-agent.png)

## Railway verification

The [public gateway](https://relay-production-35c8df25.up.railway.app) answered in live mode with MiniLM. Both adapters passed pinned text, streaming fallback in each direction and structured tool selection. A subsequent restart retained all 19 recorded requests. After moving the workspace to Railway Free and redeploying, both adapters again passed the streamed tool argument, final usage and schema probes.

[View both request traces](failover.png). These were evaluation requests with deliberately injected failures. The attempt clocks on the two requests are independent. The successful alternate responses came from the real providers. The earlier local timing and pricing results below describe a separate run.

## Compared models

| Adapter | Model accepted by the live adapter | Cost estimate per million input and output tokens |
| --- | --- | --- |
| Groq | Qwen/Qwen3.8-27B | $0.80 and $4.00 |
| Gemini | gemini-3.1-flash-lite | $0.25 and $1.50 |

The INR conversion was 86 per dollar. Quota, availability and speed are account and region dependent. Provider calls use the official vendor host. The compatibility interface allows either endpoint to serve the existing judge contract.

## What ran

| Exercise | Observed result |
| --- | --- |
| Native and Docker smoke checks | Both passed independent pinned completions, JSON tool calls, streaming failover both ways, cache isolation, rate and budget rejection, async trace delivery and refund lookup. |
| Live browser suite | All eleven checks passed. The 401, 403 and two 429 responses are deliberate rejection cases. |
| Wire-level probe | Groq and Gemini each streamed a forced lookup, emitted final usage and returned schema-valid JSON. |
| Fault injection | The Groq primary received two synthetic 503 outcomes. Gemini recovered that request in a real SSE stream. The simultaneous direct request also ran on Gemini. The lab recorded 60 ms additional elapsed time on this particular pair. |
| Refund agent | A live tool loop looked up T101, issued the mock refund and produced a response. A fresh isolated tab issued a receipt. Repeating it retained RF-T101. Delivered T102 remained unpaid. |
| Promotion | The evaluator used strict primary selection. An administrator moved refund-intent from v1 to v3 on the local live workspace. Both providers answered the status lookup with the expected label and the traces recorded v3. |
| Automated checks | 21 tests passed in a Linux container with external networking disabled. The production wire probe and the live browser checks used the local network-enabled deployment. |

## What the failed run caught

An earlier matrix completed at the HTTP layer even when throttling sent four Groq samples to Gemini. We retained those trace attempts. A 200 from an alternate provider cannot establish the accuracy of the pinned candidate. The evaluator now uses strict selection and reports sample coverage separately. It retries a scheduled sample once if the provider indicates a bounded cooldown. It excludes incomplete runs from recommendations.

A separate cache probe asked for a policy without a length instruction. Gemini returned finish_reason=length at the 100-token cap. The gateway correctly skipped the truncated result. The revised probe requests a single sentence, checks a normal finish and then tests reuse and isolation.

## A concrete prompt regression

The original v1 and v2 reference comparison ran on two models. Each model produced the wrong label on case six, **“Where is my refund?”**. Both returned refund. This customer wants a status update. A system that treated every mention of a refund as authorization for a new payment could make a costly mistake.

The new candidate first identifies whether a payment already exists and splits status from action. The table records the next comparison actually executed. Each row covers the same six labeled support messages.

| Version | Provider | Exact match | Served by target | Mean elapsed | Estimated cost across six calls |
| --- | --- | ---: | ---: | ---: | ---: |
| v2 | Groq | 5/6 | 6/6 | 271 ms | ₹0.02387 |
| v2 | Gemini | 5/6 | 6/6 | 4,080 ms | ₹0.00553 |
| v3 | Groq | 6/6 | 6/6 | 121 ms | ₹0.03378 |
| v3 | Gemini | 6/6 | 6/6 | 589 ms | ₹0.00862 |

All four cells had zero unresolved provider errors. V3 improved the measured label count and raised spend on both providers. The extra words in the policy are billed on every request. In this small run the faster v3 result was on Groq and the lower estimated cost was on Gemini. This dataset is a regression fixture. A broader trial would need held-out cases, multilingual labels, uncertainty estimates and repeated runs with randomized dispatch order. The output of a classifier alone cannot authorize a payment. The order server checks eligibility and receipts independently.

## Reproduce

From a running live instance with trial hooks enabled, run the following against the same origin from another terminal. The second command spends tokens on function deltas and schema output.

```sh
npm run smoke -- http://127.0.0.1:8081
node scripts/wire.js http://127.0.0.1:8081
```

Open Routing lab. Choose Support, then Compare streams. Inspect the first-text timer, endpoint duration, tokens, spend and attempt trace. Repeat with Fail Groq, then Fail Gemini. The export captures mode, time, circuit attempts and trace references. Keep the response text and the credential out of shared artifacts. Open Evaluations to review individual cases. The admin action for v2 and v3 sends 24 comparisons through the gateway. Check the current coverage before promoting. Deployment to a fresh disk seeds v1 as live and v3 as a candidate.
