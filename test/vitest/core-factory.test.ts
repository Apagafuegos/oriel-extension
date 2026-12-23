import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { toFactory } from "../../build/core-module.ts";

const script = readFileSync(fileURLToPath(import.meta.resolve("@oriel/core-wasm")), "utf8");
const wasm = readFileSync(
  fileURLToPath(import.meta.resolve("@oriel/core-wasm/oriel_wasm_bg.wasm")),
);

it("makes copies that share nothing, with everything that the package has", async () => {
  const address = `data:text/javascript,${encodeURIComponent(toFactory(script))}`;
  const { createCore } = (await import(/* @vite-ignore */ address)) as {
    createCore(): typeof import("@oriel/core-wasm");
  };
  const [one, two] = [createCore(), createCore()];
  expect(Object.keys(one).sort()).toEqual(Object.keys(await import("@oriel/core-wasm")).sort());
  const first = one.initSync({ module: wasm });
  const second = two.initSync({ module: wasm });
  expect(first.memory).not.toBe(second.memory);
  const identity = one.bridge_identity_create();
  expect(one.bridge_identity_public(identity).length).toBeGreaterThan(0);
  expect(() => two.bridge_identity_public(identity)).toThrow();
});

it("refuses a script that it does not understand", () => {
  expect(() => toFactory(`import "./other.js";\n${script}`)).toThrow(/looks different/);
  expect(() => toFactory(`${script}\nexport const more = 1;`)).toThrow(/looks different/);
  expect(() => toFactory("export function lock() {}")).toThrow(/looks different/);
});
