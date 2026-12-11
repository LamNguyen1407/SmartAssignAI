import { detectSpecFormat } from './spec-format';

// Zip tối thiểu: chữ ký local file header + tên entry (đủ cho phép kiểm tên entry).
const zipWith = (entry: string) =>
  Buffer.concat([
    Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]),
    Buffer.from(entry, 'latin1'),
    Buffer.from('<w:document/>'),
  ]);

describe('detectSpecFormat', () => {
  it('accepts a PDF with the %PDF- signature', () => {
    expect(detectSpecFormat('a.pdf', Buffer.from('%PDF-1.7\n...'))).toBe('pdf');
  });

  it('rejects a PNG renamed to .pdf', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(detectSpecFormat('a.pdf', png)).toBeNull();
  });

  it('accepts a docx zip with word/document.xml', () => {
    expect(detectSpecFormat('a.docx', zipWith('word/document.xml'))).toBe(
      'docx',
    );
  });

  it('rejects a zip that only has xl/workbook.xml', () => {
    expect(detectSpecFormat('a.docx', zipWith('xl/workbook.xml'))).toBeNull();
  });

  it('accepts UTF-8 Vietnamese markdown', () => {
    const data = Buffer.from('# Đề bài\nChuẩn hoá biển số xe\n', 'utf8');
    expect(detectSpecFormat('a.md', data)).toBe('md');
  });

  it('rejects UTF-16LE markdown with a BOM', () => {
    const data = Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from('# Đề bài', 'utf16le'),
    ]);
    expect(detectSpecFormat('a.md', data)).toBeNull();
  });

  it('rejects a .txt containing a NUL byte', () => {
    expect(detectSpecFormat('a.txt', Buffer.from('abc\0def'))).toBeNull();
  });

  it('is case-insensitive on the extension', () => {
    expect(detectSpecFormat('a.PDF', Buffer.from('%PDF-1.4'))).toBe('pdf');
  });

  it('rejects an unsupported extension', () => {
    expect(detectSpecFormat('a.exe', Buffer.from('MZ'))).toBeNull();
  });
});
