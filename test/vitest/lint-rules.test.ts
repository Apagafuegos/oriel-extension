import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";
import { forbiddenModules } from "../../build/content-boundary.ts";

const eslint = new ESLint();

async function violations(filePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? []).map(({ ruleId, message }) => ruleId ?? message);
}

describe("HTML and code sinks", () => {
  it.each([
    "el.innerHTML = x;",
    "el.innerHTML = '';",
    "el['innerHTML'] = x;",
    "el.outerHTML = x;",
    "frame.srcdoc = x;",
    "Object.assign(el, { innerHTML: x });",
    "el.insertAdjacentHTML('beforeend', x);",
    "el.setHTMLUnsafe(x);",
    "document.write(x);",
    "window.document.writeln(x);",
    "range.createContextualFragment(x);",
    "new DOMParser().parseFromString(x, 'text/html');",
    "el.setAttribute('onclick', x);",
    "eval(x);",
    "new Function(x);",
    "setTimeout('x()', 1);",
    "location.href = 'javascript:x()';",
    "export const view = <div innerHTML={x} />;",
    "export const view = <div prop:innerHTML={x} />;",
    "// eslint-disable-next-line\nel.innerHTML = x;",
  ])("rejects %s", async (code) => {
    expect(await violations("src/ui/Example.tsx", code)).not.toEqual([]);
    expect(
      await violations("src/vault/net.ts", code.includes("<div") ? "eval(x)" : code),
    ).not.toEqual([]);
  });

  it("accepts text and clipboard writes", async () => {
    const code = "el.textContent = x; void navigator.clipboard.write(items);";
    expect(await violations("src/ui/Example.tsx", code)).toEqual([]);
  });
});

describe("network access", () => {
  const calls = [
    "void fetch(url);",
    "void globalThis.fetch(url);",
    "void self['fetch'](url);",
    "const { fetch: f } = globalThis; void f(url);",
    "new WebSocket(url);",
    "new window.WebSocket(url);",
    "new XMLHttpRequest();",
    "new EventSource(url);",
    "navigator.sendBeacon(url);",
  ];

  it.each(calls)("rejects %s outside net.ts", async (code) => {
    for (const file of [
      "src/vault/sync.ts",
      "entrypoints/background/index.ts",
      "src/engine/x.ts",
    ]) {
      expect(await violations(file, code), file).not.toEqual([]);
    }
  });

  it.each(calls)("accepts %s in net.ts", async (code) => {
    expect(await violations("src/vault/net.ts", code)).toEqual([]);
  });
});

describe("the cryptographic module", () => {
  const code = 'import * as core from "@oriel/core-wasm"; core.lock(1);';

  it("is loaded in one file", async () => {
    expect(await violations("src/vault/core.ts", code)).toEqual([]);
    for (const file of ["src/vault/session.ts", "src/ui/Example.tsx", "entrypoints/popup/x.ts"]) {
      expect(await violations(file, code), file).not.toEqual([]);
      const url = 'import url from "@oriel/core-wasm/oriel_wasm_bg.wasm?url"; load(url);';
      expect(await violations(file, url), file).not.toEqual([]);
    }
  });
});

describe("page code imports", () => {
  const files = [
    ...["entrypoints/content/index.ts", "src/engine/x.ts", "src/webauthn/bridge.ts"],
    ...["entrypoints/webauthn-main.ts", "entrypoints/webauthn-bridge.ts"],
  ];

  it.each([
    'import { render } from "solid-js/web"; render();',
    'import * as v from "valibot"; v.parse();',
    'import init from "@oriel/core-wasm"; init();',
    'import { router } from "@/src/protocol/router.ts"; router();',
    'import { session } from "../../src/vault/session.ts"; session();',
    'import "wxt/utils/content-script-context";',
    'void import("solid-js");',
  ])("rejects %s", async (code) => {
    for (const file of files) expect(await violations(file, code), file).not.toEqual([]);
  });

  it.each([
    'import type { ContentMessage } from "@/src/protocol/messages.ts"; export type M = ContentMessage;',
    'import { computePosition } from "@floating-ui/dom"; computePosition();',
    'import { classify } from "@/src/engine/classify.ts"; classify();',
    'import { helper } from "./helper.ts"; helper();',
  ])("accepts %s", async (code) => {
    for (const file of files) expect(await violations(file, code), file).toEqual([]);
  });

  it("leaves extension pages alone", async () => {
    const code = 'import { render } from "solid-js/web"; render();';
    expect(await violations("entrypoints/popup/main.tsx", code)).toEqual([]);
  });
});

describe("finished bundles", () => {
  it("finds forbidden modules that arrive through other modules", () => {
    const allowed = [
      "\0virtual:wxt-plugins",
      "/repo/entrypoints/content/index.ts",
      "/repo/src/engine/classify.ts",
      "/repo/node_modules/.pnpm/wxt@0.21.5/node_modules/wxt/dist/utils/define-unlisted-script.mjs",
      "/repo/node_modules/.pnpm/@floating-ui+dom@1.8.1/node_modules/@floating-ui/dom/dist/index.mjs",
    ];
    const forbidden = [
      "/repo/node_modules/.pnpm/valibot@1.6.0/node_modules/valibot/dist/index.mjs",
      "/repo/node_modules/.pnpm/solid-js@1.9.21/node_modules/solid-js/web/dist/web.js",
      "C:\\repo\\src\\vault\\session.ts",
      "/repo/node_modules/.pnpm/@floating-ui+dom@1.8.1/node_modules/@oriel/core-wasm/index.js",
      "/repo/src/engine/pk.wasm?url",
    ];
    expect(forbiddenModules([...allowed, ...forbidden])).toEqual(forbidden);
  });
});
