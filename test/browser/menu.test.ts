import { afterEach, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { createMenu } from "../../src/overlay/menu.ts";

afterEach(() => document.body.replaceChildren());

it("asks for the menu of a field only once, by the click or by the focus", async () => {
  const field = document.createElement("input");
  const other = document.createElement("button");
  document.body.append(field, other);
  const onWanted = vi.fn();
  const menu = createMenu({
    ...{ frameUrl: "about:blank", origin: location.origin, send: () => {}, onWanted },
    ...{ hold: () => () => {}, isVisible: async () => true },
  });
  menu.entered(field, "username");
  other.focus();
  // The focus that follows this click is reported by itself.
  await userEvent.click(field);
  expect(document.activeElement).toBe(field);
  expect(onWanted).not.toHaveBeenCalled();
  await userEvent.click(field);
  expect(onWanted).toHaveBeenCalledTimes(1);
  await userEvent.keyboard("{ArrowDown}");
  expect(onWanted).toHaveBeenCalledTimes(2);
  menu.discard();
});
