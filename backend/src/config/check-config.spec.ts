import { resolveCheckConfigLimits, zipUploadLimits } from './check-config';

describe('resolveCheckConfigLimits', () => {
  it('uses the documented defaults', () => {
    const defaults = {
      testZipMaxBytes: 10485760,
      zipMaxEntries: 2000,
      zipMaxUncompressedBytes: 20971520,
    };
    expect(resolveCheckConfigLimits({})).toEqual(defaults);
    expect(resolveCheckConfigLimits({ TEST_ZIP_MAX_BYTES: ' ' })).toEqual(
      defaults,
    );
  });

  it('reads the three variables', () => {
    expect(
      resolveCheckConfigLimits({
        TEST_ZIP_MAX_BYTES: '1024',
        TEST_ZIP_MAX_ENTRIES: '5',
        TEST_ZIP_MAX_UNCOMPRESSED_BYTES: '4096',
      }),
    ).toEqual({
      testZipMaxBytes: 1024,
      zipMaxEntries: 5,
      zipMaxUncompressedBytes: 4096,
    });
  });

  it('names every broken variable and no value', () => {
    expect.assertions(3);
    try {
      resolveCheckConfigLimits({
        TEST_ZIP_MAX_BYTES: 'abc',
        TEST_ZIP_MAX_ENTRIES: '0',
      });
    } catch (e) {
      expect(e.message).toContain('TEST_ZIP_MAX_BYTES');
      expect(e.message).toContain('TEST_ZIP_MAX_ENTRIES');
      expect(e.message).not.toContain('abc');
    }
  });
});

describe('zipUploadLimits', () => {
  it('allows one file of exactly the limit and long compile commands', () => {
    expect(zipUploadLimits({ testZipMaxBytes: 1024 })).toEqual({
      fileSize: 1024,
      files: 1,
      fields: 5,
      fieldSize: 8000,
      fieldNestingDepth: 0,
    });
  });
});
