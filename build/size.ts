import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { TARGETS, type Target } from "./manifest.ts";

const REPO_ROOT = join(import.meta.dirname, "..");

export interface SizeLimit {
  readonly name: string;
  /** Glob below the build directory. An HTML file counts together with the files it loads. */
  readonly path: string;
  /** Bytes after `gzip -9`. */
  readonly limit: number;
  /** Builds that contain the file. All of them by default. */
  readonly targets?: readonly Target[];
  /** Leaves the HTML itself and its style sheets out. */
  readonly scriptsOnly?: boolean;
  /** The file does not exist yet. Remove this flag when it does. */
  readonly pending?: boolean;
}

const gzipSize = (path: string) => gzipSync(readFileSync(path), { level: 9 }).length;

/** Files that a page loads at startup. Vite lists static imports as `modulepreload`. */
function initialFiles(root: string, htmlPath: string, scriptsOnly: boolean): string[] {
  const html = readFileSync(join(root, htmlPath), "utf8");
  const loaded = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="\/?([^"]+)"/g)]
    .map(([, path]) => path as string)
    .filter((path) => !scriptsOnly || path.endsWith(".js"));
  return scriptsOnly ? loaded : [htmlPath, ...loaded];
}

/** Measures the builds in `outDir`. A missing file is an error, so a renamed one cannot slip by. */
export function checkSizes(limits: readonly SizeLimit[], outDir = join(REPO_ROOT, ".output")) {
  const report: string[] = [];
  const errors: string[] = [];
  for (const target of TARGETS) {
    const root = join(outDir, `${target}-mv3`);
    for (const { name, path, limit, targets, scriptsOnly = false, pending } of limits) {
      if (targets && !targets.includes(target)) continue;
      const label = `${target}: ${name}`;
      const found = globSync(`**/${path}`, { cwd: root });
      if (found.length === 0) {
        if (pending) report.push(`${label}: not built yet, limit ${limit}`);
        else errors.push(`${label}: ${path} is missing. Run pnpm build:all first`);
        continue;
      }
      if (pending) errors.push(`${label}: exists now. Remove "pending" from size-limit.json`);
      const files = found.flatMap((file) =>
        file.endsWith(".html") ? initialFiles(root, file, scriptsOnly) : [file],
      );
      const size = files.reduce((sum, file) => sum + gzipSize(join(root, file)), 0);
      report.push(`${label}: ${size} of ${limit} bytes gzipped`);
      if (size > limit) errors.push(`${label}: ${size - limit} bytes over the limit of ${limit}`);
    }
  }
  return { report, errors };
}

if (import.meta.main) {
  const limits = JSON.parse(readFileSync(join(REPO_ROOT, "size-limit.json"), "utf8"));
  const { report, errors } = checkSizes(limits);
  for (const line of report) console.log(line);
  for (const error of errors) console.error(`ERROR ${error}`);
  if (errors.length > 0) process.exitCode = 1;
}
