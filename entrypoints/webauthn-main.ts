import { defineUnlistedScript } from "wxt/utils/define-unlisted-script";

/** Page world, so nothing here is trusted. Safari has no such script: its OS provider handles passkeys. */
export default defineUnlistedScript({
  exclude: ["safari"],
  main() {},
});
