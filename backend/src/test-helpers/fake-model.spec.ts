import { fakeModel, newId } from '../../test/helpers/fake-model';

describe('fakeModel', () => {
  it('findOneAndUpdate applies $inc and returns the new doc with new: true', async () => {
    const id = newId();
    const Model = fakeModel([{ _id: id, seq: 0 }]);
    await Model.findOneAndUpdate(
      { _id: id },
      { $inc: { seq: 1 } },
      { new: true },
    );
    const second = await Model.findOneAndUpdate(
      { _id: id },
      { $inc: { seq: 1 } },
      { new: true },
    );
    expect(second.seq).toBe(2);
    const before = await Model.findOneAndUpdate(
      { _id: id },
      { $inc: { seq: 1 } },
    );
    expect(before.seq).toBe(2);
    expect(Model.docs[0].seq).toBe(3);
  });

  it('findOneAndUpdate applies $set and returns null when nothing matches', async () => {
    const id = newId();
    const Model = fakeModel([{ _id: id, a: 1 }]);
    const updated = await Model.findOneAndUpdate(
      { _id: id },
      { $set: { a: 5 } },
      { new: true },
    );
    expect(updated.a).toBe(5);
    expect(
      await Model.findOneAndUpdate({ _id: newId() }, { $set: { a: 1 } }),
    ).toBeNull();
  });

  it('sort({version: -1}).limit(1) returns the highest version', async () => {
    const Model = fakeModel([{ version: 1 }, { version: 3 }, { version: 2 }]);
    const result = await Model.find({}).sort({ version: -1 }).limit(1);
    expect(result.map((d) => d.version)).toEqual([3]);
  });

  it('insertMany assigns increasing ids and one shared createdAt', async () => {
    const Model = fakeModel();
    const [a, b] = await Model.insertMany([{ n: 'a' }, { n: 'b' }]);
    expect(a._id).toBeDefined();
    expect(b._id).toBeDefined();
    expect(String(a._id) < String(b._id)).toBe(true);
    expect(a.createdAt).toEqual(b.createdAt);
    expect(await Model.find({})).toHaveLength(2);
  });

  it('sort({createdAt: -1, _id: -1}) puts the later id first on equal createdAt', async () => {
    const Model = fakeModel();
    const [a, b] = await Model.insertMany([{ n: 'a' }, { n: 'b' }]);
    const sorted = await Model.find({}).sort({ createdAt: -1, _id: -1 });
    expect(sorted.map((d) => d._id)).toEqual([b._id, a._id]);
  });

  it('records populate calls as jest.fn', async () => {
    const Model = fakeModel([{ a: 1 }]);
    const q = Model.find({});
    q.populate('courseId', 'name');
    expect(q.populate).toHaveBeenCalledWith('courseId', 'name');
    expect(jest.isMockFunction(q.populate)).toBe(true);
  });

  it('countDocuments counts matches', async () => {
    const Model = fakeModel([{ a: 1 }, { a: 2 }, { a: 1 }]);
    expect(await Model.countDocuments({ a: 1 })).toBe(2);
  });

  it('supports $lt, $lte and $exists', async () => {
    const Model = fakeModel([{ n: 1 }, { n: 2, tag: 'x' }, { n: 3 }]);
    expect(await Model.find({ n: { $lt: 3 } })).toHaveLength(2);
    expect(await Model.find({ n: { $lte: 3 } })).toHaveLength(3);
    expect(await Model.find({ tag: { $exists: true } })).toHaveLength(1);
    expect(await Model.find({ tag: { $exists: false } })).toHaveLength(2);
  });

  it('matches a missing field with null, as MongoDB does', async () => {
    const Model = fakeModel([{ a: 1 }, { a: 1, n: null }, { a: 1, n: 0 }]);
    expect(await Model.find({ n: null })).toHaveLength(2);
    expect(await Model.find({ n: { $in: [0, null] } })).toHaveLength(3);
    expect(await Model.find({ n: { $ne: null } })).toHaveLength(1);
  });

  it('follows MongoDB for limit(0) and skip(0), and skips then limits', async () => {
    const Model = fakeModel([{ n: 1 }, { n: 2 }, { n: 3 }]);
    expect(await Model.find({}).limit(0)).toHaveLength(3);
    expect(await Model.find({}).skip(0)).toHaveLength(3);
    const page = await Model.find({}).skip(1).limit(1);
    expect(page.map((d) => d.n)).toEqual([2]);
  });

  it('updateOne reports matchedCount and modifiedCount', async () => {
    const Model = fakeModel([{ a: 1 }]);
    expect(await Model.updateOne({ a: 1 }, { $set: { a: 2 } })).toMatchObject({
      matchedCount: 1,
      modifiedCount: 1,
    });
    expect(await Model.updateOne({ a: 99 }, { $set: { a: 2 } })).toMatchObject({
      matchedCount: 0,
      modifiedCount: 0,
    });
  });

  it('applies $setOnInsert only when upsert inserts', async () => {
    const Model = fakeModel();
    const upsert = () =>
      Model.updateOne(
        { k: 1 },
        { $setOnInsert: { count: 0 } },
        { upsert: true },
      );
    await upsert();
    expect(Model.docs).toMatchObject([{ k: 1, count: 0 }]);
    Model.docs[0].count = 5;
    await upsert();
    expect(Model.docs).toMatchObject([{ k: 1, count: 5 }]);
  });

  it('create and upsert give the doc an _id and timestamps, keeping given values', async () => {
    const Model = fakeModel();
    const stamped = {
      _id: expect.any(String),
      createdAt: expect.any(Date),
      updatedAt: expect.any(Date),
    };
    expect(await Model.create({ n: 1 })).toMatchObject({ n: 1, ...stamped });
    await Model.updateOne(
      { n: 2 },
      { $setOnInsert: { tag: 'x' } },
      { upsert: true },
    );
    expect(Model.docs[1]).toEqual({ n: 2, tag: 'x', ...stamped });

    const createdAt = new Date('2026-12-11T08:00:00.000Z');
    const given = { _id: newId(), createdAt, updatedAt: createdAt };
    expect(await Model.create({ ...given })).toMatchObject(given);
    await Model.updateOne(
      { n: 3 },
      { $setOnInsert: { createdAt } },
      { upsert: true },
    );
    expect(Model.docs[3].createdAt).toBe(createdAt);
  });

  it('fills _id and equal timestamps like Mongoose', async () => {
    const Model = fakeModel();
    await Model.updateOne(
      { k: 1 },
      { $setOnInsert: { count: 0 } },
      { upsert: true },
    );
    await Model.create({ k: 2 });
    for (const doc of Model.docs) {
      expect(doc).toMatchObject({
        _id: expect.stringMatching(/^[0-9a-f]{24}$/),
        createdAt: expect.any(Date),
        updatedAt: doc.createdAt,
      });
    }
  });

  it('applies $push and $set on a path inside an array', async () => {
    const Model = fakeModel([{ k: 1, items: [{ n: 1, at: null }] }]);
    await Model.updateOne(
      { k: 1 },
      { $set: { 'items.0.at': 'x' }, $push: { items: { n: 2, at: null } } },
    );
    expect(Model.docs[0].items).toEqual([
      { n: 1, at: 'x' },
      { n: 2, at: null },
    ]);
  });

  it('matches $or and array fields by element', async () => {
    const Model = fakeModel([
      { s: 'open', ids: ['a'] },
      { s: 'draft', ids: ['b', 'c'] },
      { s: 'draft', ids: ['d'] },
    ]);
    const found = await Model.find({ $or: [{ s: 'open' }, { ids: 'c' }] });
    expect(found).toHaveLength(2);
  });

  it('updateMany changes every match, through dotted paths and $unset', async () => {
    const Model = fakeModel([
      { p: { f: { id: 'a' } }, readAt: 1 },
      { p: { f: { id: 'a' } } },
      { p: { f: { id: 'b' } }, readAt: 1 },
      { p: { f: null }, readAt: 1 },
      { readAt: 1 },
    ]);
    const amend = () =>
      Model.updateMany(
        { 'p.f.id': 'a' },
        { $set: { 'p.f': null, 'p.note': 'x' }, $unset: { readAt: 1 } },
      );
    expect(await amend()).toMatchObject({ matchedCount: 2 });
    expect(Model.docs).toEqual([
      { p: { f: null, note: 'x' } },
      { p: { f: null, note: 'x' } },
      { p: { f: { id: 'b' } }, readAt: 1 },
      { p: { f: null }, readAt: 1 },
      { readAt: 1 },
    ]);
    expect(await amend()).toMatchObject({ matchedCount: 0 });
  });
});
