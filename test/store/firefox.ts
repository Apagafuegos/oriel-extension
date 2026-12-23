import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { REPO_ROOT } from "../corpus/load.ts";
import { startServer } from "../corpus/server.ts";
import { launchFirefox, until } from "../e2e/firefox/driver.ts";
import { PASSWORD } from "../e2e/support/product.ts";
import { LOGINS, PAGE, SITE } from "./content.ts";
import { AS_POPUP, beside, POPUP_WIDTH, SCALE, saveScene } from "./scene.ts";

// Pictures of the extension that `pnpm release:dry-run` made, in Firefox. A choice in the menu
// opens the popup there. Chromium only puts the pictures on their background.

const { version } = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as {
  readonly version: string;
};
const pages = new Map([["/login", PAGE]]);
const server = await startServer(({ pathname }) => pages.get(pathname));
const xpi = join(REPO_ROOT, `.output/release/oriel-extension-${version}-firefox.xpi`);
const driver = await launchFirefox(xpi, [SITE]);
const browser = await chromium.launch();
const scene = await browser.newPage();
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

try {
  // As in Chromium: without this, the extension would say that the session has expired.
  const blank = await driver.open(`${driver.baseUrl}popup.html`);
  await blank.evaluate(
    `void browser.storage.local.set({ tokens: { v: 1, key: "AA==", iv: "AA==", data: "AA==" } })`,
  );
  await pause(200);
  await driver.closeTab(blank);
  await driver.send("session/unlock", { password: PASSWORD });
  for (const { name, uri, login } of LOGINS) {
    await driver.saveItem({ name, data: { login: { ...login, uris: [{ uri }] } } });
  }
  await driver.allowSites();

  const site = await driver.open(server.url(SITE, "/login"));
  await site.resize(460, 500, SCALE);
  await site.click('input[name="email"]');
  await until(
    () => site.menuText(),
    (text) => text?.includes("Harbor Books, work") === true,
    "the menu",
  );
  await pause(800);
  await saveScene(scene, "firefox-1-menu", {
    title: "Fill in where you sign in",
    parts: [beside(await site.picture(), 660)],
  });
  await site.press("Escape");

  const popup = await driver.open(`${driver.baseUrl}popup.html?tab=${site.id}`);
  await popup.evaluate(
    `document.head.append(Object.assign(document.createElement("style"), { textContent: ${JSON.stringify(AS_POPUP)} }))`,
  );
  async function takePopup(): Promise<string> {
    await pause(400);
    const height = await popup.evaluate<number>(
      "Math.ceil(document.body.getBoundingClientRect().bottom)",
    );
    return driver.corner(POPUP_WIDTH, height, SCALE);
  }
  const has = (text: string) => `document.body.innerText.includes(${JSON.stringify(text)})`;
  await until(
    () => popup.evaluate<boolean>(has("orders@example.com")),
    (isShown) => isShown,
    "the logins in the popup",
  );
  await saveScene(scene, "firefox-2-popup", {
    title: "Every login for the site",
    parts: [beside(await takePopup(), 700)],
  });
  await popup.evaluate(`document.querySelector('button[aria-label="Generator"]').click()`);
  await saveScene(scene, "firefox-3-generator", {
    title: "Password generator",
    parts: [beside(await takePopup(), 510)],
  });
} finally {
  await browser.close();
  await driver.close();
  await server.close();
}
process.exit(0);
