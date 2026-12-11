# Spike lane ai-llm: SDK LLM, tracing, LangGraph, FastAPI SSE (chạy thật, 2026-12-11)

## Phiên bản đã dùng

- Python **3.14.7** (`/opt/homebrew/bin/python3.14`). Máy không có `python3.12` hay `uv`; cài `uv` từ PyPI thì vẫn phải tải CPython từ GitHub (ngoài PyPI/npm), nên không dùng. CI ghim 3.12: mọi kết quả dưới đây là trên 3.14, chưa chạy trên 3.12.
- Đúng bản plan ghim (m1c dòng 9, 25; m1b dòng 9, 25): `google-genai==3.9.0` (kéo theo `httpx2==2.18.1`), `groq==1.7.0`, `langfuse==5.3.0` (`opentelemetry-sdk==1.46.1`), `langgraph==1.3.2` (`langchain-core==1.9.4`, `langgraph-checkpoint==4.3.2`, `langgraph-prebuilt==1.1.3`, `langgraph-sdk==0.4.16`), `fastapi==0.166.0` (`starlette==1.10.0`), `uvicorn==0.56.0`, `httpx==0.29.0` (bằng bản trong `ai/.venv`), `anyio==4.16.0`, `pydantic==2.14.4`.
- Venv và script: `<scratch>/spikes/ai-llm/` (`.venv/`, `scripts/*.py`). Chạy `python -I`.
- Không API key, không gọi nhà cung cấp thật. Hành vi SDK kiểm bằng introspection, đọc source đã cài (path tính từ `site-packages/`) và server giả Starlette/uvicorn trên 127.0.0.1 nói đúng định dạng REST/SSE của Gemini và Groq. Lane này không cần MongoDB nên không động tới Docker hay compose. Mọi server đều chạy trong tiến trình script và đã dừng.

Tổng: 27 ĐÚNG, 5 SAI, 4 KHÔNG KIỂM ĐƯỢC.

---

## A. google-genai 3.9.0

### G1. Dạng gọi stream bất đồng bộ — ĐÚNG
- Plan: m1c Task 2 `GeminiProvider`: `await client.aio.models.generate_content_stream(model=…, contents=[types.Content(role="user"|"model", …)], config=types.GenerateContentConfig(system_instruction=…, temperature, max_output_tokens, thinking_config=…))`.
- Chạy: `scripts/g2_stream_offline.py` mục A, B. Server giả ghi lại body.
- Kết quả: `inspect.iscoroutinefunction(AsyncModels.generate_content_stream) == True`; giá trị sau `await` là `async_generator`. Body gửi đi: `systemInstruction: {"parts":[{"text":"SYS"}],"role":"user"}`, `generationConfig: {"temperature":0.0,"maxOutputTokens":2048,"thinkingConfig":{"include_thoughts":false,"thinking_level":"LOW"}}`, vai trò của `contents` là `user, model, user`. Đường dẫn gọi là `…/models/<model>:streamGenerateContent?alt=sse`.

### G2a. Tên field và lớp cấu hình thinking — ĐÚNG
- Plan: m1c C2 và Task 2 Step 1 (`ThinkingConfig(thinking_level=LOW, include_thoughts=False)`, enum của `types.ThinkingLevel`); tech.md §1.
- Chạy: `g1_types.py`, `g5_misc.py`.
- Kết quả: `ThinkingConfig` có `include_thoughts`, `thinking_budget`, `thinking_level`, và được gắn vào `GenerateContentConfig.thinking_config`. `ThinkingLevel` gồm `THINKING_LEVEL_UNSPECIFIED, MINIMAL, LOW, MEDIUM, HIGH, XHIGH`. `ThinkingConfig(thinking_level="low").thinking_level` cho ra `ThinkingLevel.LOW`, nên chuỗi viết thường cũng được nhận. Phía client đặt cùng lúc `thinking_level` và `thinking_budget` không lỗi. Với `thinking_budget=0`, body là `{"thinkingConfig":{"thinking_budget":0}}`.

### G2b. Model nào nhận `thinking_level`, model nào nhận `thinking_budget` — KHÔNG KIỂM ĐƯỢC
- Plan: m1c C2 ghi "(chưa kiểm chứng) — probe kiểm".
- Lý do: server mới quyết, không có key. Docstring SDK chỉ ghi "allowed ranges are model dependent" (`google/genai/types.py`, field `thinking_budget`). Để `python -m app.llm_probe` kiểm như plan đã định.

### G3. Phần `thought` và `chunk.text` — ĐÚNG
- Plan: m1c Task 2 "bỏ part có `thought` đúng".
- Chạy: `g2` mục A với chunk đầu `{"text":"Thinking about it","thought":true}`.
- Kết quả: `part.thought is True`; `chunk.text` của chunk chỉ có thought là `None`, nghĩa là `.text` của SDK đã bỏ phần thought. Lọc theo `part.thought` như plan cũng cho kết quả đúng.

### G4a. Lấy usage và `model_version` từ "chunk cuối" — SAI (chi tiết)
- Plan: m1c Task 2: "`Completion` từ `usage_metadata` (…) và `model_version` của chunk cuối, thiếu thì 0 và model đã yêu cầu"; tech.md §1 gotcha.
- Chạy: `g2` mục A và C (chunk cuối không có `usageMetadata`). Đọc `google/genai/_extra_utils.py:940-945` và `:970-974`.
- Kết quả: tên field đúng (`prompt_token_count`, `candidates_token_count`, `cached_content_token_count`, `thoughts_token_count`, và `model_version` trên từng chunk). SDK chuyển nguyên `usageMetadata` và `modelVersion` của từng chunk, không mang giá trị từ chunk trước sang. Chunk thiếu `usageMetadata` thì có `usage_metadata is None`. Chú thích của SDK nói `usage_metadata` của mỗi chunk là tổng chạy của lượt gọi và "a chunk without usage_metadata leaves it unchanged", tức là có chunk không mang usage. Với automatic continuation, SDK cộng usage qua các lượt gọi.
- Cách đúng: giữ `usage_metadata` khác `None` **gần nhất** và `model_version` khác rỗng gần nhất. Không lấy riêng chunk cuối.

### G4b. Server có luôn đặt usage đầy đủ ở chunk cuối và `modelVersion` ở mọi chunk không — KHÔNG KIỂM ĐƯỢC
- Lý do: cần key. Bằng chứng gián tiếp là fixture của chính SDK (`google/genai/tests/models/test_gc_continuation_token.py:3535-3567`) có `usageMetadata` trên từng chunk stream. Probe sống (M1i) nên in cả hai giá trị.

### G5. SDK không tự thử lại theo mặc định — ĐÚNG
- Plan: m1c C3, "Gemini: kiểm `HttpOptions` của 3.9.0 — (chưa kiểm chứng)".
- Chạy: `g2` mục D và `g5_misc.py` (server luôn trả 503, đếm số request).
- Kết quả: `retry_options=None` (mặc định) → 1 request. `retry_args(None)` trả `stop_after_attempt(1)` (`google/genai/_api_client.py:802-813`). `HttpRetryOptions(attempts=1)` → 1 request; `attempts=3` → 3 request (mã mặc định được thử lại: 408, 429, 500, 502, 503, 504, 529, `:786-794`).
- Có hai đường gửi lại khác cần biết:
  - Khi có `aiohttp` và `retry_options` là `None`, lỗi kết nối được thử lại ngầm một lần sau khi ngủ 1–10 s (`_api_client.py:2213-2223`, `:2295-2305`). google-genai 3.9.0 không kéo `aiohttp`, và venv này không có.
  - `automatic_continuation` mặc định `True` (`types.py:7273-7279`): khi gặp `finish_reason == CONTINUATION` kèm token, SDK tự gửi request tiếp (`models.py:8284-8305`, `_extra_utils.py:1042-1124`).
- Khuyến nghị: đặt `HttpOptions(retry_options=types.HttpRetryOptions(attempts=1))`; khi `retry_options` khác `None`, nhánh aiohttp không còn tự thử lại. Đặt thêm `GenerateContentConfig(automatic_continuation=False)` để luật C3 nằm hết trong `LlmClient`.

### G6. Phân loại lỗi tạm thời chỉ bằng `errors.APIError.code` — SAI (thiếu)
- Plan: m1c Task 2 "`errors.APIError.code` 429/≥ 500 → `ProviderError(retryable=True)`"; m1b Task 4 `GeminiEmbedder` (cùng luật).
- Chạy: `g2` mục D, E, F; `q3_preheader_timeout.py`.
- Kết quả:
  - 429 → `errors.ClientError` (`code=429`, `status="RESOURCE_EXHAUSTED"`), 503 → `errors.ServerError` (`code=503`), 400 → `ClientError`. Cả hai là lớp con của `APIError`; `.code` là `int`.
  - Sự kiện lỗi giữa stream (`data: {"error":{…}}`) → `ServerError` ném ra sau khi các chunk trước đã được yield.
  - **Timeout** (trước header và giữa stream) → `httpx2.ReadTimeout`. **Không kết nối được** → `httpx2.ConnectError`.
  - Cả hai không phải `APIError` và không phải lớp con của `httpx.*` (`issubclass(httpx2.ReadTimeout, httpx.TimeoutException) is False`). google-genai 3.9.0 dùng `httpx2` (`_api_client.py:95-150`).
  - Client không có timeout mặc định (`_api_client.py:1731-1732`). `HttpOptions.timeout` tính bằng ms và hoạt động như timeout đọc: ca "slow-mid" ném lỗi sau 1 s không có dữ liệu.
- Cách đúng: tạm thời = `APIError` có `code == 429 or code >= 500`, **hoặc** `isinstance(e, (httpx2.TransportError, httpx.TransportError))`. Hai lớp này phủ cả `TimeoutException` và `ConnectError`; cần `httpx` khi truyền `httpx_async_client` riêng.

### G7. `aclose()` của stream SDK đóng kết nối HTTP — SAI
- Plan: m1c Task 1 "`await stream.aclose()` đóng stream của provider", test `test_aclose_closes_provider_stream`; Review Focus 5.
- Chạy: `g3_close_offline.py`. Server giả stream 40 chunk, mỗi chunk cách 0,1 s, và ghi lại khi bị huỷ.
- Kết quả:
  - `break` rồi `await s.aclose()`: server **vẫn stream tiếp**. Một lần chỉ bị đóng khi GC chạy, khoảng 1,1 s sau; hai lần khác chạy hết 40/40.
  - Huỷ task đang chờ `__anext__` → server bị huỷ ngay.
  - `asyncio.timeout` hết hạn **bên trong** `__anext__` → đóng ngay. Hết hạn bên ngoài rồi gọi `aclose()` → server chạy hết.
- Nguyên nhân: các lớp `async for … yield` lồng nhau (`google/genai/models.py:8284-8305`, `:8677-8692`) không đóng generator bên trong. Response chỉ được đóng ở `finally` của generator trong cùng (`_api_client.py:725-727`).
- Cách đúng, đã chạy ở `g4_pump_close.py`: duyệt stream SDK trong một task riêng và `task.cancel()` khi đóng. Sau `aclose()` server bị huỷ ngay ("server_cancelled_after 2"), còn duyệt đủ vẫn ra 40 chunk. Mẫu ở phần Chỉ dẫn. Test với SDK giả nên kiểm "task duyệt bị huỷ", không chỉ đếm `closed`.

### G8. Cấu hình JSON không stream (thông tin; plan không dùng) — ĐÚNG
- Plan: m1c Task 1 `complete` không có tuỳ chọn JSON của nhà cung cấp (L7); m1d người chấm đọc `ĐIỂM:` bằng regex.
- Chạy: `g2` mục B.
- Kết quả:
  - `GenerateContentConfig(response_mime_type="application/json", response_json_schema={…})` → body `{"responseMimeType":"application/json","responseJsonSchema":{…}}`.
  - Còn có `response_schema` (tập con OpenAPI hoặc kiểu Pydantic). Docstring nói nếu đặt `response_json_schema` thì phải bỏ `response_schema` và bắt buộc có `response_mime_type`.

### G9. Dựng chunk giả cho test — ĐÚNG
- Plan: m1c Task 2 Step 1 "chunk dựng bằng `types.GenerateContentResponse`".
- Chạy: `g5_misc.py`.
- Kết quả: dựng được `types.GenerateContentResponse(candidates=[types.Candidate(content=types.Content(role="model", parts=[types.Part(text="hidden", thought=True), types.Part(text="Xin chào")]), finish_reason=types.FinishReason.STOP)], usage_metadata=types.GenerateContentResponseUsageMetadata(prompt_token_count=10, candidates_token_count=2, thoughts_token_count=5, cached_content_token_count=4), model_version="…")`; `.text == "Xin chào"`. Dựng được `errors.APIError(429, {"error": {"code": 429, "message": "m", "status": "RESOURCE_EXHAUSTED"}})`, với `.code=429`, `.status`, `.message`.

---

## B. groq 1.7.0

### Q1. Client và tham số của `create` — ĐÚNG
- Plan: m1c Task 2 `GroqProvider`: `AsyncGroq(max_retries=0)`; `chat.completions.create(model, messages=[system, …], stream=True, temperature, max_completion_tokens, include_reasoning=False, reasoning_effort=… chỉ cho gpt-oss)`.
- Chạy: `q1_groq_introspect.py`, `q2_groq_offline.py` mục A, C.
- Kết quả:
  - Mọi tham số đều có kiểu khai báo. Body gửi đi đúng `{"model","messages","stream":true,"temperature":0,"max_completion_tokens":2048,"include_reasoning":false,"reasoning_effort":"low"}`.
  - `max_retries=0` → 1 request khi 429; mặc định (`max_retries=2`) → 3 request.
  - `DEFAULT_TIMEOUT = Timeout(connect=5, read=60, write=60, pool=60)`.
- Lưu ý: kiểu của `reasoning_effort` là `Literal['none','default','low','medium','high']`, **không có `"minimal"`**, trong khi `GenerationOptions.thinking` có `"minimal"`. Cần ánh xạ (`minimal → low`) chứ không truyền thẳng.

### Q2a. Đọc usage ở cả `chunk.usage` và `chunk.x_groq.usage` — ĐÚNG
- Plan: m1c Task 2 "usage đọc cả `chunk.usage` lẫn `chunk.x_groq.usage` (chưa kiểm chứng nơi Groq đặt)".
- Chạy: `q2` mục A (hai kịch bản) và đọc `groq/types/chat/chat_completion_chunk.py:154-221`.
- Kết quả:
  - Cả hai field có kiểu `CompletionUsage | None` và đều được parse.
  - Docstring nói `x_groq.usage` "Only sent in the final chunk". `chunk.usage` chỉ có khi gửi `stream_options: {"include_usage": true}`, và khi đó chunk cuối có thể có `choices == []` (dòng 188-192, 213-219).
  - `stream_options` **không** là tham số có kiểu của `create()` trong 1.7.0 (chỉ gửi được qua `extra_body`).
  - Field chi tiết có kiểu: `usage.prompt_tokens_details.cached_tokens` và `usage.completion_tokens_details.reasoning_tokens`. Model đã phục vụ nằm ở `chunk.model`.
- Bắt buộc: kiểm `if chunk.choices` trước `choices[0]`.

### Q2b. Server Groq thật đặt usage ở đâu — KHÔNG KIỂM ĐƯỢC
- Lý do: cần key. Docstring SDK (sinh từ OpenAPI của Groq) chỉ `x_groq.usage` ở chunk cuối.

### Q3. Danh sách lỗi tạm thời `RateLimitError`, `InternalServerError`, `APITimeoutError`, `APIConnectionError` — SAI (thiếu)
- Plan: m1c Task 2.
- Chạy: `q2` mục C, D, E, F; `q3_preheader_timeout.py`.
- Kết quả:
  - 429 → `RateLimitError`; 500 và 503 → `InternalServerError`; 400 → `BadRequestError`; 413 và 498 → `APIStatusError` chung (không có lớp riêng).
  - `APITimeoutError` là lớp con của `APIConnectionError`. Timeout **trước header** → `groq.APITimeoutError`. Không kết nối được → `APIConnectionError`.
  - **Timeout khi đang duyệt stream** (kể cả trước chunk có chữ) → `httpx.ReadTimeout` thô, không phải `GroqError`.
  - **Sự kiện lỗi giữa stream** (`data: {"error":…}`) → `groq.APIError` gốc, không có `status_code`. Docstring nhắc thêm `x_groq.error: str | None`.
- Cách đúng: thêm `httpx.TransportError` (phủ `ReadTimeout`, `RemoteProtocolError`, `ReadError`) và `groq.APIError` không phải `APIStatusError` (lỗi trong stream) vào nhóm tạm thời khi chưa có chữ đầu. Sau chữ đầu thì theo C3 (`StreamInterrupted`).

### Q4a. `json_object` và `temperature` với id gpt-oss theo kiểu khai báo (thông tin; plan không dùng) — ĐÚNG
- Chạy: `q1`, `q2` mục B.
- Kết quả: kiểu của `model` là `Union[str, Literal[…, 'openai/gpt-oss-120b', 'openai/gpt-oss-20b', …]]`. `temperature: Optional[float]`. `response_format` là union của `{"type":"text"}`, `{"type":"json_schema","json_schema":{name, schema, strict?, description?}}` và `{"type":"json_object"}`. Body thật: `{"response_format":{"type":"json_object"},"temperature":0,"reasoning_effort":"low","include_reasoning":false,…}`.

### Q4b. Server có nhận `json_object` và `temperature` với gpt-oss không — KHÔNG KIỂM ĐƯỢC
- Lý do: server quyết, cần key.

### Q5. Đóng stream Groq — ĐÚNG
- Chạy: `q2` mục G.
- Kết quả: `await stream.close()` sau `break` → server bị huỷ ngay. Generator bọc có `finally: await stream.close()` khi gọi `aclose()` → huỷ ngay. Huỷ task đang duyệt → huỷ ngay.

---

## C. Langfuse 5.3.0

### L1. Hàm dựng `Langfuse(public_key=…, secret_key=…, base_url=…)` — ĐÚNG
- Plan: m1c Task 7 `LangfuseTracer`.
- Chạy: `l1_langfuse_introspect.py`.
- Kết quả: các tham số khai báo có `public_key, secret_key, base_url, host` (deprecated), `timeout, httpx_client, debug, tracing_enabled=True, flush_at, flush_interval, environment, release, sample_rate, mask, mask_otel_spans, should_export_span, additional_headers, tracer_provider, id_generator, span_exporter, otel_compression, skills`.

### L2. `start_as_current_observation(as_type="span"|"generation", name=…)` với `usage_details` — ĐÚNG
- Plan: m1c Task 7; tech.md §5 ("field name usage_details: (chưa kiểm chứng)").
- Chạy: `l2_langfuse_runtime.py` mục 4, dùng `InMemorySpanExporter` truyền qua `span_exporter=` và `base_url` trỏ tới cổng đóng trên localhost.
- Kết quả:
  - `as_type` nhận `'generation','embedding','span','agent','tool','chain','retriever','evaluator','guardrail'`.
  - `model`, `usage_details: Dict[str,int]`, `cost_details` có ở `start_as_current_observation`, `start_observation`, `update_current_generation` và `span.update`.
  - Span xuất ra có `langfuse.observation.type = generation`, `langfuse.observation.model.name = <model sau update>` và `langfuse.observation.usage_details = {"input": 100, "output": 20, "cache_read_input_tokens": 40, "reasoning": 7}`. Khoá là tự do trên dây; server Langfuse tính giá theo khoá nào thì chưa kiểm được.

### L3. Tên tham số của `propagate_attributes` — ĐÚNG (`user_id`)
- Plan: m1c Task 7 "`user_id` qua `propagate_attributes` (tên tham số: (chưa kiểm chứng))".
- Kết quả: chữ ký `propagate_attributes(*, user_id, session_id, metadata, version, tags, trace_name, environment, prompt, skills_available, attach_skills, as_baggage=False)`. Mọi span trong ngữ cảnh, kể cả span gốc đã mở trước đó, có `user.id = <user_id>`, `langfuse.trace.name` và `langfuse.trace.metadata.requestId`.

### L4. `get_current_trace_id()` có thể là `None` — ĐÚNG
- Kết quả: trong span khi đang bật trace → chuỗi hex 32 ký tự. Ra khỏi span → `None`. Khi tắt → `None`.
- Span mở trong node LangGraph (task khác) có cùng `trace_id` với span gốc và nhận span gốc làm cha (`lg1_graph.py` mục 1 và 6).

### L5. Tắt khi không có key, và khi `tracing_enabled=False` — ĐÚNG
- Plan: m1c Task 7 `build_tracer` (thiếu key → `NoopTracer`), test `test_noop_tracer_and_disabled_langfuse` (`tracing_enabled=False`).
- Chạy: `l2` mục 1–2; `l3_disabled_warnings.py`.
- Kết quả:
  - Không key: một WARNING lúc khởi tạo ("Client will be disabled"), span vẫn là `LangfuseSpan`, `flush()`/`shutdown()` không ném lỗi. Nhưng **mỗi lần gọi `get_current_trace_id()` lại log một WARNING** "Context error: No active span…" (3 lần gọi ra 3 cảnh báo).
  - `tracing_enabled=False` có key: không cảnh báo nào, `trace_id is None`, và `start_observation`, `create_event`, `flush` đều chạy.
  - Hướng `NoopTracer` khi thiếu key của plan là đúng, và tránh được các cảnh báo này.

### L6. `LANGFUSE_TRACING_ENABLED` — ĐÚNG
- tech.md §5 ghi (chưa kiểm chứng).
- Kết quả: `langfuse/_client/client.py:358-361` có `tracing_enabled and os.environ.get("LANGFUSE_TRACING_ENABLED", "true").lower() != "false"`. Chạy với biến bằng `false` và có key cho `trace_id is None`. Biến này chỉ tắt được, không bật lại được khi tham số là `False`.

### L7. Ghi `event` — ĐÚNG (cách gọi)
- Plan: m1c Task 7 `TraceHandle.event(name, metadata)`; plan không nêu cách gọi.
- Kết quả: không có `as_type="event"`. Dùng `langfuse.create_event(name=…, metadata=…)`; span xuất ra có `langfuse.observation.type = event`, metadata thành `langfuse.observation.metadata.<key>`, và nằm dưới span hiện tại.

### L8. Singleton theo `public_key` — ĐÚNG (tech.md đã cảnh báo)
- Chạy: `l2` mục 5.
- Kết quả: `Langfuse(public_key=<cùng key>, span_exporter=<exporter khác>)` bỏ qua tham số mới; exporter thứ hai nhận 0 span, span đi vào exporter đầu. Test dựng `LangfuseTracer` nhiều lần với cùng key sẽ dùng chung cấu hình đầu tiên.

---

## D. LangGraph 1.3.2

### LG1. `StateGraph` 4 node tuyến tính, không checkpointer — ĐÚNG
- Plan: m1c Task 7 `build_answer_graph`; C9, C14.
- Chạy: `lg1_graph.py`.
- Kết quả: dựng được `StateGraph(TypedDict)`, `add_node`, `add_edge(START, …)` … `add_edge(…, END)`; `compile()` chạy được không cần checkpointer và không cần `config`. Node là closure, trả `None` hoặc `{}` đều được.

### LG2. `get_stream_writer` và `astream(stream_mode="custom")` — ĐÚNG (trên 3.14)
- Plan: m1c Task 7 (`from langgraph.config import get_stream_writer`; "mặc định v1 trả thẳng dữ liệu node ghi").
- Kết quả:
  - `astream` có `version: Literal['v1','v2'] = 'v1'`. Với `stream_mode="custom"`, mỗi phần tử nhận được chính là object node đã ghi (tuple `("delta", {...})`).
  - Sự kiện đến **dần**: thời điểm consumer nhận trùng thời điểm node ghi, cách nhau 0,2 s, không gom tới cuối node.
  - Writer dùng trong node async chạy được trên 3.14. Chưa chạy trên 3.12.

### LG3. Ngoại lệ trong node giữ nguyên kiểu khi ra khỏi `astream` — ĐÚNG
- Kết quả: `LlmUnavailable` và `RuntimeError` ném trong node đi ra khỏi `graph.astream` đúng kiểu (`isinstance` đúng). Không có retry mặc định (node chạy một lần, `finally` chạy một lần).

### LG4. Huỷ người duyệt `run_answer` thì node bị huỷ (đóng stream nhà cung cấp, không tóm tắt) — SAI khi chạy dưới `fastapi.sse`
- Plan: m1c Review Focus 5, Task 7 `test_cancel_closes_provider_stream`, Task 8 route `EventSourceResponse`.
- Chạy: `lg2_cancel_modes.py`, `lg3_debug_cancel.py`, `f3_integrated.py` (uvicorn thật).
- Kết quả:
  - Với `asyncio` `task.cancel()`, node bị huỷ ngay. Đây là kiểu test plan viết, nên test sẽ PASS.
  - Với **cancel scope của anyio**, đúng cách `fastapi.sse` chạy generator của endpoint trong một task producer của task group (`fastapi/routing.py:643-671`): node **không bị huỷ**, chạy tới hết khoảng 2 s sau đó; `summarize_memory` thì không chạy. Bọc bằng `contextlib.aclosing(graph.astream(...))` cũng không đổi gì.
  - FastAPI + uvicorn thật, client ngắt ở 0,39 s: endpoint nhận `CancelledError` ngay, nhưng node vẫn ghi `delta` tới 3,12 s rồi mới kết thúc bình thường. Ngoài đời, stream LLM sẽ chạy hết và vẫn tốn token.
- Nguyên nhân (đọc source, đối chiếu bằng log ở `lg3`, nơi `AsyncBackgroundExecutor.__aexit__` không bao giờ được gọi):
  - `AsyncPregelLoop.__aexit__` gỡ exit stack trong một **task mới** rồi `await` task đó (`langgraph/pregel/_loop.py:2228-2244`).
  - anyio phát lại lệnh huỷ cho task đang chờ, và `asyncio` huỷ luôn `exit_task` trước khi `AsyncBackgroundExecutor.__aexit__` (`langgraph/pregel/_executor.py:189-210`, nơi huỷ task của node) kịp chạy.
- Cách đúng, đã chạy ở `lg4_bridge_fix.py`: chạy `graph.astream` trong một task `asyncio` thường, chuyển sự kiện qua `asyncio.Queue`, và trong `finally` gọi `task.cancel()` **một lần, không `await task`**.
  - Node bị huỷ ngay ở cả ba cách: `asyncio` cancel, cancel scope anyio, và FastAPI SSE trên uvicorn có client ngắt.
  - Luồng bình thường và luồng lỗi (`Boom` giữ đúng kiểu) không đổi.
  - Thêm vào Task 7 một test huỷ bằng `anyio.create_task_group()` + `tg.cancel_scope.cancel()`.

---

## E. FastAPI SSE (`fastapi.sse`, 0.166.0)

### F1. API, header và ping — ĐÚNG
- Plan: m1c Task 8 (`from fastapi.sse import EventSourceResponse, ServerSentEvent`, POST, ping 15 s, `Cache-Control: no-cache`, `X-Accel-Buffering: no`).
- Chạy: `f1_fastapi_sse.py`.
- Kết quả: endpoint POST async generator với `response_class=EventSourceResponse` chạy được. Header là `content-type: text/event-stream; charset=utf-8`, `cache-control: no-cache`, `x-accel-buffering: no`. `KEEPALIVE_COMMENT = b": ping\n\n"` và `_PING_INTERVAL = 15.0` (`fastapi/sse.py:237-241`); khi vá `fastapi.routing._PING_INTERVAL = 0.3`, client nhận các khung `: ping` lúc generator rảnh.

### F2. Định dạng `data` của `ServerSentEvent(event=…, data=payload.model_dump(by_alias=True, mode="json"))` — ĐÚNG (kèm lưu ý)
- Kết quả:
  - `data=dict` được serialize bằng `json.dumps(jsonable_encoder(...))` (`fastapi/routing.py:591-599`), ra `data: {"status": "answered", "suggestedTitle": "Tiêu đề"}`: có dấu cách, ký tự không ASCII bị escape. Đây vẫn là JSON hợp lệ.
  - `raw_data=model.model_dump_json(by_alias=True)` ra `{"status":"answered","suggestedTitle":"Tiêu đề"}`, cùng kiểu với fixture F5.
  - **Bẫy:** `data=<BaseModel>` gọi `model_dump_json()` **không** `by_alias`, ra `suggested_title`.
- Nên dùng `raw_data=payload.model_dump_json(by_alias=True)`.

### F3. Kiểm tra trước stream trả JSON 4xx — ĐÚNG
- Kết quả: dependency ném exception có handler → `401 application/json {"code":"unauthorized",…}`. Body sai kiểu → `422 application/json` (mặc định là `{"detail":[…]}`; handler `invalid_request` của M1b phải bắt `RequestValidationError`).

### F4. `httpx.ASGITransport` gom hay stream — ĐÚNG với giả định "gom" của M1d D10
- Plan: m1d D10 "httpx có thể gom cả thân response (chưa kiểm chứng)"; m1c Task 8 test route đọc hết thân.
- Kết quả:
  - Qua `ASGITransport` (httpx 0.29.0), header và **mọi** khung đến cùng lúc khi generator chạy xong (cả 8 khung ở t = 1,32 s, trong khi generator ngủ 0,3 s giữa các khung). Đóng response sớm không dừng generator (chạy đủ 10/10).
  - Qua uvicorn, các khung đến dần, cách nhau 0,3 s.
- Hệ quả:
  - TTFT đo trong CI không có nghĩa.
  - Test ngắt kết nối không làm được qua `ASGITransport`. Phải dùng uvicorn trên 127.0.0.1, hoặc test ở mức `run_answer` với cancel scope của anyio (LG4).

### F5. Phát hiện client ngắt kết nối — ĐÚNG
- Kết quả: với uvicorn, client đóng thì generator của endpoint nhận `CancelledError` ngay (cùng mốc thời gian) và `finally` chạy. `request.is_disconnected()` trả `True` nếu hỏi sau khi ngắt (`f2_is_disconnected.py`), nhưng lệnh huỷ đã đến trước đó, nên không cần poll mà dựa vào `CancelledError`/`finally`. Xem LG4 cho node LangGraph.

### F6. Ngoại lệ sau `yield` đầu tiên — ĐÚNG (thông tin)
- Kết quả: client thấy stream **kết thúc bình thường**, không có khung lỗi và không có lỗi HTTP; server log traceback `ExceptionGroup`. Việc C10 đổi mọi ngoại lệ thành sự kiện `error` trong `run_answer` là cần thiết. Bên đọc phải coi "hết stream mà không có `final`" là lỗi (`no_final` của M1d đã làm vậy).

---

## Chỉ dẫn cho implementer

1. **Gemini: client và cấu hình** (G1, G2a, G5):
   ```python
   from google import genai
   from google.genai import errors, types
   client = genai.Client(api_key=key, http_options=types.HttpOptions(
       retry_options=types.HttpRetryOptions(attempts=1)))          # không retry ẩn
   config = types.GenerateContentConfig(
       system_instruction=prompt.system, temperature=0.0, max_output_tokens=2048,
       thinking_config=types.ThinkingConfig(thinking_level=types.ThinkingLevel.LOW,
                                            include_thoughts=False),
       automatic_continuation=False)                                 # C3 nằm ở LlmClient
   contents = [types.Content(role="user" if m.role == "user" else "model",
                             parts=[types.Part(text=m.content)]) for m in prompt.messages]
   ```
2. **Gemini: đọc stream** (G3, G4a). Giữ giá trị khác `None` gần nhất, không lấy riêng chunk cuối:
   ```python
   usage, served = None, model
   async for chunk in sdk_stream:
       if chunk.usage_metadata is not None: usage = chunk.usage_metadata
       if chunk.model_version: served = chunk.model_version
       cand = chunk.candidates[0] if chunk.candidates else None
       for part in (cand.content.parts if cand and cand.content else None) or []:
           if part.text and not part.thought:
               yield TextDelta(part.text)
   ```
3. **Gemini: đóng được thật** (G7). Duyệt SDK trong task riêng:
   ```python
   _END = object()
   async def stream_in_task(client, **kw):
       q: asyncio.Queue = asyncio.Queue(maxsize=1)
       async def pump():
           try:
               async for ch in await client.aio.models.generate_content_stream(**kw):
                   await q.put(ch)
               await q.put(_END)
           except Exception as e:  # CancelledError không bị bắt
               await q.put(e)
       task = asyncio.create_task(pump())
       try:
           while (item := await q.get()) is not _END:
               if isinstance(item, Exception): raise item
               yield item
       finally:
           task.cancel()
           with contextlib.suppress(asyncio.CancelledError):
               await task
   ```
4. **Gemini: lỗi tạm thời** (G6; áp dụng cả cho `GeminiEmbedder` của M1b):
   ```python
   import httpx, httpx2  # httpx2 là dependency của google-genai 3.9.0
   def gemini_transient(e: BaseException) -> bool:
       if isinstance(e, errors.APIError): return e.code == 429 or e.code >= 500
       return isinstance(e, (httpx2.TransportError, httpx.TransportError))
   ```
5. **Groq** (Q1, Q2a, Q3, Q5):
   ```python
   import groq, httpx
   from groq import AsyncGroq
   EFFORT = {"minimal": "low", "low": "low", "medium": "medium", "high": "high"}
   client = AsyncGroq(api_key=key, max_retries=0)
   extra = {"reasoning_effort": EFFORT[opts.thinking]} if model.startswith("openai/gpt-oss") else {}
   stream = await client.chat.completions.create(
       model=model, stream=True, temperature=opts.temperature,
       max_completion_tokens=opts.max_output_tokens, include_reasoning=False,
       messages=[{"role": "system", "content": prompt.system},
                 *({"role": m.role, "content": m.content} for m in prompt.messages)], **extra)
   try:
       async for chunk in stream:
           u = chunk.usage or (chunk.x_groq.usage if chunk.x_groq else None)
           if u: cached = u.prompt_tokens_details.cached_tokens if u.prompt_tokens_details else 0
           if u: thinking = u.completion_tokens_details.reasoning_tokens if u.completion_tokens_details else 0
           if chunk.choices and chunk.choices[0].delta.content:
               yield TextDelta(chunk.choices[0].delta.content)
           served = chunk.model
   finally:
       await stream.close()
   def groq_transient(e: BaseException) -> bool:
       if isinstance(e, (groq.RateLimitError, groq.InternalServerError, groq.APIConnectionError,
                         httpx.TransportError)): return True
       return isinstance(e, groq.APIError) and not isinstance(e, groq.APIStatusError)  # lỗi giữa stream
   ```
   `cached` và `thinking` có thể là `None` khi field con là `None`; dùng `or 0`.
6. **LangGraph: chạy đồ thị trong task riêng để huỷ được dưới `fastapi.sse`** (LG4):
   ```python
   _DONE = object()
   async def run_graph_events(graph, state):
       queue: asyncio.Queue = asyncio.Queue()
       async def pump():
           try:
               async for ev in graph.astream(state, stream_mode="custom"):
                   queue.put_nowait(ev)
           except Exception as e:
               queue.put_nowait(e)
           finally:
               queue.put_nowait(_DONE)
       task = asyncio.get_running_loop().create_task(pump())
       try:
           while (item := await queue.get()) is not _DONE:
               if isinstance(item, Exception): raise item
               yield item
       finally:
           if not task.done():
               task.cancel()            # một lần; KHÔNG await task ở đây
   ```
   Test thêm ca huỷ bằng `async with anyio.create_task_group() as tg: …; tg.cancel_scope.cancel()`.
7. **Langfuse** (L1–L8):
   ```python
   from langfuse import Langfuse, propagate_attributes
   lf = Langfuse(public_key=pk, secret_key=sk, base_url=url)   # test: tracing_enabled=False
   with lf.start_as_current_observation(as_type="span", name="answer"):
       with propagate_attributes(user_id=req.user_ref, trace_name="answer",
                                 metadata={"requestId": req.request_id}):
           trace_id = lf.get_current_trace_id()                # str 32 hex hoặc None
           with lf.start_as_current_observation(as_type="span", name="generate"):
               with lf.start_as_current_observation(as_type="generation", name="answer",
                                                    model=requested_model) as gen:
                   ...  # stream
                   gen.update(model=usage.model, usage_details={
                       "input": usage.input_tokens, "output": usage.output_tokens,
                       "cache_read_input_tokens": usage.cached_tokens, "reasoning": usage.thinking_tokens})
           lf.create_event(name="code_block_replaced", metadata={"reason": r.reason, "lines": r.lines})
   lf.flush()  # lifespan shutdown
   ```
   - Thiếu key thì dùng `NoopTracer`, đừng dựng `Langfuse()`, vì mỗi lần gọi `get_current_trace_id()` lại sinh một WARNING.
   - Một `public_key` chỉ dùng được một cấu hình (singleton).
   - Mở generation lúc bắt đầu stream thì Langfuse có thời lượng thật; ghi sau khi stream xong thì thời lượng gần 0.
8. **FastAPI SSE** (F1–F6):
   ```python
   from fastapi.sse import EventSourceResponse, ServerSentEvent
   @router.post("/v1/answers/stream", response_class=EventSourceResponse,
                dependencies=[Depends(require_service_token)])
   async def answers_stream(req: AnswerRequest, deps=Depends(get_deps)):
       async for name, payload in run_answer(req, deps, graph):
           yield ServerSentEvent(event=name, raw_data=payload.model_dump_json(by_alias=True))
   ```
   - Không truyền `data=<BaseModel>` (ra tên snake_case).
   - Ngắt kết nối biểu hiện thành `CancelledError` trong generator, không cần poll `request.is_disconnected()`.
   - Test route qua `ASGITransport` chỉ đọc được toàn bộ thân, không đo được thứ tự thời gian hay ngắt kết nối.

---

## Kiểm tra lại (người kiểm độc lập, 2026-12-11)

Môi trường riêng, không dùng venv hay script của lane: `<scratch>/spikes/check-ai-llm/` (`.venv/`, `scripts/*.py`). Python **3.14.7** (máy vẫn không có `python3.12`/`uv`). Cài từ PyPI đúng bản ghim: `google-genai==3.9.0` (kéo `httpx2==2.18.1`), `groq==1.7.0`, `langgraph==1.3.2` (`langchain-core==1.9.4`, `langgraph-checkpoint==4.3.2`), `fastapi==0.166.0` (`starlette==1.10.0`), `uvicorn==0.56.0`, `httpx==0.29.0`, `anyio==4.16.0`, `pydantic==2.14.4`. Không key, không mạng ngoài; server giả viết lại từ đầu (Starlette + uvicorn trên 127.0.0.1). Mọi server chạy trong tiến trình script và đã dừng (`pgrep -fl check-ai-llm` rỗng). Path site-packages tính từ `.venv/lib/python3.14/site-packages/`.

Chọn 3 claim mà sai thì implementer tốn nhất: LG4 (rò token ở production, test của plan vẫn xanh), G7 (đóng stream Gemini), G6 (lớp lỗi tạm thời của Gemini, có cả nhánh thử lại/dự phòng phụ thuộc). Thêm hai kiểm tra nhanh cho hai mục SAI còn lại (G4a, Q3).

### KL1. LG4 — node LangGraph không bị huỷ dưới cancel scope anyio / `fastapi.sse` — XÁC NHẬN
- Chạy: `scripts/lg_check.py <asyncio|anyio|fastapi> <raw|bridge>`. Đồ thị `generate → summarize`; `generate` ghi `("delta", i)` mỗi 0,2 s trong ~3 s qua `get_stream_writer`, log khi bị huỷ hoặc chạy xong. Ba cách huỷ: `task.cancel()` sau 0,5 s; `anyio.create_task_group()` + `tg.cancel_scope.cancel()` sau 0,5 s; endpoint POST `response_class=EventSourceResponse` trên uvicorn thật, client `httpx` đóng kết nối sau ~0,4 s. `bridge` = đúng hàm `run_graph_events` ở Chỉ dẫn #6.
- Kết quả (mỗi dòng một lần chạy):
  - `asyncio raw`: node CANCELLED ở 0,50 s, 2 lần ghi, `summarize` không chạy. → test kiểu `task.cancel()` của plan (Task 7 `test_cancel_closes_provider_stream`) sẽ **xanh**.
  - `anyio raw`: task group thoát ở 0,54 s, nhưng node **chạy tiếp tới hết**: 15/15 lần ghi, "FINISHED normally" ở 3,06 s; `summarize` không chạy.
  - `fastapi raw`: endpoint nhận `CancelledError` và chạy `finally` ở 0,60 s (ngay khi client đóng), node vẫn ghi tới 3,21 s và kết thúc bình thường (15/15).
  - `asyncio bridge`, `anyio bridge`, `fastapi bridge`: node CANCELLED cùng mốc với lúc huỷ (0,50 / 0,51 / 0,45 s), 2 lần ghi, `summarize` không chạy.
- Nguyên nhân, chạy `scripts/lg_rootcause.py` (vá log vào `AsyncPregelLoop.__aexit__` và `AsyncBackgroundExecutor.__aexit__`):
  - `asyncio`: `AsyncPregelLoop.__aexit__ ENTER` → `AsyncBackgroundExecutor.__aexit__ ENTER` → node CANCELLED.
  - `anyio`: `AsyncPregelLoop.__aexit__ ENTER` → `CancelledError; exit_task.cancelled()=True`; `AsyncBackgroundExecutor.__aexit__` **không bao giờ chạy**, node chạy xong ở 3,03 s.
  - Khớp source: `langgraph/pregel/_loop.py:2235` tạo `exit_task` rồi `await` nó; anyio gửi lại lệnh huỷ cho task đang chờ nên asyncio huỷ luôn `exit_task` trước khi `langgraph/pregel/_executor.py:189` (nơi huỷ task của node) chạy. `fastapi/routing.py:667` chạy generator của endpoint trong task group anyio.
- Kết luận: claim SAI của lane đúng, và cách sửa (bridge qua `asyncio.Queue`, `task.cancel()` một lần, không `await task`) chạy đúng ở cả ba cách huỷ. Plan Task 7 phải thêm test huỷ bằng cancel scope anyio; test chỉ dùng `task.cancel()` không bắt được lỗi này.

### KL2. G7 — `aclose()` của stream google-genai không đóng kết nối HTTP — XÁC NHẬN (còn mạnh hơn lane ghi)
- Chạy: `scripts/gemini_check.py g7` và `g7long`. Server giả nhận `POST /{ver}/models/{model}:streamGenerateContent` (SDK 3.9.0 gọi `/v1/models/slow40:streamGenerateContent?alt=sse`, in bởi `scripts/path_probe.py`), gửi 40 (hoặc 100) chunk cách 0,1 s, ghi lại lúc generator của server bị huỷ. Client `genai.Client(api_key=<giả>, http_options=HttpOptions(base_url=…, retry_options=HttpRetryOptions(attempts=1)))`.
- Kết quả:
  - `s = await client.aio.models.generate_content_stream(...)` là `async_generator`. `break` sau 3 chunk, `await s.aclose()` trả về ngay (0,28 s), nhưng 2 s sau server **chưa thấy ngắt** (đã gửi 23 chunk). Lặp 3 lần, cả lần có `gc.collect()` ngay sau `aclose()`: giống nhau.
  - `g7long` (100 chunk): `aclose()` + `del s` + `gc.collect()` ở 0,31 s → server **chạy hết 100/100 ở 10,2 s**. Lane ghi "một lần bị đóng khi GC chạy"; ở đây GC không đóng được lần nào.
  - Huỷ task đang chờ `__anext__` (0,45 s) → server nhận `CancelledError` sau 5 chunk, cùng mốc 14,78 s. Khớp lane.
  - Mẫu `stream_in_task` của Chỉ dẫn #3 (chép đúng hình dạng): `break` + `aclose()` → server huỷ ngay (sau 3 chunk, cùng mốc); duyệt đủ vẫn ra 40 chunk; 429 vẫn ném `errors.ClientError` `code=429` ra người gọi.
- Nguyên nhân khớp source: các lớp `async for … yield` lồng nhau ở `google/genai/models.py:8284` (`_generate_content_stream_with_continuation`) không đóng generator bên trong; response chỉ đóng ở `finally` của generator trong cùng (`google/genai/_api_client.py:727`).
- Kết luận: claim SAI của lane đúng; cách sửa chạy đúng. Hệ quả cho plan: test `test_aclose_closes_provider_stream` với SDK giả chỉ đếm `closed` sẽ xanh dù adapter thật rò; test adapter Gemini nên kiểm task duyệt SDK bị huỷ.

### KL3. G6 — lỗi tạm thời của Gemini không chỉ là `errors.APIError`; timeout và lỗi kết nối là `httpx2.*` — XÁC NHẬN
- Chạy: `scripts/gemini_check.py g6`, cùng server giả, `HttpOptions(timeout=1000)` cho ca timeout; đọc `METADATA` và `_api_client.py`.
- Kết quả:
  - 429 → `google.genai.errors.ClientError` (`APIError`, `code=429`); 503 → `ServerError` (`code=503`); sự kiện lỗi giữa stream (sau 1 chunk) → `ServerError` (`code=500`).
  - Timeout trước header → `httpx2.ReadTimeout`; timeout giữa stream (sau 1 chunk, server ngủ 5 s) → `httpx2.ReadTimeout`; cổng đóng → `httpx2.ConnectError`. Cả ba: `isinstance(e, errors.APIError) is False`, `isinstance(e, httpx.TransportError) is False`, `isinstance(e, httpx2.TransportError) is True`. `issubclass(httpx2.ReadTimeout, httpx.TimeoutException) is False`.
  - Lớp client async thật: `_PerLoopAsyncClientMixin` + `httpx2.AsyncClient`. `METADATA` của google-genai 3.9.0: `Requires-Dist: httpx2<3.0.0,>=2.0.0` (bắt buộc), còn `httpx` chỉ ở extra `[httpx]`.
  - Bổ sung của người kiểm: backend chọn ở `google/genai/_api_client.py:1034` (`_DEFAULT_HTTP_CLIENT_BACKEND = 'httpx2'`) và `:1070` — biến môi trường `GOOGLE_GENAI_HTTP_CLIENT=httpx`, hoặc truyền `httpx_async_client`/`async_client_args` là object của `httpx`, sẽ đổi sang `httpx`. Vì vậy hàm `gemini_transient` của Chỉ dẫn #4 bắt **cả** `httpx2.TransportError` và `httpx.TransportError` là đúng, đừng rút gọn còn một.
- Kết luận: claim SAI (thiếu) của lane đúng; cách phân loại ở Chỉ dẫn #4 đúng.

### KL4 (thêm). G4a — chunk cuối có thể không mang usage — XÁC NHẬN
- Chạy: `scripts/gemini_check.py g4a`; server gửi 3 chunk: usage `(10,1)` + `modelVersion`, usage `(10,2, thoughts=5)` + `modelVersion`, rồi chunk `finishReason: STOP` không có `usageMetadata`/`modelVersion`.
- Kết quả: chunk 3 có `usage_metadata=None`, `model_version=None`, `finish_reason=STOP`; SDK không mang giá trị từ chunk trước sang. Server thật có làm vậy không vẫn KHÔNG KIỂM ĐƯỢC (cần key), nhưng "giữ giá trị khác `None` gần nhất" (Chỉ dẫn #2) là cách an toàn.

### KL5 (thêm). Q3 — lỗi trong lúc duyệt stream Groq không nằm trong danh sách của plan — XÁC NHẬN
- Chạy: `scripts/groq_check.py`; server giả ở `/openai/v1/chat/completions` (đúng path SDK gọi), `AsyncGroq(base_url=…, max_retries=0, timeout=1.0)`.
- Kết quả: 429 → `RateLimitError`; 503 → `InternalServerError`; timeout trước header → `groq.APITimeoutError`; cổng đóng → `APIConnectionError` (bốn ca này nằm trong danh sách của plan). Timeout khi đang duyệt (sau 1 chunk) → **`httpx.ReadTimeout`** (`GroqError=False`); sự kiện `data: {"error":…}` giữa stream → **`groq.APIError`** gốc (`APIStatusError=False`). Hai ca này ngoài danh sách của plan; `groq_transient` của Chỉ dẫn #5 trả `True` cho cả sáu ca.
- Giới hạn: ca giữa stream của người kiểm xảy ra sau một chunk có chữ (khi đó luật C3 `StreamInterrupted` quyết); kiểu ngoại lệ do vòng duyệt sinh ra nên ca "trước chữ đầu" (chunk đầu chỉ có `role`) cho cùng kiểu, nhưng ca đó chưa chạy riêng.

### Tóm tắt kiểm tra lại
- 5/5 claim được chạy lại đều **xác nhận** (LG4, G7, G6, G4a, Q3); không bác bỏ claim nào. Ba cách sửa được chạy lại (Chỉ dẫn #3, #4, #6) đều đúng.
- Một điểm lane ghi lệch nhẹ: G7 "đóng khi GC chạy" không lặp lại được — kể cả `gc.collect()` không đóng; stream chạy tới hết. Chỉ dẫn #3 vì vậy là bắt buộc, không phải tối ưu.
- Một điểm bổ sung: backend HTTP của google-genai đổi được bằng `GOOGLE_GENAI_HTTP_CLIENT`, nên phải bắt cả `httpx` lẫn `httpx2`.
