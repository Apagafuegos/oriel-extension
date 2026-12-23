import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT } from "../corpus/load.ts";
import { startServer } from "../corpus/server.ts";
import { launchFirefox, until } from "../e2e/firefox/driver.ts";
import { PASSWORD } from "../e2e/support/product.ts";
import { LOGINS, PAGE, SITE } from "./content.ts";

// Pictures of the extension that `pnpm release:dry-run` made, in Firefox. A choice in the menu
// opens the popup there. As in Chromium, the popup is laid over the website.

/** With `SCALE`, 1280 by 800 pixels. */
const SIZE = [1024, 640] as const;
const SCALE = 1.25;
const POPUP_WIDTH = 360;

const { version } = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as {
  readonly version: string;
};
const pages = new Map([["/login", PAGE]]);
const server = await startServer(({ pathname }) => pages.get(pathname));
const xpi = join(REPO_ROOT, `.output/release/pk-extension-${version}-firefox.xpi`);
const driver = await launchFirefox(xpi, [SITE]);
const save = (name: string, picture: string) =>
  writeFileSync(join(REPO_ROOT, `docs/store/firefox-${name}.png`), Buffer.from(picture, "base64"));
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
  await site.resize(...SIZE, SCALE);
  await site.click('input[name="email"]');
  await until(
    () => site.menuText(),
    (text) => text?.includes("Harbor Books, work") === true,
    "the menu",
  );
  await pause(800);
  save("1-menu", await site.picture());
  await site.press("Escape");
  await site.click("h1");
  await pause(400);
  const background = await site.picture();

  const popup = await driver.open(`${driver.baseUrl}popup.html?tab=${site.id}`);
  await popup.evaluate(
    `document.documentElement.style.cssText = "width: ${POPUP_WIDTH}px; min-height: 0"`,
  );
  async function savePopup(name: string): Promise<void> {
    await pause(400);
    const height = await popup.evaluate<number>(
      "Math.ceil(document.body.getBoundingClientRect().bottom)",
    );
    const picture = await driver.corner(POPUP_WIDTH, height, SCALE);
    pages.set(
      `/${name}`,
      `<!doctype html><title>Picture</title><style>body { margin: 0; overflow: hidden }
      .site { display: block; width: ${SIZE[0]}px } .popup { position: absolute; top: 10px; right: 30px;
      width: ${POPUP_WIDTH}px; border-radius: 10px; box-shadow: 0 0 0 1px #0002, 0 12px 40px #0005 }
      </style><img class="site" src="data:image/png;base64,${background}"><img class="popup" src="data:image/png;base64,${picture}">`,
    );
    const frame = await driver.open(server.url(SITE, `/${name}`));
    await frame.resize(...SIZE, SCALE);
    await pause(400);
    save(name, await frame.picture());
    await driver.closeTab(frame);
  }
  const has = (text: string) => `document.body.innerText.includes(${JSON.stringify(text)})`;
  await until(
    () => popup.evaluate<boolean>(has("orders@example.com")),
    (isShown) => isShown,
    "the logins in the popup",
  );
  await savePopup("2-popup");
  // The picture before is in front now.
  await driver.showTab(popup);
  await popup.evaluate(`document.querySelector('button[aria-label="Generator"]').click()`);
  await savePopup("3-generator");
} finally {
  await driver.close();
  await server.close();
}
process.exit(0);
