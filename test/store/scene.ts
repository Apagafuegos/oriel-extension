import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { REPO_ROOT } from "../corpus/load.ts";

// Puts pictures of the extension on a background with a title, in the size that the Chrome Web
// Store asks for: 1280 by 800 pixels.

/** How many pixels of the screen a picture has for each of its own. Enough to stay sharp. */
export const SCALE = 2.5;
export const POPUP_WIDTH = 412;
/** Gives the popup its real size in a window of its own. */
export const AS_POPUP = `html { width: ${POPUP_WIDTH}px; min-height: 0 }
  .shell { min-height: 340px !important }`;

export interface Part {
  /** A PNG file in base64, taken at `SCALE`. */
  readonly picture: string;
  /** In pixels of the scene. */
  readonly width: number;
  readonly x: number;
  readonly y: number;
}
export interface Scene {
  readonly title: string;
  readonly isDark?: boolean;
  readonly parts: readonly Part[];
}

const tokens = createRequire(import.meta.url).resolve("@oriel/design-tokens/tokens.css");
const font = readFileSync(join(tokens, "../fonts/albert-sans-latin.woff2")).toString("base64");

/** The three panes of the logo, as large as the scene is high. */
const panes = (side: string, middle: string) => `<svg class="panes" viewBox="0 0 28 23.6">
  <path fill="${side}" d="M0 5.8 8.300 .8v22L0 17.8zM28 5.8 19.700 .8v22l8.300-5z"/>
  <path fill="${middle}" d="M10.200 0h7.600v23.600h-7.600z"/></svg>`;

export async function saveScene(page: Page, name: string, scene: Scene): Promise<void> {
  const { title, isDark = false, parts } = scene;
  const [ground, side, middle, text] = isDark
    ? ["#0e1920", "#16262f", "#1b303c", "#fff"]
    : ["#c9d9e2", "#bacfda", "#adc6d3", "#12303f"];
  const mark = isDark ? ["#8fbdd3", "#fff"] : ["#4f87a3", "#1e4258"];
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.setContent(`<!doctype html><style>
    @font-face { font-family: Albert; font-weight: 400 700; src: url(data:font/woff2;base64,${font}) }
    body { margin: 0; height: 800px; overflow: hidden; background: ${ground}; color: ${text}; font-family: Albert }
    .panes { position: absolute; top: -60px; left: 440px; height: 920px }
    .logo { position: absolute; top: 64px; left: 72px; display: flex; align-items: center; gap: 14px; font-size: 28px; font-weight: 600 }
    .logo svg { position: static; height: 32px }
    h1 { position: absolute; left: 72px; bottom: 64px; width: 420px; margin: 0; font-size: 60px; font-weight: 600; line-height: 1.05; letter-spacing: -0.02em; text-wrap: balance }
    img { position: absolute; border-radius: 14px; box-shadow: 0 0 0 1px #0d223018, 0 4px 10px #0d223022, 0 28px 70px #0d223055 }
    </style>${panes(side ?? "", middle ?? "")}
    <div class="logo">${panes(mark[0] ?? "", mark[1] ?? "")}Oriel</div><h1>${title}</h1>
    ${parts.map((it) => `<img src="data:image/png;base64,${it.picture}" style="width:${it.width}px;left:${it.x}px;top:${it.y}px">`).join("")}`);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map((it) => it.decode()));
  });
  const directory = process.env["PICTURES"] ?? join(REPO_ROOT, "docs/store");
  writeFileSync(join(directory, `${name}.png`), await page.screenshot());
}

/** The height of a picture in a scene, from the size in its header. */
export function heightAt(picture: string, width: number): number {
  const header = Buffer.from(picture.slice(0, 64), "base64");
  return (header.readUInt32BE(20) / header.readUInt32BE(16)) * width;
}

/** A picture on the right side, in the middle of the height. */
export function beside(picture: string, width: number): Part {
  return { picture, width, x: 1280 - 72 - width, y: (800 - heightAt(picture, width)) / 2 };
}
