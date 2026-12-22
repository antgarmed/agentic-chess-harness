import { expect, test } from "bun:test";
import { version } from "../package.json";

test("prints the package name and version", async () => {
  const cli = Bun.spawn([process.execPath, "run", "src/cli.ts"], { stdout: "pipe" });

  expect(await new Response(cli.stdout).text()).toBe(`agentic-chess-harness ${version}\n`);
  expect(await cli.exited).toBe(0);
});
