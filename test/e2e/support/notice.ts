import { expect, type Frame, type Page } from "@playwright/test";
import { unlessStuck, until } from "./test.ts";

const isNotice = (frame: Frame) => frame.url().endsWith("/notice.html") && !frame.isDetached();

/** The document of the notice, once it says something. */
export async function noticeSaying(page: Page, text: string | RegExp): Promise<Frame> {
  const shown = await until(
    async () => {
      for (const frame of page.frames().filter(isNotice)) {
        const content = await frame.evaluate(() => document.body.textContent ?? "").catch(() => "");
        if (typeof text === "string" ? content.includes(text) : text.test(content)) return frame;
      }
      return null;
    },
    (it) => it !== null,
  );
  return shown as Frame;
}
export const noNotice = (page: Page) =>
  expect.poll(() => page.frames().filter(isNotice).length).toBe(0);

/** Presses a button like a user, who moves there first and needs a moment to read. */
export async function press(page: Page, notice: Frame, name: string): Promise<void> {
  const button = notice.getByRole("button", { name, exact: true });
  await button.hover();
  // The pointer has jumped, after which a choice counts only when the notice was visible for a while.
  await page.waitForTimeout(500);
  await unlessStuck(button.click());
}
