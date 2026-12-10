import { Types } from 'mongoose';

type Doc = Record<string, any>;

// Kết quả giả của một Mongoose Query: gọi chuỗi được và await/exec được.
export function query<T>(result: T) {
  const q: any = {
    exec: () => Promise.resolve(result),
    then: (resolve: any, reject: any) =>
      Promise.resolve(result).then(resolve, reject),
  };
  for (const method of ['sort', 'skip', 'limit', 'populate', 'select']) {
    q[method] = () => q;
  }
  return q;
}

const sameId = (a: any, b: any) => String(a) === String(b);

const isOperator = (value: any) =>
  value?.constructor === Object &&
  Object.keys(value).some((key) => key.startsWith('$'));

const matchValue = (actual: any, expected: any) => {
  if (!isOperator(expected)) return sameId(actual, expected);
  return Object.entries(expected).every(([op, arg]: [string, any]) => {
    if (op === '$gt') return actual > arg;
    if (op === '$gte') return actual >= arg;
    if (op === '$ne') return !sameId(actual, arg);
    if (op === '$in') return arg.some((item: any) => sameId(actual, item));
    throw new Error(`fakeModel: unsupported operator ${op}`);
  });
};

const matches = (doc: Doc, filter: Doc = {}) =>
  Object.entries(filter).every(([key, value]) => matchValue(doc[key], value));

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
    query(docs.filter((doc) => matches(doc, filter))),
  );
  Model.findOne = jest.fn((filter) =>
    query(docs.find((doc) => matches(doc, filter)) ?? null),
  );
  Model.findById = jest.fn((id) =>
    query(docs.find((doc) => sameId(doc._id, id)) ?? null),
  );
  Model.exists = jest.fn((filter) => {
    const doc = docs.find((d) => matches(d, filter));
    return query(doc ? { _id: doc._id } : null);
  });
  Model.findByIdAndUpdate = jest.fn((id, update) => {
    const doc = docs.find((d) => sameId(d._id, id));
    if (doc) Object.assign(doc, update);
    return query(doc ?? null);
  });
  Model.updateOne = jest.fn((filter, update, options) => {
    const set = update.$set ?? update;
    const doc = docs.find((d) => matches(d, filter));
    if (doc) Object.assign(doc, set);
    else if (options?.upsert) docs.push({ ...filter, ...set });
    return query({ acknowledged: true });
  });
  Model.findByIdAndDelete = jest.fn((id) =>
    query(remove((doc) => sameId(doc._id, id))[0] ?? null),
  );
  Model.deleteMany = jest.fn((filter) =>
    query({ deletedCount: remove((doc) => matches(doc, filter)).length }),
  );
  Model.create = jest.fn(async (data: Doc) => {
    const doc = { _id: new Types.ObjectId().toHexString(), ...data };
    docs.push(doc);
    return { ...doc, toObject: () => ({ ...doc }) };
  });
  Model.aggregate = jest.fn(() => query([]));
  Model.insertMany = jest.fn(async (items: Doc[]) => items);
  return Model;
}

export const newId = () => new Types.ObjectId().toHexString();
