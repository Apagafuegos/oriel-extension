import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { filesBelow } from "./package.ts";

/** One `sha256sum` line per file below `directory`, sorted by name, without `SHA256SUMS` itself. */
export function checksumsOf(directory: string): string {
  const entries = filesBelow(directory).filter((entry) => entry.path !== "SHA256SUMS");
  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return entries
    .map((entry) => `${createHash("sha256").update(entry.content).digest("hex")}  ${entry.path}\n`)
    .join("");
}

if (import.meta.main) {
  const releaseDir = join(import.meta.dirname, "..", ".output/release");
  const sums = checksumsOf(releaseDir);
  writeFileSync(join(releaseDir, "SHA256SUMS"), sums);
  process.stdout.write(sums);
}
