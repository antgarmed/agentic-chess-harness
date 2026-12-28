/** Games with an engine from end to end: the configuration, the saved file and the screen. */
import { afterEach, expect, test } from "bun:test";
import { createTestRenderer } from "@opentui/core/testing";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configuredOptions, type Environment, resumedOptions } from "../../src/options.ts";
import { openSavedGame } from "../../src/record/index.ts";
import { mountApp } from "../../src/tui/app.ts";
import { fakeEngine, gone, until } from "./fake.ts";

const folders: string[] = [];
const closers: (() => void)[] = [];
afterEach(() => {
  closers.splice(0).forEach((close) => close());
  folders.splice(0).forEach((folder) => rmSync(folder, { recursive: true, force: true }));
});

/** Draws the screen until it shows `text`, which engines take a while to bring. */
async function shows(setup: Awaited<ReturnType<typeof createTestRenderer>>, text: string) {
  const deadline = Date.now() + 4000;
  do {
    await new Promise((resolve) => setTimeout(resolve, 10));
    await setup.renderOnce();
  } while (!setup.captureCharFrame().includes(text) && Date.now() < deadline);
  expect(setup.captureCharFrame()).toContain(text);
}

function setUp(extra = "") {
  const folder = mkdtempSync(join(tmpdir(), "ach-uci-game-"));
  folders.push(folder);
  const fake = fakeEngine(folder);
  const configPath = join(folder, "config.toml");
  writeFileSync(
    configPath,
    `[players.fish]
type = "uci"
command = ${JSON.stringify(fake.settings.command)}
args = ${JSON.stringify(fake.settings.args)}
nodes = 100
[players.fish.options]
"Skill Level" = 3
SyzygyPath = "/home/me/tables"
${extra}`,
  );
  const environment: Environment = {
    configPath,
    games: join(folder, "games"),
    credentials: {
      chatGpt: () => {
        throw new Error("No sign-in here");
      },
    },
  };
  return { ...fake, environment };
}

test("a game against an engine is saved without its paths and resumed", async () => {
  const { environment, sent, pids } = setUp();
  const options = (await configuredOptions({ black: "fish" }, environment))!;
  closers.push(() => options.close?.());
  expect(options.title).toBe("Agentic Chess Harness · fish · Fake 1 · 100 nodes");
  const first = options.newSession();
  first.match.start();
  first.human?.submit("e4");
  await until(() => first.match.snapshot().game.history.length === 2);
  expect(first.pgn()).toContain('[BlackModel "Fake 1"]');
  const id = first.resumeId?.();
  first.match.dispose();
  first.close?.();
  options.close?.();

  const file = readFileSync(join(environment.games, `${id}.jsonl`), "utf8");
  expect(JSON.parse(file.split("\n")[0]!)).toMatchObject({
    black: {
      type: "uci",
      name: "fish",
      engine: "Fake 1",
      limit: { nodes: 100 },
      options: { "Skill Level": 3 },
    },
  });
  expect(file).not.toContain("/home/me");
  expect(file).not.toContain("fake-engine");

  const resumed = await resumedOptions(openSavedGame(environment.games, id!), environment);
  closers.push(() => resumed.close?.());
  const second = resumed.newSession();
  second.match.start();
  second.human?.submit("d4");
  await until(() => second.match.snapshot().game.history.length === 4);
  second.match.dispose();
  second.close?.();
  resumed.close?.();

  expect(sent()).toContain("position startpos moves e2e4 e7e5 d2d4");
  expect(sent().filter((line) => line.endsWith("value /home/me/tables"))).toHaveLength(2);
  await until(() => pids().every(gone));
});

test("two engines play each other on screen, with a process each", async () => {
  const { environment, pids } = setUp("[game.rules]\nmax_moves = 2");
  const options = (await configuredOptions({ white: "fish", black: "fish" }, environment))!;
  const setup = await createTestRenderer({ width: 100, height: 30 });
  closers.push(() => setup.renderer.destroy());
  expect(pids()).toHaveLength(2);
  mountApp(setup.renderer, options);

  await shows(setup, "No result: the move limit was reached");

  expect(setup.captureCharFrame()).toContain("100 nodes");
  expect(setup.captureCharFrame()).not.toContain("Tokens in");
  setup.renderer.destroy();
  await until(() => pids().every(gone));
});

test("an engine that fails to start stops the one already running", async () => {
  const { environment, pids } = setUp(`
[players.other]
type = "uci"
command = "no-such-engine"`);

  await expect(configuredOptions({ white: "fish", black: "other" }, environment)).rejects.toThrow(
    "cannot be started",
  );

  await until(() => pids().every(gone));
});

test("the screen of a game against an engine offers no chat", async () => {
  const { environment } = setUp();
  const options = (await configuredOptions({ black: "fish" }, environment))!;
  const setup = await createTestRenderer({ width: 100, height: 30 });
  closers.push(() => setup.renderer.destroy());
  mountApp(setup.renderer, options);

  await setup.mockInput.typeText("/");
  await shows(setup, "/resign");
  expect(setup.captureCharFrame()).not.toContain("/say");
  setup.mockInput.pressBackspace();
  await setup.mockInput.typeText("e4");
  setup.mockInput.pressEnter();

  await shows(setup, "Move 2");
  const frame = setup.captureCharFrame();
  expect(frame).toContain("Move 2 · 100 nodes");
  expect(frame).not.toContain("Chat");
  expect(frame).not.toContain("message");
  expect(readdirSync(environment.games).some((name) => name.endsWith(".jsonl"))).toBe(true);
});
