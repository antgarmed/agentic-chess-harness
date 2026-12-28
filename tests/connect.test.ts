import { afterEach, describe, expect, test } from "bun:test";
import { type GameConfig, parseConfig, readApiKey } from "../src/config/index.ts";
import { createConfiguredProvider, modelSettings } from "../src/connect.ts";
import { AuthError } from "../src/auth/index.ts";

const servers: { stop: (now: boolean) => unknown }[] = [];
afterEach(() => servers.splice(0).forEach((server) => server.stop(true)));

/** The model of `[defaults]`, when no side was asked for. */
function playerOf({ players }: GameConfig) {
  if (!players.black || players.black.type === "uci") throw new Error("No model plays black");
  return players.black;
}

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
  const player = playerOf(config);
  const made = createConfiguredProvider(player.provider, readApiKey(player, { KEY: "k" }));
  await made
    .complete({ model: player.model, messages: [], tools: [] }, new AbortController().signal)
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
    const player = playerOf(config);
    const provider = createConfiguredProvider(player.provider, undefined, () =>
      Promise.reject(new AuthError("No sign-in", { transient })),
    );
    const request = { model: player.model, messages: [], tools: [] };

    const answer = provider.complete(request, new AbortController().signal);

    expect(await answer.catch((error: unknown) => error)).toMatchObject({
      code,
      message: "No sign-in",
    });
  });
});

describe("a saved connection", () => {
  const signedIn = { chatGpt: () => ({ accessToken: () => Promise.resolve("token") }) };
  const settings = { name: "p", timeoutMs: 1000, preserveReasoning: "turn" } as const;

  test.each([
    { type: "openai-compatible", baseUrl: "http://localhost/v1", apiKeyEnv: "KEY" },
    { type: "google", apiKeyEnv: "KEY" },
    { type: "google", apiKeyEnv: "KEY", baseUrl: "http://proxy.test" },
    { type: "openai", auth: "chatgpt" },
  ] as const)("keeps only the listed settings: %o", async (connection) => {
    const provider = { ...settings, ...connection, secret: "not listed" };
    const made = await modelSettings(
      { provider, model: "m", legalMovesOnRejection: true, tools: ["get_attackers"] },
      { ...signedIn, env: { KEY: "k" } },
    );

    const expected: Record<string, unknown> = { ...settings, ...connection };
    delete expected["apiKeyEnv"];
    expect(made.connection).toEqual(expected);
    expect(made.tools).toEqual(["get_attackers"]);
  });
});
