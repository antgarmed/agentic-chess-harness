import { afterEach, describe, expect, test } from "bun:test";
import { parseConfig, readApiKey } from "../src/config/index.ts";
import { createConfiguredProvider } from "../src/connect.ts";
import { AuthError } from "../src/auth/index.ts";

const servers: { stop: (now: boolean) => unknown }[] = [];
afterEach(() => servers.splice(0).forEach((server) => server.stop(true)));

/** Asks the provider of a configuration once, and returns the path that was requested. */
async function requested(provider: string): Promise<string> {
  let path = "";
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      path = new URL(request.url).pathname;
      return new Response("no", { status: 500 });
    },
  });
  servers.push(server);
  const config = parseConfig(
    `[defaults]\nprovider = "p"\nmodel = "m"\n[providers.p]\n` +
      provider.replace("HOST", `http://localhost:${server.port}`),
  );
  const made = createConfiguredProvider(config.provider, readApiKey(config, { KEY: "k" }));
  await made
    .complete({ model: config.model, messages: [], tools: [] }, new AbortController().signal)
    .catch(() => undefined);
  return path;
}

describe("configured provider", () => {
  test.each([
    ['type = "openai-compatible"\nbase_url = "HOST/api/v1"', "/api/v1/chat/completions"],
    [
      'type = "google"\napi_key_env = "KEY"\nbase_url = "HOST/v1beta"',
      "/v1beta/models/m:streamGenerateContent",
    ],
  ])("matches its type: %s", async (provider, path) => {
    expect(await requested(provider)).toBe(path);
  });
});

describe("a failure of the ChatGPT sign-in", () => {
  test.each([
    [true, "network"],
    [false, "auth"],
  ])("with transient %p is a %s error", async (transient, code) => {
    const config = parseConfig(
      '[defaults]\nprovider = "p"\nmodel = "m"\n[providers.p]\ntype = "openai"\nauth = "chatgpt"',
    );
    const provider = createConfiguredProvider(config.provider, undefined, () =>
      Promise.reject(new AuthError("No sign-in", { transient })),
    );
    const request = { model: config.model, messages: [], tools: [] };

    const answer = provider.complete(request, new AbortController().signal);

    expect(await answer.catch((error: unknown) => error)).toMatchObject({
      code,
      message: "No sign-in",
    });
  });
});
