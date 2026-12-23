import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Writes what lets a browser with this profile start the relay. Chromium on Linux reads
// <profile>/NativeMessagingHosts/com.oriel.bridge.json; the manifest points at a shell script next to
// it, which runs the same `main.ts` a real install would run.

/** Quoted for `/bin/sh`, so that a path with a space survives. */
const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

export async function installHost(options: {
  profile: string;
  extensionOrigin: string;
  socketPath: string;
}): Promise<void> {
  const dir = join(options.profile, "NativeMessagingHosts");
  await mkdir(dir, { recursive: true });
  const script = join(dir, "com.oriel.bridge.sh");
  const manifest = {
    name: "com.oriel.bridge",
    description: "Oriel native messaging host (test mock)",
    path: script,
    type: "stdio",
    allowed_origins: [options.extensionOrigin],
  };
  await writeFile(join(dir, "com.oriel.bridge.json"), `${JSON.stringify(manifest, null, 2)}\n`);

  const main = fileURLToPath(new URL("./main.ts", import.meta.url));
  const command = [process.execPath, main, options.socketPath].map(quote).join(" ");
  await writeFile(script, `#!/bin/sh\nexec ${command}\n`, { mode: 0o755 });
}
