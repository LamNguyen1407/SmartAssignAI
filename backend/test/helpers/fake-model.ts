import { Types } from 'mongoose';

type Doc = Record<string, any>;

const compareValues = (a: any, b: any) => {
  if (a === b) return 0;
  if (a === undefined || a === null) return -1;
  if (b === undefined || b === null) return 1;
  if (a instanceof Date && b instanceof Date) {
    return a.getTime() - b.getTime();
  }
  if (typeof a === 'number' && typeof b === 'number') return a < b ? -1 : 1;
  const x = String(a);
  const y = String(b);
  return x < y ? -1 : x > y ? 1 : 0;
};

// Kết quả giả của một Mongoose Query: gọi chuỗi được và await/exec được.
// sort/skip/limit áp dụng khi kết quả là mảng, theo nghĩa của MongoDB:
// limit(0) = không giới hạn, skip(0) = không bỏ.
export function query<T>(result: T) {
  let current: any = result;
  const q: any = {
    exec: () => Promise.resolve(current),
    then: (resolve: any, reject: any) =>
      Promise.resolve(current).then(resolve, reject),
  };
  q.sort = jest.fn((spec: Record<string, 1 | -1> = {}) => {
    if (Array.isArray(current)) {
      const keys = Object.entries(spec);
      current = [...current].sort((a, b) => {
        for (const [key, dir] of keys) {
          const c = compareValues(a[key], b[key]);
          if (c !== 0) return dir < 0 ? -c : c;
        }
        return 0;
      });
    }
    return q;
  });
  q.skip = jest.fn((n: number) => {
    if (Array.isArray(current) && n > 0) current = current.slice(n);
    return q;
  });
  q.limit = jest.fn((n: number) => {
    if (Array.isArray(current) && n > 0) current = current.slice(0, n);
    return q;
  });
  for (const method of ['populate', 'select', 'lean']) {
    q[method] = jest.fn(() => q);
  }
  return q;
}

// Mongoose thật ném CastError khi _id không phải ObjectId hợp lệ.
const invalidId = (id: any) =>
  typeof id === 'string' && !/^[0-9a-f]{24}$/i.test(id);

const rejected = (id: any) => {
  const error = Object.assign(
    new Error(`Cast to ObjectId failed for value "${id}"`),
    { name: 'CastError' },
  );
  return {
    ...query(undefined),
    exec: () => Promise.reject(error),
    then: (resolve: any, reject: any) =>
      Promise.reject(error).then(resolve, reject),
  };
};

// Như MongoDB: `null` khớp cả field thiếu, ngày so tới mili giây.
const sameId = (a: any, b: any) =>
  a instanceof Date && b instanceof Date
    ? a.getTime() === b.getTime()
    : String(a ?? null) === String(b ?? null);

const isOperator = (value: any) =>
  value?.constructor === Object &&
  Object.keys(value).some((key) => key.startsWith('$'));

const matchValue = (actual: any, expected: any) => {
  // Như MongoDB: so với mảng là so với từng phần tử.
  if (Array.isArray(actual) && !isOperator(expected)) {
    return actual.some((item) => sameId(item, expected));
  }
  if (!isOperator(expected)) return sameId(actual, expected);
  return Object.entries(expected).every(([op, arg]: [string, any]) => {
    if (op === '$gt') return actual > arg;
    if (op === '$gte') return actual >= arg;
    if (op === '$lt') return actual < arg;
    if (op === '$lte') return actual <= arg;
    if (op === '$exists') return (actual !== undefined) === arg;
    if (op === '$ne') return !matchValue(actual, arg);
    if (op === '$in') return arg.some((item: any) => sameId(actual, item));
    throw new Error(`fakeModel: unsupported operator ${op}`);
  });
};

// Đường dẫn có chấm (`payload.faq.id`) như MongoDB; phần tử mảng theo chỉ số (`items.0.at`).
const parentOf = (doc: Doc, path: string): [Doc | undefined, string] => {
  const keys = path.split('.');
  const last = keys.pop();
  return [keys.reduce((at, key) => at?.[key], doc), last];
};
const valueAt = (doc: Doc, path: string) => {
  const [parent, key] = parentOf(doc, path);
  return parent?.[key];
};

// Chỉ hỗ trợ $set, $unset, $push, $addToSet và $inc ($setOnInsert chỉ có tác dụng khi upsert chèn); không có toán tử thì coi như $set.
const applyUpdate = (doc: Doc, update: Doc) => {
  const hasOperator = Object.keys(update).some((k) => k.startsWith('$'));
  if (!hasOperator) {
    Object.assign(doc, update);
    return;
  }
  for (const [op, fields] of Object.entries<any>(update)) {
    if (op === '$set') {
      for (const [path, v] of Object.entries(fields)) {
        const [parent, key] = parentOf(doc, path);
        parent[key] = v;
      }
    } else if (op === '$push') {
      for (const [k, v] of Object.entries(fields)) {
        doc[k] = [...(doc[k] ?? []), v];
      }
    } else if (op === '$addToSet') {
      for (const [k, v] of Object.entries(fields)) {
        if (!matchValue(doc[k] ?? [], v)) doc[k] = [...(doc[k] ?? []), v];
      }
    } else if (op === '$unset') {
      for (const path of Object.keys(fields)) {
        const [parent, key] = parentOf(doc, path);
        if (parent) delete parent[key];
      }
    } else if (op === '$inc') {
      for (const [k, v] of Object.entries<number>(fields)) {
        doc[k] = (doc[k] ?? 0) + v;
      }
    } else if (op !== '$setOnInsert')
      throw new Error(`fakeModel: unsupported update operator ${op}`);
  }
};

const matches = (doc: Doc, filter: Doc = {}): boolean =>
  Object.entries(filter).every(([key, value]) =>
    key === '$or'
      ? (value as Doc[]).some((sub) => matches(doc, sub))
      : matchValue(valueAt(doc, key), value),
  );

// `_id` và dấu thời gian mà Mongoose tự thêm khi chèn.
const stamps = () => {
  const now = new Date();
  return {
    _id: new Types.ObjectId().toHexString(),
    createdAt: now,
    updatedAt: now,
  };
};

// Mongoose Model giả lưu trong bộ nhớ, chỉ đủ cho các truy vấn backend đang dùng.
export function fakeModel(docs: Doc[] = []) {
  const Model: any = jest.fn().mockImplementation((data: Doc) => {
    const doc = { _id: new Types.ObjectId().toHexString(), ...data };
    return {
      ...doc,
      save: jest.fn(async () => {
        docs.push(doc);
        return doc;
      }),
    };
  });
  const remove = (predicate: (doc: Doc) => boolean) => {
    const removed = docs.filter(predicate);
    removed.forEach((doc) => docs.splice(docs.indexOf(doc), 1));
    return removed;
  };

  Model.docs = docs;
  Model.find = jest.fn((filter) =>
    invalidId(filter?._id)
      ? rejected(filter._id)
      : query(docs.filter((doc) => matches(doc, filter))),
  );
  Model.findOne = jest.fn((filter) =>
    invalidId(filter?._id)
      ? rejected(filter._id)
      : query(docs.find((doc) => matches(doc, filter)) ?? null),
  );
  Model.findById = jest.fn((id) =>
    invalidId(id)
      ? rejected(id)
      : query(docs.find((doc) => sameId(doc._id, id)) ?? null),
  );
  Model.exists = jest.fn((filter) => {
    if (invalidId(filter?._id)) return rejected(filter._id);
    const doc = docs.find((d) => matches(d, filter));
    return query(doc ? { _id: doc._id } : null);
  });
  Model.findByIdAndUpdate = jest.fn((id, update) => {
    if (invalidId(id)) return rejected(id);
    const doc = docs.find((d) => sameId(d._id, id));
    if (doc) Object.assign(doc, update);
    return query(doc ?? null);
  });
  Model.updateOne = jest.fn((filter, update, options) => {
    const doc = docs.find((d) => matches(d, filter));
    if (doc) {
      applyUpdate(doc, update);
      return query({ acknowledged: true, matchedCount: 1, modifiedCount: 1 });
    }
    if (options?.upsert) {
      const { $setOnInsert, ...rest } = update;
      docs.push({
        ...stamps(),
        ...filter,
        ...$setOnInsert,
        ...(rest.$set ?? rest),
      });
      return query({
        acknowledged: true,
        matchedCount: 0,
        modifiedCount: 0,
        upsertedCount: 1,
      });
    }
    return query({ acknowledged: true, matchedCount: 0, modifiedCount: 0 });
  });
  Model.updateMany = jest.fn((filter, update) => {
    const matched = docs.filter((doc) => matches(doc, filter));
    matched.forEach((doc) => applyUpdate(doc, update));
    return query({
      acknowledged: true,
      matchedCount: matched.length,
      modifiedCount: matched.length,
    });
  });
  // Chỉ hỗ trợ updateOne và `ordered: false`: op lỗi không chặn op sau, lỗi gom vào
  // `writeErrors`, `code` là của lỗi đầu tiên (như MongoBulkWriteError).
  Model.bulkWrite = jest.fn(async (ops: Doc[], options?: Doc) => {
    if (options?.ordered !== false) {
      throw new Error('fakeModel: bulkWrite supports only ordered: false');
    }
    const writeErrors: any[] = [];
    for (const { updateOne: op } of ops) {
      try {
        await Model.updateOne(op.filter, op.update, {
          upsert: op.upsert,
        }).exec();
      } catch (error) {
        writeErrors.push(error);
      }
    }
    if (writeErrors.length > 0) {
      throw Object.assign(new Error(writeErrors[0].message), {
        code: writeErrors[0].code,
        writeErrors,
      });
    }
  });
  Model.findOneAndUpdate = jest.fn((filter, update, options) => {
    if (invalidId(filter?._id)) return rejected(filter._id);
    const doc = docs.find((d) => matches(d, filter));
    if (!doc) return query(null);
    const before = { ...doc };
    applyUpdate(doc, update);
    return query(options?.new ? doc : before);
  });
  Model.countDocuments = jest.fn((filter) =>
    query(docs.filter((doc) => matches(doc, filter)).length),
  );
  Model.findByIdAndDelete = jest.fn((id) =>
    invalidId(id)
      ? rejected(id)
      : query(remove((doc) => sameId(doc._id, id))[0] ?? null),
  );
  Model.deleteMany = jest.fn((filter) =>
    query({ deletedCount: remove((doc) => matches(doc, filter)).length }),
  );
  Model.create = jest.fn(async (data: Doc) => {
    const doc = { ...stamps(), ...data };
    docs.push(doc);
    return { ...doc, toObject: () => ({ ...doc }) };
  });
  Model.aggregate = jest.fn(() => query([]));
  // Mongoose gán _id tăng dần theo thứ tự mảng và một createdAt chung cho cả lô.
  Model.insertMany = jest.fn(async (items: Doc[]) => {
    const createdAt = new Date();
    const saved = items.map((item) => ({
      _id: new Types.ObjectId().toHexString(),
      createdAt,
      updatedAt: createdAt,
      ...item,
    }));
    docs.push(...saved);
    return saved;
  });
  return Model;
}

export const newId = () => new Types.ObjectId().toHexString();
