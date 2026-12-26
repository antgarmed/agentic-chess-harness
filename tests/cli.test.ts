import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Runs the program with `config` in an empty home. */
function ach(args: string[], config = "") {
  const home = mkdtempSync(join(tmpdir(), "ach-"));
  mkdirSync(join(home, ".ach"));
  writeFileSync(join(home, ".ach", "config.toml"), config);
  const run = Bun.spawnSync([process.execPath, join(import.meta.dir, "../src/main.ts"), ...args], {
    env: { ...process.env, HOME: home, USERPROFILE: home },
  });
  rmSync(home, { recursive: true });
  return { code: run.exitCode, error: run.stderr.toString() };
}

const config = `[providers.p]
type = "openai-compatible"
base_url = "http://localhost:1/v1"
[players.luna]
provider = "p"
model = "m"
`;

test.each([["--white"], ["--black"]])("takes %s alone", (side) => {
  // Without a terminal, this is as far as a good command line gets.
  expect(ach([side, "luna"], config).error).toContain("needs an interactive terminal");
});

test("refuses a game between two people", () => {
  const run = ach(["--white", "human", "--black", "human"], config);
  expect(run.code).toBe(2);
  expect(run.error).toContain("human");
  expect(run.error).not.toContain("needs an interactive terminal");
  expect(run.error).toContain("Only one side can be human");
});

test.each(["--mock", "--white=luna"])("refuses --resume with %s", (other) => {
  const run = ach(["--resume", "x", ...other.split("=")], config);
  expect(run.code).toBe(2);
  expect(run.error).toContain("--resume takes the players of the saved game");
});

test("says when there is no such game", () => {
  const run = ach(["--resume", "nothing"], config);
  expect(run.code).toBe(1);
  expect(run.error).toContain("There is no saved game nothing");
});
