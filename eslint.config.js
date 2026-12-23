import noUnsanitized from "eslint-plugin-no-unsanitized";
import tseslint from "typescript-eslint";

// Biome covers general lint rules. ESLint covers only the security boundaries below.

const HTML_SINKS =
  "/^(innerHTML|outerHTML|srcdoc|srcDoc|insertAdjacentHTML|setHTMLUnsafe|parseHTMLUnsafe|createContextualFragment|parseFromString)$/";
const NETWORK_APIS = [
  "fetch",
  "WebSocket",
  "XMLHttpRequest",
  "EventSource",
  "WebTransport",
  "RTCPeerConnection",
  "importScripts",
];
const NETWORK = `/^(${NETWORK_APIS.join("|")})$/`;
const GLOBAL_OBJECT = "/^(globalThis|window|self|top|parent|frames)$/";

/** It holds the keys of the vault, so it exists once, in the background. */
const CORE_IMPORT = {
  group: ["@oriel/core-wasm", "@oriel/core-wasm/*"],
  allowTypeImports: true,
  message: "Only src/vault/core.ts loads the cryptographic module.",
};

const sinkMessage = "HTML-parsing sinks are banned. Build DOM nodes or use textContent.";
const networkMessage = "Only src/vault/net.ts may use the network.";

const sinkSyntax = [
  `MemberExpression[property.name=${HTML_SINKS}]`,
  `MemberExpression[property.value=${HTML_SINKS}]`,
  `Property[key.name=${HTML_SINKS}]`,
  `Property[key.value=${HTML_SINKS}]`,
  `JSXAttribute[name.name=${HTML_SINKS}]`,
  `JSXAttribute[name.name.name=${HTML_SINKS}]`,
  "MemberExpression[object.name='document'][property.name=/^writeln?$/]",
  "MemberExpression[object.property.name='document'][property.name=/^writeln?$/]",
  "CallExpression[callee.property.name=/^setAttribute(NS)?$/] > Literal[value=/^(srcdoc|on[a-z]+)$/i]",
].map((selector) => ({ selector, message: sinkMessage }));
const networkSyntax = [
  `MemberExpression[object.name=${GLOBAL_OBJECT}][property.name=${NETWORK}]`,
  `MemberExpression[object.name=${GLOBAL_OBJECT}][property.value=${NETWORK}]`,
  `VariableDeclarator[init.name=${GLOBAL_OBJECT}] > ObjectPattern > Property[key.name=${NETWORK}]`,
  "MemberExpression[property.name='sendBeacon']",
].map((selector) => ({ selector, message: networkMessage }));

/** Code that runs inside web pages. `build/content-boundary.ts` also checks the finished bundles. */
const PAGE_CODE = [
  "entrypoints/content/**",
  "entrypoints/webauthn-{bridge,main}.ts",
  "src/engine/**",
  "src/overlay/**",
  "src/webauthn/{bridge,channel}.ts",
];
const PAGE_IMPORTS = [
  String.raw`\.{1,2}/(?!.*(?:^|/)(?:vault|ui|bridge|agent)/)`,
  "@/src/(?:engine|overlay)/",
  "@/src/webauthn/(?:bridge|channel)",
  "@/src/protocol/kinds",
  "@floating-ui/dom$",
  "@oriel/autofill-lexicon/",
  "wxt/browser$",
  "wxt/utils/define-unlisted-script$",
];

/** @type {import("eslint").Linter.Config[]} */
export default [
  { ignores: [".output/", ".wxt/", "coverage/"] },
  {
    files: ["entrypoints/**/*.{ts,tsx}", "src/**/*.{ts,tsx}"],
    // An inline comment must not be able to switch off a security rule.
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: "off" },
    languageOptions: {
      parser: tseslint.parser,
      // `no-implied-eval` only looks at declared globals.
      globals: Object.fromEntries(
        ["window", "self", "globalThis", "setTimeout", "setInterval"].map((name) => [
          name,
          "readonly",
        ]),
      ),
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: {
      "no-unsanitized": noUnsanitized,
      "@typescript-eslint": tseslint.plugin,
    },
    rules: {
      "no-eval": "error",
      "no-implied-eval": "error",
      "no-new-func": "error",
      "no-script-url": "error",
      "no-unsanitized/method": "error",
      "no-unsanitized/property": "error",
      "no-restricted-globals": [
        "error",
        ...NETWORK_APIS.map((name) => ({ name, message: networkMessage })),
      ],
      "no-restricted-syntax": ["error", ...sinkSyntax, ...networkSyntax],
      "@typescript-eslint/no-restricted-imports": ["error", { patterns: [CORE_IMPORT] }],
    },
  },
  {
    files: ["src/vault/core.ts"],
    rules: { "@typescript-eslint/no-restricted-imports": "off" },
  },
  {
    files: ["src/vault/net.ts"],
    rules: {
      "no-restricted-globals": "off",
      "no-restricted-syntax": ["error", ...sinkSyntax],
    },
  },
  {
    files: PAGE_CODE,
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: `^(?!${PAGE_IMPORTS.join("|")})`,
              allowTypeImports: true,
              message: "Page code must not load UI frameworks, Valibot, WASM or vault code.",
            },
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        ...sinkSyntax,
        ...networkSyntax,
        { selector: "ImportExpression", message: "Page code is one file. Use static imports." },
      ],
    },
  },
];
