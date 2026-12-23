import { listZip, readEntry } from 'src/modules/check-config/zip-reader';
import { makeZip } from '../../test/helpers/make-zip';

const LIMITS = { maxEntries: 10, maxUncompressedBytes: 1024 };

describe('makeZip', () => {
  it.each([0, 8] as const)(
    'writes an entry readable with method %d',
    (method) => {
      const zip = makeZip({ 'a/b.txt': 'nội dung' }, { method });
      const entries = listZip(zip, LIMITS);
      expect(entries).toEqual([
        expect.objectContaining({
          name: 'a/b.txt',
          method,
          size: Buffer.byteLength('nội dung'),
        }),
      ]);
      expect(readEntry(zip, entries[0], 1024).toString()).toBe('nội dung');
    },
  );
});
