import { resolveAssessmentConfig } from './assessment';

describe('resolveAssessmentConfig', () => {
  it('uses the documented defaults', () => {
    expect(resolveAssessmentConfig({})).toEqual({
      submissionViewMaxBytes: 1048576,
      maxSubmissions: 5,
      bulkMaxBytes: 20971520,
      bulkMaxEntries: 2000,
      bulkMaxUncompressedBytes: 52428800,
      bulkMaxStudents: 200,
      bulkMaxFileBytes: 262144,
    });
  });

  it('reads every variable', () => {
    expect(
      resolveAssessmentConfig({
        SUBMISSION_VIEW_MAX_BYTES: ' 1 ',
        ASSESSMENT_MAX_SUBMISSIONS: '100',
        BULK_MAX_BYTES: '2',
        BULK_MAX_ENTRIES: '3',
        BULK_MAX_UNCOMPRESSED_BYTES: '4',
        BULK_MAX_STUDENTS: '5',
        BULK_MAX_FILE_BYTES: '6',
      }),
    ).toEqual({
      submissionViewMaxBytes: 1,
      maxSubmissions: 100,
      bulkMaxBytes: 2,
      bulkMaxEntries: 3,
      bulkMaxUncompressedBytes: 4,
      bulkMaxStudents: 5,
      bulkMaxFileBytes: 6,
    });
  });

  it.each([
    ['SUBMISSION_VIEW_MAX_BYTES', '0'],
    ['SUBMISSION_VIEW_MAX_BYTES', '1e3'],
    ['ASSESSMENT_MAX_SUBMISSIONS', '0'],
    ['ASSESSMENT_MAX_SUBMISSIONS', '101'],
    ['ASSESSMENT_MAX_SUBMISSIONS', '2.5'],
    ['ASSESSMENT_MAX_SUBMISSIONS', 'abc'],
    ['BULK_MAX_BYTES', '0'],
    ['BULK_MAX_ENTRIES', '-1'],
    ['BULK_MAX_UNCOMPRESSED_BYTES', '50MB'],
    ['BULK_MAX_STUDENTS', '1.5'],
    ['BULK_MAX_FILE_BYTES', 'x'],
  ])('refuses %s=%s', (name, value) => {
    expect(() => resolveAssessmentConfig({ [name]: value })).toThrow(name);
  });

  it('names every broken variable in one error', () => {
    expect(() =>
      resolveAssessmentConfig({
        SUBMISSION_VIEW_MAX_BYTES: 'x',
        ASSESSMENT_MAX_SUBMISSIONS: 'y',
      }),
    ).toThrow(/SUBMISSION_VIEW_MAX_BYTES, ASSESSMENT_MAX_SUBMISSIONS/);
  });
});
