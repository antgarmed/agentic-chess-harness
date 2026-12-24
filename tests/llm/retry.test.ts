import { expect, test } from "bun:test";
import {
  createMockProvider,
  type ModelRequest,
  type PendingRetry,
  ProviderError,
  type ProviderErrorCode,
  withRetries,
} from "../../src/llm/index.ts";

const request: ModelRequest = { model: "m", messages: [], turnStart: 0, tools: [] };
const answer = { toolCalls: [] };

/** A clock that advances only while waiting. */
function clock() {
  const waits: number[] = [];
  let time = 0;
  return {
    waits,
    now: () => time,
    sleep: (ms: number) => {
      waits.push(ms / 1000);
      time += ms;
      return Promise.resolve();
    },
  };
}

function failures(count: number, code: ProviderErrorCode, permanent = false) {
  return Array.from({ length: count }, () => new ProviderError(code, "boom", { permanent }));
}

const complete = (...args: Parameters<typeof withRetries>) =>
  withRetries(...args).complete(request, new AbortController().signal);

test.each(["rate_limit", "timeout", "network"] as const)("retries %s errors", async (code) => {
  const time = clock();
  const provider = createMockProvider([...failures(7, code), answer]);
  expect(await complete(provider, time)).toEqual(answer);
  expect(time.waits).toEqual([2, 4, 8, 16, 32, 60, 60]);
});

test("gives up after ten minutes with the last error", async () => {
  const time = clock();
  const provider = createMockProvider(failures(30, "network"));
  expect(await complete(provider, time).catch((error: unknown) => error)).toBeInstanceOf(
    ProviderError,
  );
  // 62 s of growing waits and then eight of a minute fit in the window.
  expect(provider.requests).toHaveLength(14);
});

test("retries an unusable answer three times", async () => {
  const provider = createMockProvider(failures(5, "bad_response"));
  await complete(provider, clock()).catch(() => {});
  expect(provider.requests).toHaveLength(4);
});

test.each([
  ["auth", false],
  ["bad_response", true],
] as const)("does not retry %s errors (permanent: %p)", async (code, permanent) => {
  const provider = createMockProvider([...failures(1, code, permanent), answer]);
  await complete(provider, clock()).catch(() => {});
  expect(provider.requests).toHaveLength(1);
});

test("says when it waits and when it stops waiting", async () => {
  const seen: (PendingRetry | undefined)[] = [];
  const provider = createMockProvider([...failures(1, "network"), answer]);
  await complete(provider, { ...clock(), onRetry: (pending) => seen.push(pending) });
  expect(seen.map((pending) => pending?.at)).toEqual([2000, undefined]);
});

test("stops waiting when the request is cancelled", async () => {
  const controller = new AbortController();
  const provider = createMockProvider(failures(2, "network"));
  const retrying = withRetries(provider, { onRetry: () => controller.abort(new Error("quit")) });
  await expect(retrying.complete(request, controller.signal)).rejects.toThrow("quit");
  expect(provider.requests).toHaveLength(1);
});
