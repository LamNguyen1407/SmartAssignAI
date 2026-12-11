import { readFileSync } from "node:fs";
import path from "node:path";

// Vitest runs from frontend/, so process.cwd() is the project root.
export function readFixture(name: string): string {
  return readFileSync(
    path.resolve(process.cwd(), "src/test/fixtures/browser-contract", name),
    "utf8",
  );
}

export function readJsonFixture<T>(name: string): T {
  return JSON.parse(readFixture(name)) as T;
}
