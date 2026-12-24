import { ProviderError, type ModelProvider } from "./provider.ts";

/** A failed request that will be sent again. */
export interface PendingRetry {
  /** Why the last request failed. */
  readonly error: ProviderError;
  /** When the next request goes out, in the time of {@link RetryOptions.now}. */
  readonly at: number;
}

/** How to wait between requests. The defaults are for a real clock. */
export interface RetryOptions {
  /** Told when a wait starts, and with `undefined` when it ends. */
  onRetry?: (pending: PendingRetry | undefined) => void;
  /** Milliseconds since any fixed point. `Date.now` by default. */
  now?: () => number;
  /** Waits `ms`. Must reject with the reason of `signal` when it aborts. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

const FIRST_DELAY_MS = 2_000;
const MAX_DELAY_MS = 60_000;
/** No request is sent later than this after the first failure. */
const WINDOW_MS = 10 * 60_000;
/** Each unusable answer may have been billed, so they are not asked for long. */
const MAX_BAD_RESPONSE_RETRIES = 3;

/**
 * Sends a request again while its failure may pass by itself, waiting twice as long each time, up
 * to a minute.
 *
 * Rate limits, timeouts and network errors are retried for ten minutes, and unusable answers three
 * times. Credential errors, requests that the server refuses and errors that are not a
 * {@link ProviderError} are thrown at once. When it gives up, it throws the last error.
 */
export function withRetries(provider: ModelProvider, options: RetryOptions = {}): ModelProvider {
  const { onRetry, now = Date.now, sleep = delay } = options;
  return {
    async complete(request, signal, onProgress) {
      let wait = FIRST_DELAY_MS;
      let deadline: number | undefined;
      let badResponses = 0;
      for (;;) {
        try {
          return await provider.complete(request, signal, onProgress);
        } catch (error) {
          signal.throwIfAborted();
          if (!(error instanceof ProviderError) || error.code === "auth" || error.permanent) {
            throw error;
          }
          if (error.code === "bad_response" && ++badResponses > MAX_BAD_RESPONSE_RETRIES) {
            throw error;
          }
          deadline ??= now() + WINDOW_MS;
          const at = now() + wait;
          if (at > deadline) throw error;
          onRetry?.({ error, at });
          try {
            await sleep(wait, signal);
          } finally {
            onRetry?.(undefined);
          }
          wait = Math.min(wait * 2, MAX_DELAY_MS);
        }
      }
    },
  };
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason as Error);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
  });
}
