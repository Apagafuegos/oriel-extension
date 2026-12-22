import { expect, it } from "vitest";
import { parseServerUrl } from "../../src/vault/server-url.ts";

it.each([
  ["https://vault.example.com", "https://vault.example.com"],
  [" vault.example.com/ ", "https://vault.example.com"],
  ["HTTPS://Vault.Example.com:8443", "https://vault.example.com:8443"],
  ["vault.example.com:8443", "https://vault.example.com:8443"],
  ["http://localhost:8080", "http://localhost:8080"],
  ["http://127.0.0.1", "http://127.0.0.1"],
])("accepts %s", (typed, origin) => expect(parseServerUrl(typed)).toBe(origin));

it.each([
  ...["http://vault.example.com", "http://192.168.0.2", "http://localhost.example.com"],
  ...["http://127.0.0.1.example.com", "http://[::1]:8080"],
])("refuses %s, which is not encrypted", (typed) =>
  expect(() => parseServerUrl(typed)).toThrow("InsecureServer"),
);

it.each([
  ...["", "https://", "not a url", "ftp://vault.example.com", "javascript://vault.example.com"],
  ...["https://user:pass@vault.example.com", "https://vault.example.com/pk"],
  ...["https://vault.example.com?a", "https://vault.example.com#a", "http://user@localhost"],
])("refuses %j, which is no server", (typed) =>
  expect(() => parseServerUrl(typed)).toThrow("InvalidServer"),
);
