import { spawn } from "node:child_process";

/** Opens an address in the user's browser. It may silently fail, so show the address too. */
export function openBrowser(url: string): void {
  const [command, ...args]: [string, ...string[]] =
    process.platform === "win32"
      ? // Not through `cmd`, which would cut the address at its first `&`.
        ["rundll32", "url.dll,FileProtocolHandler", url]
      : [process.platform === "darwin" ? "open" : "xdg-open", url];
  const child = spawn(command, args, { stdio: "ignore", detached: true });
  child.on("error", () => {});
  child.unref();
}
