import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { runAccountCommand } from "../../src/account.ts";
import { createChatGpt, CredentialStore } from "../../src/auth/index.ts";

const SCOPE = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const keys = await generateKeyPair("RS256");
const jwks = { keys: [{ ...(await exportJWK(keys.publicKey)), kid: "k", alg: "RS256" }] };

let directory: string;
let store: CredentialStore;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "ach-auth-"));
  store = new CredentialStore(join(directory, "home", "auth.json"));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

const reply = (body: unknown, status = 200) => Response.json(body, { status });

/** Stands in for OpenAI. The test plays the browser with {@link server.browse}. */
function server() {
  const state = {
    scope: SCOPE,
    subject: "user-1",
    lifetime: 3600,
    audience: "oaiapp_1",
    refreshError: undefined as string | undefined,
    revokeStatus: 200,
    issued: 0,
    nonce: "",
    authorize: [] as URL[],
    forms: [] as { url: string; form: Record<string, string> }[],
  };

  const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    if (url.endsWith("/jwks.json")) return reply(jwks);
    if (url.endsWith("/models")) {
      return reply({
        models: [
          { slug: "gpt-6-luna", display_name: "GPT-6 Luna", visibility: "list" },
          { slug: "secret", display_name: "Secret", visibility: "hide" },
        ],
      });
    }
    const form = Object.fromEntries(new URLSearchParams(init?.body as string));
    state.forms.push({ url, form });
    if (url.endsWith("/revoke")) return new Response(null, { status: state.revokeStatus });
    if (form["grant_type"] === "refresh_token" && state.refreshError) {
      return reply({ error: state.refreshError }, 400);
    }
    state.issued += 1;
    const id = await new SignJWT({ nonce: state.nonce, email: "player@example.com" })
      .setProtectedHeader({ alg: "RS256", kid: "k" })
      .setIssuer("https://auth.openai.com")
      .setAudience(state.audience)
      .setSubject(state.subject)
      .setExpirationTime("1h")
      .sign(keys.privateKey);
    return reply({
      access_token: `access-${state.issued}`,
      refresh_token: `refresh-${state.issued}`,
      id_token: id,
      expires_in: state.lifetime,
      scope: state.scope,
    });
  };

  /** Comes back to the loopback address as the browser would after `url`. */
  async function browse(url: string, answer: Record<string, string> = {}) {
    const asked = new URL(url);
    state.authorize.push(asked);
    state.nonce = asked.searchParams.get("nonce") ?? "";
    const back = new URL(asked.searchParams.get("redirect_uri") ?? "");
    back.search = new URLSearchParams({
      state: asked.searchParams.get("state") ?? "",
      code: "the-code",
      client_id: "oaiapp_1",
      ...answer,
    }).toString();
    return globalThis.fetch(back);
  }

  const account = createChatGpt({ store, fetch, signInTimeoutMs: 2000 });
  const signIn = (answer?: Record<string, string>) =>
    account.signIn((url) => void browse(url, answer));
  return { state, account, browse, signIn };
}

describe("sign in", () => {
  test("registers on the first sign-in and saves the tokens", async () => {
    const { state, signIn } = server();

    expect(await signIn()).toEqual({ email: "player@example.com", planGranted: true });

    const asked = state.authorize[0]!.searchParams;
    expect(asked.get("client_id")).toBe("dynamic_agent_client");
    expect(asked.get("agent_name_hint")).toBe("Agentic Chess Harness");
    expect(asked.get("ext_agent_host_id")).toStartWith("urn:uuid:");
    expect(asked.get("scope")).toBe(SCOPE);
    expect(asked.get("redirect_uri")).toStartWith("http://127.0.0.1:");
    expect(state.forms[0]!.form).toMatchObject({
      grant_type: "authorization_code",
      client_id: "oaiapp_1",
      code: "the-code",
      redirect_uri: asked.get("redirect_uri"),
    });
    const saved = await store.read();
    expect(saved?.registration).toEqual({
      clientId: "oaiapp_1",
      subject: "user-1",
      email: "player@example.com",
    });
    expect(saved?.tokens?.refresh).toBe("refresh-1");
  });

  test.skipIf(process.platform === "win32")("keeps the file private", async () => {
    await server().signIn();

    expect((await stat(store.path)).mode & 0o777).toBe(0o600);
  });

  test("reuses the client and the host on the next sign-in", async () => {
    const { state, account, signIn } = server();
    await signIn();
    await account.signOut();

    await signIn({ client_id: "oaiapp_1" });

    const [first, second] = state.authorize.map((url) => url.searchParams);
    expect(second!.get("client_id")).toBe("oaiapp_1");
    expect(second!.get("agent_name_hint")).toBeNull();
    expect(second!.get("ext_agent_host_id")).toBe(first!.get("ext_agent_host_id"));
  });

  test("ignores a request with another state", async () => {
    const { account, browse } = server();

    const result = await account.signIn((url) => {
      void (async () => {
        const stray = await browse(url, { state: "other", error: "access_denied" });
        expect(stray.status).toBe(400);
        await browse(url);
      })();
    });

    expect(result.planGranted).toBe(true);
  });

  test("reports a declined sign-in", async () => {
    const { signIn } = server();

    await expect(signIn({ error: "access_denied" })).rejects.toThrow("declined");
  });

  test("rejects an identity issued for another client", async () => {
    const { state, signIn } = server();
    state.audience = "someone-else";

    await expect(signIn()).rejects.toThrow("cannot be verified");
    expect((await store.read())?.tokens).toBeUndefined();
  });

  test("rejects another account than the registered one", async () => {
    const { state, signIn } = server();
    await signIn();
    state.subject = "user-2";

    await expect(signIn()).rejects.toThrow("not the account");
  });

  test("asks for consent again after the plan was refused", async () => {
    const { state, account, signIn } = server();
    state.scope = "openid profile email offline_access";

    expect((await signIn()).planGranted).toBe(false);
    await expect(account.accessToken()).rejects.toThrow("may not use your ChatGPT plan");

    state.scope = SCOPE;
    await signIn();
    expect(state.authorize[1]!.searchParams.get("prompt")).toBe("consent");
  });
});

describe("tokens", () => {
  test("renews an expired token once, even when asked twice at a time", async () => {
    const { state, account, signIn } = server();
    state.lifetime = 30;
    await signIn();
    state.lifetime = 3600;

    const tokens = await Promise.all([account.accessToken(), account.accessToken()]);

    expect(tokens).toEqual(["access-2", "access-2"]);
    expect((await store.read())?.tokens?.refresh).toBe("refresh-2");
  });

  test("forgets tokens that can never work again", async () => {
    const { state, account, signIn } = server();
    state.lifetime = 30;
    await signIn();
    state.refreshError = "refresh_token_expired";

    await expect(account.accessToken()).rejects.toThrow("expired");
    await account.signOut();
    expect((await store.read())?.tokens).toBeUndefined();
    expect((await store.read())?.registration?.clientId).toBe("oaiapp_1");
  });

  test("keeps them after a passing failure", async () => {
    const { state, account, signIn } = server();
    state.lifetime = 30;
    await signIn();
    state.refreshError = "temporarily_unavailable";

    await account.accessToken().catch(() => {});

    expect((await store.read())?.tokens?.refresh).toBe("refresh-1");
  });
});

describe("sign out", () => {
  test("revokes the refresh token and forgets the tokens", async () => {
    const { state, account, signIn } = server();
    await signIn();

    expect(await account.signOut()).toEqual({ signedIn: true, revoked: true });

    expect(state.forms.at(-1)!.form).toMatchObject({ token: "refresh-1", client_id: "oaiapp_1" });
    expect(await readFile(store.path, "utf8")).not.toContain("refresh-1");
  });

  test("forgets them even when the server does not confirm", async () => {
    const { state, account, signIn } = server();
    await signIn();
    state.revokeStatus = 503;

    expect(await account.signOut()).toEqual({ signedIn: true, revoked: false });
    expect((await store.read())?.tokens).toBeUndefined();
  });
});

describe("commands", () => {
  test("login shows the models and no token", async () => {
    const { account, browse } = server();
    const lines: string[] = [];

    const code = await runAccountCommand("login", account, {
      print: (line) => lines.push(line),
      open: (url) => void browse(url),
    });

    expect(code).toBe(0);
    expect(lines).toContain("  gpt-6-luna  GPT-6 Luna");
    expect(lines.join("\n")).not.toMatch(/secret|access-1|refresh-1/);
  });

  test("models asks to sign in first", async () => {
    await expect(server().account.models()).rejects.toThrow("ach login chatgpt");
  });
});
