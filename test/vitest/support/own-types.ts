import { join } from "node:path";
import type { InlineConfig } from "wxt";

/**
 * For builds that run beside other tests. WXT writes `.wxt/tsconfig.json` again for every other
 * `outDir`, and whoever reads our `tsconfig.json` in that moment finds an empty file.
 */
export const withOwnTypes = (outDir: string): InlineConfig => ({
  outDir,
  hooks: {
    "config:resolved": ({ config }) => {
      config.wxtDir = join(outDir, ".wxt");
      config.typesDir = join(config.wxtDir, "types");
    },
  },
});
