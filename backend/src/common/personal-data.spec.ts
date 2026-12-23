import { findPersonalData } from './personal-data';

describe('findPersonalData', () => {
  it.each([
    'sv.gia@example.com',
    'Hỏi thêm tại nguyễnvăn@example.com nhé',
    'nguyễnvăn@example.com'.normalize('NFD'),
  ])('finds an email in %s', (text) => {
    expect(findPersonalData(text)).toEqual(['email']);
  });

  it.each([
    '0912345678',
    '0912 345 678',
    '0912.345.678',
    '0912-345-678',
    '+84912345678',
    '+84 912 345 678',
    '0912345678ạ',
  ])('finds a phone number in %s', (text) => {
    expect(findPersonalData(text)).toEqual(['phone']);
  });

  it.each([
    'MSSV: 20201234',
    'MSSV là 2012345',
    'MSSV_2012345',
    'mssv 12345',
    'Mã số sinh viên: 123456789',
    'mã số sinh viên: 123456789'.normalize('NFD'),
    'mã sinh viên = 12345',
    'student id is 12345',
    '2012345',
  ])('finds a student id in %s', (text) => {
    expect(findPersonalData(text)).toEqual(['student_id']);
  });

  it('lists every kind once, in a fixed order', () => {
    expect(
      findPersonalData(
        'MSSV 20201234, MSSV 20201235, gọi 0912345678 hoặc a@example.com',
      ),
    ).toEqual(['email', 'phone', 'student_id']);
  });

  it.each([
    '',
    'Nộp trước 23:59, tối đa 10 điểm',
    'Mục 3.2, 90.000 đồng',
    'ngày 21/09/2026',
    '1.000.000 đồng',
  ])('finds nothing in %s', (text) => {
    expect(findPersonalData(text)).toEqual([]);
  });

  // Giới hạn đã biết (C10a): khoá lại để đổi mẫu là thấy.
  it('misses short ids with letters and numbers written as words', () => {
    expect(findPersonalData('SV1234')).toEqual([]);
    expect(findPersonalData('hai không một hai')).toEqual([]);
  });

  it('reports a plain 7-digit number as a student id', () => {
    expect(findPersonalData('n tối đa 1000000')).toEqual(['student_id']);
  });

  it.each(['a@', 'a', '1 ', 'MSSV '])(
    'stays fast on 8000 characters of %j',
    (piece) => {
      const text = piece.repeat(8000 / piece.length);
      const started = performance.now();
      findPersonalData(text);
      expect(performance.now() - started).toBeLessThan(100);
    },
  );
});
