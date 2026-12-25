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
    '0912\u00a0345\u00a0678',
    '0912\u202f345\u202f678',
    '0912  345  678',
    '(0912) 345 678',
    '(0912)-345-678',
    '0912–345–678',
    '84912345678',
    '84 912 345 678',
    '(+84) 912 345 678',
    '09-12-3456-78',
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
    'MSSV (123456)',
    'MSSV\u00a0–\u00a0123456',
    'Mã SV 123456',
    'mã sv: 123456',
    'Mã SV 123456'.normalize('NFD'),
    'MSSV của em là 12345',
    'MSSV của em là 12345'.normalize('NFD'),
    'mã số sinh viên của mình là: 12345',
    'Mã SV của tôi: 12345',
    'studentId=12345',
    'student_id=12345',
    'student_id: 12345',
    'student-id 12345',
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
    'Hạn nộp: 23:59 ngày 12/12/2026',
    'Hạn nộp: 23h59 ngày 12-12-2026',
    'Hạn nộp 08-12-2026 (23:59)',
    'Hạn nộp 08.12.2026 23h59',
    'Từ 05–09–2026 10:30 đến 06–09–2026 10:30',
    'Mục 3.2.1 (trang 12–15), phần 4.10',
    'Năm học 2025–2026, học kỳ 1 (2026)',
    'Thang điểm 0.5 – 1.0 – 1.5 – 2.0 – 2.5',
    'Trên 84 điểm (84/100) thì đạt, 84 – 95 là giỏi',
    'Python 3.12.4, Node 20.11.1, thư viện 0.10.2 (2026)',
    'MSSV gồm 7 chữ số, ghi MSSV (năm 2026) ở trang đầu',
    'Mã SV ghi ở trang 1, cột 2 (2026)',
    'MSSV của em ghi ở trang 12345',
    '84 123 456 789',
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

  it.each([
    'a@',
    'a',
    '1 ',
    'MSSV ',
    'MSSV(',
    '(',
    '0) (',
    '84',
    'MSSV của em ',
    'student_',
  ])('stays fast on 8000 characters of %j', (piece) => {
    const text = piece.repeat(8000 / piece.length);
    const started = performance.now();
    findPersonalData(text);
    expect(performance.now() - started).toBeLessThan(100);
  });
});
