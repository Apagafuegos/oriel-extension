import type { Plugin } from "vite";

const ENTRY = "virtual:wxt-unlisted-script-entrypoint";

/**
 * WXT catches what a script throws at startup, logs it in development, and throws it again. In a
 * release that does nothing, but it takes about 60 bytes of each script that runs in web pages.
 */
export function plainEntry(): Plugin {
  let isRelease = false;
  return {
    name: "oriel:plain-entry",
    configResolved({ mode }) {
      isRelease = mode === "production";
    },
    transform(_, id) {
      const [name, path] = id.split("?");
      if (!isRelease || path === undefined || !name?.endsWith(ENTRY)) return null;
      return `import script from ${JSON.stringify(path)};\nexport default script.main();`;
    },
  };
}
