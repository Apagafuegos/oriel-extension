import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { TARGETS } from "../../build/manifest.ts";
import { checkSizes, type SizeLimit } from "../../build/size.ts";

let outDir: string;
beforeEach(() => {
  outDir = mkdtempSync(join(tmpdir(), "oriel-size-"));
});
afterEach(() => rmSync(outDir, { recursive: true, force: true }));

function write(file: string, content: string | Buffer, targets: readonly string[] = TARGETS) {
  for (const target of targets) {
    const path = join(outDir, `${target}-mv3`, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
}
const check = (limit: SizeLimit) => checkSizes([limit], outDir).errors;

it("counts a chunk that a page shares with others", () => {
  write("chunks/popup.js", "1;");
  write("chunks/shared.js", randomBytes(5000));
  write(
    "popup.html",
    `<script type="module" crossorigin src="/chunks/popup.js"></script>
     <link rel="modulepreload" crossorigin href="/chunks/shared.js">`,
  );
  const popup = { name: "popup", path: "popup.html", scriptsOnly: true };
  expect(check({ ...popup, limit: 4000 })).toHaveLength(TARGETS.length);
  expect(check({ ...popup, limit: 6000 })).toEqual([]);
});

it("fails when one browser's build is over the limit", () => {
  write("content.js", "1;");
  write("content.js", randomBytes(2000), ["firefox"]);
  const errors = check({ name: "content", path: "content.js", limit: 1000 });
  expect(errors).toHaveLength(1);
  expect(errors[0]).toContain("firefox: content");
});

it("fails when a file is missing, unless it is still to come", () => {
  const wasm = { name: "wasm", path: "*.wasm", limit: 1000 };
  expect(check(wasm)).toHaveLength(TARGETS.length);
  expect(check({ ...wasm, pending: true })).toEqual([]);
  write("assets/pk.wasm", "x");
  expect(check({ ...wasm, pending: true })[0]).toContain('Remove "pending"');
});
