// The server counts code points; `.length` counts a letter such as "𝑛" twice.
export const charCount = (text: string) => Array.from(text).length;
