import { afterEach, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CredentialStore } from "../../src/auth/store.ts";

let directory: string | undefined;

afterEach(async () => {
  if (directory) await fs.rm(directory, { recursive: true, force: true });
});

async function storeWithAbandonedLock(): Promise<CredentialStore> {
  directory = await fs.mkdtemp(join(tmpdir(), "ach-store-"));
  const store = new CredentialStore(join(directory, "auth.json"));
  await abandon(`${store.path}.lock`);
  return store;
}

/** Leaves a file as a process killed long ago would. */
async function abandon(path: string): Promise<void> {
  await fs.writeFile(path, "");
  await fs.utimes(path, new Date(0), new Date(0));
}

test("two waiters that see the same abandoned lock do not both hold it", async () => {
  const store = await storeWithAbandonedLock();
  const entered = Promise.withResolvers<void>();
  const original = fs.stat;
  let looks = 0;
  // The second look at the lock is answered only after the other waiter holds a new one.
  const stat = spyOn(fs, "stat").mockImplementation((async (path: string) => {
    const look = ++looks;
    const found = await original(path);
    if (look === 2) await entered.promise;
    return found;
  }) as typeof fs.stat);
  let holders = 0;
  let most = 0;
  async function work(): Promise<void> {
    most = Math.max(most, ++holders);
    entered.resolve();
    await Bun.sleep(300);
    holders--;
  }

  try {
    await Promise.all([store.locked(work), store.locked(work)]);
  } finally {
    stat.mockRestore();
  }

  expect(most).toBe(1);
});

test("an abandoned removal of an abandoned lock does not block for good", async () => {
  const store = await storeWithAbandonedLock();
  await abandon(`${store.path}.lock.removal`);

  expect(await store.locked(() => Promise.resolve("done"))).toBe("done");
});
