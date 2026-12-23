// Dò dấu hiệu dữ liệu cá nhân trong văn bản FAQ (M3c C10). Chỉ báo loại, không sửa
// chữ: giảng viên là người quyết định.
// Bỏ sót: tên người, tài khoản mạng xã hội, địa chỉ, mã sinh viên có chữ cái xen
// giữa, mã ngắn dưới 7 hoặc 9-10 chữ số không có nhãn, số viết bằng chữ hoặc nằm
// trong ảnh, số điện thoại nước khác.
// Báo nhầm: số tự nhiên 7-8 chữ số (ví dụ 1000000 trong đề), chuỗi ngày giờ viết
// bằng chấm hoặc gạch đủ mười chữ số bắt đầu bằng 0.
export type PersonalDataKind = 'email' | 'phone' | 'student_id';

// `\b`, `\w` của JavaScript chỉ biết ASCII nên ranh giới viết bằng lookaround Unicode.
const PATTERNS: [PersonalDataKind, RegExp[]][] = [
  [
    'email',
    [/(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+\.[\p{L}\p{N}]/u],
  ],
  ['phone', [/(?<!\d)(?:\+84|0)(?:[ .-]?\d){9}(?!\d)/u]],
  [
    'student_id',
    [
      /(?<![\p{L}\p{N}])(?:MSSV|MSV|mã\s+số\s+sinh\s+viên|mã\s+sinh\s+viên|student\s+id)[\s:=_#-]*(?:(?:là|is)[\s:=_#-]*)?\d{5,10}(?!\d)/iu,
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
