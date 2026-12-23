import { readContractJson } from '../../../test/helpers/contract-fixtures';
import { assignmentSeed } from '../../../test/helpers/check-config-app';
import { newId } from '../../../test/helpers/fake-model';
import {
  buildAssessmentRequest,
  buildSelfCheckSnapshot,
  contentKeyOf,
} from './self-check-snapshot';
import { canonicalJson, sha256Hex } from './snapshot-hash';

const F1 = readContractJson('ai-contract/assessment-request.json');

const assignment = (fields: object = {}): any =>
  assignmentSeed({
    _id: F1.assignmentId,
    courseId: newId(),
    compileCommand: F1.compileCommand,
    submitFiles: F1.submitFiles,
    rules: F1.rules,
    ...fields,
  });
const starterDoc: any = F1.starter;
const group = (fields: object = {}): any => ({
  _id: F1.testGroups[0].groupId,
  name: 'Ví dụ trong đề',
  visibility: 'public',
  kind: 'io',
  compileCommand: null,
  compare: 'trim',
  storageId: F1.testGroups[0].storageId,
  ...fields,
});

describe('canonicalJson', () => {
  it('sorts object keys at every level, keeps arrays, drops undefined', () => {
    expect(canonicalJson({ b: 1, a: [{ d: 1, c: 2 }], x: undefined })).toBe(
      '{"a":[{"c":2,"d":1}],"b":1}',
    );
    expect(canonicalJson([3, null, 'ế'])).toBe('[3,null,"ế"]');
  });
});

describe('sha256Hex', () => {
  it('hashes text and bytes the same way', () => {
    const abc =
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
    expect(sha256Hex('abc')).toBe(abc);
    expect(sha256Hex(Buffer.from('abc'))).toBe(abc);
  });
});

describe('buildSelfCheckSnapshot', () => {
  const hash = (snapshot: object) => sha256Hex(canonicalJson(snapshot));
  const base = hash(
    buildSelfCheckSnapshot(assignment(), starterDoc, [group()]),
  );

  it.each([
    [
      'the compile command',
      () =>
        buildSelfCheckSnapshot(
          assignment({ compileCommand: 'g++ -o a charging.cpp' }),
          starterDoc,
          [group()],
        ),
    ],
    [
      'the zip of a test group',
      () =>
        buildSelfCheckSnapshot(assignment(), starterDoc, [
          group({ storageId: newId() }),
        ]),
    ],
    [
      'the rules',
      () =>
        buildSelfCheckSnapshot(
          assignment({
            rules: { allowedIncludes: [], bannedPatterns: ['goto'] },
          }),
          starterDoc,
          [group()],
        ),
    ],
    [
      'the starter kit',
      () => buildSelfCheckSnapshot(assignment(), null, [group()]),
    ],
  ])('gives another hash when %s changes', (_, build) => {
    expect(hash(build())).not.toBe(base);
  });

  it('gives the same hash for the same configuration', () => {
    expect(
      hash(buildSelfCheckSnapshot(assignment(), starterDoc, [group()])),
    ).toBe(base);
  });

  it('leaves hidden groups out', () => {
    const snapshot = buildSelfCheckSnapshot(assignment(), starterDoc, [
      group(),
      group({ _id: newId(), visibility: 'hidden' }),
    ]);
    expect(snapshot.testGroups.map((g) => g.groupId)).toEqual([
      F1.testGroups[0].groupId,
    ]);
  });

  it('keeps the own command of a group', () => {
    const command = 'g++ -o driver driver.cpp charging.cpp';
    const snapshot = buildSelfCheckSnapshot(assignment(), null, [
      group({ kind: 'driver', compileCommand: command }),
    ]);
    expect(snapshot.testGroups[0].compileCommand).toBe(command);
  });

  it('cuts the starter file name to 255 characters without splitting one', () => {
    const snapshot = buildSelfCheckSnapshot(
      assignment(),
      { ...starterDoc, filename: '😀'.repeat(300) },
      [],
    );
    expect(snapshot.starter.filename).toBe('😀'.repeat(255));
  });
});

describe('contentKeyOf', () => {
  const a = { name: 'a.cpp', sha256: '1'.repeat(64) };
  const b = { name: 'b.h', sha256: '2'.repeat(64) };

  it('ignores the order of the files', () => {
    expect(contentKeyOf([a, b], 'h')).toBe(contentKeyOf([b, a], 'h'));
    expect(contentKeyOf([a, b], 'h')).toBe(
      sha256Hex(`a.cpp:${a.sha256}\nb.h:${b.sha256}\nh`),
    );
  });

  it('changes with one byte of a file hash and with the snapshot', () => {
    const key = contentKeyOf([a, b], 'h');
    const changed = { ...b, sha256: '3' + b.sha256.slice(1) };
    expect(contentKeyOf([a, changed], 'h')).not.toBe(key);
    expect(contentKeyOf([a, b], 'other')).not.toBe(key);
  });
});

describe('buildAssessmentRequest', () => {
  it('builds F-M4-1 from a stored submission', () => {
    const submission: any = {
      _id: F1.submissionId,
      assignmentId: F1.assignmentId,
      mode: 'self_check',
      studentRef: F1.studentRef,
      files: F1.files,
      snapshot: buildSelfCheckSnapshot(assignment(), starterDoc, [group()]),
    };
    expect(buildAssessmentRequest(submission)).toEqual(F1);
  });
});
