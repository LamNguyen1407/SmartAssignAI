# M1 tech facts (verified 2026-12-11)

Method. Versions, licenses, field names and signatures marked [SDK] come from installing the packages in a throwaway venv (Python 3.14.7, pip, scratchpad outside the repo) and introspecting them. [DOC] means a page fetched in this run. "(chưa kiểm chứng)" = not verified. No env.txt/.env values were read or printed.

Repo facts used (path:line): frontend/package.json:30 next 15.5.3, :32 react 19.1.0, :23 axios ^1.12.2; backend/package.json:25 @nestjs/axios ^4.0.1, :26 @nestjs/common ^10, :33 @nestjs/platform-express ^10, :34 axios ^1.12.2; backend/src/main.ts:9 only `app.enableCors` (no `compression`/helmet in main.ts, grep).

## Summary table (latest stable on 2026-12-11)

| Package | Version | License | Python/Node |
|---|---|---|---|
| google-genai | 3.9.0 | Apache-2.0 | py>=3.11 |
| groq | 1.7.0 | Apache-2.0 | |
| fastapi | 0.166.0 (built-in SSE since 0.135.0) | MIT | |
| starlette | 1.10.0 | BSD-3 | |
| sse-starlette | 3.7.1 | BSD-3 | |
| langgraph | 1.3.2 (+ langchain-core 1.9.3, checkpoint 4.3.2, prebuilt 1.1.3, sdk 0.4.16, xxhash) | MIT | |
| langfuse | 5.3.0 (NOT v3) | MIT | |
| pymongo | 4.20.2 | Apache-2.0 | |
| testcontainers | 4.15.0 | Apache-2.0 | |
| pypdf | 7.3.1 | BSD-3 | |
| python-docx | 1.2.0 | MIT | |
| reportlab | 5.1.3 | BSD | |
| fpdf2 | 2.9.0 | LGPL-3.0-only | |
| docling | 2.158.0 (Dec 10 2026) | MIT | py>=3.10 |
| markitdown | 0.1.10 (Dec 3 2026) | MIT | py 3.10-3.14 |
| PyMuPDF | 2.2 (Nov 25 2026) | AGPL-3.0 or Artifex commercial | py>=3.11 |
| ai (Vercel AI SDK) | 7.1.4 | Apache-2.0 | peer zod ^3.25.76 or ^4.1.8 |
| @ai-sdk/react | 4.0.199 | Apache-2.0 | peer react ^18 or ~19.0.1 or ~19.1.2 or ^19.2.1 |

Sources: [SDK] metadata; PyPI pages https://pypi.org/pypi/google-genai/json, https://pypi.org/project/docling/, https://pypi.org/project/markitdown/, https://pypi.org/project/PyMuPDF/; npm https://registry.npmjs.org/ai/latest, https://registry.npmjs.org/@ai-sdk/react/latest.

---

## 1. google-genai 3.9.0 (Apache-2.0, py>=3.11)

Live model ids. URLs read: https://aistudio.google.com/docs/models (ai.google.dev/gemini-api/docs/models 301-redirects here), https://aistudio.google.com/docs/deprecations.
- Text, stable: `gemini-3.8-flash`, `gemini-3.6-flash` ("previous-generation Flash"), `gemini-3.5-flash-lite` ("Recommended for new projects"), `gemini-3.1-flash-lite`, `gemini-2.5-flash-lite` (no shutdown announced, not recommended for new). Preview: `gemini-3-flash-preview`, `gemini-3.1-pro-preview`. Gemini 4 family (`gemini-4-carbon/neon/hydrogen`) exists, stability not stated on page.
- DEAD or dying: `gemini-2.0-flash*` shut down 2026-06-01; `gemini-2.5-flash` and `gemini-2.5-pro` shutdown 2026-12-01 (auto-routed to 3.5-flash-lite / 3.8-flash, i.e. silently different models); `gemini-3-pro-preview`, `gemini-3.1-flash-lite-preview` shut down. The design must not hard-code any 2.x id except as an explicit fallback. Recommend: model id from env var, default `gemini-3.5-flash-lite` (cheap tier) with `gemini-3.6-flash` or `gemini-3.8-flash` as quality option; re-check page before M1 coding.
- Embeddings: `gemini-embedding-2` (current, multimodal) and `gemini-embedding-001` (text; shutdown 2028-05-14, replacement -2). `gemini-embedding-2-preview` shuts down 2026-11-06 (already past); `text-embedding-004`, `embedding-001` already shut down.

Embeddings (https://aistudio.google.com/docs/embeddings):
```python
from google import genai
from google.genai import types
client = genai.Client()  # reads GEMINI_API_KEY / GOOGLE_API_KEY from env
r = client.models.embed_content(
    model="gemini-embedding-2",
    contents=["chunk 1", "chunk 2"],  # SEE gotcha: wrap each in types.Content for separate vectors
    config=types.EmbedContentConfig(output_dimensionality=768),
)
vec = r.embeddings[0].values  # list[float], len 768
```
- [SDK] `EmbedContentConfig` fields: task_type, title, output_dimensionality, mime_type, auto_truncate, document_ocr, audio_track_extraction, http_options.
- [DOC] default dim 3072, range 128-3072, 768/1536/3072 recommended. `task_type` is NOT usable with `gemini-embedding-2`: put the task in the text (doc example `task: search result | query: {content}`). `gemini-embedding-001` supports task_type (RETRIEVAL_DOCUMENT / RETRIEVAL_QUERY...) but you must L2-normalize non-3072 vectors yourself; `gemini-embedding-2` auto-normalizes truncated outputs.
- Gotcha [DOC]: with `gemini-embedding-2`, a list in `contents` returns ONE aggregated embedding; to get one vector per chunk wrap each input in its own `types.Content`. Input limit 8,192 tokens per request; no numeric batch size documented -> (chưa kiểm chứng) cap batch size by tokens and test. Batch API gives 50% price for bulk.
- Mongo side: store 768 dims; with `dotProduct` similarity vectors must be unit length (see item 6).

Generation, streaming, system instruction, thinking [SDK 3.9.0 introspection]:
```python
from google import genai
from google.genai import types
client = genai.Client()
cfg = types.GenerateContentConfig(
    system_instruction="...",
    temperature=0.2,
    max_output_tokens=1024,
    thinking_config=types.ThinkingConfig(thinking_budget=0, include_thoughts=False),  # or thinking_level=...
)
last = None
async for chunk in await client.aio.models.generate_content_stream(
        model=MODEL, contents=prompt, config=cfg):
    if chunk.text: yield chunk.text
    last = chunk
# usage on the (last) chunk; model_version on each response
u = last.usage_metadata; mv = last.model_version
```
- Async streaming call shape `async for chunk in await client.aio.models.generate_content_stream(...)` and `GenerateContentConfig(system_instruction=...)` quoted from README https://raw.githubusercontent.com/googleapis/python-genai/main/README.md (read in this run). Close client: `async with Client().aio as aclient` / `await aclient.aclose()` (same README).
- `ThinkingConfig` fields [SDK]: `include_thoughts`, `thinking_budget`, `thinking_level`. `ThinkingLevel` enum members: THINKING_LEVEL_UNSPECIFIED, MINIMAL, LOW, MEDIUM, HIGH, XHIGH. Which of budget vs level a given model accepts: (chưa kiểm chứng); docs page https://aistudio.google.com/docs/thinking only documents the Interactions API (`thinking_level`, `thinking_summaries`). `gemini-2.5-flash-lite` has thinking off by default [DOC].
- `GenerateContentResponseUsageMetadata` fields [SDK]: prompt_token_count, candidates_token_count, total_token_count, cached_content_token_count (cached), thoughts_token_count (thinking), tool_use_prompt_token_count, plus *_tokens_details, cache_tokens_details, traffic_type, service_tier.
- `GenerateContentResponse` fields [SDK]: candidates, usage_metadata, model_version, response_id, create_time, prompt_feedback, model_status, sdk_http_response, parsed.
- Gotcha: that the streaming final chunk carries the complete usage_metadata and that model_version is set on every chunk is (chưa kiểm chứng; no API key used in this run). Plan a test with a fake stream and a one-off live smoke run.
- Gotcha: README says "Use the Interactions API for new code" and `client.models.generate_content()` is "legacy ... remains fully supported" (README above, https://aistudio.google.com/docs/text-generation). Interactions API streaming: `client.interactions.create(model=..., input=..., stream=True)`, events `event.event_type == "step.delta"`, usage in `interaction.usage.total_thought_tokens` / `total_cached_tokens`. Its coverage of system_instruction, usage and model-version fields is unverified here. Recommendation: use `generate_content_stream` (field names verified in SDK), wrap behind one adapter so the Interactions API can replace it.
- Gotcha: `google-genai` pulls `requests`, `websockets`, `google-auth`, `aiohttp` optional; 10 hard deps [SDK].

## 2. Groq SDK 1.7.0 (Apache-2.0)

URLs: https://console.groq.com/docs/models, https://console.groq.com/docs/deprecations, https://console.groq.com/docs/reasoning, https://console.groq.com/docs/text-chat.
- Live production ids [DOC]: `openai/gpt-oss-120b` (131,072 ctx, 65,536 max completion), `openai/gpt-oss-20b` (same ctx, ~1000 tok/s), `llama-3.3-70b-versatile`, `llama-3.1-8b-instant`. The two llama ids have shutdown 2026-08-16 (already past) for free/developer tier, replacements gpt-oss-120b / gpt-oss-20b (deprecations page) -> DO NOT use llama ids. `qwen/qwen3.6-27b` shuts down 2026-09-14 (also past); `groq/compound*` 2026-09-21.
```python
from groq import AsyncGroq
client = AsyncGroq()  # GROQ_API_KEY env
stream = await client.chat.completions.create(
    model="openai/gpt-oss-20b", messages=[...], stream=True,
    reasoning_effort="low", include_reasoning=False, temperature=0.2)
async for chunk in stream:
    d = chunk.choices[0].delta.content
    # chunk.model is the model field; chunk.x_groq.usage (final chunk) may hold usage
```
- [SDK] `ChatCompletionChunk` fields: id, choices, created, model, object, system_fingerprint, usage, x_groq. `XGroq` fields: id, debug, seed, usage, usage_breakdown, error. `ChatCompletion` fields include model, usage, usage_breakdown, x_groq, service_tier. `CompletionUsage` fields: prompt_tokens, completion_tokens, total_tokens, prompt_time, completion_time, queue_time, total_time, *_details.
- `create()` params exist [SDK]: stream, reasoning_effort (none/default/low/medium/high), include_reasoning, reasoning_format, max_completion_tokens, temperature, service_tier, timeout, extra_body. [DOC] `reasoning_effort` low/medium/high for gpt-oss only; `include_reasoning` and `reasoning_format` mutually exclusive; `reasoning_format` NOT supported for gpt-oss.
- Exceptions [SDK]: GroqError, APIConnectionError, APITimeoutError, APIStatusError, RateLimitError, AuthenticationError, BadRequestError, InternalServerError. SDK default `max_retries=2`.
- Gotcha: whether usage arrives in the last chunk's `usage` or `x_groq.usage` is (chưa kiểm chứng); read both defensively. Free tier rate limits (chưa kiểm chứng).

## 3. FastAPI SSE

URL: https://fastapi.tiangolo.com/tutorial/server-sent-events/ . Built-in since FastAPI 0.135.0 (current 0.166.0). sse-starlette 3.7.1 (BSD-3) is NOT needed.
```python
from collections.abc import AsyncIterable
from fastapi import FastAPI
from fastapi.sse import EventSourceResponse, ServerSentEvent

@app.post("/v1/chat/stream", response_class=EventSourceResponse)
async def chat(body: ChatIn) -> AsyncIterable[ServerSentEvent]:
    yield ServerSentEvent(data={"text": "..."}, event="token")
    yield ServerSentEvent(data={"usage": {...}}, event="done")
```
- [SDK] `ServerSentEvent(*, data, raw_data, event, id, retry, comment)`; `data` is ALWAYS JSON-encoded (a str becomes quoted); use `raw_data` for non-JSON. `event` and `id` must be single line.
- Built-ins [DOC]: keep-alive ping comment every 15 s, `Cache-Control: no-cache`, `X-Accel-Buffering: no`. Verified on the wire in this run: headers `content-type: text/event-stream; charset=utf-8`, `cache-control: no-cache`, `x-accel-buffering: no`, frames `event: token\ndata: {"t": "tok0"}`.
- Works with POST [DOC].
- Client disconnect: VERIFIED by experiment (uvicorn, FastAPI 0.166.0, POST, `curl -m 1`): when the client drops, the async generator receives `asyncio.CancelledError`, then `finally` runs. So: put cleanup (cancel upstream LLM call, close client, write partial usage) in `try/finally`, re-raise CancelledError, do not swallow. The docs page itself does not document disconnect (chưa kiểm chứng in docs; verified empirically only).
- Gotcha: errors after the first yield cannot change the HTTP status; emit an `event: error` frame and end. Pre-stream validation errors still return normal 4xx JSON.

## 4. LangGraph 1.3.2 (MIT)

URL: https://docs.langchain.com/oss/python/langgraph/streaming (read).
- [SDK] `StreamMode = Literal['values','updates','checkpoints','tasks','debug','messages','custom','tools']`; `from langgraph.config import get_stream_writer` returns `Callable[[Any], None]`.
- Docs: `writer = get_stream_writer(); writer({"status": "..."})` inside a node, consume with `graph.astream(inputs, stream_mode="custom")`; combining modes: list yields `(mode, data)` tuples in v1 default, v2 (LangGraph 1.1+) yields dicts `{type, ns, data}`. Python <3.11 needs an explicit `writer: StreamWriter` param in async nodes (we are on 3.11+ so n/a).
- Minimal graph:
```python
from langgraph.graph import StateGraph, START, END
g = StateGraph(State); g.add_node("retrieve", retrieve); g.add_node("answer", answer)
g.add_edge(START, "retrieve"); g.add_edge("retrieve", "answer"); g.add_edge("answer", END)
app = g.compile()
async for mode, data in app.astream(init, stream_mode=["custom", "updates"]): ...
```
- Footprint [SDK]: langgraph pulls langchain-core (12 hard deps), langgraph-checkpoint, -prebuilt, -sdk, pydantic, xxhash. pip site-packages total with all other packages in the venv was 222 MB, so LangGraph is a noticeable chunk.
- Value judgement (my recommendation, not a sourced fact): for a linear pipeline (rewrite -> retrieve -> rerank -> generate -> verify) LangGraph adds a dependency tree, a second streaming abstraction and state-reducer semantics, with no benefit until there are loops/branches/checkpointed human-in-the-loop. Recommend plain async functions + an async generator that yields typed events; keep node functions pure `(state) -> state-delta` so a later LangGraph port is mechanical. Only adopt if the design spec requires a graph (check the spec/ADR before deciding).

## 5. Langfuse Python SDK 5.3.0 (MIT) — note: current major is v5, not v3

URL: https://langfuse.com/docs/observability/sdk/python/overview ("SDK v5 requires Langfuse v4; self-hosted Langfuse v3 needs SDK v4"). If the project uses Langfuse Cloud, v5 is fine; if self-hosting a v3 server, pin `langfuse<5` (check the compose image tag in M0 plan).
- [SDK] 9 hard deps incl. opentelemetry-api/sdk/exporter-otlp-proto-http. `Langfuse.__init__` kwargs include public_key, secret_key, base_url (host also accepted), tracing_enabled, flush_at, flush_interval, environment, release, sample_rate, mask, span_exporter. Methods: start_as_current_observation, start_observation, update_current_span, update_current_generation, flush, shutdown, create_trace_id, get_current_trace_id, score_current_trace. Top-level exports: `Langfuse, get_client, observe, propagate_attributes`.
- Env vars [DOC]: LANGFUSE_SECRET_KEY, LANGFUSE_PUBLIC_KEY, LANGFUSE_BASE_URL. SDK reads process env, not .env files.
```python
from langfuse import get_client
lf = get_client()
with lf.start_as_current_observation(as_type="span", name="rag.retrieve") as span:
    span.update(input=q, output=n_hits)
    with lf.start_as_current_observation(as_type="generation", name="llm", model=MODEL) as gen:
        gen.update(output=text, usage_details={...})  # field name usage_details: (chưa kiểm chứng)
lf.flush()  # short-lived processes / end of test
```
- Disabled mode VERIFIED by running: `Langfuse(tracing_enabled=False)` (and also with no public key: logs "Client will be disabled") -> `start_as_current_observation(...)` still returns a `LangfuseSpan`, `span.update()` works, `get_current_trace_id()` returns `None`, `flush()`/`shutdown()` do not raise. So tests/CI need no service and no keys; code must tolerate `trace_id is None`. `LANGFUSE_TRACING_ENABLED` env var: (chưa kiểm chứng; docs page did not cover it). Singleton gotcha [DOC]: a second `Langfuse(...)` with the same public_key ignores new args.
- Gotcha: in an ASGI server call `lf.flush()` at shutdown (lifespan) so traces are not lost; per-request flush adds latency.

## 6. PyMongo async, Motor, Atlas local, search indexes

- PyMongo 4.20.2 [SDK]: `from pymongo import AsyncMongoClient` exists; `AsyncCollection.create_search_index(model, session=None, comment=None, **kwargs) -> str` and `create_search_indexes(models)`; `SearchIndexModel(definition, name=None, type=None)`.
- Motor: deprecated 2025-05-14, "bug fixes only until end of life 2026-05-14, critical fixes until 2027-05-14" (search result summary of Motor README/Jira MOTOR-1463; direct pages https://github.com/mongodb/motor, https://jira.mongodb.com/browse/MOTOR-1463 appeared in results but were not fetched, so (chưa kiểm chứng) beyond the search summary). Not installed with pymongo [SDK]. Use `AsyncMongoClient`, do not add Motor. Migration guide URL I tried (pymongo.readthedocs.io migrate-to-pymongo-async) returned 404; MongoDB reports possible perf degradation vs Motor (search summary).
- Vector index definition [DOC https://www.mongodb.com/docs/vector-search/indexes/vector-search-type.md]:
```python
from pymongo.operations import SearchIndexModel
m = SearchIndexModel(
  name="chunks_vec", type="vectorSearch",
  definition={"fields": [
    {"type": "vector", "path": "embedding", "numDimensions": 768, "similarity": "cosine"},
    {"type": "filter", "path": "assignmentId"},
  ]})
await coll.create_search_index(model=m)
```
  Allowed: similarity euclidean|cosine|dotProduct (dotProduct needs unit-length vectors at index and query time); numDimensions <= 8192; quantization none|scalar|binary; indexingMethod flat|hnsw; filter types incl. string, number, boolean, date, objectId, uuid. Builds are async and eventually consistent: poll `list_search_indexes()` until `queryable` (doc example in JS; PyMongo analog `async for ix in coll.list_search_indexes(name)` -> `ix["queryable"]`, (chưa kiểm chứng) exact Python field access).
- Query: `$vectorSearch: {index, path, queryVector, numCandidates, limit, filter}` and `$meta: "vectorSearchScore"` — the fetched page text did not include them; the content returned by the fetch tool for this was labelled background knowledge, so (chưa kiểm chứng) against official page. Lexical: separate index of type `search` (default type), `$search` with `text`; testcontainers docstring shows `create_search_index({"definition": {"mappings": {"dynamic": True}}, "name": "default"})` then `$search: {index, text: {query, path}}` [SDK source: testcontainers/community/mongodb/__init__.py:~100-135].
- Atlas local [DOC https://www.mongodb.com/docs/atlas/cli/current/atlas-cli-deploy-docker/]: image `mongodb/mongodb-atlas-local` (tags `latest`, `8.0.6`, digest pin), single-node replica set with Search + Vector Search (mongot), connection `mongodb://user:pass@localhost:27017/?directConnection=true` (directConnection REQUIRED), env MONGODB_INITDB_ROOT_USERNAME/PASSWORD, built-in healthcheck, needs >=2 GB RAM and 2 CPU, compose needs `hostname: mongodb`, initdb scripts in `/docker-entrypoint-initdb.d`.
- testcontainers 4.15.0 [SDK]: `from testcontainers.community.mongodb import MongoDBAtlasLocalContainer` (old path `testcontainers.mongodb` is deprecated and emits DeprecationWarning); `MongoDBAtlasLocalContainer(image="mongodb/mongodb-atlas-local:latest", port=27017, username, password, dbname)`; wait strategy = Docker healthcheck; `get_connection_url()` appends `?directConnection=true`; `get_connection_client()` returns a SYNC `MongoClient` (build an `AsyncMongoClient(container.get_connection_url())` yourself for async tests). Defaults user/password "test"/"test". Docker 29.6.0 is installed on this machine. Pin the image tag (not `latest`) in tests.
- Gotcha: CI without Docker -> mark integration tests with a marker and skip.

## 7. Document readers

- pypdf 7.3.1 (BSD-3, pure Python, 0 hard deps on py>=3.11) [SDK]. Verified by running: `PdfReader(f).pages[i].extract_text()` returned correct Vietnamese from PDFs made by reportlab and fpdf2 with a TTF; `reader.is_encrypted` is `True` for a user-password PDF and `reader.decrypt("")` returned `0` (fail) => detect encrypted, reject with a clear error. AES encrypted PDFs need extra `pypdf[crypto]` (cryptography>=43) [SDK metadata]; RC4 worked without it. Scanned PDFs return empty text -> detect `not text.strip()` per page.
- python-docx 1.2.0 (MIT, 2 deps). Verified by running: `Document(path).paragraphs[i].style.name` gives `"Heading 1"`, `"Heading 2"`, `"Normal"`; `document.tables[0].rows[r].cells[c].text` works; Vietnamese round-trips. Gotcha: `document.paragraphs` and `document.tables` are separate lists, so document order between paragraphs and tables needs iterating `document.element.body` (chưa kiểm chứng exact recipe). Header levels depend on style names, which are localized/custom in some Word files (e.g. "Heading 1" absent) -> fallback to outline level or font size (chưa kiểm chứng).
- docling 2.158.0 (MIT): heavyweight document converter (extras: ocr engines, vlm, asr...). Page did not list deps; known to pull ML models (torch) (chưa kiểm chứng) -> too heavy for a near-zero-budget project; consider later only for scanned PDFs.
- markitdown 0.1.10 (MIT, tiny wheel 102.7 kB; extras `pdf`, `docx`): PDF backend unverified (chưa kiểm chứng). It produces flat Markdown and loses page numbers, which M1 citations need -> not recommended as primary reader; pypdf + python-docx is enough.
- PyMuPDF 2.2 (https://pypi.org/project/PyMuPDF/): "GNU AFFERO GPL 3.0 or Artifex Commercial License". AGPL applies to the combined work if distributed or offered as a network service; for a public repo + a hosted service the whole service would need to be AGPL-compatible/source-available. Avoid PyMuPDF (and pymupdf4llm, which depends on it, (chưa kiểm chứng)). Not legal advice.
- Recommendation: pypdf + python-docx (both permissive).

## 8. Markdown -> PDF/DOCX for test fixtures (Vietnamese, no system deps)

Verified by running on this machine with Arial TTF at /System/Library/Fonts/Supplemental/Arial.ttf (a macOS system font; do NOT vendor it, license). The string "Điều khoản: Hệ thống quản lý sinh viên — Ứng dụng đánh giá bài tập lớn." survived round trip through pypdf for both:
- reportlab 5.1.3 (BSD): `pdfmetrics.registerFont(TTFont("F", path)); c.setFont("F", 12); c.drawString(...)`. Bundled default fonts (Vera) do not cover Vietnamese; need a TTF.
- fpdf2 2.9.0: `pdf.add_font("F", "", path); pdf.set_font("F", size=12); pdf.cell(text=...)`, `bytes(pdf.output())`. License is LGPL-3.0-only (fine as a dev/test-only dependency but is the weaker choice for a permissive repo). fpdf2 does not bundle fonts.
- python-docx 1.2.0 writer: `d.add_heading(text, 1)`, `d.add_paragraph`, `d.add_table(rows, cols)`; Vietnamese OK, no font file needed.
- Recommendation: reportlab + python-docx; commit a small OFL-licensed TTF with Vietnamese coverage (e.g. Noto Sans or Be Vietnam Pro, OFL; license text (chưa kiểm chứng, confirm on font source) into `ai/tests/fixtures/fonts/`) and generate PDF/DOCX fixtures from synthetic Markdown at test time (CLAUDE.md forbids real student content). Encrypted fixture: reportlab `canvas.setEncrypt("pw")` (verified, pypdf `is_encrypted` True).

## 9. NestJS 10 proxying upstream SSE

URLs: https://docs.nestjs.com/techniques/server-sent-events, https://docs.nestjs.com/techniques/compression, https://github.com/expressjs/compression/blob/master/README.md, https://axios.rest/pages/advanced/request-config (axios-http.com/docs/req_config redirects here).
- `@Sse()` returns `Observable<MessageEvent>` (`data`, `type` -> SSE `event`, `id`, `retry`, `comment`); docs show `new EventSource('/sse')` (GET). The docs page does not say POST is supported, and browser EventSource is GET-only; the doc's own note says to stream async generators/ReadableStream from "a regular route" (doc text for NestJS newer than 10; status/header passthrough text refers to v12.1.3, so not applicable to ^10 (backend/package.json:26)).
- Recommended pattern for our POST + cookie-auth route (my recommendation, partly unverified): a normal `@Post()` handler using `@Res()` (express `Response`), call upstream with `axios` `responseType: 'stream'` and `signal: abortController.signal` (both options [DOC axios]; axios already a dependency, backend/package.json:34, @nestjs/axios :25), set headers manually `Content-Type: text/event-stream`, `Cache-Control: no-cache, no-transform`, `Connection: keep-alive`, `X-Accel-Buffering: no`, call `res.flushHeaders()`, `upstream.data.pipe(res)`; on `req.on('close')` (or `res.on('close')`) call `abortController.abort()`; handle upstream `error` with an SSE `event: error` frame. Express `res.on('close')`/`flushHeaders` details: (chưa kiểm chứng; standard Node http API, not fetched). Use `decompress` default true; ask upstream with `Accept-Encoding: identity` to avoid decode buffering (chưa kiểm chứng).
- Alternative: Node 18+ global `fetch` with `signal` and `Readable.fromWeb(res.body).pipe(res)` — avoids axios stream quirks (chưa kiểm chứng; Node version on the deploy host not checked).
- Compression: NestJS docs say apply `app.use(compression())`; backend/src/main.ts:9 does NOT currently use it (grep), so no buffering from our app. If someone adds it: expressjs/compression README warns SSE needs `res.flush()` after each write or events are delayed, and whether `text/event-stream` passes the default filter is not stated -> use a `filter` that skips `text/event-stream`. Also add `no-transform` so proxies don't compress.
- Gotcha: JWT cookie guard must run before streaming; do not send secrets in query.

## 10. Next.js 15 / React 19 client

- Plain approach (recommended): `fetch(url, {method:'POST', credentials:'include', headers:{'Content-Type':'application/json', Accept:'text/event-stream'}, body, signal})`, then `res.body.getReader()` + `TextDecoder("utf-8")` with `decode(value,{stream:true})`, split on blank line (`\n\n`), parse `event:` and `data:` lines, `AbortController.abort()` on stop/unmount. MDN https://developer.mozilla.org/en-US/docs/Web/API/Response/body confirms `body` is a ReadableStream and `getReader()`; the `{stream:true}` TextDecoder advice was on that page only as background (not on the MDN page) (chưa kiểm chứng in docs, standard API). EventSource is unusable (GET only, no custom body).
- Vercel AI SDK: `ai` 7.1.4 and `@ai-sdk/react` 4.0.199 (peer react ~19.1.2 ok with frontend/package.json:32 react 19.1.0 only if >=19.1.2... exact "19.1.0" does NOT satisfy `~19.1.2` => peer warning/ERESOLVE; (verify with npm). Per https://ai-sdk.dev/docs/ai-sdk-ui/transport: `useChat` uses `DefaultChatTransport` with `api`, `headers`, `credentials: 'include'`, `body`, `prepareSendMessagesRequest({id, messages, trigger, messageId})`; the server must emit the "UI message stream protocol"; custom transports implement `ChatTransport` (`sendMessages`, `reconnectToStream`).
- Recommendation: do NOT use useChat. Our design has a custom event protocol (citations, retrieval status, usage, errors) from the FastAPI -> NestJS path; useChat needs the server (or an adapter) to emit UI-message-stream chunks, adds two packages + zod peer, and the exact peer-version conflict above. A ~60-line `fetchEventStream` helper + a Zustand/TanStack Query mutation fits the repo (frontend uses Zustand and TanStack Query v5 per CLAUDE.md) and keeps the event names the same end to end.
- Gotcha: Next.js rewrites/route handlers may buffer; call the NestJS backend origin directly with CORS credentials (backend main.ts:9 has `enableCors`; check it allows `credentials: true` and the POST headers) rather than proxying via a Next route handler.

## 11. Caddy reverse proxy and SSE

URL: https://caddyserver.com/docs/caddyfile/directives/reverse_proxy (read).
- `flush_interval` default: "no periodic flushing is done"; negative value (-1) = "low-latency mode, disables response buffering completely" (and the upstream request is not cancelled if the client disconnects early).
- Responses with `Content-Type: text/event-stream` are flushed immediately, `flush_interval` is ignored for them (also for `Incremental: ?1`, unknown Content-Length). So SSE works by default as long as the upstream sets that content type.
- `request_buffers`/`response_buffers`: no explicit default given; response_buffers "should be avoided".
- Gotchas: the page does not discuss the `encode` directive with SSE; if `encode gzip` is enabled globally, exclude `text/event-stream` (chưa kiểm chứng) or leave `encode` off for the API route. Set `flush_interval -1` anyway on the API `reverse_proxy` as belt and braces. Caddy not cancelling upstream on client disconnect means NestJS must detect the disconnect between itself and Caddy; Caddy closing the client side normally closes the Caddy->Nest connection, but behaviour is (chưa kiểm chứng) — test it.
- Idle timeouts: FastAPI emits a ping comment every 15 s [DOC], good against proxy idle timeouts; ensure NestJS passes comment frames through.

## Open items for the M1 planner
1. Confirm Langfuse server version in M0 compose vs SDK v5 requirement.
2. Smoke-test live (one call each, with real keys outside this research): Gemini stream usage_metadata/model_version on last chunk; Groq usage location; `gemini-embedding-2` 768-dim vector norm and per-chunk batch behaviour.
3. Decide `generate_content_stream` vs Interactions API (README says Interactions for new code).
4. Pin versions in `ai/pyproject.toml`: google-genai 3.9.0, groq 1.7.0, fastapi 0.166.0, pymongo 4.20.2, pypdf 7.3.1, python-docx 1.2.0, langfuse 5.3.0 (or <5), reportlab 5.1.3 (dev), testcontainers 4.15.0 (dev).
5. Provider model ids change fast (2.5/llama ids already dead): read from env, no defaults to deprecated ids.
