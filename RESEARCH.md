# Engineering notes and calibration

This page ties the gateway decisions to primary documentation, measurements, and the counterexamples to show in the interview. The operating question for each choice was whether a grader can observe it through a public call or a trace.

## Compatibility under failure

[Gemini streaming documentation](https://ai.google.dev/gemini-api/docs/openai) shows that the final usage-only event may contain no choices. The parser tests cover deltas, usage and fragmented byte boundaries. The client should skip empty choice arrays when displaying text. The gateway passes through streamed tool arguments instead of assuming each chunk holds valid JSON.

[Groq tool support](https://console.groq.com/docs/tool-use/overview) and the [Gemini model card](https://ai.google.dev/gemini-api/docs/models/gemini-3.1-flash-lite) informed the choices. Both upstreams accepted a tool name, decoded a T103 argument and reported usage in a real streamed request. The upstream adapters normalize Groq’s final x_groq usage extension, request usage on Gemini and keep the wire protocol required by the competition. Function schemas are checked again at the gateway. Short requests use model-specific reasoning settings to preserve visible output under small generation caps.

Compare [Azure’s circuit breaker guidance](https://learn.microsoft.com/azure/architecture/patterns/circuit-breaker) with providers.js. One half-open request bounds the recovery surge. The failure threshold and cooldown are local engineering choices. Three failed attempts can occur in two customer calls. Forcing a failure also skips a populated answer so a judge can see actual routing.

Tests in tests/upstream.test.js feed HTTP 429/503, timeouts, fragmented bytes and early disconnects into the network adapter. The HTTP tests control the upstream boundary. The public deployment probe remains essential.

## A cache experiment that changed the default

Run `node scripts/similarity.js` from the repo root after `npm run setup` to reproduce the three measurements.

On the local quantized encoder, the query “What is the refund policy?” was compared with normalized mean-pooled vectors from three candidate inputs. Dot products are cosine similarities because vectors have unit length.

| Candidate | Cosine | Expected | Decision at 0.90 |
| --- | ---: | --- | --- |
| Explain the refund policy. | 0.9120 | Same intent | Pass lexical and dense gates |
| What is not the refund policy? | 0.9548 | Opposite intent | Negation bypasses lookup |
| What is the return policy? | 0.8043 | Distinct subject | Content terms differ |

The original 0.93 cutoff rejected the valid paraphrase in the Docker test. The second example shows that raising a threshold can still admit a harder false positive. The final decision uses a 0.90 default with topic checks, term order, numeric and negation filters, and strict scope isolation. A single canonical pair gives weak evidence about general accuracy. Expand the challenge set with labeled entity swaps, dates, account-specific questions and Hindi paraphrases before widening eligibility. A team can use a stricter setting or set TTL to zero.

[MiniLM model card](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2) describes the encoder and vector dimension. The [Xenova ONNX export](https://huggingface.co/Xenova/all-MiniLM-L6-v2) lets this build use local inference. The setup script checks every downloaded file against a fixed digest. [Redis guidance on cache precision and recall](https://redis.io/blog/10-techniques-for-semantic-cache-optimization/) motivated the combination of similarity, scope and conservative eligibility.

## Pricing and spend

Rates are configured in USD per million input/output tokens. Groq uses 0.80/4.00 and Gemini uses 0.25/1.50. At ₹86 per USD these produce estimates from upstream token counts. Check the [Groq model card and prices](https://console.groq.com/docs/models), [Groq function support](https://console.groq.com/docs/tool-use/overview) and [Gemini prices](https://ai.google.dev/gemini-api/docs/pricing) when deploying. Model IDs, upstream entitlements and rates can change. The solver's default models were selected after sending pinned requests to each provider.

For 1,000 input and 200 output tokens, estimated cost is ₹0.13760 on Groq or ₹0.04730 on Gemini. Vendor usage includes hidden completion work when counted in total tokens. The estimate does not include discounts, taxes or credits.

## Persistence and control

[SQLite WAL documentation](https://www.sqlite.org/wal.html) describes concurrent readers and one writer. This is why reserve and settle are short transactions and no transaction spans a model call. A separate writer batches traces. At sustained load, lock wait and oldest hold age matter more than raw row count. The [Render disk guide](https://render.com/docs/disks) and [Blueprint specification](https://render.com/docs/blueprint-spec) inform the one-instance persistent disk and health check setup. A persistent disk is a paid hosting choice.

The MCP handler implements a JSON-only subset of [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports). It supports initialize, notification acknowledgment, ping, tools/list and tools/call. POST uses an admin bearer and checks browser origins. The two tools operate on aggregate spend or failure metadata. GET returns 405. Use a client that accepts stateless JSON responses and explicit bearer headers.

## Operating one host under load

The [SQLite WAL concurrency model](https://www.sqlite.org/wal.html#concurrency) allows readers alongside one writer. [Render disk constraints](https://render.com/docs/disks#disk-limitations) tie the ledger to one instance. Count concurrency in one gateway until the ledger, rate windows and job claims can all coordinate across replicas. The burst experiment exercises overload handling on that topology. It cannot predict a provider account's quota.

[HTTP 429](https://www.rfc-editor.org/rfc/rfc6585.html#section-4) identifies client-specific throttling. [HTTP 503](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.6.4) signals temporary host overload. A team can reduce parallelism across its keys. A busy host needs callers to wait and spread retries. The test verifies the retry hint, recovery and charge records separately.

[Node server.close](https://nodejs.org/api/http.html#serverclosecallback) stops acceptance. [Child-process IPC](https://nodejs.org/api/child_process.html#subprocesssendmessage-sendhandle-options-callback) reports transport progress. The application therefore sends its own confirmation after the trace transaction commits. Compare [Render shutdown behavior](https://render.com/docs/deploys#graceful-shutdown) with the configured stop window.

## Results to gather after publishing

Run the public smoke workflow once with the deployed origin. For a refundable order, verify the new receipt and the model request IDs. Run the 24-case matrix and capture actual errors, exact-match totals and INR for each cell. Run a small shadow sample, record the primary and candidate latency difference, and turn mirroring off. Store live measurements separately from the supplied simulation benchmark. A successful /health only means the gateway initialized.
