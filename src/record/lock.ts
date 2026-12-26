import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { ResumeError } from "./error.ts";

/** Whether a process with this id is running. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // It exists, but belongs to someone else.
    return (error as { code?: string }).code === "EPERM";
  }
}

/**
 * Claims a game file for this process, so that no other one writes to it. The claim is a
 * `<path>.lock` file with the process id. One left by a process that is gone is taken over.
 *
 * @returns The function that gives the file up. Calling it again does nothing. It is also called
 *   when the process exits.
 * @throws {@link ResumeError} When a running process holds the file.
 */
export function lockGame(path: string): () => void {
  const lock = `${path}.lock`;
  const claim = () => writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o600 });
  try {
    claim();
  } catch (error) {
    if ((error as { code?: string }).code !== "EEXIST") throw error;
    const holder = Number(readFileSync(lock, "utf8"));
    if (Number.isInteger(holder) && holder > 0 && alive(holder)) {
      throw new ResumeError(
        `The game is open in another ach (process ${holder}). If it is not, delete ${lock}`,
      );
    }
    rmSync(lock, { force: true });
    claim();
  }

  let held = true;
  function release(): void {
    if (!held) return;
    held = false;
    process.off("exit", release);
    rmSync(lock, { force: true });
  }
  process.on("exit", release);
  return release;
}
