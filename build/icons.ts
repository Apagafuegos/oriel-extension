import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const PLACE = "<!-- icons -->";

/**
 * Puts the icons into the pages that show some. As a file of its own, Chromium would load and parse
 * all of them again for every single icon, which takes longer than everything else in the popup.
 */
export function icons(): Plugin {
  return {
    name: "oriel:icons",
    transformIndexHtml: {
      order: "pre",
      async handler(html) {
        if (!html.includes(PLACE)) return html;
        const sprite = fileURLToPath(import.meta.resolve("@oriel/icons/sprite.svg"));
        return html.replace(PLACE, `<div hidden>${await readFile(sprite, "utf8")}</div>`);
      },
    },
  };
}
