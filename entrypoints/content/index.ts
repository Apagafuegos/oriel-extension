import { browser } from "wxt/browser";
import { defineUnlistedScript } from "wxt/utils/define-unlisted-script";
import { defaultClassifier } from "@/src/engine/classify.ts";
import { startLifecycle } from "@/src/engine/lifecycle.ts";
import { createTarget } from "@/src/engine/target.ts";

/** Isolated world. Registered by the background after the user grants site access. */
export default defineUnlistedScript(() => {
  const target = createTarget({
    connect: () => browser.runtime.connect(),
    classifier: defaultClassifier,
    lifecycle: () => lifecycle,
  });
  const lifecycle = startLifecycle({
    classifier: defaultClassifier,
    onFocused: target.focused,
    onReleased: target.released,
  });
});
