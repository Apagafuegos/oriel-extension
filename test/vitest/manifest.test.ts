import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { build } from "wxt";
import { CHROMIUM_KEY, manifest, TARGETS, type Target } from "../../build/manifest.ts";
import { withOwnTypes } from "./support/own-types.ts";

interface Build {
  manifest: { permissions: string[] };
  files: string[];
}

// Real builds, because WXT adds entries for the entrypoints it finds.
const builds = {} as Record<Target, Build>;
let outDir: string;

beforeAll(async () => {
  outDir = await mkdtemp(join(tmpdir(), "oriel-manifest-"));
  for (const browser of TARGETS) {
    await build({ browser, mode: "production", logger: silent, ...withOwnTypes(outDir) });
    const root = join(outDir, `${browser}-mv3`);
    builds[browser] = {
      manifest: JSON.parse(await readFile(join(root, "manifest.json"), "utf8")),
      files: await readdir(root, { recursive: true }),
    };
  }
}, 60_000);

afterAll(() => rm(outDir, { recursive: true, force: true }));

const noop = () => {};
const silent = {
  ...{ debug: noop, log: noop, info: noop, warn: noop },
  ...{ error: console.error, fatal: console.error, success: noop, level: 0 },
};

describe.each(TARGETS)("%s manifest", (target) => {
  it("matches the snapshot", () => {
    expect({ ...builds[target].manifest, version: "0.0.0" }).toMatchSnapshot();
  });

  it("asks for no site access and registers no script at install", () => {
    const built = builds[target].manifest;
    expect(built).not.toHaveProperty("host_permissions");
    expect(built).not.toHaveProperty("content_scripts");
    expect(built).not.toHaveProperty("externally_connectable");
    expect(built.permissions).not.toContain("nativeMessaging");
    expect(built.permissions).not.toContain("clipboardRead");
  });
});

describe("browser differences", () => {
  it("has the ID that the desktop app lets in", () => {
    const digest = createHash("sha256").update(Buffer.from(CHROMIUM_KEY, "base64")).digest("hex");
    const id = [...digest.slice(0, 32)].map((it) => "abcdefghijklmnop"[Number.parseInt(it, 16)]);
    expect(id.join("")).toBe("pilokmibkhjmbnfkjclejjdndjmepccg");
  });

  it("leaves the WebAuthn scripts and the side panel out of Safari", () => {
    const has = (target: Target, file: string) => builds[target].files.includes(file);
    for (const file of ["webauthn-main.js", "webauthn-bridge.js"]) {
      expect(TARGETS.filter((target) => has(target, file))).toEqual(["chrome", "firefox"]);
    }
    expect(TARGETS.filter((target) => has(target, "sidepanel.html"))).toEqual([
      "chrome",
      "firefox",
    ]);
    expect(TARGETS.filter((target) => has(target, "content.js"))).toEqual([...TARGETS]);
  });

  it("refuses a browser without a manifest", () => {
    expect(() => manifest("opera")).toThrow('No manifest for "opera"');
  });
});
