// Dòng code có thể chứa danh tính sinh viên; ai-worker che các dòng này trước khi đưa code vào
// prompt (spec mục 12.2). Chỉ NestJS biết tên nên phải tìm ở đây.
//
// Thà ẩn thừa còn hơn sót: tên thư mục kèm tên đề (`…_ChargingStation`) thì mọi dòng có chữ đó bị ẩn;
// file không phải UTF-8 thì ẩn dòng có byte đọc không được, file có U+0000 (UTF-16) thì ẩn cả file.
// Các dạng vẫn sót:
// - chỉ một phần của tên: tên gọi đứng riêng (`Mẫu`), tên viết tắt (`NVMau`);
// - tên dính với chữ hay số khác (`NguyenVanMauStation`, `NguyenVanMau1`);
// - tên thư mục viết liền dưới 8 chữ, không có chữ hoa bên trong, các nguyên âm dính nhau, đứng cạnh
//   từ khác (`leanh_btl`);
// - tên thư mục viết họ ở cuối (`An Vũ`) mà code viết họ ở đầu (`Vũ An`, `VuAn`);
// - họ tên đứng riêng, khi tên tài khoản có thêm phần ngoài họ tên (`Nguyễn Văn Mẫu - 0000001`);
// - họ tên từ 6 từ trở lên viết liền trong code, khi tên thư mục có từ khác đứng cạnh;
// - mã số dưới 5 chữ số hoặc bị ngắt giữa chừng (`000 0001`);
// - tên mà trình soạn thảo đã lưu thành dấu hỏi vì bảng mã không có chữ đó (`Nguy?n V?n M?u`);
// - tên gõ bằng bảng mã TCVN3 hay VNI rồi lưu thành file UTF-8;
// - tên người khác, khi dòng không bắt đầu bằng một nhãn danh tính.

const MIN_TERM_LENGTH = 5;
const MAX_NAME_WORDS = 5;
// Âm tiết tiếng Việt dài nhất 7 chữ, nên từ dài hơn là nhiều từ viết liền.
const MIN_JOINED_LENGTH = 8;
const DIGIT_RUN = /\d{5,}/g;
const LMS_SUFFIX = / assignsubmission (?:file|onlinetext)$/;
const LETTERS = /^\p{L}+$/u;
const LETTER_RUN = /\p{L}+/gu;
const INNER_CAPITAL = /\p{Ll}\p{Lu}/u;
// Mỗi âm tiết có một cụm nguyên âm, nên hai cụm là ít nhất hai từ viết liền.
const TWO_SYLLABLES = /[aeiouy][^aeiouy]+[aeiouy]/;
const ALL_DIGITS = /^\d+$/;

// Chú thích mở đầu bằng một nhãn này bị ẩn dù không biết tên người nộp.
const IDENTITY_LABELS = [
  'ho ten',
  'ho va ten',
  'ten sinh vien',
  'sinh vien',
  'mssv',
  'ma so sinh vien',
  'ma sinh vien',
  'name',
  'full name',
  'student',
  'created by',
  'author',
  'tac gia',
  'copyright',
  'sv',
  'msv',
  'ma sv',
  'ten sv',
  'written by',
];

// Danh sách dòng nằm trong yêu cầu gửi ai-api (tối đa 6 MiB) nên phải có giới hạn. Dòng sau số này
// không được xét, nên `REVIEW_MAX_CODE_LINES` của ai-worker không được vượt nó (`ai/app/settings.py`).
const MAX_CHECKED_LINES = 10_000;

const NUL = '\0';
// Ký tự thay cho byte không phải UTF-8.
const REPLACEMENT = '\ufffd';

// Chuỗi, ký tự và chỗ mở chú thích. Mọi nhánh luôn khớp tới cùng nên quét một dòng là tuyến tính;
// ký tự giới hạn 4 để `1'000; // …` không nuốt mất chú thích.
const TOKEN = /"(?:\\.?|[^"\\])*("?)|'(?:\\.|[^'\\]){1,4}'|(?<open>\/\/|\/\*)/g;

export function normalizeForPii(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const digitRuns = (text: string): string[] => text.match(DIGIT_RUN) ?? [];

const letterRuns = (text: string): string[] => text.match(LETTER_RUN) ?? [];

const longEnough = (term: string) => term.length >= MIN_TERM_LENGTH;

export function piiTermsFromUser(user: {
  name: string;
  username: string;
  email: string;
  phoneNumber?: string | null;
}): string[] {
  const name = normalizeForPii(user.name);
  const accounts = [user.username, user.email.split('@')[0]];
  const terms = [
    ...(name.includes(' ') ? [name] : []),
    ...accounts.map(normalizeForPii).filter(longEnough),
    ...[user.name, user.username, user.email, user.phoneNumber ?? ''].flatMap(
      digitRuns,
    ),
  ];
  return [...new Set(terms)];
}

// Từ viết liền trong tên thư mục, có thể là cả họ tên: `NguyenVanMau`, `levanan`, `VuAn`.
const joinedWords = (label: string, text: string): string[] => [
  ...letterRuns(text).filter(
    (word) =>
      word.length >= MIN_JOINED_LENGTH ||
      (longEnough(word) && TWO_SYLLABLES.test(word)),
  ),
  ...letterRuns(label.normalize('NFC'))
    .filter((word) => INNER_CAPITAL.test(word))
    .map(normalizeForPii),
];

// Đoạn từ 3 từ trở lên có thể lẫn từ ngoài họ tên (`Nguyen_Van_Mau_BTL`) mà không biết là từ nào,
// nên mỗi 2 đến 5 từ liền nhau là một term: thà ẩn thừa. Cần cả đoạn dài hơn 2 từ để khớp họ tên viết
// liền. Bỏ đoạn toàn chữ cái rời (`Nhom_A_B`).
const wordRuns = (words: string[]): string[] =>
  words.length < 3
    ? []
    : words.flatMap((_, from) =>
        words
          .slice(from, from + MAX_NAME_WORDS)
          .map((_, i) => words.slice(from, from + i + 1))
          .filter((run) => run.length > 1 && run.some((w) => w.length > 1))
          .map((run) => run.join(' ')),
      );

// `label` là tên thư mục bài nộp do LMS đặt, thường gồm họ tên và mã số.
export function piiTermsFromLabel(label: string): string[] {
  const text = normalizeForPii(label).replace(LMS_SUFFIX, '');
  const names: string[][] = [[]];
  for (const word of text.split(' ')) {
    if (LETTERS.test(word)) names[names.length - 1].push(word);
    // Mã số viết liền tên: `0000001NguyenVanMau`.
    else names.push(...letterRuns(word).map((run) => [run]), []);
  }
  const terms = [
    ...[text].filter(longEnough),
    ...digitRuns(text),
    // Một từ dài có thể là cả họ tên viết liền: `NguyenVanMau`.
    ...names
      .filter((words) => words.length >= 2 || words.some(longEnough))
      .map((words) => words.join(' ')),
    ...names.flatMap(wordRuns),
    // Đứng riêng thành term, vì cạnh nó có thể là từ khác: `NguyenVanMau_BTL`.
    ...joinedWords(label, text),
  ];
  return [...new Set(terms)];
}

// Các đoạn chú thích trên một dòng. `inBlock`: dòng bắt đầu bên trong khối `/* */`.
function commentsOf(
  line: string,
  inBlock: boolean,
): { comments: string[]; inBlock: boolean } {
  const comments: string[] = [];
  let at = 0;
  let open = inBlock;
  for (;;) {
    if (open) {
      const end = line.indexOf('*/', at);
      comments.push(line.slice(at, end < 0 ? undefined : end));
      if (end < 0) return { comments, inBlock: true };
      at = end + 2;
      open = false;
    }
    TOKEN.lastIndex = at;
    const token = TOKEN.exec(line);
    if (!token) return { comments, inBlock: false };
    at = TOKEN.lastIndex;
    if (token.groups.open === '/*') {
      open = true;
    } else if (token.groups.open === '//') {
      comments.push(line.slice(at));
      return { comments, inBlock: false };
    } else if (token[1] === '') {
      // Chuỗi không đóng chạy tới hết dòng: thà coi `//` bên trong là chú thích.
      const slashes = token[0].indexOf('//');
      if (slashes >= 0) comments.push(token[0].slice(slashes));
      return { comments, inBlock: false };
    }
  }
}

const startsWithLabel = (comment: string): boolean => {
  const text = `${normalizeForPii(comment)} `;
  return IDENTITY_LABELS.some((label) => text.startsWith(`${label} `));
};

// Term và code viết liền hay tách đều khớp nhau: `nguyenvanmau` khớp "Nguyen Van Mau" và ngược lại.
// Mã số khớp cả khi dính chữ (`SV0000001`), nhưng không khớp một phần của số dài hơn.
// Term đã chuẩn hoá nên chỉ có chữ, số và dấu cách.
const termPattern = (term: string): RegExp =>
  ALL_DIGITS.test(term)
    ? new RegExp(`(?<!\\d)${term}(?!\\d)`)
    : new RegExp(` ${term.replace(/ |(?<=\p{L})(?=\p{L})/gu, ' ?')} `, 'u');

// Số dòng đếm từ 1, tách bằng `\n` để khớp trình biên dịch và ai-worker.
export function findPiiLines(
  files: { name: string; content: string }[],
  terms: string[],
): Record<string, number[]> {
  const patterns = terms.map(termPattern);
  const found: Record<string, number[]> = {};
  for (const { name, content } of files) {
    let inBlock = false;
    const unreadable = content.includes(NUL);
    const lines: number[] = [];
    const checked = content.split('\n').slice(0, MAX_CHECKED_LINES);
    checked.forEach((line, i) => {
      const scanned = commentsOf(line, inBlock);
      inBlock = scanned.inBlock;
      const text = ` ${normalizeForPii(line)} `;
      if (
        unreadable ||
        line.includes(REPLACEMENT) ||
        patterns.some((pattern) => pattern.test(text)) ||
        scanned.comments.some(startsWithLabel)
      ) {
        lines.push(i + 1);
      }
    });
    if (lines.length > 0) found[name] = lines;
  }
  return found;
}
