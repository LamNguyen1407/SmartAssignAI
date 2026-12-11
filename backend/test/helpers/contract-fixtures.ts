import * as fs from 'fs';
import * as path from 'path';

// Đọc fixture hợp đồng ở backend/test/fixtures/<name> (bản sao byte-giống của chỉ mục M1).
export function readContractFixture(name: string): string {
  return fs.readFileSync(path.join(__dirname, '../fixtures', name), 'utf8');
}

export function readContractJson<T = any>(name: string): T {
  return JSON.parse(readContractFixture(name)) as T;
}
