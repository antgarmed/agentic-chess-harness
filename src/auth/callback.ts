/** The loopback address the browser comes back to after signing in. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { AuthError } from "./error.ts";

/** A listener for one sign-in. */
export interface Callback {
  /** What to send as `redirect_uri`. */
  redirectUri: string;
  /**
   * The query of the first request that carries the expected `state`.
   *
   * @throws {@link AuthError} When none arrives in time.
   */
  received: Promise<URLSearchParams>;
  /** Stops listening. */
  close(): void;
}

/** Listens on a free port of 127.0.0.1. Requests without `state` are turned away. */
export async function listenForCallback(state: string, timeoutMs: number): Promise<Callback> {
  const path = "/auth/callback";
  const { promise, resolve, reject } = Promise.withResolvers<URLSearchParams>();
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const expected = url.pathname === path && url.searchParams.get("state") === state;
    response.writeHead(expected ? 200 : 400, {
      "content-type": "text/plain; charset=utf-8",
      connection: "close",
    });
    response.end(
      expected
        ? "You can close this page and go back to the terminal."
        : "This is not the sign-in that ACH is waiting for.",
    );
    if (expected) resolve(url.searchParams);
  });
  await new Promise<void>((listening, failed) => {
    server.once("error", failed);
    server.listen(0, "127.0.0.1", listening);
  });
  const timer = setTimeout(
    () => reject(new AuthError("The sign-in was not completed in time. Try again")),
    timeoutMs,
  );
  promise.catch(() => {});
  return {
    redirectUri: `http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`,
    received: promise,
    close() {
      clearTimeout(timer);
      server.close();
      server.closeAllConnections();
    },
  };
}
