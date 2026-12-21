import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Fixture } from "./batch.ts";
import type { CorpusEntry } from "./check.ts";

/** The complete document of a fixture. */
export const renderPage = ({ id, lang, html }: Fixture) => `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>${id}</title>
</head>
<body>${html}
</body>
</html>
`;

/** Writes `<category>/<id>/{index.html,expect.json}` for tools that need files. */
export function materialize(entries: readonly CorpusEntry[], outDir: string): void {
  rmSync(outDir, { recursive: true, force: true });
  for (const { category, fixture } of entries) {
    const directory = join(outDir, category, fixture.id);
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "index.html"), renderPage(fixture));
    const { id, lang, expect } = fixture;
    writeFileSync(
      join(directory, "expect.json"),
      `${JSON.stringify({ id, lang, ...expect }, null, 2)}\n`,
    );
  }
}
