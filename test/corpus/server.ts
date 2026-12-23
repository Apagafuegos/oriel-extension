import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** A key pair for `*.pk.test` that exists only as long as the server. Needs `openssl`. */
function createCertificate(): { key: Buffer; cert: Buffer } {
  const directory = mkdtempSync(join(tmpdir(), "oriel-test-certificate-"));
  try {
    const [key, cert] = [join(directory, "key.pem"), join(directory, "cert.pem")];
    execFileSync(
      "openssl",
      [
        ...["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes"],
        ...["-days", "2", "-subj", "/CN=pk.test", "-keyout", key, "-out", cert],
        ...["-addext", "subjectAltName=DNS:pk.test,DNS:*.pk.test,DNS:*.shop.pk.test"],
      ],
      { stdio: "pipe" },
    );
    return { key: readFileSync(key), cert: readFileSync(cert) };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export interface TestServer {
  readonly port: number;
  /** Address of a path on a `*.pk.test` host. */
  url(host: string, path: string): string;
  close(): Promise<void>;
}

/**
 * Serves test pages over HTTPS for every host name. Browsers find it with `HOST_RULES`, so pages
 * have real, different origins. `respond` returns the HTML of a page, or `undefined` for a 404.
 */
export async function startServer(respond: (url: URL) => string | undefined): Promise<TestServer> {
  const server = createServer(createCertificate(), (request, response) => {
    const html = respond(new URL(request.url ?? "/", `https://${request.headers.host}`));
    response.writeHead(html === undefined ? 404 : 200, {
      "content-type": "text/html; charset=utf-8",
      // `no-store` would also keep pages out of the back/forward cache.
      "cache-control": "no-cache",
    });
    response.end(html);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    port,
    url: (host, path) => `https://${host}:${port}${path}`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

/** Chromium arguments that send all `pk.test` hosts to this machine. */
export const HOST_RULES = [
  "--host-resolver-rules=MAP pk.test 127.0.0.1, MAP *.pk.test 127.0.0.1",
  "--ignore-certificate-errors",
];
