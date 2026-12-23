import { crc32, deflateRawSync } from 'zlib';

const UTF8_NAMES = 0x0800;
const ENCRYPTED = 0x0001;
const VERSION = 20;
const MADE_BY_UNIX = (3 << 8) | VERSION;
const SYMLINK_MODE = 0o120777;
const FILE_MODE = 0o100644;

// Zip tối thiểu cho test: local header + dữ liệu của từng mục, central directory, EOCD.
export function makeZip(
  entries: Record<string, string | Buffer>,
  opts: {
    method?: 0 | 8;
    symlinks?: string[];
    encrypted?: string[];
    declaredSize?: Record<string, number>;
  } = {},
): Buffer {
  const method = opts.method ?? 8;
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const [entryName, content] of Object.entries(entries)) {
    const name = Buffer.from(entryName);
    const data = Buffer.from(content as string);
    const body = method === 8 ? deflateRawSync(data) : data;
    const flags =
      UTF8_NAMES | (opts.encrypted?.includes(entryName) ? ENCRYPTED : 0);
    const mode = opts.symlinks?.includes(entryName) ? SYMLINK_MODE : FILE_MODE;

    // Phần giống nhau của local header và central header, từ "version needed" tới "extra length".
    const shared = Buffer.alloc(26);
    shared.writeUInt16LE(VERSION, 0);
    shared.writeUInt16LE(flags, 2);
    shared.writeUInt16LE(method, 4);
    shared.writeUInt32LE(crc32(data), 10);
    shared.writeUInt32LE(body.length, 14);
    shared.writeUInt32LE(opts.declaredSize?.[entryName] ?? data.length, 18);
    shared.writeUInt16LE(name.length, 22);

    const localSignature = Buffer.alloc(4);
    localSignature.writeUInt32LE(0x04034b50);
    const local = Buffer.concat([localSignature, shared, name, body]);

    const centralStart = Buffer.alloc(6);
    centralStart.writeUInt32LE(0x02014b50, 0);
    centralStart.writeUInt16LE(MADE_BY_UNIX, 4);
    const centralEnd = Buffer.alloc(14);
    centralEnd.writeUInt32LE((mode << 16) >>> 0, 6);
    centralEnd.writeUInt32LE(offset, 10);

    locals.push(local);
    centrals.push(Buffer.concat([centralStart, shared, centralEnd, name]));
    offset += local.length;
  }

  const central = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(centrals.length, 8);
  eocd.writeUInt16LE(centrals.length, 10);
  eocd.writeUInt32LE(central.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, central, eocd]);
}
