import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { checksumsOf } from "../../scripts/checksums.ts";
import { createZip, type ZipEntry } from "../../scripts/package.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "oriel-package-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const entry = (path: string, content: string): ZipEntry => ({
  path,
  content: new TextEncoder().encode(content),
});

it("gives the same bytes whatever the order of the entries", () => {
  const entries = [entry("b.txt", "b"), entry("a.txt", "a"), entry("c/d.txt", "d")];
  expect(createZip(entries)).toEqual(createZip([...entries].reverse()));
});

it("writes a ZIP file that python reads back", () => {
  const entries = [entry("a.txt", "hello"), entry("ünï.txt", "grüß"), entry("empty.txt", "")];
  const file = join(dir, "test.zip");
  writeFileSync(file, createZip(entries));
  // The zipfile module is the referee: it is not our own reader agreeing with our own writer.
  const script = [
    "import json, sys, zipfile",
    "with zipfile.ZipFile(sys.argv[1]) as z:",
    "    assert z.testzip() is None",
    "    names = {i.filename: z.read(i.filename).decode('utf-8') for i in z.infolist()}",
    "    print(json.dumps(names, ensure_ascii=False))",
  ].join("\n");
  const out = execFileSync("python3", ["-c", script, file], { encoding: "utf8" });
  expect(JSON.parse(out)).toEqual({ "a.txt": "hello", "ünï.txt": "grüß", "empty.txt": "" });
});

it("refuses a path that cannot name a file in a package", () => {
  const good = entry("a.txt", "a");
  expect(() => createZip([good, entry("a.txt", "b")])).toThrow(/duplicate/);
  expect(() => createZip([entry("/etc/passwd", "x")])).toThrow(/absolute/);
  expect(() => createZip([entry("a\\b.txt", "x")])).toThrow(/backslash/);
  expect(() => createZip([entry("a/../b.txt", "x")])).toThrow(/\.\./);
});

it("refuses more entries than a ZIP file can hold", () => {
  const many = Array.from({ length: 65536 }, (_, i) => entry(`f${i}`, ""));
  expect(() => createZip(many)).toThrow(/too many/);
});

it("writes sha256sum lines and leaves SHA256SUMS out", () => {
  mkdirSync(join(dir, "sub"));
  writeFileSync(join(dir, "a.txt"), "a");
  writeFileSync(join(dir, "sub/b.txt"), "b");
  writeFileSync(join(dir, "SHA256SUMS"), "stale");
  const digest = (text: string) => createHash("sha256").update(text).digest("hex");
  expect(checksumsOf(dir)).toBe(`${digest("a")}  a.txt\n${digest("b")}  sub/b.txt\n`);
});
