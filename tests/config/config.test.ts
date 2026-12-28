import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ConfigError,
  EXAMPLE_CONFIG,
  loadConfig,
  type PlayerConfig,
  parseConfig,
  type SideConfig,
  readApiKey,
  type Sides,
} from "../../src/config/index.ts";

const base = `
[defaults]
provider = "p"
model = "m"
[providers.p]
type = "openai-compatible"
base_url = "http://localhost/v1"
`;

/** A side that is expected to be a model. */
function model(side: SideConfig | undefined): PlayerConfig | undefined {
  if (side?.type === "uci") throw new Error("Expected a model");
  return side;
}

/** The model of the only side that has one. */
function rival(text: string, sides?: Sides): PlayerConfig {
  const { players } = parseConfig(text, sides);
  const [only, ...others] = Object.values(players);
  if (!only || others.length > 0) throw new Error("Expected one model");
  return model(only)!;
}

/** The two models of a file read for a game between its players `a` and `b`. */
function between(text: string) {
  const { white, black } = parseConfig(text, { white: "a", black: "b" }).players;
  if (!white || !black) throw new Error("Expected two models");
  return { white: model(white)!, black: model(black)! };
}

describe("parse", () => {
  test("reads the example", () => {
    expect(parseConfig(EXAMPLE_CONFIG)).toEqual({
      players: {
        black: {
          provider: {
            name: "local",
            type: "openai-compatible",
            baseUrl: "http://localhost:11434/v1",
            timeoutMs: 120_000,
            preserveReasoning: "turn",
          },
          model: "qwen3:8b",
          legalMovesOnRejection: true,
        },
      },
      maxIllegalAttempts: 3,
      detailedRejections: true,
      maxMoves: 150,
      maxToolQueries: 10,
    });
  });

  test("lets [defaults] set the retention over the provider", () => {
    const text = base.replace('model = "m"', 'model = "m"\npreserve_reasoning = "game"');
    expect(rival(`${text}preserve_reasoning = "off"`).provider.preserveReasoning).toBe("game");
  });

  test("reads the optional settings", () => {
    const config = parseConfig(
      `${base}api_key_env = "KEY"\ntimeout_seconds = 5\n[game.rules]\nmax_illegal_move_attempts_per_turn = 1`,
    );
    expect(model(config.players.black)?.provider).toMatchObject({
      apiKeyEnv: "KEY",
      timeoutMs: 5000,
    });
    expect(config.maxIllegalAttempts).toBe(1);
  });

  test("reads a Google provider, which needs no URL", () => {
    const google = base.replace(/type = .*\nbase_url = .*/, 'type = "google"\napi_key_env = "KEY"');
    expect(rival(`${google}preserve_reasoning = "off"`).provider).toEqual({
      name: "p",
      type: "google",
      apiKeyEnv: "KEY",
      timeoutMs: 120_000,
      preserveReasoning: "off",
    });
    expect(() => parseConfig(google.replace('api_key_env = "KEY"', ""))).toThrow(/api_key_env/);
  });

  test("reads the effort next to the model", () => {
    const effort = (text: string, level: string) =>
      rival(text.replace('model = "m"', `model = "m"\nreasoning_effort = "${level}"`))
        .reasoningEffort;
    const google = base.replace(/type = .*\nbase_url = .*/, 'type = "google"\napi_key_env = "KEY"');
    expect(effort(base, "max")).toBe("max");
    expect(effort(google, "low")).toBe("low");
    expect(() => effort(google, "max")).toThrow(/"minimal", "low"/);
  });

  test.each([
    ["a syntax error", "[defaults", /Invalid TOML/],
    ["no defaults", "", /\[defaults\]/],
    ["a missing provider", base.replace('provider = "p"', 'provider = "x"'), /providers\.x/],
    ["no model", base.replace('model = "m"', ""), /"model"/],
    ["another type", base.replace("openai-compatible", "other"), /type/],
    ["a bad URL", base.replace("http://localhost/v1", "localhost:11434"), /base_url/],
    ["credentials in the URL", base.replace("//localhost", "//u:pw@localhost"), /credentials/],
    ["a key in the file", `${base}api_key = "sk-1"`, /Unknown key "api_key"/],
    ["a zero timeout", `${base}timeout_seconds = 0`, /timeout_seconds/],
    ["a huge timeout", `${base}timeout_seconds = 9999999`, /timeout_seconds/],
    ["a key as the variable name", `${base}api_key_env = "sk-proj-1"`, /name of an environment/],
    ["a query in the URL", base.replace("/v1", "/v1?key=1"), /query/],
    ["a fragment in the URL", base.replace("/v1", "/v1#x"), /fragment/],
    [
      "an empty effort",
      base.replace('model = "m"', 'model = "m"\nreasoning_effort = ""'),
      /non-empty string "reasoning_effort"/,
    ],
    ["an effort on the provider", `${base}reasoning_effort = "low"`, /Unknown key/],
    ["an unknown retention", `${base}preserve_reasoning = "no"`, /"turn", "game" or "off"/],
    ["the old boolean retention", `${base}preserve_reasoning = true`, /"turn", "game" or "off"/],
    [
      "a non-boolean feedback switch",
      `${base}[game.feedback]\ndetailed_rejections = "no"`,
      /detailed_rejections/,
    ],
    ["a typo", `${base}[game.rule]`, /Unknown key "rule"/],
  ])("rejects %s", (_, text, message) => {
    expect(() => parseConfig(text)).toThrow(ConfigError);
    expect(() => parseConfig(text)).toThrow(message);
  });
});

test("does not echo what may be a key", () => {
  for (const line of ["api_key_env = sk-abc123", 'api_key_env = "sk-abc123"']) {
    let message = "";
    try {
      parseConfig(`${base}${line}`);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).not.toBe("");
    expect(message).not.toContain("sk-abc123");
  }
});

test("turns rejection details off", () => {
  const config = parseConfig(`${base}[game.feedback]\ndetailed_rejections = false`);
  expect(config.detailedRejections).toBe(false);
});

describe("load", () => {
  test("returns nothing without a file, and names the file in errors", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ach-"));
    const path = join(dir, "config.toml");
    expect(await loadConfig(path)).toBeUndefined();
    await Bun.write(path, "nope = 1");
    expect(await loadConfig(path).catch((error: Error) => error.message)).toContain(path);
    await Bun.write(path, base);
    expect(model((await loadConfig(path))?.players.black)?.model).toBe("m");
    await rm(dir, { recursive: true });
  });
});

describe("API key", () => {
  test("comes from the named variable", () => {
    const config = rival(`${base}api_key_env = "KEY"`);
    expect(readApiKey(config, { KEY: "s" })).toBe("s");
    expect(readApiKey(config, { KEY: "s \r\n" })).toBe("s");
    expect(() => readApiKey(config, { KEY: "  " })).toThrow(ConfigError);
    expect(() => readApiKey(config, {})).toThrow(ConfigError);
    expect(readApiKey(rival(base), {})).toBeUndefined();
  });
});

describe("players", () => {
  const text = `${EXAMPLE_CONFIG}
[players.a]
provider = "local"
model = "small"
reasoning_effort = "low"

[players.b]
provider = "local"
model = "big"
`;

  test("reads the two that were asked for", () => {
    const { players } = parseConfig(text, { white: "b", black: "a" });
    expect(players.white).toMatchObject({ name: "b", model: "big" });
    expect(players.black).toMatchObject({ name: "a", model: "small", reasoningEffort: "low" });
  });

  test("needs no [defaults] when both sides are players", () => {
    const { white, black } = between(text.replace(/\[defaults\][^[]*/, ""));
    expect([white.model, black.model]).toEqual(["small", "big"]);
  });

  test("still needs [defaults] to play against a model", () => {
    expect(() => parseConfig(text.replace(/\[defaults\][^[]*/, ""))).toThrow(
      "Missing table [defaults], the model you play against",
    );
  });

  test("can each set how long their reasoning is kept, over the provider", () => {
    const own = text
      .replace("[providers.local]", '[providers.local]\npreserve_reasoning = "off"')
      .replace('model = "small"', 'model = "small"\npreserve_reasoning = "game"');
    const match = between(own);
    expect(match.white.provider.preserveReasoning).toBe("game");
    expect(match.black.provider.preserveReasoning).toBe("off");
  });

  test("refuses an unknown retention in a player", () => {
    const own = text.replace('model = "small"', 'model = "small"\npreserve_reasoning = "no"');
    expect(() => parseConfig(own, { white: "a", black: "b" })).toThrow(
      '[players.a] "preserve_reasoning"',
    );
  });

  test("can each have a goal, or none", () => {
    const own = text.replace('model = "small"', 'model = "small"\ngoal = "win"');
    const match = between(own);
    expect(match.white.goal).toBe("win");
    expect(match.black.goal).toBeUndefined();
  });

  test("reads the goal of [defaults]", () => {
    const own = EXAMPLE_CONFIG.replace('# goal = "win"', 'goal = "play"');
    expect(rival(own).goal).toBe("play");
  });

  test("can each have a goal of their own", () => {
    const own = text.replace(
      'model = "small"',
      'model = "small"\ngoal = "custom"\ncustom_goal = "Attack the king."',
    );
    const match = between(own);
    expect(match.white).toMatchObject({ goal: "custom", customGoal: "Attack the king." });
    expect(match.black.customGoal).toBeUndefined();
  });

  test("reads the custom goal of [defaults]", () => {
    const own = EXAMPLE_CONFIG.replace('# goal = "win"', 'goal = "custom"\ncustom_goal = "Draw."');
    expect(rival(own)).toMatchObject({ goal: "custom", customGoal: "Draw." });
  });

  test.each([
    ['goal = "custom"', '[players.a] needs a non-empty string "custom_goal"'],
    ['goal = "custom"\ncustom_goal = " "', '[players.a] needs a non-empty string "custom_goal"'],
    ['goal = "win"\ncustom_goal = "x"', '[players.a] "custom_goal" is only for goal = "custom"'],
    ['custom_goal = "x"', '[players.a] "custom_goal" is only for goal = "custom"'],
  ])("refuses %p", (keys, message) => {
    const own = text.replace('model = "small"', `model = "small"\n${keys}`);
    expect(() => parseConfig(own, { white: "a", black: "b" })).toThrow(message);
  });

  test("refuses an unknown goal", () => {
    const own = text.replace('model = "small"', 'model = "small"\ngoal = "draw"');
    expect(() => parseConfig(own, { white: "a", black: "b" })).toThrow(
      '[players.a] "goal" must be "play", "win", "tutor" or "custom"',
    );
  });

  test("names the player that is missing", () => {
    expect(() => parseConfig(text, { white: "a", black: "c" })).toThrow('No player is called "c"');
  });
});

describe("openai with a ChatGPT sign-in", () => {
  const toml = (extra: string) =>
    `[defaults]\nprovider = "openai"\nmodel = "gpt-6-luna"\n[providers.openai]\ntype = "openai"\n${extra}`;

  test("reads it", () => {
    expect(rival(toml('auth = "chatgpt"')).provider).toMatchObject({
      type: "openai",
      auth: "chatgpt",
    });
  });

  test.each([
    ["", "needs auth"],
    ['auth = "chatgpt"\nbase_url = "http://elsewhere/v1"', "takes no"],
    ['auth = "chatgpt"\napi_key_env = "KEY"', "takes no"],
  ])("refuses %j", (extra, message) => {
    expect(() => parseConfig(toml(extra))).toThrow(message);
  });
});

test("lists legal moves as [game.feedback] says, unless the section of the model says otherwise", () => {
  const global = `${base}[game.feedback]\nlegal_moves_on_rejection = false\n`;
  expect(rival(base).legalMovesOnRejection).toBe(true);
  expect(rival(global).legalMovesOnRejection).toBe(false);
  const players = `[providers.local]
type = "openai-compatible"
base_url = "http://localhost:1/v1"
[players.a]
provider = "local"
model = "m"
[players.b]
provider = "local"
model = "m"
legal_moves_on_rejection = true
[game.feedback]
legal_moves_on_rejection = false
`;
  const match = between(players);
  expect(match.white.legalMovesOnRejection).toBe(false);
  expect(match.black.legalMovesOnRejection).toBe(true);
  expect(() => parseConfig(`${base}[game.feedback]\nlegal_moves_on_rejection = "yes"`)).toThrow(
    /legal_moves_on_rejection/,
  );
});

describe("choosing the opponent and the side", () => {
  const text = `[defaults]
provider = "p"
model = "default"
[providers.p]
type = "openai-compatible"
base_url = "http://localhost:1/v1"
[players.luna]
provider = "p"
model = "luna-model"
[players.glm]
provider = "p"
model = "glm-model"
`;

  test.each([
    [{ black: "luna" }, "luna-model", "black"],
    [{ white: "human", black: "luna" }, "luna-model", "black"],
    [{ white: "luna" }, "luna-model", "white"],
    [{ white: "luna", black: "human" }, "luna-model", "white"],
    [{ black: "human" }, "default", "white"],
    [{ white: "human" }, "default", "black"],
  ] as const)("reads %j", (sides, model, color) => {
    const { players } = parseConfig(text, sides);
    expect(Object.keys(players)).toEqual([color]);
    expect(players[color]).toMatchObject({ model });
  });

  test("does not need [defaults] to play against a player", () => {
    const own = text.replace(/\[defaults\][^[]*/, "");
    expect(parseConfig(own, { white: "luna" }).players.white?.name).toBe("luna");
  });

  test("lists the players when there is none with that name", () => {
    expect(() => parseConfig(text, { black: "lnua" })).toThrow(
      'No player is called "lnua". Players: luna, glm',
    );
  });

  test("reserves human for the user", () => {
    const own = `${text}[players.human]\nprovider = "p"\nmodel = "m"\n`;
    expect(() => parseConfig(own)).toThrow('"human"');
  });
});

describe("tools", () => {
  const player = `[players.a]\nprovider = "p"\nmodel = "m"\n`;

  test("are off by default", () => {
    expect(rival(base).tools).toBeUndefined();
  });

  test("are turned on for every model, in a set order and without repeats", () => {
    const text = `${base}[game]\ntools = ["simulate_moves", "get_legal_moves", "simulate_moves"]`;
    expect(rival(text).tools).toEqual(["get_legal_moves", "simulate_moves"]);
  });

  test("of [defaults] or a player replace the global list, also to turn them off", () => {
    const global = `[game]\ntools = ["get_legal_moves"]\n[game.rules]\nmax_tool_queries_per_turn = 2\n`;
    const { white, black } = parseConfig(
      `${base}${player}tools = []\n[players.b]\nprovider = "p"\nmodel = "m"\ntools = ["get_attackers"]\n${global}`,
      { white: "a", black: "b" },
    ).players;
    expect(model(white)?.tools).toBeUndefined();
    expect(model(black)?.tools).toEqual(["get_attackers"]);
    const own = base.replace('model = "m"', 'model = "m"\ntools = ["get_attackers"]');
    expect(rival(`${own}${global}`).tools).toEqual(["get_attackers"]);
    expect(parseConfig(`${base}${global}`).maxToolQueries).toBe(2);
  });

  test.each(['["get_evaluation"]', '"get_legal_moves"', "true"])("cannot be %s", (value) => {
    expect(() => parseConfig(`${base}[game]\ntools = ${value}`)).toThrow('"tools" must be a list');
  });
});

describe("a UCI engine", () => {
  const engine = (lines: string) => `[players.fish]\ntype = "uci"\ncommand = "stockfish"\n${lines}`;
  const read = (lines: string) => parseConfig(engine(lines), { black: "fish" }).players.black;

  test("is a player, with no provider or defaults", () => {
    expect(read('[players.fish.options]\n"Skill Level" = 3\nUCI_LimitStrength = true')).toEqual({
      type: "uci",
      name: "fish",
      command: "stockfish",
      args: [],
      limit: { movetimeMs: 1000 },
      options: { "Skill Level": 3, UCI_LimitStrength: true },
      timeoutMs: 60_000,
    });
  });

  test.each([
    ["move_time_ms = 250", { movetimeMs: 250 }],
    ["depth = 8", { depth: 8 }],
    ["nodes = 5000", { nodes: 5000 }],
  ])("searches as far as %s", (line, limit) => {
    expect(read(line)).toMatchObject({ limit });
  });

  test.each([
    ["depth = 8\nnodes = 10", "only one of"],
    ["depth = 0", '"depth" must be an integer'],
    ['model = "m"', 'Unknown key "model"'],
    ['goal = "win"', 'Unknown key "goal"'],
    ['args = "-x"', '"args" must be a list of strings'],
    ["[players.fish.options]\nHash = [1]", "must be text, a number or a flag"],
  ])("is wrong with %s", (lines, message) => {
    expect(() => read(lines)).toThrow(message);
  });

  test("needs a command", () => {
    expect(() => parseConfig('[players.fish]\ntype = "uci"', { black: "fish" })).toThrow(
      'needs a non-empty string "command"',
    );
  });

  test('is told apart from a model, which can say type = "llm"', () => {
    const own = `${base}[players.a]\ntype = "llm"\nprovider = "p"\nmodel = "m"`;
    expect(rival(own, { black: "a" }).model).toBe("m");
    expect(() => rival(own.replace('"llm"', '"gpt"'), { black: "a" })).toThrow('"llm" or "uci"');
    expect(() =>
      rival(`${base}[players.a]\nprovider = "p"\nmodel = "m"\ncommand = "x"`, { black: "a" }),
    ).toThrow('Unknown key "command"');
  });
});
