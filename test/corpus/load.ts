import { globSync } from "node:fs";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { FRAMEWORKS, type RouteExpectation } from "../fixtures/framework/contract.ts";
import type { Category, Fixture } from "./batch.ts";
import type { CorpusEntry, RouteEntry } from "./check.ts";

export const REPO_ROOT = join(import.meta.dirname, "../..");

/** `holdout: "only"` and `"without"` separate the fixtures that engine authors have not seen. */
export async function loadCorpus(holdout: "only" | "without" | "with"): Promise<CorpusEntry[]> {
  const files = [
    ...(holdout === "only" ? [] : globSync("test/fixtures/*/*.fixture.ts", { cwd: REPO_ROOT })),
    ...(holdout === "without" ? [] : globSync("test/holdout/*.fixture.ts", { cwd: REPO_ROOT })),
  ].sort();
  const batches = await Promise.all(
    files.map(async (file) => {
      const module = await import(pathToFileURL(join(REPO_ROOT, file)).href);
      const fixtures = module.default as readonly Fixture[];
      if (!Array.isArray(fixtures)) throw new Error(`${file}: has no default export with fixtures`);
      const [, directory, name] = file.split(sep) as [string, string, string];
      const isHoldout = directory === "holdout";
      // The holdout has plain fixtures only.
      const category = (isHoldout ? "plain" : name) as Category;
      return fixtures.map((fixture) => ({ category, file, holdout: isHoldout, fixture }));
    }),
  );
  return batches.flat();
}

/** The pages of the framework applications. Only a browser can check their fields. */
export async function loadRoutes(): Promise<RouteEntry[]> {
  const suites = await Promise.all(
    FRAMEWORKS.map(async (framework) => {
      const file = `test/fixtures/framework/${framework}/expect.ts`;
      const module = await import(pathToFileURL(join(REPO_ROOT, file)).href);
      return (module.default as readonly RouteExpectation[]).map((route) => ({
        ...{ framework, file, route },
      }));
    }),
  );
  return suites.flat();
}
