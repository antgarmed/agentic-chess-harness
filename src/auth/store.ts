/** The file that keeps the ChatGPT sign-in between runs. It holds secrets: never log its content. */
import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { AuthError } from "./error.ts";

/** Tokens of one sign-in. */
export interface Tokens {
  /** Sent with every request, for about an hour. */
  access: string;
  /** Gets a new access token. The server replaces it each time. */
  refresh: string;
  /** When `access` stops working, in milliseconds since the epoch. */
  expiresAt: number;
  /** What the user granted. */
  scopes: string[];
}

/** The account ACH is registered for. It outlives signing out. */
export interface Registration {
  /** Client the server issued for this account. */
  clientId: string;
  /** Verified identity, so that another account is not taken for this one. */
  subject: string;
  /** Only to tell the user which account is in use. */
  email?: string;
}

/** Everything kept about ChatGPT. */
export interface Credentials {
  /** Identifies this installation to the server. Not a secret. */
  hostId: string;
  /** Absent before the first sign-in. */
  registration?: Registration;
  /** Absent when signed out. */
  tokens?: Tokens;
}

const LOCK_STALE_MS = 120_000;

/** The credentials in one file, readable only by its owner where the system allows it. */
export class CredentialStore {
  /** @param path - Of the JSON file. Its directory is created when needed. */
  constructor(readonly path: string) {}

  /**
   * @returns `undefined` when there is no file yet.
   * @throws {@link AuthError} When the file cannot be read or is not one of ours.
   */
  async read(): Promise<Credentials | undefined> {
    let text: string;
    try {
      text = await readFile(this.path, "utf8");
    } catch (error) {
      if (codeOf(error) === "ENOENT") return undefined;
      throw new AuthError(`Cannot read ${this.path}`);
    }
    try {
      const credentials = (JSON.parse(text) as { chatgpt?: Credentials }).chatgpt;
      if (typeof credentials?.hostId === "string") return credentials;
    } catch {
      // The parser's message can quote a token.
    }
    throw new AuthError(`${this.path} is damaged. Delete it and sign in again`);
  }

  /** Replaces the file as a whole, so that it is never left half written. */
  async write(credentials: Credentials): Promise<void> {
    await this.directory();
    const temporary = `${this.path}.${randomUUID()}.tmp`;
    try {
      const text = `${JSON.stringify({ chatgpt: credentials }, null, 2)}\n`;
      await writeFile(temporary, text, { mode: 0o600 });
      await rename(temporary, this.path);
    } finally {
      await rm(temporary, { force: true });
    }
  }

  /**
   * Runs `work` while no other process of ACH does the same. A refresh token works once, so two
   * refreshes at a time would sign the user out.
   */
  async locked<T>(work: () => Promise<T>): Promise<T> {
    await this.directory();
    const lock = `${this.path}.lock`;
    for (;;) {
      try {
        await (await open(lock, "wx")).close();
        break;
      } catch (error) {
        // Windows says EPERM while the last holder's file is still being deleted.
        const busy = codeOf(error) === "EEXIST" || codeOf(error) === "EPERM";
        if (!busy) throw new AuthError(`Cannot create ${lock}`);
      }
      if (await abandoned(lock)) await removeAbandoned(lock);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    try {
      return await work();
    } finally {
      await rm(lock, { force: true });
    }
  }

  private async directory(): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
  }
}

/** Whether a process left `path` behind, having been killed. A missing file was not. */
async function abandoned(path: string): Promise<boolean> {
  return stat(path).then(
    (found) => Date.now() - found.mtimeMs > LOCK_STALE_MS,
    () => false,
  );
}

/**
 * Removes an abandoned lock, one process at a time. Otherwise a second waiter could remove the lock
 * that the first one created right after removing the abandoned one.
 */
async function removeAbandoned(lock: string): Promise<void> {
  const removal = `${lock}.removal`;
  try {
    await (await open(removal, "wx")).close();
  } catch {
    // Another process is removing it, or was killed while doing so.
    if (await abandoned(removal)) await rm(removal, { force: true });
    return;
  }
  try {
    // Looks again: the lock may have been replaced since the caller saw it.
    if (await abandoned(lock)) await rm(lock, { force: true });
  } finally {
    await rm(removal, { force: true });
  }
}

function codeOf(error: unknown): unknown {
  return (error as { code?: unknown } | null)?.code;
}
