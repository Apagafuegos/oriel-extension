import { browser } from "wxt/browser";
import { defineUnlistedScript } from "wxt/utils/define-unlisted-script";
import { defaultClassifier } from "@/src/engine/classify.ts";
import { startLifecycle } from "@/src/engine/lifecycle.ts";
import { createTarget } from "@/src/engine/target.ts";
import { checkGate } from "@/src/engine/visibility.ts";
import { createMenu } from "@/src/overlay/menu.ts";

/** Isolated world. Registered by the background after the user grants site access. */
export default defineUnlistedScript(() => {
  const target = createTarget({
    connect: () => browser.runtime.connect(),
    classifier: defaultClassifier,
    lifecycle: () => lifecycle,
    menu: () => menu,
  });
  const menu = createMenu({
    frameUrl: browser.runtime.getURL("/menu.html"),
    origin: browser.runtime.getURL("/"),
    send: target.send,
    hold: () => lifecycle.hold(),
    onWanted: () => announce(),
    isVisible: async (field) => (await checkGate(field)) === null,
  });
  /** Tells the background about the field in use, which answers with a menu if it has one. */
  let announce = () => {};
  const lifecycle = startLifecycle({
    classifier: defaultClassifier,
    onFocused(field, form) {
      announce = () => target.focused(field, form);
      // The focus also comes back from inside the menu.
      if (!menu.isOpenFor(field.element)) announce();
      if (field.kind !== null) menu.entered(field.element, field.kind);
    },
    onReleased() {
      menu.left();
      target.released();
    },
    onLikelyLogin: () =>
      whenIdle(() => {
        menu.prepare();
        // Decodes the lexicon, which the first focus would otherwise wait for.
        defaultClassifier();
      }),
  });
});

const whenIdle = (run: () => void) =>
  // Safari has no idle callbacks.
  "requestIdleCallback" in globalThis
    ? requestIdleCallback(run, { timeout: 2_000 })
    : setTimeout(run, 200);
