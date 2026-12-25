/**
 * Sign in with ChatGPT for apps that run on the user's computer: OAuth with PKCE against a client
 * that the server registers on the first sign-in. See
 * https://developers.openai.com/siwc/token-sharing-open-source
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createLocalJWKSet, jwtVerify, type JSONWebKeySet } from "jose";
import { listenForCallback } from "./callback.ts";
import { AuthError } from "./error.ts";
import type { Credentials, CredentialStore, Registration, Tokens } from "./store.ts";

const ISSUER = "https://auth.openai.com";
const AUTHORIZE = `${ISSUER}/api/accounts/authorize`;
const TOKEN = `${ISSUER}/api/accounts/oauth/token`;
const REVOKE = `${ISSUER}/api/accounts/oauth/revoke`;
const KEYS = `${ISSUER}/.well-known/jwks.json`;
const API = "https://api.openai.com/v1";

/** The permission to spend the user's plan, which they can refuse while still signing in. */
const PLAN_SCOPE = "chatgpt.tokens.use.direct";
const SCOPES = `openid profile email offline_access resource.invoke ${PLAN_SCOPE}`;

/** Error codes of a refresh after which the saved tokens can never work again. */
const DEAD_TOKEN = new Set([
  "invalid_grant",
  "invalid_refresh_token",
  "token_expired",
  "refresh_token_expired",
  "refresh_token_invalidated",
  "refresh_token_reused",
]);

/** What the sign-in needs from outside, so that tests can stand in for it. */
export interface ChatGptOptions {
  /** Where the credentials are kept. */
  store: CredentialStore;
  /** Replaces the global `fetch`. */
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
  /** How long the user has to finish in the browser. Five minutes by default. */
  signInTimeoutMs?: number;
}

/** A model the signed-in account may use. */
export interface AccountModel {
  /** What a request names. */
  slug: string;
  /** What people call it. */
  name: string;
}

/** The result of a sign-in. */
export interface SignIn {
  /** Of the account, when the server says it. */
  email?: string;
  /** Whether ACH may spend the user's ChatGPT plan. Without it no model can be used. */
  planGranted: boolean;
}

/** The ChatGPT account of one user on one computer. */
export function createChatGpt(options: ChatGptOptions) {
  const { store } = options;
  const send = options.fetch ?? fetch;

  async function request(url: string, init?: RequestInit): Promise<Response> {
    try {
      return await send(url, { ...init, signal: AbortSignal.timeout(30_000) });
    } catch {
      throw new AuthError(`Cannot reach ${new URL(url).host}. Check the connection and try again`, {
        transient: true,
      });
    }
  }

  const postForm = (url: string, form: Record<string, string>) =>
    request(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form).toString(),
    });

  async function credentials(): Promise<Credentials> {
    const saved = await store.read();
    if (saved) return saved;
    // Saved before the first sign-in, as the server expects one identifier per installation.
    const fresh = { hostId: `urn:uuid:${randomUUID()}` };
    await store.write(fresh);
    return fresh;
  }

  async function verify(idToken: string, clientId: string, nonce: string) {
    const response = await request(KEYS);
    if (!response.ok) throw new AuthError("Cannot get the keys that verify the sign-in");
    try {
      const keys = createLocalJWKSet((await response.json()) as JSONWebKeySet);
      const { payload } = await jwtVerify(idToken, keys, {
        issuer: ISSUER,
        audience: clientId,
        algorithms: ["RS256"],
        requiredClaims: ["exp", "sub"],
        clockTolerance: 5,
      });
      if (payload["nonce"] !== nonce || typeof payload.sub !== "string") throw new Error("nonce");
      const email = payload["email"];
      return { subject: payload.sub, ...(typeof email === "string" && { email }) };
    } catch {
      throw new AuthError("The identity the server returned cannot be verified. Try again");
    }
  }

  return {
    /**
     * Signs in through the browser and saves the result.
     *
     * @param show - Gets the address the user has to open.
     * @throws {@link AuthError} When the user declines, takes too long or the server's answer
     *   cannot be trusted. What was saved stays as it was.
     */
    async signIn(show: (url: string) => void): Promise<SignIn> {
      const saved = await store.locked(credentials);
      const { registration } = saved;
      const state = random();
      const nonce = random();
      const verifier = random();
      const callback = await listenForCallback(state, options.signInTimeoutMs ?? 300_000);
      try {
        const url = new URL(AUTHORIZE);
        url.search = new URLSearchParams({
          response_type: "code",
          client_id: registration?.clientId ?? "dynamic_agent_client",
          ...(!registration && { agent_name_hint: "Agentic Chess Harness" }),
          // Asks again for a permission that was refused the last time.
          ...(saved.tokens && !saved.tokens.scopes.includes(PLAN_SCOPE) && { prompt: "consent" }),
          ext_agent_host_id: saved.hostId,
          redirect_uri: callback.redirectUri,
          scope: SCOPES,
          resource: API,
          state,
          nonce,
          code_challenge_method: "S256",
          code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        }).toString();
        show(url.toString());

        const query = await callback.received;
        const refused = query.get("error");
        if (refused !== null) {
          throw new AuthError(
            refused === "access_denied"
              ? "The sign-in was declined"
              : `The sign-in failed: ${printable(refused)}`,
          );
        }
        if ((query.get("iss") ?? ISSUER) !== ISSUER) {
          throw new AuthError("The answer to the sign-in comes from another server");
        }
        const code = query.get("code");
        const issued = query.get("client_id");
        const clientId = registration?.clientId ?? issued;
        if (!code || !clientId || clientId === "dynamic_agent_client") {
          throw new AuthError("The answer to the sign-in is incomplete. Try again");
        }
        if (issued !== null && issued !== clientId) {
          throw new AuthError("The server answered for another registration. Try again");
        }

        const response = await postForm(TOKEN, {
          grant_type: "authorization_code",
          client_id: clientId,
          code,
          code_verifier: verifier,
          redirect_uri: callback.redirectUri,
          resource: API,
        });
        if (!response.ok) throw await failure("The sign-in failed", response);
        const body = await json(response);
        const tokens = readTokens(body);
        if (!tokens || typeof body["id_token"] !== "string") {
          throw new AuthError("The answer to the sign-in is incomplete. Try again");
        }
        const identity = await verify(body["id_token"], clientId, nonce);
        if (registration && registration.subject !== identity.subject) {
          throw new AuthError(
            `That is not the account ACH is registered for. To change accounts, delete ${store.path}`,
          );
        }
        const next: Registration = { clientId, ...identity };
        await store.locked(() => store.write({ hostId: saved.hostId, registration: next, tokens }));
        return {
          ...(identity.email !== undefined && { email: identity.email }),
          planGranted: tokens.scopes.includes(PLAN_SCOPE),
        };
      } finally {
        callback.close();
      }
    },

    /**
     * An access token that works for at least one more minute, renewed if needed.
     *
     * @throws {@link AuthError} When there is no usable sign-in. A failure of the network or the
     *   server leaves the saved one in place.
     */
    async accessToken(): Promise<string> {
      return store.locked(async () => {
        const saved = await store.read();
        const { registration, tokens } = saved ?? {};
        if (!saved || !registration || !tokens) {
          throw new AuthError("Not signed in. Run: ach login chatgpt");
        }
        if (!tokens.scopes.includes(PLAN_SCOPE)) {
          throw new AuthError(
            "ACH may not use your ChatGPT plan. Run `ach login chatgpt` and allow it",
          );
        }
        if (tokens.expiresAt - Date.now() > 60_000) return tokens.access;

        const response = await postForm(TOKEN, {
          grant_type: "refresh_token",
          client_id: registration.clientId,
          refresh_token: tokens.refresh,
          resource: API,
        });
        if (!response.ok) {
          const code = errorCode(await json(response.clone()));
          if (code !== undefined && DEAD_TOKEN.has(code)) {
            await store.write({ hostId: saved.hostId, registration });
            throw new AuthError("The sign-in has expired. Run: ach login chatgpt");
          }
          throw await failure("The sign-in cannot be renewed", response);
        }
        const renewed = readTokens(await json(response), tokens);
        if (!renewed) throw new AuthError("The sign-in cannot be renewed: incomplete answer");
        await store.write({ ...saved, tokens: renewed });
        return renewed.access;
      });
    },

    /**
     * Ends the session and forgets the tokens. The registration stays for the next sign-in.
     *
     * @returns Whether there was a session, and whether the server confirmed its end.
     */
    async signOut(): Promise<{ signedIn: boolean; revoked: boolean }> {
      return store.locked(async () => {
        const saved = await store.read();
        if (!saved?.tokens || !saved.registration) return { signedIn: false, revoked: false };
        const form = {
          token: saved.tokens.refresh,
          token_type_hint: "refresh_token",
          client_id: saved.registration.clientId,
        };
        let revoked = false;
        for (let attempt = 0; attempt < 3 && !revoked; attempt++) {
          if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, attempt * 500));
          const response = await postForm(REVOKE, form).catch(() => undefined);
          revoked = response?.ok === true;
          // Only failures of the server or the network are worth another try.
          if (response && response.status < 500) break;
        }
        await store.write({ hostId: saved.hostId, registration: saved.registration });
        return { signedIn: true, revoked };
      });
    },

    /**
     * The models the account offers for this use, in the server's order.
     *
     * @throws {@link AuthError} When not signed in or the list cannot be had.
     */
    async models(): Promise<AccountModel[]> {
      const token = await this.accessToken();
      const response = await request(`${API}/models`, {
        headers: { authorization: `Bearer ${token}` },
      });
      if (!response.ok) throw await failure("Cannot list the models", response);
      const { models } = await json(response);
      if (!Array.isArray(models)) throw new AuthError("Cannot list the models: unexpected answer");
      return (models as Record<string, unknown>[]).flatMap((model) => {
        const { slug, display_name: name, visibility } = model ?? {};
        if (typeof slug !== "string" || visibility !== "list") return [];
        return [{ slug: printable(slug), name: printable(typeof name === "string" ? name : slug) }];
      });
    },
  };
}

function random(): string {
  return randomBytes(32).toString("base64url");
}

// What a server sends ends up on the terminal, where control characters act.
function printable(text: string): string {
  return text.replace(/\p{Cc}/gu, " ").slice(0, 200);
}

async function json(response: Response): Promise<Record<string, unknown>> {
  const body: unknown = await response.json().catch(() => undefined);
  return typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
}

// OAuth puts the code in `error`; the API nests it in an object.
function errorCode(body: Record<string, unknown>): string | undefined {
  const error = body["error"];
  const code =
    typeof error === "string" ? error : (error as Record<string, unknown> | undefined)?.["code"];
  return typeof code === "string" ? code : undefined;
}

// Only the code and the status are shown: a description could repeat what was sent.
async function failure(what: string, response: Response): Promise<AuthError> {
  const code = errorCode(await json(response));
  return new AuthError(
    `${what}: HTTP ${response.status}${code === undefined ? "" : ` ${printable(code)}`}`,
    { transient: response.status === 429 || response.status >= 500 },
  );
}

/** A refresh may leave out what did not change, which `previous` then provides. */
function readTokens(body: Record<string, unknown>, previous?: Tokens): Tokens | undefined {
  const access = body["access_token"];
  const refresh = body["refresh_token"] ?? previous?.refresh;
  const lifetime = body["expires_in"];
  const scopes =
    typeof body["scope"] === "string" ? body["scope"].split(" ") : (previous?.scopes ?? []);
  if (typeof access !== "string" || typeof refresh !== "string" || typeof lifetime !== "number") {
    return undefined;
  }
  return { access, refresh, expiresAt: Date.now() + lifetime * 1000, scopes };
}
