# Môi trường dev bằng Docker Compose

`deploy/compose.dev.yml` chạy hạ tầng cho backend khi dev. Backend và frontend vẫn chạy trên máy.

| Service | Cổng | Vai trò |
| --- | --- | --- |
| `mongo` | `localhost:27017` | MongoDB Atlas local (`mongodb/mongodb-atlas-local:8.0.4`), hỗ trợ `$vectorSearch` và `$search` |
| `embed` | `localhost:8000` | Service cũ `test.py` (FastAPI): `/embed`, `/handle_file` (MiniLM, 384 chiều) |

Cần Docker và Docker Compose. Lần đầu build `embed` mất vài phút (torch bản CPU) và lần chạy đầu tải model Hugging Face về volume `hf-cache`.

## Khởi động

```bash
docker compose -f deploy/compose.dev.yml up -d --build
docker compose -f deploy/compose.dev.yml ps   # mongo phải ở trạng thái healthy
```

## Tạo search index

Chạy từ gốc repo. Thay `<db>` bằng tên database của backend. Chạy lại bao nhiêu lần cũng được: index đã có thì bỏ qua.

```bash
docker compose -f deploy/compose.dev.yml exec mongo \
  mongosh "mongodb://localhost:27017/<db>?directConnection=true" \
  /docker-entrypoint-initdb.d/scripts/search-indexes.js
```

Script tạo `vector_cache` (collection `cacheanswers`), `vector_index` và `full_text_search` (collection `metadatas`). Index cần vài giây để `READY`; kiểm tra:

```bash
docker compose -f deploy/compose.dev.yml exec mongo \
  mongosh "mongodb://localhost:27017/<db>?directConnection=true" --quiet \
  --eval 'db.metadatas.getSearchIndexes().forEach(i => print(i.name, i.status))'
```

Lưu ý: `similarity: "cosine"` là giả định, vì định nghĩa index trên Atlas thật không có trong repo.

## Biến môi trường cho backend

Chỉ ghi tên biến và dạng giá trị; đặt vào file `.env` của backend (không commit).

- `MONGODB_URI=mongodb://localhost:27017/<db>?directConnection=true`
- `API_EMBEDDINGS=http://localhost:8000/embed`
- `API_HANDLE_FILE=http://localhost:8000/handle_file`

## Dừng và xoá dữ liệu

```bash
docker compose -f deploy/compose.dev.yml down      # dừng, giữ dữ liệu (volume)
docker compose -f deploy/compose.dev.yml down -v   # dừng và xoá volume: mongo-data, mongo-config, hf-cache
```

Search index nằm trong container (không trong volume), nên sau mỗi lần `down` (kể cả không `-v`) phải chạy lại script tạo index; dữ liệu collection vẫn còn.
