/** Runs the fake engine of the tests. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** How to run the fake engine, and what it was sent. */
export function fakeEngine(folder: string, ...settings: string[]) {
  const log = join(folder, "engine.log");
  const lines = () =>
    existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
  return {
    log,
    settings: {
      command: process.execPath,
      args: [join(import.meta.dir, "fake-engine.ts"), log, ...settings],
    },
    sent: () => lines().filter((line) => !line.startsWith("pid ")),
    pids: () =>
      lines()
        .filter((line) => line.startsWith("pid "))
        .map((line) => Number(line.slice(4))),
  };
}

/** Whether a process has ended. */
export function gone(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
}

/** Waits for something that another process does. */
export async function until(done: () => boolean, ms = 4000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!done()) {
    if (Date.now() > deadline) throw new Error("It did not happen in time");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
