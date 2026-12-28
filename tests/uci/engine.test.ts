import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGame, createHumanPlayer, createMatch } from "../../src/core/index.ts";
import { createUciPlayer, startUciEngine, type UciEngineSettings } from "../../src/uci/index.ts";
import { fakeEngine, gone, until } from "./fake.ts";

const folders: string[] = [];
const closers: (() => void)[] = [];
afterEach(() => {
  closers.splice(0).forEach((close) => close());
  folders.splice(0).forEach((folder) => rmSync(folder, { recursive: true, force: true }));
});

async function start(settings: string[] = [], more: Partial<UciEngineSettings> = {}) {
  const folder = mkdtempSync(join(tmpdir(), "ach-uci-"));
  folders.push(folder);
  const fake = fakeEngine(folder, ...settings);
  const engine = await startUciEngine({
    ...fake.settings,
    limit: { depth: 3 },
    timeoutMs: 2000,
    ...more,
  });
  closers.push(() => engine.close());
  return { engine, ...fake };
}

const position = { fen: createGame().snapshot().fen, moves: ["e2e4"], newGame: true };
const never = () => new AbortController().signal;

/** A match of the user, as White, against the fake engine. */
async function play(settings: string[] = [], more: Partial<UciEngineSettings> = {}) {
  const { engine, ...fake } = await start(settings, more);
  const game = createGame();
  const human = createHumanPlayer();
  const match = createMatch(game, {
    white: human,
    black: createUciPlayer(engine, game.snapshot().fen),
  });
  closers.push(() => match.dispose());
  match.start();
  human.submit("e4");
  return { match, game, human, engine, ...fake };
}

describe("a UCI engine", () => {
  test("is set up, told the moves of the game and asked within its limit", async () => {
    const { engine, sent } = await start([], {
      options: { "skill level": 3, UCI_LimitStrength: true, SyzygyPath: "/home/me/tables" },
    });

    expect(await engine.bestMove(position, never())).toBe("e7e5");

    expect(sent()).toEqual([
      "uci",
      "setoption name Skill Level value 3",
      "setoption name UCI_LimitStrength value true",
      "setoption name SyzygyPath value /home/me/tables",
      "isready",
      "ucinewgame",
      "isready",
      "position startpos moves e2e4",
      "go depth 3",
    ]);
    expect(engine.name).toBe("Fake 1");
    expect(engine.savedOptions).toEqual({ "skill level": 3, UCI_LimitStrength: true });
  });

  test.each([
    [{ Elo: 1500 }, 'has no option "Elo"'],
    [{ "Skill Level": 21 }, "must be an integer from 0 to 20"],
    [{ UCI_LimitStrength: "yes" }, "must be true or false"],
    [{ Style: "Wild" }, "must be one of Solid, Normal"],
    [{ SyzygyPath: "a\nquit" }, "must be a single line"],
    [{ "Clear Hash": true }, "is a button"],
  ])("does not start with the options %p", async (options, message) => {
    await expect(start([], { options })).rejects.toThrow(message);
  });

  test("says when it cannot be started", async () => {
    const missing = startUciEngine({
      command: "no-such-engine",
      limit: { depth: 1 },
      timeoutMs: 2000,
    });

    await expect(missing).rejects.toThrow('"no-such-engine" cannot be started');
  });
});

describe("an engine player", () => {
  test("plays its move", async () => {
    const { game } = await play();

    await until(() => game.snapshot().history.length === 2);
    expect(game.snapshot().history[1]?.san).toBe("e5");
  });

  test.each([
    ["moves=e2e4", "not a legal move"],
    ["moves=(none)", "not a legal move"],
    ["fault=crash", "stopped unexpectedly"],
    ["fault=hang", "did not answer in time"],
  ])("pauses the game with %s, at no cost", async (setting, message) => {
    const { match } = await play([setting], { timeoutMs: 1000 });

    await until(() => match.snapshot().error !== undefined);
    expect(match.snapshot().error?.message).toContain(message);
    expect(match.snapshot().game.illegalAttempts).toBe(0);
    expect(match.snapshot().game.outcome).toBeUndefined();
  });

  test("starts a new process to try again", async () => {
    const { match, game, pids } = await play(["fault=crash-once"]);
    await until(() => match.snapshot().error !== undefined);

    match.retry();

    await until(() => game.snapshot().history.length === 2);
    expect(pids()).toHaveLength(2);
  });

  test("stops the process of a search that is cancelled", async () => {
    const { match, pids, sent } = await play(["fault=hang"]);
    await until(() => sent().includes("go depth 3"));

    match.resign("white");

    await until(() => gone(pids()[0]!));
  });
});

test("can be asked again as soon as a search is cancelled, as on /new", async () => {
  const { engine, sent } = await start(["fault=hang-once"]);
  const first = new AbortController();
  const cancelled = engine.bestMove(position, first.signal);
  await until(() => sent().includes("go depth 3"));

  first.abort();
  const again = engine.bestMove(position, never());

  await expect(cancelled).rejects.toThrow("aborted");
  expect(await again).toBe("e7e5");
});

test("kills an engine that ignores being asked to leave", async () => {
  const { engine, pids } = await start(["fault=stubborn"]);

  engine.close();

  await until(() => gone(pids()[0]!));
});

test.each(["process.exit()", "throw new Error('broken')"])(
  "leaves no engine behind when the program ends with %s",
  async (ending) => {
    const folder = mkdtempSync(join(tmpdir(), "ach-uci-"));
    folders.push(folder);
    const fake = fakeEngine(folder, "fault=stubborn");
    const source = join(import.meta.dir, "../../src/uci/index.ts");
    const script = `
      import { startUciEngine } from ${JSON.stringify(source)};
      const settings = ${JSON.stringify(fake.settings)};
      await startUciEngine({ ...settings, limit: { depth: 1 }, timeoutMs: 2000 });
      ${ending};
    `;

    await Bun.spawn([process.execPath, "-e", script], { stderr: "ignore" }).exited;

    const [pid] = fake.pids();
    await until(() => gone(pid!));
    expect(readFileSync(fake.log, "utf8")).toContain("isready");
  },
);

// Nothing runs in a process that is killed. On Windows, children go with it all the same; on other
// systems an engine leaves when its input ends, as UCI engines do.
test.if(process.platform === "win32")("leaves no engine behind when killed", async () => {
  const folder = mkdtempSync(join(tmpdir(), "ach-uci-"));
  folders.push(folder);
  const fake = fakeEngine(folder, "fault=stubborn");
  const source = join(import.meta.dir, "../../src/uci/index.ts");
  const script = `
    import { startUciEngine } from ${JSON.stringify(source)};
    const settings = ${JSON.stringify(fake.settings)};
    await startUciEngine({ ...settings, limit: { depth: 1 }, timeoutMs: 2000 });
  `;
  const parent = Bun.spawn([process.execPath, "-e", script]);
  await until(() => fake.sent().includes("isready"));

  parent.kill("SIGKILL");

  await until(() => gone(fake.pids()[0]!));
});
