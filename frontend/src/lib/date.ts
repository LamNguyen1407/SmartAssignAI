const DATE_TIME = new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short" });

export const formatDateTime = (iso: string) => DATE_TIME.format(new Date(iso));
