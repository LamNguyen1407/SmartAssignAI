// Dòng code có thể chứa danh tính sinh viên; ai-worker che các dòng này trước khi đưa code vào
// prompt (spec mục 12.2). Chỉ NestJS biết tên nên phải tìm ở đây.

const MIN_TERM_LENGTH = 5;
const DIGIT_RUN = /\d{5,}/g;
const LMS_SUFFIX = / assignsubmission (?:file|onlinetext)$/;
const LETTERS = /^\p{L}+$/u;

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
];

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

// `label` là tên thư mục bài nộp do LMS đặt, thường gồm họ tên và mã số.
export function piiTermsFromLabel(label: string): string[] {
  const text = normalizeForPii(label).replace(LMS_SUFFIX, '');
  const names: string[][] = [[]];
  for (const word of text.split(' ')) {
    if (LETTERS.test(word)) names[names.length - 1].push(word);
    else names.push([]);
  }
  const terms = [
    ...[text].filter(longEnough),
    ...digitRuns(text),
    ...names.filter((words) => words.length >= 2).map((w) => w.join(' ')),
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

// Số dòng đếm từ 1, tách bằng `\n` để khớp trình biên dịch và ai-worker.
export function findPiiLines(
  files: { name: string; content: string }[],
  terms: string[],
): Record<string, number[]> {
  const found: Record<string, number[]> = {};
  for (const { name, content } of files) {
    let inBlock = false;
    const lines: number[] = [];
    content.split('\n').forEach((line, i) => {
      const scanned = commentsOf(line, inBlock);
      inBlock = scanned.inBlock;
      const text = ` ${normalizeForPii(line)} `;
      if (
        terms.some((term) => text.includes(` ${term} `)) ||
        scanned.comments.some(startsWithLabel)
      ) {
        lines.push(i + 1);
      }
    });
    if (lines.length > 0) found[name] = lines;
  }
  return found;
}
