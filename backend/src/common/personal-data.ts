// Dò dấu hiệu dữ liệu cá nhân trong văn bản FAQ (M3c C10). Chỉ báo loại, không sửa
// chữ: giảng viên là người quyết định.
// Bỏ sót: tên người, tài khoản mạng xã hội, địa chỉ, mã sinh viên có chữ cái xen
// giữa, mã ngắn dưới 7 hoặc 9-10 chữ số không có nhãn, số viết bằng chữ hoặc nằm
// trong ảnh, số điện thoại nước khác, mã ngắn cách nhãn bằng chữ khác ngoài `của em`,
// `của mình`, `của tôi` (MSSV của nhóm trưởng là 12345).
// Báo nhầm: số tự nhiên 7-8 chữ số (ví dụ 1000000 trong đề), dãy số rời bắt đầu bằng 0
// đủ mười chữ số (ví dụ 0 1 2 3 4 5 6 7 8 9).
export const PERSONAL_DATA_KINDS = ['email', 'phone', 'student_id'] as const;
export type PersonalDataKind = (typeof PERSONAL_DATA_KINDS)[number];

// `\b`, `\w` của JavaScript chỉ biết ASCII nên ranh giới viết bằng lookaround Unicode.
const PATTERNS: [PersonalDataKind, RegExp[]][] = [
  [
    'email',
    [/(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+\.[\p{L}\p{N}]/u],
  ],
  [
    'phone',
    [
      // Tối đa hai dấu ngăn giữa hai chữ số, gồm khoảng trắng không ngắt và mọi loại
      // gạch; `84` không có dấu cộng chỉ nhận khi theo sau là đầu số Việt Nam. Bỏ qua
      // ngày viết bằng chấm hoặc gạch (08-12-2026 23:59).
      /(?<!\d)(?!\d{1,2}[\p{Pd}.]\d{1,2}[\p{Pd}.]20\d\d(?!\d))(?:\+84|84(?=[\p{Zs}\p{Pd}.()]{0,2}[235789])|0)(?:[\p{Zs}\p{Pd}.()]{0,2}\d){9}(?!\d)/u,
    ],
  ],
  [
    'student_id',
    [
      /(?<![\p{L}\p{N}])(?:MSSV|MSV|mã\s+số\s+sinh\s+viên|mã\s+sinh\s+viên|mã\s+sv|student[\s_-]*id)[\s:=_#(\p{Pd}]*(?:của\s+(?:em|mình|tôi)[\s:=_#(\p{Pd}]*)?(?:(?:là|is)[\s:=_#(\p{Pd}]*)?\d{5,10}(?!\d)/iu,
      /(?<!\d)\d{7,8}(?!\d)/u,
    ],
  ],
];

export function findPersonalData(text: string): PersonalDataKind[] {
  const normalized = text.normalize('NFC');
  return PATTERNS.filter(([, patterns]) =>
    patterns.some((pattern) => pattern.test(normalized)),
  ).map(([kind]) => kind);
}
