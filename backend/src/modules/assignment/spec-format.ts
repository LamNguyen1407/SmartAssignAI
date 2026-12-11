import { SpecFormat } from 'src/model/schemas/document.schema';

const EXTENSIONS: Record<string, SpecFormat> = {
  '.pdf': 'pdf',
  '.docx': 'docx',
  '.md': 'md',
  '.txt': 'txt',
};

const ZIP_SIGNATURE = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

function isStrictUtf8Text(data: Buffer): boolean {
  if (data.includes(0x00)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(data);
    return true;
  } catch {
    return false;
  }
}

// Kiểm tra cửa vào: đuôi file và nội dung phải khớp nhau (không tin mimetype của trình duyệt).
export function detectSpecFormat(
  filename: string,
  data: Buffer,
): SpecFormat | null {
  const dot = filename.lastIndexOf('.');
  const format =
    dot < 0 ? undefined : EXTENSIONS[filename.slice(dot).toLowerCase()];
  if (!format) return null;

  switch (format) {
    case 'pdf':
      return data.subarray(0, 5).toString('latin1') === '%PDF-' ? 'pdf' : null;
    case 'docx':
      return data.subarray(0, 4).equals(ZIP_SIGNATURE) &&
        data.includes('word/document.xml', 0, 'latin1')
        ? 'docx'
        : null;
    default:
      return isStrictUtf8Text(data) ? format : null;
  }
}
