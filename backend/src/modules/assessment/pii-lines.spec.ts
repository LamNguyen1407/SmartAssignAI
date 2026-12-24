import {
  findPiiLines,
  normalizeForPii,
  piiTermsFromLabel,
  piiTermsFromUser,
} from './pii-lines';

const NAME = 'Sinh Viên Mẫu';
const user = (fields: object = {}) => ({
  name: NAME,
  username: 'mau',
  email: 'mau@example.com',
  phoneNumber: null,
  ...fields,
});
const linesOf = (content: string, terms: string[] = []) =>
  findPiiLines([{ name: 'a.cpp', content }], terms)['a.cpp'] ?? [];

describe('normalizeForPii', () => {
  it.each([
    ['  SINH_VIEN--Mẫu\t', 'sinh vien mau'],
    ['Đặng đ', 'dang d'],
    [NAME.normalize('NFD'), 'sinh vien mau'],
    ['// --- //', ''],
  ])('turns %j into %j', (text, expected) => {
    expect(normalizeForPii(text)).toBe(expected);
  });
});

describe('piiTermsFromUser', () => {
  it('takes the full name, a long username, the email name and long digit runs', () => {
    const terms = piiTermsFromUser(
      user({
        username: 'sv.mau01',
        email: 'mau.0000001@example.com',
        phoneNumber: '+84 000000002',
      }),
    );
    expect([...terms].sort()).toEqual([
      '000000002',
      '0000001',
      'mau 0000001',
      'sinh vien mau',
      'sv mau01',
    ]);
  });

  it('skips a one-word name and short account names', () => {
    expect(piiTermsFromUser(user({ name: 'Mẫu' }))).toEqual([]);
  });
});

describe('piiTermsFromLabel', () => {
  it('takes the label, its digits, its words and every run of words', () => {
    expect(piiTermsFromLabel('0000001_Sinh_Vien_Mau').sort()).toEqual([
      '0000001',
      '0000001 sinh vien mau',
      'sinh vien',
      'sinh vien mau',
      'vien mau',
    ]);
  });

  it('takes no run of single letters', () => {
    expect(piiTermsFromLabel('0000001_Le_Y_Nhu')).toContain('le y');
    const terms = piiTermsFromLabel('Nhom_A_B_C');
    expect(terms).toContain('nhom a');
    expect(terms).not.toContain('a b');
    expect(terms).not.toContain('a b c');
  });

  it.each(['file_', 'onlinetext_'])(
    'drops the LMS suffix assignsubmission_%s',
    (suffix) => {
      const terms = piiTermsFromLabel(
        `Sinh Vien Mau_0000001_assignsubmission_${suffix}`,
      );
      expect(terms).toContain('sinh vien mau');
      expect(terms.join()).not.toContain('assignsubmission');
    },
  );

  it('gives nothing for a label without a usable part', () => {
    expect(piiTermsFromLabel('sv-1')).toEqual([]);
    expect(piiTermsFromLabel('__')).toEqual([]);
  });
});

describe('findPiiLines', () => {
  it('finds the name with or without accents, in any case', () => {
    const content = [
      `// Họ tên: ${NAME}`,
      'int a;',
      '// SINH_VIEN_MAU',
      '/* sinh vien mau */',
      `string s = "${NAME}";`,
      'int mau = 1;',
      'int sinhvienmau;',
    ].join('\n');
    expect(linesOf(content, piiTermsFromUser(user()))).toEqual([1, 3, 4, 5, 7]);
  });

  it('finds a student id next to letters, but not inside a longer number', () => {
    const content = [
      'int x = 10000012;',
      '// ma 0000001',
      '// SV0000001',
      'int sv0000001a;',
      'int y = 00000011;',
      'int z = 10000001;',
    ].join('\n');
    for (const terms of [
      piiTermsFromUser(user({ username: '0000001' })),
      piiTermsFromLabel('sv0000001'),
    ]) {
      expect(linesOf(content, terms)).toEqual([2, 3, 4]);
    }
  });

  it('finds the student of a class folder by name', () => {
    const terms = piiTermsFromLabel('0000001_Sinh_Vien_Mau');
    expect(linesOf(`int a;\n// Bai cua ${NAME}`, terms)).toEqual([2]);
  });

  // Họ tên không bắt đầu bằng một nhãn danh tính, nên chỉ term của tên bắt được các dòng này.
  it.each([
    '0000001_NguyenVanMau',
    '0000001_NguyễnVănMẫu',
    'NGUYENVANMAU_0000001',
    'nguyenvanmau',
    '0000001NguyenVanMau',
    '0000001_NguyenVanMau_BTL',
    'BTL_NguyenVanMau_0000001',
    '0000001_nguyenvanmau_btl',
    'NguyenVanMau_TranThiMau',
  ])('finds the name of the folder %j however it is spaced', (label) => {
    const content = [
      '// Bài của Nguyễn Văn Mẫu',
      'int a;',
      '// Nguyen Van Mau',
      '/* NGUYEN_VAN_MAU */',
      'int mau = nguyen + van;',
      '// Nguyen Van Mauu',
    ].join('\n');
    expect(linesOf(content, piiTermsFromLabel(label))).toEqual([1, 3, 4]);
  });

  // `NguyenVan` là một term riêng nên cả `nguyen + van` cũng bị ẩn: thà ẩn thừa.
  it('finds the name of a folder that joins only part of it', () => {
    const terms = piiTermsFromLabel(
      'NguyenVan_Mau_0000001_assignsubmission_file_',
    );
    const content =
      '// Nguyễn Văn Mẫu\nint a;\n// NGUYEN_VAN_MAU\nint mau = nguyen + van;\nint mau;';
    expect(linesOf(content, terms)).toEqual([1, 3, 4]);
  });

  // Không biết từ nào thuộc họ tên nên mỗi hai từ liền nhau là một term: thà ẩn thừa.
  it.each([
    '0000001 - Nguyễn Văn Mẫu',
    '0000001 - Nguyễn Văn Mẫu - BTL',
    'BTL_Nguyen_Van_Mau_0000001',
    'Nguyen_Van_Mau_Tran_Thi_Mau',
  ])('finds the name between other words of the folder %j', (label) => {
    const content = [
      '// Bài của Nguyễn Văn Mẫu',
      'int a;',
      '// Nguyen Van Mau',
      '/* NGUYEN_VAN_MAU */',
      'int mau = nguyen + van;',
      'int mau;',
      'int van = 1;',
    ].join('\n');
    expect(linesOf(content, piiTermsFromLabel(label))).toEqual([1, 3, 4, 5]);
  });

  it('finds a name of two short words next to another word', () => {
    const terms = piiTermsFromLabel('0000001_Vu_An_BTL');
    expect(linesOf('// Bài của Vũ An\nint an = vu;', terms)).toEqual([1]);
  });

  it.each(['0000001_LeVanMy_BTL', 'BTL_LêVănMỹ_0000001'])(
    'finds a short name joined by capitals in the folder %j',
    (label) => {
      const content = '// Bài của Lê Văn Mỹ\nint my = le + 1;\n// LeVanMy';
      expect(linesOf(content, piiTermsFromLabel(label))).toEqual([1, 3]);
    },
  );

  it.each([
    '0000001_NguyenVanMau',
    '0000001 - Nguyễn Văn Mẫu',
    'BTL_Nguyen_Van_Mau_0000001',
    'Nguyen_Van_Mau_Tran_Thi_Mau',
  ])('finds the name written without separators for the folder %j', (label) => {
    const content = 'int a;\nnamespace NguyenVanMau {}\nint NGUYENVANMAU;';
    expect(linesOf(content, piiTermsFromLabel(label))).toEqual([2, 3]);
  });

  it.each([
    ['BTL_Nguyen_Thi_Van_Mau_0000001', 'NguyenThiVanMau'],
    ['BTL_Nguyen_Ngoc_Thi_Van_Mau_0000001', 'NguyenNgocThiVanMau'],
  ])('finds the longer name of the folder %j as %j', (label, joined) => {
    const content = `int a;\nnamespace ${joined} {}`;
    expect(linesOf(content, piiTermsFromLabel(label))).toEqual([2]);
  });

  // Tên ngắn viết liền: hai âm tiết trở lên, hoặc có chữ hoa bên trong.
  it.each([
    ['0000001_levanan_btl', '// Lê Văn An'],
    ['0000001_LEVANAN_BTL', '// Le Van An'],
    ['0000001_VuAn', '// Vũ An'],
    ['BTL_VuAn_0000001', '// vu_an'],
    // Tám chữ trở lên, kể cả khi các nguyên âm dính nhau thành một cụm.
    ['0000001_thuyoanh_btl', '// Thuý Oanh'],
    // Mã số viết liền tên.
    ['0000001leanh', '// Lê Anh'],
    ['0000001_Ho_Y_BTL', '// Hồ Y'],
    ['0000001_To_Y_Vy_BTL', '// Tô Ý Vy'],
  ])('finds the short name of the folder %j', (label, line) => {
    expect(linesOf(`int an;\n${line}`, piiTermsFromLabel(label))).toEqual([2]);
  });

  it('does not take one syllable next to other words for a name', () => {
    const terms = piiTermsFromLabel('0000001_nguyen_btl');
    expect(linesOf('// nguyen', terms)).toEqual([]);
  });

  it.each([
    '// Họ và tên: X',
    '//Họ tên X',
    '/* MSSV: 1 */',
    '/** Mã số sinh viên: 1 */ int x;',
    'int x; // Name: X',
    'int x; /* a */ int y; // Full name: X',
    'f("//"); // Student: X',
    `c = '"'; // Tên sinh viên: X`,
    `int n = 1'000; // Mã sinh viên: 1`,
    'f("unclosed // MSSV: 1',
    '// SINH VIÊN X\r',
    '// Created by mau on 12/1/26.',
    '// @author Mau',
    '// Author: N. V. Mau',
    '// Tác giả: Mau',
    '// Copyright (c) 2026 Mau',
    '// SV: 1',
    'int x; // MSV 1',
    '// Mã SV: 1',
    '// Tên SV: X',
    '// Written by X',
  ])('hides the identity comment %j without any term', (line) => {
    expect(linesOf(line)).toEqual([1]);
  });

  it('hides identity lines inside a block comment and stops at its end', () => {
    const content = [
      '/*',
      ' * Bài tập lớn',
      ' * Student: X',
      ' MSSV: 1',
      ' */ int a;',
      'name = x;',
    ].join('\n');
    expect(linesOf(content)).toEqual([3, 4]);
  });

  it.each([
    'string name = "a";',
    'name = x;',
    'student.print();',
    '// names of the stations',
    '// print the name',
    'cout << "// Name: ";',
    'cout << "/*";\nname = x;',
    'cout << "\\"// Name: ";',
    'string sv = "a";',
    'sv.diem = 1;',
    'author = tacGia;',
    'cout << "Author: " << author;',
    '// svg of the station',
    '// authors are listed below',
    '// the file was created by the driver',
  ])('keeps %j', (code) => {
    expect(linesOf(code)).toEqual([]);
  });

  // Đọc UTF-16 như UTF-8 thì mọi chữ cách nhau bằng U+0000, không dấu hiệu nào ở trên còn khớp.
  it('hides every line of a file with a NUL character', () => {
    const utf16 = Buffer.from('int a;\n// Mẫu\n', 'utf16le').toString('utf8');
    expect(linesOf(utf16)).toEqual([1, 2, 3]);
    expect(linesOf('int a;\nint b;\0')).toEqual([1, 2]);
  });

  // Danh sách nằm trong yêu cầu gửi ai-api nên không được lớn theo số dòng của bài.
  it('looks at the first 10,000 lines of each file only', () => {
    const lines = linesOf('\n'.repeat(262143) + '\0');
    expect(lines).toHaveLength(10000);
    expect(lines[9999]).toBe(10000);
    expect(linesOf('\n'.repeat(9999) + '// MSSV: 1\n// MSSV: 1')).toEqual([
      10000,
    ]);
  });

  it('hides the lines whose bytes are not UTF-8', () => {
    const bytes = Buffer.from('int a;\n// Nguy\xean V\xe3n\nint b;', 'latin1');
    expect(linesOf(bytes.toString('utf8'))).toEqual([2]);
  });

  it('gives one key per file that has such lines, none for empty terms', () => {
    const files = [
      { name: 'a.cpp', content: 'int a;\n\n' },
      { name: 'b.h', content: '// MSSV: 1' },
    ];
    expect(findPiiLines(files, [])).toEqual({ 'b.h': [1] });
  });

  it('scans a large file against the longest folder name in time', () => {
    // 33 từ hai chữ khác nhau: nhiều term nhất trong 100 ký tự.
    const words = Array.from(
      { length: 33 },
      (_, i) => 'abcdef'[Math.floor(i / 6)] + 'mnpqrs'[i % 6],
    );
    const terms = piiTermsFromLabel(words.join('_'));
    const started = Date.now();
    linesOf('am an ap a '.repeat(23831), terms);
    linesOf('int am;\n'.repeat(32768), terms);
    expect(Date.now() - started).toBeLessThan(4000);
  });

  it('reads a long hostile line in linear time', () => {
    const started = Date.now();
    linesOf('\\"'.repeat(131072));
    linesOf('"\\'.repeat(131072));
    linesOf("'".repeat(262144));
    linesOf('/**/'.repeat(65536));
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
