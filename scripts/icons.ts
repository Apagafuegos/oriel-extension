import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "@playwright/test";

// Draws `docs/store/icon.svg` in the sizes that browsers and stores want. WXT puts everything in
// `public/icon` into the manifest.

const ROOT = join(import.meta.dirname, "..");
const DIRECTORY = join(ROOT, "public/icon");
/** The Chrome Web Store wants a margin around the icon of 128 pixels. */
const MARGINS = { 16: 0, 32: 0, 48: 0, 96: 0, 128: 16 };

const svg = await readFile(join(ROOT, "docs/store/icon.svg"), "utf8");
await mkdir(DIRECTORY, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, margin] of Object.entries(MARGINS)) {
  const size = Number(name);
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<style>body { margin: ${margin}px } svg { display: block; width: ${size - 2 * margin}px }</style>${svg}`,
  );
  await page.screenshot({ path: join(DIRECTORY, `${size}.png`), omitBackground: true });
}
await browser.close();
