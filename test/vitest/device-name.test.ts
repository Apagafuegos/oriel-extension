import { expect, it, vi } from "vitest";

vi.mock("wxt/browser", () => ({ browser: {} }));
const { browserName } = await import("../../src/vault/device-name.ts");

it("names the browser and not the one it is built on", () => {
  const brands = (...names: string[]) => ({ brands: names.map((brand) => ({ brand })) });
  const fake = "Not;A=Brand";
  expect(browserName("chrome", brands(fake, "Chromium", "Google Chrome"))).toBe("Chrome");
  expect(browserName("chrome", brands("Microsoft Edge", fake, "Chromium"))).toBe("Edge");
  expect(browserName("chrome", brands("Chromium", "Brave", "Not)A;Brand"))).toBe("Brave");
  expect(browserName("chrome", brands("Chromium", fake))).toBe("Chromium");
  expect(browserName("chrome", undefined)).toBe("Chromium");
  expect(browserName("firefox", undefined)).toBe("Firefox");
});
