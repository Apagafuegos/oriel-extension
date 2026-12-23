import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";

/** One file in a package. `path` uses forward slashes and is relative to the package root. */
export interface ZipEntry {
  readonly path: string;
  readonly content: Uint8Array;
}

/** 1980-01-01 00:00:00, the earliest date a ZIP file can hold. Fixed so packages stay identical. */
const DOS_TIME = 0;
const DOS_DATE = 0x0021;
/** Bit 11 marks the name as UTF-8, so non-ASCII names survive. */
const UTF8_FLAG = 0x0800;
/** ZIP 2.0. Enough for deflate and nothing else. */
const VERSION = 20;
const DEFLATED = 8;
const MAX_ENTRIES = 0xffff;

const encoder = new TextEncoder();

function u16(value: number): Uint8Array {
  const bytes = new Uint8Array(2);
  new DataView(bytes.buffer).setUint16(0, value, true);
  return bytes;
}

function u32(value: number): Uint8Array {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value, true);
  return bytes;
}

function concat(chunks: readonly Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/** Throws for a path that cannot name a file inside a package as it is. */
function checkPath(path: string): void {
  if (path.startsWith("/")) throw new Error(`absolute path in package: ${path}`);
  if (path.includes("\\")) throw new Error(`backslash in package path: ${path}`);
  if (path.split("/").includes("..")) throw new Error(`".." in package path: ${path}`);
}

/** Builds a ZIP file byte for byte from `entries`, so the same input always gives the same output. */
export function createZip(entries: readonly ZipEntry[]): Uint8Array {
  if (entries.length > MAX_ENTRIES)
    throw new Error(`too many entries for a ZIP: ${entries.length}`);
  // Plain `<` keeps the order the same on every machine, unlike localeCompare.
  const sorted = [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (let i = 0; i < sorted.length; i += 1) {
    const entry = sorted[i] as ZipEntry;
    checkPath(entry.path);
    if (i > 0 && (sorted[i - 1] as ZipEntry).path === entry.path)
      throw new Error(`duplicate path in package: ${entry.path}`);
  }
  const body: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const entry of sorted) {
    const name = encoder.encode(entry.path);
    const deflated = deflateRawSync(entry.content, { level: 9 });
    const crc = crc32(entry.content);
    const local = concat([
      u32(0x04034b50),
      u16(VERSION),
      u16(UTF8_FLAG),
      u16(DEFLATED),
      u16(DOS_TIME),
      u16(DOS_DATE),
      u32(crc),
      u32(deflated.length),
      u32(entry.content.length),
      u16(name.length),
      u16(0),
      name,
    ]);
    body.push(local, deflated);
    central.push(
      concat([
        u32(0x02014b50),
        u16(VERSION),
        u16(VERSION),
        u16(UTF8_FLAG),
        u16(DEFLATED),
        u16(DOS_TIME),
        u16(DOS_DATE),
        u32(crc),
        u32(deflated.length),
        u32(entry.content.length),
        u16(name.length),
        u16(0),
        u16(0),
        u16(0),
        u16(0),
        u32(0),
        u32(offset),
        name,
      ]),
    );
    offset += local.length + deflated.length;
  }
  const directory = concat(central);
  const end = concat([
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(sorted.length),
    u16(sorted.length),
    u32(directory.length),
    u32(offset),
    u16(0),
  ]);
  return concat([...body, directory, end]);
}

/** Every file below `directory`, with paths relative to it. */
export function filesBelow(directory: string): ZipEntry[] {
  const entries: ZipEntry[] = [];
  const walk = (relative: string) => {
    for (const item of readdirSync(join(directory, relative), { withFileTypes: true })) {
      const path = relative === "" ? item.name : `${relative}/${item.name}`;
      if (item.isDirectory()) walk(path);
      else entries.push({ path, content: readFileSync(join(directory, path)) });
    }
  };
  walk("");
  return entries;
}

/** The files git tracks in `root`. The holdout corpus stays out of every package. */
export function sourceFiles(root: string): ZipEntry[] {
  const listed = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" });
  return listed
    .split("\0")
    .filter((path) => path !== "" && !path.startsWith("test/holdout/"))
    .map((path) => ({ path, content: readFileSync(join(root, path)) }));
}

/** The version we stamp into every file name. A broken package.json stops the run, not a bad name. */
function readVersion(root: string): string {
  try {
    return (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string })
      .version;
  } catch (error) {
    throw new Error(`cannot read the version from package.json: ${String(error)}`);
  }
}

function buildEntries(root: string, target: string): ZipEntry[] {
  const directory = join(root, ".output", target);
  if (!existsSync(directory)) throw new Error(`${target} is missing. Run pnpm build:all first`);
  return filesBelow(directory);
}

if (import.meta.main) {
  const root = join(import.meta.dirname, "..");
  const version = readVersion(root);
  const releaseDir = join(root, ".output/release");
  rmSync(releaseDir, { recursive: true, force: true });
  mkdirSync(releaseDir, { recursive: true });
  const packages = [
    { name: `oriel-extension-${version}-chrome.zip`, entries: buildEntries(root, "chrome-mv3") },
    { name: `oriel-extension-${version}-firefox.xpi`, entries: buildEntries(root, "firefox-mv3") },
    { name: `oriel-extension-${version}-safari.zip`, entries: buildEntries(root, "safari-mv3") },
    { name: `oriel-extension-${version}-sources.zip`, entries: sourceFiles(root) },
  ];
  for (const { name, entries } of packages) {
    writeFileSync(join(releaseDir, name), createZip(entries));
    console.log(`${name}: ${entries.length} files`);
  }
}
