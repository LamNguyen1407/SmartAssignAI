export interface SseFrame {
  event: string;
  data: string;
}

// Server-sent events framing, per the "Khung SSE" rules of contract K6.
export function createSseParser(): {
  push(chunk: string): SseFrame[];
  flush(): SseFrame[];
} {
  let buffer = "";
  let eventName = "";
  let dataLines: string[] = [];

  const reset = () => {
    eventName = "";
    dataLines = [];
  };

  const handleLine = (line: string, out: SseFrame[]) => {
    if (line === "") {
      if (dataLines.length > 0) {
        out.push({ event: eventName || "message", data: dataLines.join("\n") });
      }
      reset();
      return;
    }
    if (line.startsWith(":")) return;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") eventName = value;
    else if (field === "data") dataLines.push(value);
  };

  return {
    push(chunk: string): SseFrame[] {
      buffer += chunk;
      const out: SseFrame[] = [];
      let start = 0;
      for (let i = 0; i < buffer.length; i++) {
        const ch = buffer[i];
        if (ch !== "\n" && ch !== "\r") continue;
        // A trailing "\r" may be the first half of "\r\n": wait for more input.
        if (ch === "\r" && i === buffer.length - 1) break;
        handleLine(buffer.slice(start, i), out);
        if (ch === "\r" && buffer[i + 1] === "\n") i++;
        start = i + 1;
      }
      buffer = buffer.slice(start);
      return out;
    },
    flush(): SseFrame[] {
      // End of stream settles a pending trailing "\r" as a line end; any other
      // unterminated line or frame is dropped.
      const out: SseFrame[] = [];
      if (buffer.endsWith("\r")) handleLine(buffer.slice(0, -1), out);
      buffer = "";
      reset();
      return out;
    },
  };
}
