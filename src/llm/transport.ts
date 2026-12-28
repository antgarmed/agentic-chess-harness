/**
 * The HTTP side of a request: sends it, watches the answer for failures of the server and keeps
 * credentials out of every error.
 */
import { asRecord, parseObject } from "./json.ts";
import { ProviderError } from "./provider.ts";

/** Sends one HTTP request. Has the shape of the global `fetch`. */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** Watches the events of one streamed answer, to tell failures of the server from answers. */
export interface Inspector {
  /**
   * Looks at one event before the SDK reads it, and may fix it in place.
   *
   * @returns The failure the event reports, if it does.
   */
  event(data: Record<string, unknown>): ProviderError | undefined;
  /** @returns Why the answer as a whole is no answer, once the stream is over. */
  end(): ProviderError | undefined;
}

/** A failure that the server reports inside its answer. `detail` is shown only when it is text. */
export function serverFailure(detail: unknown): ProviderError {
  const why = typeof detail === "string" ? detail : "no details";
  return new ProviderError("bad_response", `The server failed: ${why}`);
}

/** The stream ended before the answer did. */
export function cutOff(): ProviderError {
  return new ProviderError("network", "The answer was cut off before it was complete");
}

/** What the transport of one request needs. */
export interface TransportOptions {
  /** Sends the request. */
  send: Fetch;
  /** Watches the events of the answer. */
  inspector(): Inspector;
  /** Removes the credentials from a text. */
  redact: (text: string) => string;
  /** Aborts the request. */
  cancel: AbortSignal;
  /** Names a refused request better than its HTTP status does, when the server says more. */
  httpError?(status: number, body: string): ProviderError | undefined;
}

/** The `fetch` that the SDK makes one request through. */
export interface Transport {
  /** Sends the request and passes on its events. */
  fetch(input: unknown, init?: RequestInit): Promise<Response>;
  /**
   * @returns Why the request failed, once it has. The SDK may report it as something else, so this
   *   is what to throw.
   */
  failure(): ProviderError | undefined;
}

/** Creates the transport of one request. */
export function createTransport(options: TransportOptions): Transport {
  const { send, redact, cancel } = options;
  let failure: ProviderError | undefined;

  const fail = (error: ProviderError) => {
    failure = new ProviderError(error.code, redact(error.message).slice(0, 320), {
      cause: error.cause,
      permanent: error.permanent,
    });
    return failure;
  };
  const unreachable = (url: string, thrown: unknown) => {
    const detail = thrown instanceof Error ? thrown.message : String(thrown);
    return fail(new ProviderError("network", `Cannot reach ${url}: ${detail}`));
  };

  return {
    failure: () => failure,
    async fetch(input, init) {
      const url = String(input);
      let response: Response;
      // Set when the body is not a stream of events, which is read whole.
      let whole: string | undefined;
      try {
        response = await send(url, {
          ...init,
          signal: cancel,
          // Turns off the limit of about 300 s that Bun adds, so only `timeoutMs` applies.
          ...({ timeout: false } as object),
        });
        const json = response.headers.get("content-type")?.includes("application/json");
        if (!response.ok || json || !response.body) whole = await response.text();
      } catch (thrown) {
        // A `fetch` that prepares the request, such as with a token, says itself what failed.
        if (thrown instanceof ProviderError) throw (failure = thrown);
        throw unreachable(url, thrown);
      }
      if (!response.ok) {
        const body = redact(whole ?? "");
        failure = options.httpError?.(response.status, body) ?? httpError(response.status, body);
        throw failure;
      }
      const inspector = options.inspector();
      if (whole !== undefined || !response.body) {
        // Some servers report a failure as plain JSON, even to a request for a stream.
        const data = parseObject(whole ?? "");
        throw fail(
          (data && inspector.event(data)) ??
            new ProviderError("bad_response", "The server did not stream the answer"),
        );
      }
      const events = inspectEvents(response.body, inspector, cancel, fail, (thrown) =>
        unreachable(url, thrown),
      );
      return new Response(events, { headers: response.headers });
    },
  };
}

/**
 * Passes on the server-sent events of `source`, after `inspector` has seen each one. The stream
 * errors with a {@link ProviderError} when the server fails or stops before the answer is complete.
 * It ends at `[DONE]`, even if the server keeps the connection open.
 */
function inspectEvents(
  source: ReadableStream<Uint8Array>,
  inspector: Inspector,
  cancel: AbortSignal,
  fail: (error: ProviderError) => ProviderError,
  unreachable: (thrown: unknown) => ProviderError,
): ReadableStream<Uint8Array> {
  const reader = source.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  // Not every body ends by itself when the request is aborted.
  const aborted = new Promise<never>((_, reject) => {
    const abort = () => reject(new Error("Aborted"));
    if (cancel.aborted) abort();
    cancel.addEventListener("abort", abort, { once: true });
  });
  aborted.catch(() => {});
  let buffer = "";
  let events = 0;

  /** The event to pass on, `""` for one without data, or `undefined` at the end of the answer. */
  function inspect(event: string): string | undefined {
    const data = event
      .split(/\r?\n/)
      .flatMap((line) => (line.startsWith("data:") ? [line.slice(5).trimStart()] : []))
      .join("\n");
    if (data === "") return "";
    events += 1;
    if (data === "[DONE]") return undefined;
    const parsed = parseObject(data);
    if (!parsed) throw fail(new ProviderError("bad_response", "The answer is not JSON"));
    const failure = inspector.event(parsed);
    if (failure) throw fail(failure);
    return `data: ${JSON.stringify(parsed)}\n\n`;
  }

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        for (;;) {
          const { done, value } = await Promise.race([reader.read(), aborted]).catch(
            (thrown: unknown) => {
              throw unreachable(thrown);
            },
          );
          buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
          const complete = buffer.split(/\r?\n\r?\n/);
          // The last event of a stream may lack its blank line.
          buffer = done ? "" : (complete.pop() ?? "");
          let out = "";
          let over = done;
          for (const event of complete) {
            const passed = inspect(event);
            if (passed === undefined) {
              over = true;
              break;
            }
            out += passed;
          }
          if (out !== "") controller.enqueue(encoder.encode(out));
          if (over) {
            if (events === 0)
              throw fail(new ProviderError("bad_response", "The server did not stream the answer"));
            const failure = inspector.end();
            if (failure) throw fail(failure);
            controller.close();
            void reader.cancel().catch(() => {});
            return;
          }
          if (out !== "") return;
        }
      } catch (thrown) {
        void reader.cancel().catch(() => {});
        controller.error(thrown);
      }
    },
    cancel: (reason) => reader.cancel(reason),
  });
}

function httpError(status: number, body: string): ProviderError {
  let detail = body;
  try {
    const error = asRecord(asRecord(JSON.parse(body))?.["error"]);
    if (typeof error?.["message"] === "string") detail = error["message"];
  } catch {
    // Not JSON: show it as it came.
  }
  const message = `HTTP ${status}: ${detail.trim().slice(0, 300)}`;
  // Google rejects a wrong key with a 400.
  if (status === 401 || status === 403 || body.includes("API_KEY_INVALID"))
    return new ProviderError("auth", message);
  if (status === 429) return new ProviderError("rate_limit", message);
  if (status === 408 || status === 504) return new ProviderError("timeout", message);
  if (status >= 500) return new ProviderError("network", message);
  // Any other 4xx refuses the request itself, such as an unknown model.
  return new ProviderError("bad_response", message, { permanent: status >= 400 });
}
