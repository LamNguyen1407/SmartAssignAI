import { resolveAssessmentConfig } from './assessment';

describe('resolveAssessmentConfig', () => {
  it('uses the documented defaults', () => {
    expect(resolveAssessmentConfig({})).toEqual({
      submissionViewMaxBytes: 1048576,
      maxSubmissions: 5,
    });
  });

  it('reads the two variables', () => {
    expect(
      resolveAssessmentConfig({
        SUBMISSION_VIEW_MAX_BYTES: ' 1 ',
        ASSESSMENT_MAX_SUBMISSIONS: '100',
      }),
    ).toEqual({ submissionViewMaxBytes: 1, maxSubmissions: 100 });
  });

  it.each([
    ['SUBMISSION_VIEW_MAX_BYTES', '0'],
    ['SUBMISSION_VIEW_MAX_BYTES', '1e3'],
    ['ASSESSMENT_MAX_SUBMISSIONS', '0'],
    ['ASSESSMENT_MAX_SUBMISSIONS', '101'],
    ['ASSESSMENT_MAX_SUBMISSIONS', '2.5'],
    ['ASSESSMENT_MAX_SUBMISSIONS', 'abc'],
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
