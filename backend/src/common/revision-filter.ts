// Điều kiện khoá lạc quan (D52). Bản ghi có trước M5 chưa có field: coi như 0.
export const revisionFilter = (revision: number) =>
  revision === 0 ? { $in: [0, null] } : revision;
