import { browser } from "wxt/browser";
import { defineUnlistedScript } from "wxt/utils/define-unlisted-script";
import { defaultClassifier } from "@/src/engine/classify.ts";
import { startLifecycle } from "@/src/engine/lifecycle.ts";
import { createTarget } from "@/src/engine/target.ts";
import { checkGate } from "@/src/engine/visibility.ts";
import { createMenu } from "@/src/overlay/menu.ts";
import { createNotice } from "@/src/overlay/notice.ts";

/** Web pages cannot see this, because the script has a global object of its own. */
const scope = globalThis as { pkIsRunning?: boolean };

/**
 * Isolated world. The background registers it for all pages after the user has granted access, and
 * otherwise puts it into a single tab. Both can happen to the same page.
 */
export default defineUnlistedScript(() => {
  if (scope.pkIsRunning) return;
  scope.pkIsRunning = true;
  const target = createTarget({
    connect: () => browser.runtime.connect(),
    classifier: defaultClassifier,
    lifecycle: () => lifecycle,
    menu: () => menu,
    notice: () => notice,
  });
  const notice = createNotice({
    frameUrl: browser.runtime.getURL("/notice.html"),
    origin: browser.runtime.getURL("/"),
    send: target.send,
    onEntered: () => menu.close("dismissed"),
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
    onEntered: target.hello,
    onSubmitted: target.submitted,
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
        if (!scope.pkIsRunning) return;
        // The badge, and the next step of a sign-in that began on another page.
        target.hello();
        menu.prepare();
        // Decodes the lexicon, which the first focus would otherwise wait for.
        defaultClassifier();
      }),
  });
  // The background wants to talk to this document, for example after a shortcut.
  const onMessage = (message: unknown) => {
    const isStop = (message as { type?: unknown } | null)?.type === "stop";
    if (isStop) stop();
    else target.hello();
  };
  /** The user has withdrawn the access. The script can be put here again later. */
  function stop(): void {
    browser.runtime.onMessage.removeListener(onMessage);
    lifecycle.stop();
    menu.discard();
    notice.close();
    target.close();
    scope.pkIsRunning = false;
  }
  browser.runtime.onMessage.addListener(onMessage);
});

const whenIdle = (run: () => void) =>
  // Safari has no idle callbacks.
  "requestIdleCallback" in globalThis
    ? requestIdleCallback(run, { timeout: 2_000 })
    : setTimeout(run, 200);
