# Môi trường dev bằng Docker Compose

`deploy/compose.dev.yml` chạy hạ tầng cho backend khi dev. Backend và frontend vẫn chạy trên máy.

| Service | Cổng | Vai trò |
| --- | --- | --- |
| `mongo` | `localhost:27017` | MongoDB Atlas local (`mongodb/mongodb-atlas-local:8.0.4`), hỗ trợ `$vectorSearch` và `$search` |
| `embed` | `localhost:8000` | Service cũ `test.py` (FastAPI): `/embed`, `/handle_file` (MiniLM, 384 chiều) |

Hai cổng chỉ mở trên `127.0.0.1` của máy (`deploy/compose.dev.yml`), vì `mongo` không bật xác thực: máy khác trong cùng mạng không kết nối được.

## Yêu cầu: Colima

Chạy container bằng [Colima](https://github.com/abiosoft/colima) (theo hướng dẫn cài trong tài liệu chính thức của Colima), cùng `docker` CLI và Compose plugin. Homebrew cài Compose nhưng không đăng ký nó làm plugin của `docker` (mục "Caveats" của `brew info docker-compose`), nên phải tạo liên kết vào `~/.docker/cli-plugins`:

```bash
brew install colima docker docker-compose
mkdir -p ~/.docker/cli-plugins
ln -sfn "$(brew --prefix)/opt/docker-compose/bin/docker-compose" ~/.docker/cli-plugins/docker-compose
docker compose version   # phải in ra phiên bản, không báo "'compose' is not a docker command"
colima start --cpu 4 --memory 8
docker context show   # phải in ra: colima
```

`mongodb-atlas-local` chạy cả `mongod` và `mongot`, còn image `embed` có torch, nên VM cần ít nhất 4 CPU và 8 GiB RAM (số đề xuất, chưa đo chính xác; VM mặc định 2 CPU/2 GiB dễ bị OOM). Đã có VM đang chạy với cấu hình nhỏ hơn thì tăng bằng `colima stop` rồi `colima start --cpu 4 --memory 8` (dữ liệu volume vẫn giữ); các project container khác trong VM sẽ bị dừng trong lúc đó, nên làm lúc không cần chúng.

Lần đầu build `embed` mất vài phút (torch bản CPU) và lần chạy đầu tải model Hugging Face về volume `hf-cache`.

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
  --eval '["metadatas", "cacheanswers"].forEach(c => db.getCollection(c).getSearchIndexes().forEach(i => print(c, i.name, i.status)))'
```

Cả ba index phải ở trạng thái `READY`. Lưu ý: `similarity: "cosine"` là giả định, vì định nghĩa index trên Atlas thật không có trong repo.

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

## Kiểu của `courseId` trong search index

`metadatas` và `cacheanswers` lưu `courseId` kiểu `ObjectId` (`backend/src/model/schemas/metadata.schema.ts:11`, `cacheAnswer.schema.ts:8`), nên index khai báo `courseId` là `objectId`. Mongoose không ép kiểu trong aggregate pipeline, nên backend tự đổi `courseId` sang `ObjectId` trước khi đưa vào filter của `$vectorSearch` và `$search` (hàm `courseFilter` trong `backend/src/modules/chat/chat.service.ts`, dùng ở `checkCache`, `queryVector`, `queryKeyword`). Trên stack local, filter bằng chuỗi trả về rỗng, chỉ `ObjectId` khớp. Kiểm tra dữ liệu và index của một môn: `docs/eval/runbook-a0.md` bước 4.4.
