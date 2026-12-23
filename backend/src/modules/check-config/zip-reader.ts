import { inflateRawSync } from 'zlib';

// Đọc mục lục zip trong bộ nhớ theo luật C6 (hợp đồng M4), không giải nén cả file, không ghi đĩa.
// Định dạng: PKWARE APPNOTE mục 4.3. `runner` kiểm lại và đếm byte thật khi giải nén.

const ZIP_ERROR_MESSAGES = {
  not_a_zip: 'File không phải zip hợp lệ hoặc đã hỏng',
  encrypted: 'Zip có mục đặt mật khẩu',
  unsupported_compression: 'Zip dùng phương thức nén không được hỗ trợ',
  zip64: 'Không nhận zip dạng zip64',
  unsafe_path: 'Zip có tên file hoặc đường dẫn không được phép',
  symlink: 'Zip có liên kết tượng trưng (symlink)',
  duplicate_path: 'Zip có hai mục trùng tên',
  too_many_entries: 'Zip có quá nhiều mục',
  too_large: 'Nội dung sau khi giải nén quá lớn',
};

export class ZipError extends Error {
  constructor(readonly reason: keyof typeof ZIP_ERROR_MESSAGES) {
    super(ZIP_ERROR_MESSAGES[reason]);
  }
}

export interface ZipLimits {
  maxEntries: number;
  maxUncompressedBytes: number;
}

export interface ZipEntry {
  name: string;
  method: 0 | 8;
  compressedSize: number;
  size: number;
  localHeaderOffset: number;
}

const EOCD_SIGNATURE = 0x06054b50;
const EOCD_SIZE = 22;
const EOCD_MAX_SEARCH = EOCD_SIZE + 0xffff;
const CENTRAL_SIGNATURE = 0x02014b50;
const CENTRAL_SIZE = 46;
const LOCAL_SIGNATURE = 0x04034b50;
const LOCAL_SIZE = 30;
// Phần dư cho phép của dữ liệu nén so với nội dung: file nhỏ nén ra không dài hơn mấy.
const COMPRESSED_ALLOWANCE = 1024;
const ZIP64_16 = 0xffff;
const ZIP64_32 = 0xffffffff;
const SEGMENT_RE = /^[A-Za-z0-9._ -]{1,100}$/;
// Cho tên không bao giờ thành đường dẫn trên đĩa: mọi chữ, trừ ký tự điều khiển, `\` và `:`.
const UNICODE_SEGMENT_RE = /^[^\p{C}\\:]{1,255}$/u;
const UTF8 = new TextDecoder('utf-8', { fatal: true });

const isJunk = (name: string) =>
  name.startsWith('__MACOSX/') || /(^|\/)\.DS_Store$/.test(name);

function isSafePath(name: string, segment: RegExp): boolean {
  return name
    .replace(/\/$/, '')
    .split('/')
    .every((part) => segment.test(part) && part !== '.' && part !== '..');
}

// Không xét cờ UTF-8 của mục: nhiều công cụ ghi tên UTF-8 mà không bật cờ.
function decodeUtf8Name(bytes: Buffer): string {
  try {
    return UTF8.decode(bytes);
  } catch {
    throw new ZipError('unsafe_path');
  }
}

function findEndRecord(data: Buffer): number {
  const lowest = Math.max(0, data.length - EOCD_MAX_SEARCH);
  for (let at = data.length - EOCD_SIZE; at >= lowest; at--) {
    if (data.readUInt32LE(at) === EOCD_SIGNATURE) return at;
  }
  throw new ZipError('not_a_zip');
}

export function listZip(
  data: Buffer,
  limits: ZipLimits,
  // `directories`: trả cả mục thư mục (tên kết thúc bằng `/`).
  opts: { unicodeNames?: boolean; directories?: boolean } = {},
): ZipEntry[] {
  const end = findEndRecord(data);
  const count = data.readUInt16LE(end + 10);
  const centralSize = data.readUInt32LE(end + 12);
  const centralOffset = data.readUInt32LE(end + 16);
  if (
    count === ZIP64_16 ||
    centralSize === ZIP64_32 ||
    centralOffset === ZIP64_32
  ) {
    throw new ZipError('zip64');
  }
  // Mục lục phải nằm sát trước EOCD: không để trình đọc khác tìm thấy một mục lục khác.
  if (centralOffset + centralSize !== end) throw new ZipError('not_a_zip');
  if (count > limits.maxEntries) throw new ZipError('too_many_entries');

  const segment = opts.unicodeNames ? UNICODE_SEGMENT_RE : SEGMENT_RE;
  const entries: ZipEntry[] = [];
  const seen = new Set<string>();
  let total = 0;
  let at = centralOffset;
  for (let i = 0; i < count; i++) {
    if (
      at + CENTRAL_SIZE > end ||
      data.readUInt32LE(at) !== CENTRAL_SIGNATURE
    ) {
      throw new ZipError('not_a_zip');
    }
    const nameEnd = at + CENTRAL_SIZE + data.readUInt16LE(at + 28);
    const next =
      nameEnd + data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32);
    if (next > end) throw new ZipError('not_a_zip');
    const nameBytes = data.subarray(at + CENTRAL_SIZE, nameEnd);
    // latin1 đủ dùng khi không có unicodeNames: mọi ký tự ngoài ASCII đều bị isSafePath từ chối.
    const name = opts.unicodeNames
      ? decodeUtf8Name(nameBytes)
      : nameBytes.toString('latin1');
    const flags = data.readUInt16LE(at + 8);
    const method = data.readUInt16LE(at + 10);
    const compressedSize = data.readUInt32LE(at + 20);
    const size = data.readUInt32LE(at + 24);
    const unixMode = data.readUInt32LE(at + 38) >>> 16;
    const localHeaderOffset = data.readUInt32LE(at + 42);
    at = next;

    if (isJunk(name)) continue;
    if (!isSafePath(name, segment)) throw new ZipError('unsafe_path');
    if (flags & 0x1) throw new ZipError('encrypted');
    if (method !== 0 && method !== 8) {
      throw new ZipError('unsupported_compression');
    }
    if ([compressedSize, size, localHeaderOffset].includes(ZIP64_32)) {
      throw new ZipError('zip64');
    }
    if ((unixMode & 0o170000) === 0o120000) throw new ZipError('symlink');
    const entry: ZipEntry = {
      name,
      method,
      compressedSize,
      size,
      localHeaderOffset,
    };
    if (name.endsWith('/')) {
      if (opts.directories) entries.push(entry);
      continue;
    }
    if (seen.has(name)) throw new ZipError('duplicate_path');
    seen.add(name);
    total += size;
    if (total > limits.maxUncompressedBytes) throw new ZipError('too_large');
    entries.push(entry);
  }
  // Còn byte thừa: mục lục có mục không được đếm.
  if (at !== end) throw new ZipError('not_a_zip');
  return entries;
}

export function readEntry(
  data: Buffer,
  entry: ZipEntry,
  maxBytes: number,
): Buffer {
  // maxOutputLength không chặn được thân nén dài mà đầu ra rỗng, nên chặn cả đầu vào.
  if (entry.compressedSize > maxBytes + COMPRESSED_ALLOWANCE) {
    throw new ZipError('too_large');
  }
  const at = entry.localHeaderOffset;
  if (
    at + LOCAL_SIZE > data.length ||
    data.readUInt32LE(at) !== LOCAL_SIGNATURE
  ) {
    throw new ZipError('not_a_zip');
  }
  const start =
    at + LOCAL_SIZE + data.readUInt16LE(at + 26) + data.readUInt16LE(at + 28);
  const end = start + entry.compressedSize;
  if (end > data.length) throw new ZipError('not_a_zip');
  const body = data.subarray(start, end);
  if (entry.method === 0) {
    if (body.length > maxBytes) throw new ZipError('too_large');
    return body;
  }
  try {
    return inflateRawSync(body, { maxOutputLength: maxBytes });
  } catch (error) {
    if (error.code === 'ERR_BUFFER_TOO_LARGE') throw new ZipError('too_large');
    // Mã Z_* là lỗi dữ liệu nén; lỗi khác là lỗi của ta.
    if (String(error.code).startsWith('Z_')) throw new ZipError('not_a_zip');
    throw error;
  }
}
