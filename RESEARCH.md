# Engineering notes and calibration

This page ties the gateway decisions to primary documentation, measurements, and the counterexamples to show in the interview. The operating question for each choice was whether a grader can observe it through a public call or a trace.

## Compatibility under failure

[OpenAI streaming documentation](https://developers.openai.com/api/docs/guides/streaming-responses) shows that the final usage-only event may contain no choices. The parser tests cover deltas, usage and fragmented byte boundaries. The client should skip empty choice arrays when displaying text. The gateway passes through streamed tool arguments instead of assuming each chunk holds valid JSON.

[Groq compatibility](https://console.groq.com/docs/openai) and [Groq local tool use](https://console.groq.com/docs/tool-use/overview) describe a chat interface with its own field and model support. Groq usage can arrive in x_groq.usage. The Groq path strips stream_options, separately tracks terminal usage, and emits an OpenAI-style usage event on request. On a schema request it asks for a JSON object and validates locally. OpenAI can take a native schema. Test both provider pins to catch an entitlement or compatibility problem hidden by a successful fallback.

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

The configured USD per million input/output tokens is 0.05/0.08 for llama-3.1-8b-instant and 0.40/1.60 for gpt-4.1-mini. The assumed exchange rate is 86 INR per USD. These are estimator inputs. Verify the rates, model identifiers and project entitlements at launch against [Groq’s model page](https://console.groq.com/docs/model/llama-3.1-8b-instant) and [OpenAI’s model page](https://developers.openai.com/api/docs/models/gpt-4.1-mini). Prices and conversion rates may change.

For 1,000 input tokens and 200 output tokens, the sample Groq charge is ₹0.005676 and the OpenAI estimate is ₹0.06192. Matching provider prompt and completion counts fixes the units. The comparison charges every successful attempt including a repair. The database stores full precision and the view rounds for display. A cache hit creates zero new model charges. The estimator omits tax, negotiated rates and vendor-side prompt-cache discounts.

## Persistence and control

[SQLite WAL documentation](https://www.sqlite.org/wal.html) describes concurrent readers and one writer. This is why reserve and settle are short transactions and no transaction spans a model call. A separate writer batches traces. At sustained load, lock wait and oldest hold age matter more than raw row count. The [Render disk guide](https://render.com/docs/disks) and [Blueprint specification](https://render.com/docs/blueprint-spec) inform the one-instance persistent disk and health check setup. A persistent disk is a paid hosting choice.

The MCP handler implements a JSON-only subset of [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports). It supports initialize, notification acknowledgment, ping, tools/list and tools/call. POST uses an admin bearer and checks browser origins. The two tools operate on aggregate spend or failure metadata. GET returns 405. Use a client that accepts stateless JSON responses and explicit bearer headers.

## Results to gather after publishing

Run the public smoke workflow once with the deployed origin. For a refundable order, verify the new receipt and the model request IDs. Run the 24-case matrix and capture actual errors, exact-match totals and INR for each cell. Run a small shadow sample, record the primary and candidate latency difference, and turn mirroring off. Store live measurements separately from the supplied simulation benchmark. A successful /health only means the gateway initialized.
