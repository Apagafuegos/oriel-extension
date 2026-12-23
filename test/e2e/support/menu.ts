import type { Page } from "@playwright/test";
import type { Box } from "../../../src/overlay/position.ts";
import { type Background, type Scope, until } from "./test.ts";

/** The notice has the same kind of element, and this width. */
const NOTICE_WIDTH = 360;

/** Where the menu is in the window, or `null` without one. Looks into all frames. */
export async function menuBox(page: Page): Promise<Box | null> {
  for (const frame of page.frames()) {
    if (!/pk\.test/.test(frame.url()) || frame.isDetached()) continue;
    const box = await frame
      .evaluate((noticeWidth) => {
        const host = [...document.querySelectorAll("*")].find((it) => {
          const { width } = it.getBoundingClientRect();
          return /^oriel-[a-z]{8}$/.test(it.localName) && width > 0 && width !== noticeWidth;
        });
        const { x, y, width, height } = host?.getBoundingClientRect() ?? {};
        return x === undefined ? null : ({ x, y, width, height } as Box);
      }, NOTICE_WIDTH)
      // The frame may go away while we look.
      .catch(() => null);
    if (box === null) continue;
    const outer = frame.parentFrame() && (await (await frame.frameElement()).boundingBox());
    return { ...box, x: box.x + (outer?.x ?? 0), y: box.y + (outer?.y ?? 0) };
  }
  return null;
}
export const menuOpened = (page: Page) =>
  until(
    () => menuBox(page),
    (it) => it !== null,
  ) as Promise<Box>;
export const menuClosed = (page: Page) =>
  until(
    () => menuBox(page),
    (it) => it === null,
  );

/** Middle of the first option. */
export const firstOption = ({ x, y, width }: Box) => ({ x: x + width / 2, y: y + 24 });

export const offerMenus = ({ worker }: Background, accessible = false) =>
  worker.evaluate((it) => {
    Object.assign((globalThis as Scope).harness, { menu: true, accessible: it });
  }, accessible);
export const chosenIn = ({ worker }: Background) =>
  worker.evaluate(() => (globalThis as Scope).harness.chosen);
/** Waits until the menu document got its content. */
export const claimed = ({ worker }: Background) =>
  until(
    () => worker.evaluate(() => (globalThis as Scope).harness.token),
    (it) => it !== "",
  );
