// Tạo ba search index của bản cũ trên Atlas local. Chạy lại an toàn: index đã có thì bỏ qua.
//   docker compose -f deploy/compose.dev.yml exec mongo \
//     mongosh "mongodb://localhost:27017/<db>?directConnection=true" /docker-entrypoint-initdb.d/scripts/search-indexes.js
//
// Nguồn định nghĩa: truy vấn trong backend/src/modules/chat/chat.service.ts
//   vector_cache      (hàm checkCache)   trên collection cacheanswers
//   vector_index      (hàm queryVector)  trên collection metadatas
//   full_text_search  (hàm queryKeyword) trên collection metadatas
// Tên collection là số nhiều chữ thường của tên class (Mongoose, không đặt `collection`):
//   Metadata -> metadatas (metadata.schema.ts), CacheAnswer -> cacheanswers (cacheAnswer.schema.ts).
//
// GIẢ ĐỊNH: định nghĩa index trên Atlas thật không nằm trong repo, nên `similarity: "cosine"` và
// `numDimensions: 384` (MiniLM của test.py) được suy ra từ code, chưa đối chiếu với index đang chạy.
// `courseId` là objectId vì schema lưu ObjectId; backend đổi courseId sang ObjectId trước khi lọc
// (hàm courseFilter trong chat.service.ts), vì Mongoose không ép kiểu trong aggregate pipeline.

const vectorDefinition = {
  fields: [
    { type: 'vector', path: 'embedding', numDimensions: 384, similarity: 'cosine' },
    { type: 'filter', path: 'courseId' },
  ],
};

const fullTextDefinition = {
  mappings: {
    dynamic: false,
    fields: {
      text: { type: 'string' },
      metadata: { type: 'document', fields: { H3: { type: 'string' } } },
      courseId: { type: 'objectId' },
    },
  },
};

const wanted = [
  { collection: 'cacheanswers', name: 'vector_cache', type: 'vectorSearch', definition: vectorDefinition },
  { collection: 'metadatas', name: 'vector_index', type: 'vectorSearch', definition: vectorDefinition },
  { collection: 'metadatas', name: 'full_text_search', type: 'search', definition: fullTextDefinition },
];

for (const { collection, name, type, definition } of wanted) {
  // createSearchIndex yêu cầu collection tồn tại.
  if (!db.getCollectionNames().includes(collection)) db.createCollection(collection);
  const exists = db.getCollection(collection).getSearchIndexes().some((i) => i.name === name);
  if (exists) {
    print(`skip   ${collection}.${name} (đã có)`);
    continue;
  }
  db.getCollection(collection).createSearchIndex({ name, type, definition });
  print(`create ${collection}.${name}`);
}
