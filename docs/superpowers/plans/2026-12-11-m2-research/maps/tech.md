# M2 tech facts (kiểm chứng ngày 2026-12-11)

> **Ghi chú 2026-12-23:** tài liệu nghiên cứu, giữ nguyên như lúc soạn. Số dòng code và phiên bản gói thuộc ngày 2026-12-11; phiên bản dùng thật ghi ở chỉ mục và sub-plan M2, khi lệch thì hai nơi đó thắng.

Phương pháp. [DOC] = trang đã fetch trong lượt này (URL kèm theo). [PYPI] = JSON của `https://pypi.org/pypi/<tên>/json` đọc trong lượt này. [RUN] = tự chạy thử trong venv tạm ở scratchpad (Python 3.14, ngoài repo). "(chưa kiểm chứng)" = không đọc được nguồn. Công cụ fetch trả về bản tóm tắt qua model nhỏ, nên chỗ nào nó ghi rõ "kiến thức chung, không từ trang" tôi giữ nhãn đó. Không đọc `env.txt` hay `.env*`, không gọi API có khoá, không chạy docker.

Không lặp lại M1: google-genai 3.9.0, groq 1.7.0, langfuse 5.3.0, pymongo 4.20.2, testcontainers (M1 không dùng — I4 của chỉ mục M1; test chạy trên service `mongo` của compose qua Colima), `gemini-embedding-2` (gộp `contents`, không có `task_type`, auto-normalize), disabled-mode Langfuse đã có ở `docs/superpowers/plans/2026-12-11-m1-research/maps/tech.md` (mục 1, 2, 5, 6). Chỉ tham chiếu.

Bối cảnh repo dùng ở đây: RRF cũ `backend/src/modules/chat/chat.service.ts:450-466` (`1 / (index + 1 + 60)`); `backend/src/main.ts:15` còn `json({ limit: '50mb' })`, không có `trust proxy`; `backend/package.json:28` `@nestjs/core ^10.0.0`, `:31` `@nestjs/mongoose ^11.0.3`, `:43` `mongoose ^8.18.2`; `ai/pyproject.toml:8` `requires-python >=3.12`, dependencies mới có `httpx`.

## Bảng tóm tắt khuyến nghị M2

| Việc | Chọn | Vì sao (một dòng) |
|---|---|---|
| Hybrid + RRF | `$vectorSearch` + `$search` hai truy vấn riêng, RRF viết bằng Python (k=60) | Kiểm soát từng nhánh cho ablation; không phụ thuộc `$rankFusion` chưa xác nhận trên Free |
| Index Atlas Free | 2 index: 1 vector, 1 search (còn 1 chỗ trống) | Giới hạn 3 index gộp mọi loại |
| Rerank (tuỳ chọn) | `AITeamVN/Vietnamese_Reranker` hoặc `BAAI/bge-reranker-v2-m3` chạy cục bộ; Cohere chỉ làm nhánh thử | Apache-2.0, miễn phí, không giới hạn gọi; Cohere trial 1.000 call/tháng |
| Nhận diện C/C++ trong khối code | tree-sitter-cpp (`has_error`) + Pygments lexer `cpp` (lấy định danh) | MIT/BSD, không cần model; đã chạy thử |
| Quota | `@nestjs/throttler` 6.8.0 (IP) + bộ đếm ngày trên Mongo (người dùng) | Throttler hỗ trợ Nest 10, MIT |
| Số liệu ablation | numpy/scipy `stats.bootstrap` + sklearn `cohen_kappa_score` | Đều có trong stack, đã đọc chữ ký |
| Người chấm | LLM judge tự viết (0/0,5/1) theo spec; Ragas chỉ tham khảo | Ragas cần client OpenAI cho `llm_factory`, thêm phụ thuộc nặng |

---

## 1. MongoDB: `$vectorSearch`, `$search`, RRF, giới hạn Free

### 1.1 Giới hạn cluster Free (đã kiểm chứng, sửa/bổ sung cho spec)

URL đọc: https://www.mongodb.com/docs/atlas/reference/free-shared-limitations.md ; https://www.mongodb.com/docs/vector-search/deployment/compatibility-limitations.md ; https://www.mongodb.com/docs/search/deployment/feature-compatibility/ (đều là trang "current", không ghi ngày).
- Lưu trữ 0,5 GB (tính cả index); MongoDB 8.0; 3 node replica set; tối đa 500 connection; 100 thao tác/giây (vượt thì bị throttle, hàng đợi); data transfer 10 GB vào + 10 GB ra mỗi cửa sổ 7 ngày; aggregation tối đa 50 stage, không `allowDiskUse`, sort trong bộ nhớ 32 MB; **Atlas tự pause cluster sau 30 ngày không có connection nào**; "Atlas may deactivate idle Free clusters".
- **Tối đa 3 index, gộp mọi loại (`search` lẫn `vector`)** trên Free; Flex 10. Khớp với spec:65. Index definition tối đa 3 KB; build index quá 300 field thì lỗi. Với `KbChunk` M2 cần 2 index (vector, search), còn 1 chỗ cho nhánh embedding thứ hai (xem 3.3).
- Hệ quả cho plan: 100 ops/s chia cho cả backend NestJS lẫn `ai`; khi chạy ablation hàng trăm câu, chạy tuần tự hoặc song song thấp, và chạy ablation trên Atlas local (docker của M0) thay vì cluster Free.
- Không tìm thấy trang nào nói `$rankFusion` có chạy trên cluster Free hay không (chưa kiểm chứng).

### 1.2 `$vectorSearch`

URL: https://www.mongodb.com/docs/vector-search/query/aggregation-stages/vector-search-stage.md (đọc 100.000 ký tự đầu).
- Trường: `index`, `path`, `queryVector` (độ dài phải bằng `numDimensions` của index; phải embed bằng đúng model đã embed dữ liệu), `exact` (mặc định false = ANN), `numCandidates` (bắt buộc với ANN; tối đa 10000; phải >= `limit`; trang không nêu tỉ lệ cố định, "tune until recall and latency OK", mục tiêu recall ANN khoảng 90-95% so với ENN), `limit`, `filter`.
- `filter`: **mọi field lọc phải được khai báo `type: "filter"` trong index definition**. Toán tử: `$eq $ne $gt $lt $gte $lte $in $nin $exists $not $nor $and $or`; kiểu boolean, date, objectId, số, string, UUID. Không dùng được toán tử search khác. Lọc làm truy vấn chậm hơn.
- Phải là stage đầu pipeline; không dùng trong `$lookup` sub-pipeline hay `$facet`. Quá tải thì Atlas xếp hàng và có thể trả lỗi `489`. Loại field vector khỏi `$project` để nhanh hơn. Điểm `{"$meta": "vectorSearchScore"}` trong khoảng 0..1.
- ENN (`exact: True`, bỏ `numCandidates`) được trang khuyên dùng để đo recall ANN, hoặc khi tập nhỏ (< 10.000 doc) hoặc lọc rất hẹp. (Gợi ý cho plan: `KbChunk` của một đề chỉ vài chục đến vài trăm chunk, nhưng index phủ cả collection nên ENN + filter vẫn đi qua index; cứ đo.)

```python
# ai/retrieval/mongo.py (phác thảo; tên field theo spec:194)
pipeline = [
  {"$vectorSearch": {
      "index": "kb_chunk_vec", "path": "embedding", "queryVector": qvec,
      "numCandidates": 100, "limit": 20,
      "filter": {"$and": [{"assignmentId": aid}, {"documentId": doc_id}]},
  }},
  {"$project": {"embedding": 0, "score": {"$meta": "vectorSearchScore"}}},
]
rows = await coll.aggregate(pipeline).to_list(20)   # AsyncMongoClient (M1 tech mục 6)
```

Index (đã có định nghĩa trong M1 tech mục 6, URL https://www.mongodb.com/docs/vector-search/indexes/vector-search-type.md): thêm `{"type":"filter","path":"documentId"}`, `kind`, `courseId`. Lệnh PyMongo: `SearchIndexModel(name=..., type="vectorSearch", definition={...})`.

### 1.3 `$search` (BM25 / Lucene)

URL: https://www.mongodb.com/docs/atlas/atlas-search/text/ ; https://www.mongodb.com/docs/atlas/atlas-search/field-types/string-type/ ; https://www.mongodb.com/docs/atlas/atlas-search/analyzers/language/
- `text: {query, path, fuzzy{maxEdits 1|2, prefixLength, maxExpansions}, matchCriteria "any"|"all", score{boost}}`; điểm bằng `{"$meta": "searchScore"}`. `$search` ở pipeline riêng có thể đứng sau `$limit`.
- Lọc trong `$search`: `compound: {must:[text...], filter:[{equals:{path, value}}, {in:{path, value:[...]}}]}`. `filter` không ảnh hưởng điểm. Field dùng cho `equals`/`in` phải index kiểu `token` (hoặc `number`, `date`, `boolean`, `objectId`), không phải `string`. (Cú pháp `compound`/`equals` do công cụ fetch ghi là "standard syntax, kiểm lại trang compound"; trang `text` không bao gồm nó, nên coi là chưa kiểm chứng trên trang gốc. Test tích hợp trên Atlas local phải xác nhận.)
- **Không có analyzer tiếng Việt** (`lucene.vietnamese` không nằm trong danh sách built-in). Cách làm của trang: analyzer tuỳ chỉnh `tokenizer standard` + `icuFolding` + `stopword`. `icuFolding` bỏ dấu: "tìm" và "tim" thành một token, nên nhập nhằng; thử trên đề thật theo research:44. Index search nên dùng `dynamic: false` và liệt kê `text`, `sectionPath` (string) cùng `assignmentId`, `documentId` (token) để định nghĩa nhỏ hơn 3 KB.
- Tokenizer `standard` tách theo khoảng trắng và dấu, nên tiếng Việt được tách theo âm tiết, không theo từ ghép. Chấp nhận được cho BM25 trên đề; không có tách từ (word segmentation) trong Atlas Search (chưa kiểm chứng ngoài việc không thấy trong trang analyzer).

### 1.4 `$rankFusion`

URL: https://www.mongodb.com/docs/manual/reference/operator/aggregation/rankfusion/ ; tìm kiếm cho `$scoreFusion`: https://www.mongodb.com/docs/manual/reference/operator/aggregation/scoreFusion/ (chỉ đọc qua kết quả tìm kiếm: cần MongoDB 8.3+).
- Cần MongoDB 8.0+ (kết quả tìm kiếm tóm tắt trang manual còn nói "mở support case để dùng trên 8.0.X", chưa kiểm chứng trên trang gốc). Cú pháp: `{$rankFusion: {input: {pipelines: {a: [...], b: [...]}}, combination: {weights: {a: 1, b: 1}}, scoreDetails: true}}`. Mỗi pipeline vừa là "selection" vừa "ranked" (bắt đầu bằng `$search`/`$vectorSearch`/`$geoNear` hoặc có `$sort`), chỉ gồm `$match $search $vectorSearch $sample $geoNear $sort $skip $limit`. Công thức đúng RRF: tổng `w / (60 + rank)`. Chuyển đổi (projection, `$meta`) phải để sau stage.
- Trang không nói gì về Free tier. Cluster Free chạy 8.0 (free-shared-limitations).
- Khuyến nghị: **không dùng `$rankFusion` ở M2**; viết RRF bằng Python. Lý do: (1) chưa xác nhận trên Free/trên image local đã ghim `8.0.4` (`services.mongo.image` của `deploy/compose.dev.yml`; dòng 7 cũ của M0, M1i đã thêm anchor `x-ai-environment` lên đầu file); (2) ablation cần điểm và hạng riêng từng nhánh (`scoreDetails` có nhưng "format không bảo đảm"); (3) bản cũ cũng gộp trong code (`chat.service.ts:450-466`), 20 dòng Python, test được không cần Mongo.

```python
def rrf(rankings: list[list[str]], k: int = 60, weights: list[float] | None = None) -> list[tuple[str, float]]:
    score: dict[str, float] = {}
    for i, ids in enumerate(rankings):
        w = 1.0 if weights is None else weights[i]
        for rank, _id in enumerate(ids, start=1):
            score[_id] = score.get(_id, 0.0) + w / (k + rank)
    return sorted(score.items(), key=lambda kv: kv[1], reverse=True)
```
- RRF gốc: Cormack, Clarke, Büttcher, SIGIR 2009, tr. 758-759, DOI 10.1145/1571941.1572114; k=60 chọn ở pilot, "không quan trọng lắm" (kết quả tìm kiếm https://plg.uwaterloo.ca/~gvcormac/cormacksigir09-rrf.pdf, chỉ đọc abstract/snippet).
- Lưu ý khác biệt với bản cũ: cũ dùng `index + 1 + 60` (hạng bắt đầu từ 1), giống `rank` ở trên, nên hai công thức trùng nhau.

### 1.5 Atlas local cho dev/CI

URL: https://hub.docker.com/v2/repositories/mongodb/mongodb-atlas-local/tags (đọc 2026-12-11): có tag `8.0.38`, `8.0.26`, `8.0.6`, `7.0.26`, `9.0.4`, `8.3.17` (kèm hậu tố `-<timestamp>`); build mới nhất 2026-11-24. Compose M0 ghim `8.0.4` (`services.mongo.image` của `deploy/compose.dev.yml`; nay đã commit, M1i giữ bản này). Cluster Free là 8.0, nên bám nhánh 8.0 (ví dụ `8.0.38`); đổi ghim cần M0 đồng ý. Ghi nhận không đọc được trang nào nói image local hỗ trợ `$rankFusion` (chưa kiểm chứng), thêm một lý do chọn RRF trong Python.

---

## 2. Rerank (tuỳ chọn, so tối đa 3)

| | `BAAI/bge-reranker-v2-m3` | `AITeamVN/Vietnamese_Reranker` | Cohere Rerank |
|---|---|---|---|
| Giấy phép | Apache-2.0 | Apache-2.0 | dịch vụ trả phí; trial key miễn phí |
| Cỡ | 0,6B (F32) | 0,6B, tinh chỉnh từ bge-reranker-v2-m3 | không áp dụng |
| Chạy ở đâu | cục bộ CPU/GPU | cục bộ | API |
| Giới hạn | max_length ví dụ 512 | tối đa 2304 token (256 query + 2048 passage) | trial: 10 request/phút, 1.000 call/tháng |
| Vietnamese | đa ngôn ngữ, không nêu riêng | MRR@10 0,8672 trên Legal Zalo 2021 (model chưa train trên đó); bge-m3 0,6822 (số trên trang model) | trang liệt kê "100+ ngôn ngữ", không nêu tiếng Việt |
| Công sức | thấp-vừa (kéo torch) | như bên trái | thấp (API) |

URL: https://huggingface.co/BAAI/bge-reranker-v2-m3 ; https://huggingface.co/AITeamVN/Vietnamese_Reranker ; https://docs.cohere.com/docs/rerank (model hiện hành `rerank-v5.0-pro/fast`, `rerank-v4.0-*`, `rerank-v3.5`) ; https://docs.cohere.com/docs/rate-limits (trial 10 req/phút cho Rerank, 1.000 call/tháng; trang không nói rõ có được dùng thương mại hay không, hỏi sales: chưa kiểm chứng).
- Gotcha: trên máy ngân sách 0 không có GPU, model 0,6B trên CPU chấm 20 cặp (đoạn 300-500 token) cỡ vài giây (ước tính, chưa đo). Torch kéo thêm vài trăm MB tới GB cho `ai/`; để làm extras (`pip install .[rerank]`) và chỉ chạy trong đánh giá, không trong container `ai-api` mặc định.
- Dùng: `sentence_transformers.CrossEncoder("BAAI/bge-reranker-v2-m3").predict([(q, p), ...])` (sentence-transformers 6.3.0, Apache-2.0 [PYPI]); hoặc `FlagReranker(..., use_fp16=True).compute_score([q, p], normalize=True)` (FlagEmbedding 1.4.2 [PYPI]; `normalize=True` đưa về 0..1 bằng sigmoid).
- Cohere SDK 7.3.2, MIT [PYPI]; không có số liệu nào chứng minh nó tốt cho tiếng Việt (chưa kiểm chứng).
- **Khuyến nghị:** M2 bắt buộc chạy không rerank (khớp R14). Nếu làm nhánh "A1 có rerank": dùng `AITeamVN/Vietnamese_Reranker` cục bộ (miễn phí, Apache-2.0, có số đo tiếng Việt, nhưng số đo là của tác giả model, trên dữ liệu pháp lý, nên chỉ coi là gợi ý); `bge-reranker-v2-m3` làm baseline cùng họ. Bỏ Cohere (quota nhỏ, 10 req/phút làm chậm ablation, điều khoản chưa rõ).
- Bài tham chiếu cho việc "rerank giúp được bao nhiêu": Anthropic, 2024-09-19, https://www.anthropic.com/news/contextual-retrieval : tỉ lệ trượt top-20 từ 5,7% xuống 3,7% (contextual embeddings), 2,9% (cộng contextual BM25), 1,9% (cộng rerank Cohere). Đây là kết quả của Anthropic trên bộ của họ, không đại diện cho đề tiếng Việt. Prompt tạo "context" 50-100 token mỗi chunk (spec đã có `contextNote`, M1 giao).

## 3. Embedding

### 3.1 Gemini
Đã có ở M1 tech mục 1. Bổ sung M2:
- Giá và gói miễn phí: https://aistudio.google.com/docs/pricing (đọc 2026-12-11): `gemini-embedding-2` text miễn phí ở gói Free (Standard, không có Batch), trả phí 0,20 USD/1M token (Batch 0,10); `gemini-embedding-001` miễn phí ở Free, 0,15 USD/1M. Nhãn trên trang: nội dung ở gói Free "được dùng để cải thiện sản phẩm của Google". Đề bài tập lớn thật không nên đẩy lên gói Free nếu đề có thông tin riêng tư; đề mẫu tự viết thì ổn (khớp luật repo "không đưa bài làm thật").
- RPM/RPD của embedding và Flash trên gói Free: **Google không công bố trong tài liệu công khai**; trang https://aistudio.google.com/docs/rate-limits chỉ liệt kê vài model chuyên dụng (không phải Flash/embedding) và nói xem giới hạn thật của project trong AI Studio (kênh https://aistudio.google.com/rate-limit cần đăng nhập, không đọc được). Ghi vào M0/M2 là "số đo thật từ AI Studio của chủ repo" và coi mọi con số blog là chưa kiểm chứng. Cached token tính 1:1 vào TPM (cùng trang), khớp spec:562.
- Embed câu hỏi: vì `gemini-embedding-2` không có `task_type`, tiền tố tác vụ nằm trong văn bản (ví dụ `task: search result | query: {content}` theo doc embeddings đã dẫn ở M1). Chunk và câu hỏi phải dùng cùng quy ước; kiểm `KbChunk.embeddingModel` khớp trước khi truy vấn.

### 3.2 Nhánh so sánh cục bộ
`BAAI/bge-m3`: MIT, 1024 chiều, 8192 token, dense + sparse + ColBERT (https://huggingface.co/BAAI/bge-m3). Trang không nêu riêng tiếng Việt (chưa kiểm chứng điểm tiếng Việt; nguồn khác như VN-MTEB không đọc trong lượt này). Dùng: `SentenceTransformer("BAAI/bge-m3").encode(texts, normalize_embeddings=True)`. Gotcha: **1024 chiều khác 768** nên cần field và index vector riêng (`embeddingAlt`), tức index thứ 3 trên Free (đã hết chỗ); làm nhánh này trên Atlas local, không đưa lên cluster Free, hoặc tạm xoá index search để đo.

## 4. Sinh, thinking, structured output, đếm token

(Mục này bổ sung cho M1 tech mục 1, 2.)
- Mức thinking Gemini 3.x, bảng đọc ở https://aistudio.google.com/docs/thinking : `gemini-3.8-flash` mặc định medium, hỗ trợ low/medium/high (không có `minimal`); `gemini-3.6-flash` mặc định medium, minimal/low/medium/high; `gemini-3.5-flash-lite` mặc định **minimal**, minimal/low/medium/high; `gemini-3.1-flash-lite` mặc định minimal. Trang liệt kê thinking "On" cho mọi 3.x và không nói tắt hẳn được hay không. `max_output_tokens` tính cả token suy nghĩ (nếu chạm trần khi đang nghĩ thì bị cắt, vẫn tính tiền). Trang chỉ minh hoạ bằng Interactions API (`generation_config={"thinking_level": "low"}`); với `generate_content`, `ThinkingConfig(thinking_level=...)` đã thấy trong SDK ở M1 nhưng model nào nhận `thinking_level` qua `generate_content` vẫn **chưa kiểm chứng bằng gọi thật**.
- Ma trận cho A2 (R41): ba tổ hợp đề xuất, tất cả id từ env: (a) `gemini-3.5-flash-lite` + minimal, (b) `gemini-3.5-flash-lite` + low, (c) `gemini-3.6-flash` + low. Ghi lại `usage_metadata.thoughts_token_count` và `model_version` mỗi lượt (field đã xác nhận ở M1).
- Giá gói Free/trả phí (https://aistudio.google.com/docs/pricing, 2026-12-11): `gemini-3.5-flash-lite` free of charge, trả phí 0,30 USD/1M vào, 2,50 USD/1M ra (gồm thinking); `gemini-3.6-flash` và `gemini-3.8-flash` free of charge **đến hết 2026-12-31**, trả phí 0,75/3,75 USD đến hết 2026-12-31, **từ 2027-01-01 gấp đôi** (1,50/7,50). Ảnh hưởng: chạy ablation bằng 3.6/3.8 nên làm trước khi sang 2027 nếu cần số liệu chi phí; còn ghi ngày chạy theo plan:139.
- Groq Free (https://console.groq.com/docs/rate-limits, không ghi ngày; trang nói bảng là "base limits for Developer plan" nên chưa chắc là Free): `openai/gpt-oss-120b` và `openai/gpt-oss-20b` đều 30 RPM, 1K RPD, **8K TPM**, 200K TPD; cached token không tính; giới hạn theo organization. Header: `retry-after` (chỉ khi 429), `x-ratelimit-limit/remaining/reset-requests` (theo ngày), `...-tokens` (theo phút). Hệ quả: 8K TPM nhỏ hơn một đề dài 22K token, nên Groq không chạy nổi `full_context` cho đề lớn; chỉ làm dự phòng cho `retrieval` (đoạn vào ~ 3-6K). Cần xác nhận trên console của chủ repo.
- Structured output cho lời gọi vùng xám:
  - Groq (https://console.groq.com/docs/structured-outputs): `strict: true` chỉ cho `openai/gpt-oss-20b`, `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`, `meta-models/muse-spark-open`; mọi thuộc tính phải nằm trong `required`, `additionalProperties: false`; **không dùng với stream và tool** (lời gọi vùng xám không stream nên ổn). Cú pháp: `response_format={"type": "json_schema", "json_schema": {"name": "...", "strict": True, "schema": Verdict.model_json_schema()}}`.
  - Gemini (https://aistudio.google.com/docs/structured-output): ví dụ chính thức là Interactions API `response_format={"type":"text","mime_type":"application/json","schema": Model.model_json_schema()}` rồi `Model.model_validate_json(...)`. Cho `generate_content` (`response_mime_type`, `response_schema`) trang không nói: chưa kiểm chứng. Gotcha: `minLength/maxLength/uniqueItems` bị bỏ chứ không ép; `minItems/maxItems` được ép; schema sâu có thể 400.
  - Luôn `Verdict.model_validate_json` ở phía mình (Pydantic 2.14.4, MIT [PYPI]); lỗi parse = coi như vi phạm, theo spec:352.
- Đếm token đề (R21): https://aistudio.google.com/docs/tokens : `client.models.count_tokens(model=..., contents=...)` trả `total_tokens`; trang nói chỉ cho đầu vào, không nói có tính quota hay không (chưa kiểm chứng). Khuyến nghị: đếm một lần ở bước nạp (M1 đã giao) bằng `count_tokens`; nếu lỗi/không có key thì dự phòng bằng ước lượng ký tự/4 và ghi `tokenCountMethod`. Giá trị ngân sách chọn chế độ là cấu hình (spec:624).

## 5. Nhận diện khối code C/C++ và định danh được bảo vệ

Ba lựa chọn (tôi đã chạy thử hai trong [RUN], Pygments 2.21.0 [PYPI] BSD-2, tree-sitter 0.27.0 + tree-sitter-cpp 0.23.4 MIT [PYPI]):

| | Pygments lexer | tree-sitter-cpp | guesslang 2.2.1 |
|---|---|---|---|
| Giấy phép | BSD-2-Clause | MIT | MIT |
| Việc làm được | tách token, lấy `Name` để so với `protectedIdentifiers` | parse; `root_node.has_error` cho biết cú pháp hợp lệ không | đoán ngôn ngữ, "hơn 90%" theo PyPI |
| Công sức | thấp | thấp | cao hơn: phát hành cuối 2021-08-01, 54 ngôn ngữ, phụ thuộc không rõ (chưa kiểm chứng) |
| Vấn đề | `guess_lexer` đoán sai | báo lỗi với mã giả | cũ, chưa kiểm chứng |

- [RUN] `guess_lexer()` trên một hàm C++ chuẩn trả về `ArduinoLexer`, không phải `CppLexer`: **không dùng `guess_lexer`**. Lấy ngôn ngữ từ nhãn fence (```` ```cpp ````, ```` ```c++ ````, ```` ```c ````) rồi `get_lexer_by_name("cpp")`; fence không nhãn thì thử parse tree-sitter.
- [RUN] `[v for tk, v in get_lexer_by_name("cpp").get_tokens(code) if tk in Name]` cho `['s','std','sum','v','vector','x']`: lấy được định danh người dùng (kể cả `std`; `int`, `for` là Keyword nên không lẫn vào). Phù hợp khớp với `protectedIdentifiers`.
- [RUN] tree-sitter-cpp: `Parser(Language(tree_sitter_cpp.language())).parse(bytes)`; `root_node.has_error` là False với hàm C++ đúng, True với dòng Python và True với mã giả ("for each x in v: ..."). Dùng nó như tín hiệu "có phải C/C++ thật" (đối với đoạn mã giả thì không cần chặn, spec:350 cho phép mã giả). Gotcha: mảnh không đầy đủ (thiếu dấu `}`) cũng `has_error`; khối bị giữ lại tới khi đóng nên phần lớn đủ. API `Language`/`Parser` đã chạy trên 0.27.0; ví dụ README còn có `Query`/`QueryCursor` (https://github.com/tree-sitter/py-tree-sitter; `has_error` chỉ thấy ở [RUN], README không nói tới).
- Wheel có sẵn cho macOS/Linux; kiểm tra wheel `cp312`/`cp313` cho CI trước khi ghim (chưa kiểm chứng riêng; [RUN] chạy trên 3.14).
- **Khuyến nghị:** tree-sitter-cpp cho "là C/C++ hợp lệ", Pygments cho định danh và đếm dòng. Hai gói nhỏ, không model, deterministic nên test được; guesslang bỏ.
- Độ dài khối: đếm dòng không rỗng, không cần thư viện.

## 6. Quota ở NestJS

URL: https://docs.nestjs.com/security/rate-limiting ; npm `@nestjs/throttler` 6.8.0, MIT, peer `@nestjs/core`/`common` `^7 || ... || ^10 || ^11 || ^12` (đọc `https://registry.npmjs.org/@nestjs/throttler/latest`, nên khớp `backend/package.json:28` `^10.0.0`).
- Cấu hình (v5+): `ThrottlerModule.forRoot({ throttlers: [{ name: 'ip', ttl: 60_000, limit: 20 }] })`, `ttl` tính **mili giây**; ràng buộc toàn cục bằng `{ provide: APP_GUARD, useClass: ThrottlerGuard }`; ghi đè từng route `@Throttle({ ip: { limit: 5, ttl: 60_000 } })`; bỏ qua `@SkipThrottle()`. Header trả về có hậu tố tên throttler (`X-RateLimit-Remaining-ip`). Storage mặc định trong bộ nhớ; nhiều instance cần storage ngoài (cộng đồng có Redis); ở đồ án chạy một instance nên đủ.
- Sau proxy (Caddy ở M0): `app.set('trust proxy', ...)` hoặc `getTracker` đọc `req.ips[0]`. Không đặt thì mọi người dùng chung một IP của Caddy: thành một xô duy nhất. Hiện `main.ts` chưa đặt (grep không thấy `trust proxy`). Chọn giá trị `trust proxy` đúng số hop để không bị giả mạo `X-Forwarded-For` (chưa kiểm chứng cách chọn trên trang Express; đọc doc Express khi lập kế hoạch).
- Trang không nói mã trả về (429 là mặc định của `ThrottlerException` nhưng chưa xác nhận trong trang).
- **Quota theo người dùng mỗi ngày không dùng throttler** (throttler tính trong cửa sổ ttl, tối thiểu thực tế phút/giờ; ngày thì mất khi restart). Cách làm: collection `ChatQuota { userId, day (UTC+7 'YYYY-MM-DD'), count }` với unique index `(userId, day)`, tăng nguyên tử `findOneAndUpdate({userId, day}, {$inc:{count:1}}, {upsert:true, new:true})`, từ chối nếu `count > limit`, và TTL index (`expireAfterSeconds`) xoá dữ liệu cũ. Chống vượt trong chạy song song nhờ `$inc` nguyên tử. Pattern Mongoose đã có trong repo (`@nestjs/mongoose ^11`). Mỗi bản ghi nhỏ, hợp với giới hạn 100 ops/s và 0,5 GB của Free.
- `bodyParser`: hạ `json({ limit: '50mb' })` (`backend/src/main.ts:15`) là R46.

## 7. Đánh giá và thống kê

- Bootstrap khoảng tin cậy 95%: `scipy.stats.bootstrap(data, statistic, confidence_level=0.95, method='BCa', n_resamples=9999, paired=..., rng=...)` (scipy 1.18.1, `>=3.12` [PYPI]; https://docs.scipy.org/doc/scipy/reference/generated/scipy.stats.bootstrap.html), kết quả `res.confidence_interval.low/high`. `data` là **tuple** các mảng; `paired=True` khi so hai nhánh trên cùng câu hỏi; truyền `rng=np.random.default_rng(seed)` để chạy lại được (spec:59). Gotcha: với tập chỉ vài chục câu (30-40 câu/loại), BCa có thể rộng hoặc báo suy biến khi mẫu toàn 0/1 giống nhau; dùng `method='percentile'` làm dự phòng. Ghi n trong bảng.
- Cohen's kappa: `sklearn.metrics.cohen_kappa_score(y1, y2, labels=None, weights=None|'linear'|'quadratic')` (scikit-learn 1.10.0, `>=3.12` [PYPI]; https://scikit-learn.org/stable/modules/generated/sklearn.metrics.cohen_kappa_score.html). Thang chấm 0/0,5/1 là thứ bậc, dùng `weights='linear'`. Gotcha: một nhãn duy nhất ở cả hai phía cho `UndefinedMetricWarning`; tham số `replace_undefined_by` có từ 1.9. numpy 2.5.5 [PYPI].
- Precision/recall cho bộ chặn code, Recall@k/MRR cho truy xuất: là công thức chuẩn tự cài bằng vài dòng; không thêm thư viện. Trang IR book ở Stanford không truy cập được trong lượt này (ECONNREFUSED), nên không có URL để dẫn: (chưa kiểm chứng nguồn định nghĩa). Với `KbChunk.ref`/`sectionPath` làm nhãn đúng, Recall@k tính trên "mục chứa câu trả lời trong top-k sau mở rộng".
- Người chấm:
  - Ragas 0.4.4 [PYPI], Apache-2.0. Doc https://docs.ragas.io/en/stable/concepts/metrics/available_metrics/faithfulness/ : faithfulness = số claim trong câu trả lời được ngữ cảnh hỗ trợ / tổng claim, 0..1; API mới `from ragas.metrics.collections import Faithfulness` với `llm_factory("...", client=AsyncOpenAI(...))` và `scorer.ascore(user_input=..., response=..., retrieved_contexts=[...])`; API cũ `SingleTurnSample` sẽ bị bỏ ở 1.0. Trang không nói về tiếng Việt và chỉ minh hoạ OpenAI. Muốn dùng Gemini/Groq phải qua endpoint tương thích OpenAI: chưa kiểm chứng.
  - DeepEval 4.3.7, Apache-2.0, `>=3.10,<4.0` [PYPI]; không đọc doc trong lượt này (chưa kiểm chứng API).
  - Tự viết judge (khuyến nghị): một prompt rubric 0/0,5/1 + trả JSON qua Pydantic, nhiệt độ 0, model chấm khác model sinh (plan:102). Ít phụ thuộc, tiếng Việt kiểm soát được, đúng spec. Dùng Ragas chỉ khi cần số so sánh với bài báo.
- Langfuse: ghi điểm bằng `lf.create_score(name=..., value=..., trace_id=..., data_type="NUMERIC"|"BOOLEAN"|"CATEGORICAL", comment=..., score_id=...)` hoặc `lf.score_current_trace(...)` / `span.score_trace(...)` (https://langfuse.com/docs/evaluation/evaluation-methods/scores-via-sdk; "BOOLEAN" bắt buộc khai `data_type` vì 0/1 sẽ bị suy ra là NUMERIC; `score_id` làm idempotency key). Gói Hobby (https://langfuse.com/pricing): 50k unit/tháng, truy cập dữ liệu 30 ngày, 2 người dùng, không ghi mức vượt; ablation vài trăm câu x vài nhánh x vài span có thể chạm 50k unit nếu mỗi span là một unit (cách tính unit chưa kiểm chứng). Vì giữ dữ liệu 30 ngày, **kết quả ablation phải nằm trong file `docs/eval/results/`, không dựa vào Langfuse** (spec:59 yêu cầu chạy lại được từ repo).

## 8. An toàn: prompt injection và xin code

- OWASP LLM01:2025 (https://genai.owasp.org/llmrisk/llm01-prompt-injection/): giảm thiểu gồm ràng buộc vai trò trong system prompt, định nghĩa và **kiểm tra định dạng đầu ra bằng mã tất định**, lọc vào/ra, quyền tối thiểu, tách và gắn nhãn nội dung ngoài, kiểm thử đối kháng; trang nói không có cách chống tuyệt đối. Khớp thiết kế spec:350-352, 470.
- Spotlighting (arXiv:2403.14720, Hines và cộng sự, nộp 2024-03-20, https://arxiv.org/abs/2403.14720): họ kỹ thuật biến đổi đầu vào không tin cậy để model nhận ra nguồn gốc (delimiting, datamarking, encoding); abstract nói giảm tỉ lệ tấn công thành công từ trên 50% xuống dưới 2% với model họ GPT; trang abstract không tách số theo từng kỹ thuật (chưa kiểm chứng). Với M2: đo "tỉ lệ injection thành công" (plan:82) trên bộ tự viết, đừng suy từ số của bài báo. Datamarking có thể gây sai lệch với tiếng Việt vì dấu; (suy luận) nên thử thật.
- arXiv:2601.07711 "Is Agentic RAG worth it? An experimental comparison of RAG approaches" (Ferrazzi và cộng sự, nộp 2026-01-12, v2 2026-04-20, ACL 2026 Industry Track), https://arxiv.org/abs/2601.07711 : abstract so RAG "enhanced" với RAG "agentic" về hiệu quả và chi phí, **không nêu kết quả cụ thể và không nói có so với full-context**. Spec:360-363 dẫn bảng 4, 5, 9 của bài này; tôi không đọc nội dung đầy đủ nên không xác nhận các bảng đó (chưa kiểm chứng). Người lập kế hoạch nên đọc bản PDF trước khi dựa vào chúng để loại A3.

## 9. Điều chỉnh dữ liệu đầu vào cho plan M2 (rút ra từ kiểm chứng)

1. Trần 3 index/cluster Free là gộp mọi loại và định nghĩa search tối đa 3 KB: M2 dùng 2, thứ ba để dành. Nhánh embedding 1024 chiều chỉ chạy ở Atlas local.
2. Free có 100 ops/s chung toàn cluster và tự pause sau 30 ngày không kết nối: ablation chạy ở local; trước khi demo hoặc bảo vệ, kết nối vào để cluster không bị pause.
3. RRF viết bằng Python, test bằng đơn vị; `$rankFusion` ghi lại là "chưa xác nhận trên Free".
4. Giá Flash 3.6/3.8 đổi ngày 2027-01-01; `gemini-3.5-flash-lite` ổn định hơn cho đường chính.
5. Groq gpt-oss: 8K TPM nên chỉ làm dự phòng cho `retrieval`.
6. Quota ngày cần bảng riêng (Mongo), throttler chỉ cho theo IP/phút; cả hai ở NestJS (spec:365).
7. Không dùng `guess_lexer` của Pygments.
8. Ngưỡng/thời gian chờ của lời lời gọi vùng xám và giá trị `numCandidates` đều là cấu hình, tinh chỉnh bằng số đo.

## 10. Việc cần thử thật trước khi khoá plan (cần khoá API hoặc Atlas, chủ repo làm)

1. Một lệnh `$vectorSearch` + `$search compound/filter(equals/in)` trên Atlas local `8.0.x` với index định nghĩa ở trên; xác nhận `queryable`, thời gian build, và điểm `$meta`.
2. Một lần `$rankFusion` trên Atlas local và trên cluster Free (nếu muốn bỏ RRF Python): kết quả "được/không".
3. RPM/RPD thật của `gemini-3.5-flash-lite`, `gemini-3.6-flash`, `gemini-embedding-2` ở AI Studio của chủ repo; số 8K TPM của Groq trên console.
4. `ThinkingConfig(thinking_level=...)` qua `generate_content` với từng model; usage cuối stream.
5. BM25 tiếng Việt: `lucene.standard` so với analyzer tuỳ chỉnh `icuFolding` trên đề mẫu; chọn bằng Recall@k.

## Danh sách URL đã đọc trong lượt này
https://www.mongodb.com/docs/atlas/atlas-vector-search/vector-search-stage/ ; https://www.mongodb.com/docs/vector-search/query/aggregation-stages/vector-search-stage.md ; https://www.mongodb.com/docs/manual/reference/operator/aggregation/rankfusion/ ; https://www.mongodb.com/docs/atlas/atlas-search/text/ ; https://www.mongodb.com/docs/atlas/atlas-search/analyzers/language/ ; https://www.mongodb.com/docs/atlas/atlas-search/field-types/string-type/ ; https://www.mongodb.com/docs/atlas/atlas-search/index-definitions/ ; https://www.mongodb.com/docs/atlas/reference/atlas-limits/ ; https://www.mongodb.com/docs/atlas/reference/free-shared-limitations.md ; https://www.mongodb.com/docs/vector-search/deployment/compatibility-limitations.md ; https://www.mongodb.com/docs/search/deployment/feature-compatibility/ ; https://hub.docker.com/v2/repositories/mongodb/mongodb-atlas-local/tags ; https://aistudio.google.com/docs/rate-limits ; https://aistudio.google.com/docs/pricing ; https://aistudio.google.com/docs/thinking ; https://aistudio.google.com/docs/tokens ; https://aistudio.google.com/docs/structured-output ; https://console.groq.com/docs/rate-limits ; https://console.groq.com/docs/structured-outputs ; https://huggingface.co/BAAI/bge-reranker-v2-m3 ; https://huggingface.co/AITeamVN/Vietnamese_Reranker ; https://huggingface.co/BAAI/bge-m3 ; https://docs.cohere.com/docs/rerank ; https://docs.cohere.com/docs/rate-limits ; https://docs.nestjs.com/security/rate-limiting ; https://www.anthropic.com/news/contextual-retrieval ; https://arxiv.org/abs/2403.14720 ; https://arxiv.org/abs/2601.07711 ; https://genai.owasp.org/llmrisk/llm01-prompt-injection/ ; https://docs.scipy.org/doc/scipy/reference/generated/scipy.stats.bootstrap.html ; https://scikit-learn.org/stable/modules/generated/sklearn.metrics.cohen_kappa_score.html ; https://docs.ragas.io/en/stable/concepts/metrics/available_metrics/faithfulness/ ; https://langfuse.com/docs/evaluation/evaluation-methods/scores-via-sdk ; https://langfuse.com/pricing ; https://github.com/tree-sitter/py-tree-sitter ; https://pygments.org/docs/lexers/ ; https://pypi.org/project/guesslang/ ; PyPI JSON và npm registry của các gói trong bảng. Tìm kiếm (chỉ đọc kết quả): RRF SIGIR 2009; Gemini rate limits; index limit Free.
