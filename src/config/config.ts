import { homedir } from "node:os";
import { join } from "node:path";
import type { Color } from "../core/index.ts";
import {
  type Goal,
  GOALS,
  QUERY_TOOLS,
  type QueryTool,
  type ReasoningRetention,
} from "../llm/index.ts";
import type { SearchLimit, UciValue } from "../uci/index.ts";

/** Settings of one connection to a model. */
export type ProviderConfig = {
  /** Its name in the file. */
  name: string;
  /** Environment variable with the API key, when the provider needs one. */
  apiKeyEnv?: string;
  /** Longest silence accepted from the server while it answers one request. */
  timeoutMs: number;
  /** How long the reasoning of the model is sent back to it. */
  preserveReasoning: ReasoningRetention;
} & (
  | {
      /** Any server with the OpenAI Chat Completions API. */
      type: "openai-compatible";
      /** URL of the API, up to the version. */
      baseUrl: string;
    }
  | {
      /** The Gemini API of Google AI Studio. */
      type: "google";
      /** Replaces the public API, up to the version. */
      baseUrl?: string;
    }
  | {
      /** OpenAI's Responses API. */
      type: "openai";
      /** How it is paid: with the user's ChatGPT plan, after `ach login chatgpt`. */
      auth: "chatgpt";
      /** Never set: the sign-in only works against the public API. */
      baseUrl?: never;
    }
);

/** A model that plays one side: one of the `[players]`, or the one of `[defaults]`. */
export interface PlayerConfig {
  /** Can be left out: a player is a model unless it says otherwise. */
  type?: "llm";
  /**
   * Its name in the file, which identifies it whatever model it uses. Absent for the model of
   * `[defaults]`.
   */
  name?: string;
  /** Where its model is. */
  provider: ProviderConfig;
  /** Model that plays. */
  model: string;
  /** How much that model is asked to reason. The server decides when absent. */
  reasoningEffort?: string;
  /** Whether a rejection lists the legal moves to that model. */
  legalMovesOnRejection: boolean;
  /** What that model is told it is playing for. */
  goal?: Goal;
  /** The sentence of the `custom` goal, and only of that one. */
  customGoal?: string;
  /** The query tools of that model. Absent when it has none. */
  tools?: readonly QueryTool[];
}

/** A UCI engine that plays one side: one of the `[players]` with `type = "uci"`. */
export interface EngineConfig {
  type: "uci";
  /** Its name in the file. */
  name: string;
  /** The program, by its path or its name on the `PATH`. */
  command: string;
  /** Its arguments. */
  args: readonly string[];
  /** How far it searches for each move. */
  limit: SearchLimit;
  /** The options of the engine, by their names. Only the engine knows which it has. */
  options: Readonly<Record<string, UciValue>>;
  /** Longest silence accepted from the engine. */
  timeoutMs: number;
}

/** Who plays a side that is not the user's. */
export type SideConfig = PlayerConfig | EngineConfig;

/** Settings that hold for any game. */
interface Rules {
  /** Rejected attempts in one turn that make a model forfeit. */
  maxIllegalAttempts: number;
  /** Whether a rejection tells the model its move again and draws the board. */
  detailedRejections: boolean;
  /** Moves of each side after which a game the user does not play stops without a result. */
  maxMoves: number;
  /** Queries a turn allows to a model with query tools; each one over it counts as an attempt. */
  maxToolQueries: number;
}

/** Names the user in `--white` and `--black`, so no player can be called it. */
export const HUMAN_PLAYER = "human";

/** Who was asked for each side, by name. A side left out is the user's. */
export type Sides = Readonly<Partial<Record<Color, string>>>;

/** Settings of a game. Holds no secrets, so it can be saved. */
export interface GameConfig extends Rules {
  /**
   * Who plays each side. A side without a player is the user's, and at least one side has one. With
   * two, the user watches.
   */
  players: Readonly<Partial<Record<Color, SideConfig>>>;
}

/** The levels Gemini knows. Each model takes only some of them. */
const GOOGLE_EFFORTS: readonly string[] = ["minimal", "low", "medium", "high", "xhigh"];

const RETENTIONS: readonly ReasoningRetention[] = ["turn", "game", "off"];

/** The file cannot be used. The message says what to fix. */
export class ConfigError extends Error {
  override readonly name = "ConfigError";
}

/** A starting point to show to users who have no file yet. */
export const EXAMPLE_CONFIG = `[defaults]
provider = "local"
model = "qwen3:8b"
# How much the model reasons, such as "low" or "high". Each model takes its own levels; without it,
# the server decides.
# reasoning_effort = "high"
# What the model is told it plays for: "play", "win", "tutor" (it explains the moves) or "custom"
# (your own sentence, in custom_goal). Without it, it is told none.
# goal = "win"
# custom_goal = "Your goal is to attack the king, even if it costs you pieces."

[providers.local]
type = "openai-compatible"
base_url = "http://localhost:11434/v1"
# Name of the environment variable that holds the key, if the server needs one.
# api_key_env = "OPENAI_API_KEY"
# Longest silence from the server: before an answer starts and while it arrives.
# timeout_seconds = 120
# How long the model's reasoning is sent back to it: "turn" (until its turn ends), "game" (the
# whole game, which costs more on every request) or "off". Some models need it to use tools.
# Use "off" if the server rejects reasoning_content.
# It can also be set in [defaults] or in one of the [players], which wins over this one.
# preserve_reasoning = "turn"

# Google AI Studio. Set provider = "google" above to use it.
# [providers.google]
# type = "google"
# api_key_env = "GEMINI_API_KEY"

# Your ChatGPT plan (Plus or Pro), after "ach login chatgpt". Models: "ach models chatgpt".
# [providers.openai]
# type = "openai"
# auth = "chatgpt"

# Players to choose with --white and --black, to play against one or to watch two:
# ach --white qwen, or ach --white qwen --black gemma
# [players.qwen]
# provider = "local"
# model = "qwen3:8b"
# [players.gemma]
# provider = "google"
# model = "gemma-4-31b-it"

# A UCI chess engine, installed by you, as a player: ach --black stockfish
# [players.stockfish]
# type = "uci"
# command = "stockfish"
# Its limit for each move, one of: move_time_ms (1000 by default), depth or nodes.
# move_time_ms = 1000
# [players.stockfish.options]
# UCI_LimitStrength = true
# UCI_Elo = 1500

# Query tools a model may use before it moves: "get_legal_moves", "get_attackers" and
# "simulate_moves". None by default. A list in [defaults] or in one of the [players] replaces it.
# [game]
# tools = ["get_legal_moves", "get_attackers", "simulate_moves"]

[game.rules]
max_illegal_move_attempts_per_turn = 3
# Queries a turn allows; each one over it counts as an illegal attempt. The model is not told.
# max_tool_queries_per_turn = 10
# Only for games between models: they stop without a result after this many moves of each side.
# max_moves = 150

[game.feedback]
# On a rejection, draw the board for the model and repeat its move, if one could be read.
# detailed_rejections = true
# On a rejection, list the legal moves to the model. It can also be set in [defaults] or in one of
# the [players], which wins over this one.
# legal_moves_on_rejection = true
`;

/** `~/.ach/config.toml`. */
export function defaultConfigPath(): string {
  return join(homedir(), ".ach", "config.toml");
}

/**
 * Reads the configuration file.
 *
 * @returns `undefined` when there is no file.
 * @throws {@link ConfigError} When the file cannot be read or is not valid.
 */
export async function loadConfig(
  path = defaultConfigPath(),
  sides?: Sides,
): Promise<GameConfig | undefined> {
  const file = Bun.file(path);
  let text: string;
  try {
    if (!(await file.exists())) return undefined;
    text = await file.text();
  } catch (cause) {
    throw new ConfigError(`Cannot read ${path}`, { cause });
  }
  try {
    return parseConfig(text, sides);
  } catch (cause) {
    if (cause instanceof ConfigError) throw new ConfigError(`${path}: ${cause.message}`);
    throw cause;
  }
}

/**
 * Validates the text of a configuration file. Unknown keys are errors, so typos do not pass
 * silently. Only the providers and players in use are checked.
 *
 * @param sides - Who plays each side. With two players it is a game between models, which
 * neither needs nor reads `[defaults]`. With one, the user plays the other side against it. A side
 * left out or given as {@link HUMAN_PLAYER} is the user's, and without any player the model is the
 * one of `[defaults]`.
 *
 * @throws {@link ConfigError} When the text is not valid.
 */
export function parseConfig(text: string, sides: Sides = {}): GameConfig {
  let parsed: unknown;
  try {
    parsed = Bun.TOML.parse(text);
  } catch (cause) {
    // The parser's message can quote the line, and someone may have pasted a key there.
    throw new ConfigError("Invalid TOML. Check quotes, brackets and repeated keys", { cause });
  }
  const root = table(parsed, "the file", ["defaults", "providers", "players", "game"]);
  const providers = () => table(root["providers"], "[providers]");
  const named = root["players"] === undefined ? {} : table(root["players"], "[players]");
  if (Object.hasOwn(named, HUMAN_PLAYER)) {
    throw new ConfigError(`[players] "${HUMAN_PLAYER}" is how you are named: call it otherwise`);
  }

  const game =
    root["game"] === undefined ? {} : table(root["game"], "[game]", ["rules", "feedback", "tools"]);
  const tools = readTools(game, "[game]") ?? [];
  const rules =
    game["rules"] === undefined
      ? {}
      : table(game["rules"], "[game.rules]", [
          "max_illegal_move_attempts_per_turn",
          "max_moves",
          "max_tool_queries_per_turn",
        ]);

  const feedback =
    game["feedback"] === undefined
      ? {}
      : table(game["feedback"], "[game.feedback]", [
          "detailed_rejections",
          "legal_moves_on_rejection",
        ]);
  const detailedRejections = feedback["detailed_rejections"] ?? true;
  if (typeof detailedRejections !== "boolean") {
    throw new ConfigError('[game.feedback] "detailed_rejections" must be true or false');
  }

  const listMoves = readFlag(feedback, "[game.feedback]", "legal_moves_on_rejection") ?? true;

  const shared: Rules = {
    maxIllegalAttempts: positiveInteger(
      rules,
      "max_illegal_move_attempts_per_turn",
      "[game.rules]",
      3,
    ),
    maxMoves: positiveInteger(rules, "max_moves", "[game.rules]", 150),
    detailedRejections,
    maxToolQueries: positiveInteger(rules, "max_tool_queries_per_turn", "[game.rules]", 10),
  };

  const modelOf = (value: unknown, section: string): PlayerConfig => {
    const entry = table(value, section, [
      "type",
      "provider",
      "model",
      "reasoning_effort",
      "preserve_reasoning",
      "legal_moves_on_rejection",
      "goal",
      "custom_goal",
      "tools",
    ]);
    if (entry["type"] !== undefined && entry["type"] !== "llm") {
      const known = section === "[defaults]" ? '"llm"' : '"llm" or "uci"';
      throw new ConfigError(`${section} "type" must be ${known}`);
    }
    const connection = withRetention(
      entry,
      section,
      readProvider(providers(), requiredString(entry, "provider", section)),
    );
    const effort = readEffort(entry, section, connection);
    const goal = readGoal(entry, section);
    const own = readTools(entry, section) ?? tools;
    return {
      provider: connection,
      model: requiredString(entry, "model", section),
      legalMovesOnRejection: readFlag(entry, section, "legal_moves_on_rejection") ?? listMoves,
      ...(effort !== undefined && { reasoningEffort: effort }),
      ...goal,
      ...(own.length > 0 && { tools: own }),
    };
  };

  const player = (key: string): SideConfig => {
    if (!Object.hasOwn(named, key)) {
      const known = Object.keys(named).join(", ") || "none";
      throw new ConfigError(`No player is called "${key}". Players: ${known}`);
    }
    const section = `[players.${key}]`;
    const value = named[key];
    return table(value, section)["type"] === "uci"
      ? readEngine(value, key)
      : { name: key, ...modelOf(value, section) };
  };

  const asked = (color: Color) => (sides[color] === HUMAN_PLAYER ? undefined : sides[color]);
  const white = asked("white");
  const black = asked("black");
  if (white !== undefined && black !== undefined) {
    return { ...shared, players: { white: player(white), black: player(black) } };
  }
  // The model takes the side it was named on, or else the one the user did not take. It is Black
  // when nobody said.
  const color: Color = white !== undefined || sides.black === HUMAN_PLAYER ? "white" : "black";
  const opponent = white ?? black;
  if (opponent !== undefined) return { ...shared, players: { [color]: player(opponent) } };

  if (root["defaults"] === undefined) {
    throw new ConfigError(
      "Missing table [defaults], the model you play against when no player is named",
    );
  }
  return { ...shared, players: { [color]: modelOf(root["defaults"], "[defaults]") } };
}

/**
 * Reads one `[providers.<name>]` of the file, for a game that was saved with that connection.
 *
 * @throws {@link ConfigError} When there is no file, no such provider or it is not valid.
 */
export async function loadProvider(path: string, name: string): Promise<ProviderConfig> {
  const file = Bun.file(path);
  if (!(await file.exists())) throw new ConfigError(`No configuration found at ${path}`);
  let parsed: unknown;
  try {
    parsed = Bun.TOML.parse(await file.text());
  } catch (cause) {
    throw new ConfigError(`${path}: Invalid TOML`, { cause });
  }
  try {
    const root = table(parsed, "the file");
    return readProvider(table(root["providers"], "[providers]"), name);
  } catch (cause) {
    if (cause instanceof ConfigError) throw new ConfigError(`${path}: ${cause.message}`);
    throw cause;
  }
}

/**
 * Reads one engine of `[players]`, for a game that was saved with it.
 *
 * @throws {@link ConfigError} When there is no file, no such engine or it is not valid.
 */
export async function loadEngine(path: string, name: string): Promise<EngineConfig> {
  const file = Bun.file(path);
  if (!(await file.exists())) throw new ConfigError(`No configuration found at ${path}`);
  let parsed: unknown;
  try {
    parsed = Bun.TOML.parse(await file.text());
  } catch (cause) {
    throw new ConfigError(`${path}: Invalid TOML`, { cause });
  }
  try {
    const players = table(table(parsed, "the file")["players"], "[players]");
    const section = `[players.${name}]`;
    if (table(players[name], section)["type"] !== "uci") {
      throw new ConfigError(`${section} is no longer a UCI engine`);
    }
    return readEngine(players[name], name);
  } catch (cause) {
    if (cause instanceof ConfigError) throw new ConfigError(`${path}: ${cause.message}`);
    throw cause;
  }
}

/**
 * Reads the API key from the environment.
 *
 * @returns `undefined` when the provider needs none.
 * @throws {@link ConfigError} When the named variable is not set.
 */
export function readApiKey(
  config: Pick<PlayerConfig, "provider">,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | undefined {
  const name = config.provider.apiKeyEnv;
  if (name === undefined) return undefined;
  // Servers get the header trimmed. An untrimmed key would not be found when one echoes it back.
  const key = env[name]?.trim();
  // The value is not echoed: someone may have pasted the key itself as the name.
  if (!key) throw new ConfigError("The environment variable named by api_key_env is not set");
  return key;
}

type Table = Record<string, unknown>;

/** Reads and checks `[providers.<name>]`. */
function readProvider(providers: Table, name: string): ProviderConfig {
  const section = `[providers.${name}]`;
  const provider = table(providers[name], section, [
    "type",
    "base_url",
    "api_key_env",
    "timeout_seconds",
    "preserve_reasoning",
    "auth",
  ]);
  const type = requiredString(provider, "type", section);
  if (type !== "openai-compatible" && type !== "google" && type !== "openai") {
    throw new ConfigError(`${section} type must be "openai-compatible", "google" or "openai"`);
  }
  if (type === "openai") {
    if (provider["auth"] !== "chatgpt") {
      throw new ConfigError(`${section} needs auth = "chatgpt"`);
    }
    // The token of the sign-in must not go anywhere else.
    for (const key of ["base_url", "api_key_env"]) {
      if (provider[key] !== undefined) {
        throw new ConfigError(`${section} takes no "${key}" with type "openai"`);
      }
    }
  } else if (provider["auth"] !== undefined) {
    throw new ConfigError(`${section} "auth" is only for type "openai"`);
  }
  // Google has a public address, so there it is only for proxies.
  const baseUrl =
    type !== "openai-compatible" && provider["base_url"] === undefined
      ? undefined
      : readBaseUrl(provider, section);
  const apiKeyEnv =
    provider["api_key_env"] === undefined
      ? undefined
      : requiredString(provider, "api_key_env", section);
  // The value is not echoed: it may be the key itself.
  if (apiKeyEnv !== undefined && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(apiKeyEnv)) {
    throw new ConfigError(`${section} api_key_env must be the name of an environment variable`);
  }

  if (type === "google" && apiKeyEnv === undefined) {
    throw new ConfigError(`${section} needs "api_key_env"`);
  }
  const preserveReasoning = readRetention(provider, section) ?? "turn";
  const connection = {
    name,
    ...(apiKeyEnv !== undefined && { apiKeyEnv }),
    // Local models can take minutes.
    timeoutMs: positiveInteger(provider, "timeout_seconds", section, 120, 86_400) * 1000,
    preserveReasoning,
  };
  if (type === "openai") return { ...connection, type, auth: "chatgpt" };
  return type === "google"
    ? { ...connection, type, ...(baseUrl !== undefined && { baseUrl }) }
    : { ...connection, type, baseUrl: baseUrl ?? readBaseUrl(provider, section) };
}

/** Reads and checks a `[players.<name>]` with `type = "uci"`. */
function readEngine(value: unknown, name: string): EngineConfig {
  const section = `[players.${name}]`;
  const engine = table(value, section, [
    "type",
    "command",
    "args",
    "move_time_ms",
    "depth",
    "nodes",
    "options",
    "timeout_seconds",
  ]);
  const args = engine["args"] ?? [];
  if (!Array.isArray(args) || !args.every((arg) => typeof arg === "string")) {
    throw new ConfigError(`${section} "args" must be a list of strings`);
  }
  const given = ["move_time_ms", "depth", "nodes"].filter((key) => engine[key] !== undefined);
  if (given.length > 1) {
    throw new ConfigError(`${section} takes only one of "move_time_ms", "depth" and "nodes"`);
  }
  const limit: SearchLimit =
    given[0] === "depth"
      ? { depth: positiveInteger(engine, "depth", section, 1) }
      : given[0] === "nodes"
        ? { nodes: positiveInteger(engine, "nodes", section, 1) }
        : { movetimeMs: positiveInteger(engine, "move_time_ms", section, 1000, 86_400_000) };
  const options =
    engine["options"] === undefined ? {} : table(engine["options"], `[players.${name}.options]`);
  for (const [key, option] of Object.entries(options)) {
    if (!["string", "number", "boolean"].includes(typeof option)) {
      throw new ConfigError(`[players.${name}.options] "${key}" must be text, a number or a flag`);
    }
  }
  return {
    type: "uci",
    name,
    command: requiredString(engine, "command", section),
    args,
    limit,
    options: options as Record<string, UciValue>,
    timeoutMs: positiveInteger(engine, "timeout_seconds", section, 60, 86_400) * 1000,
  };
}

/** Reads a `true` or `false` of a section. */
function readFlag(from: Table, section: string, key: string): boolean | undefined {
  const value = from[key];
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") {
    throw new ConfigError(`${section} "${key}" must be true or false`);
  }
  return value;
}

/** Reads the `tools` of a section, without repeats and in a set order. */
function readTools(from: Table, section: string): QueryTool[] | undefined {
  const value = from["tools"];
  if (value === undefined) return undefined;
  const known: readonly unknown[] = QUERY_TOOLS;
  if (!Array.isArray(value) || !value.every((name) => known.includes(name))) {
    const names = QUERY_TOOLS.map((name) => `"${name}"`).join(", ");
    throw new ConfigError(`${section} "tools" must be a list with any of ${names}`);
  }
  return QUERY_TOOLS.filter((name) => value.includes(name));
}

/** Reads the `preserve_reasoning` of a section. */
function readRetention(from: Table, section: string): ReasoningRetention | undefined {
  const value = from["preserve_reasoning"];
  if (value === undefined) return undefined;
  const retention = RETENTIONS.find((known) => known === value);
  if (retention === undefined) {
    throw new ConfigError(`${section} "preserve_reasoning" must be "turn", "game" or "off"`);
  }
  return retention;
}

/** `provider`, with the `preserve_reasoning` of the section that uses it, which wins. */
function withRetention(from: Table, section: string, provider: ProviderConfig): ProviderConfig {
  const preserveReasoning = readRetention(from, section);
  return preserveReasoning === undefined ? provider : { ...provider, preserveReasoning };
}

/** Reads the `goal` of a section, with the `custom_goal` that goes with `"custom"`. */
function readGoal(from: Table, section: string): Pick<PlayerConfig, "goal" | "customGoal"> {
  const value = from["goal"];
  const goal = GOALS.find((known) => known === value);
  if (value !== undefined && goal === undefined) {
    const known = GOALS.map((name) => `"${name}"`);
    const last = known.pop() ?? "";
    throw new ConfigError(`${section} "goal" must be ${known.join(", ")} or ${last}`);
  }
  if (goal === "custom") {
    return { goal, customGoal: requiredString(from, "custom_goal", section) };
  }
  if (from["custom_goal"] !== undefined) {
    throw new ConfigError(`${section} "custom_goal" is only for goal = "custom"`);
  }
  return goal === undefined ? {} : { goal };
}

/** Reads the `reasoning_effort` of a section, for a model of `provider`. */
function readEffort(from: Table, section: string, provider: ProviderConfig): string | undefined {
  if (from["reasoning_effort"] === undefined) return undefined;
  const effort = requiredString(from, "reasoning_effort", section);
  // Other servers have their own levels, so only Google's are checked here.
  if (provider.type === "google" && !GOOGLE_EFFORTS.includes(effort)) {
    const known = GOOGLE_EFFORTS.map((level) => `"${level}"`).join(", ");
    throw new ConfigError(`${section} "reasoning_effort" must be one of ${known} for Google`);
  }
  return effort;
}

function readBaseUrl(provider: Table, section: string): string {
  const baseUrl = requiredString(provider, "base_url", section).trim();
  if (!/^https?:\/\//.test(baseUrl) || !URL.canParse(baseUrl)) {
    throw new ConfigError(`${section} base_url must be an http or https URL`);
  }
  // Credentials in the URL would be shown in errors and saved with the settings.
  const { username, password } = new URL(baseUrl);
  if (/[?#]/.test(baseUrl)) {
    throw new ConfigError(`${section} base_url must not have a query or a fragment`);
  }
  if (username || password) {
    throw new ConfigError(`${section} base_url must not contain credentials; use api_key_env`);
  }
  return baseUrl;
}

function table(value: unknown, where: string, keys?: readonly string[]): Table {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ConfigError(`Missing table ${where}`);
  }
  const unknown = keys && Object.keys(value).find((key) => !keys.includes(key));
  if (unknown !== undefined) throw new ConfigError(`Unknown key "${unknown}" in ${where}`);
  return value as Table;
}

function requiredString(from: Table, key: string, where: string): string {
  const value = from[key];
  if (typeof value !== "string" || value.trim() === "") {
    throw new ConfigError(`${where} needs a non-empty string "${key}"`);
  }
  return value;
}

function positiveInteger(
  from: Table,
  key: string,
  where: string,
  fallback: number,
  max = Number.MAX_SAFE_INTEGER,
): number {
  const value = from[key] ?? fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > max) {
    throw new ConfigError(`${where} "${key}" must be an integer between 1 and ${max}`);
  }
  return value;
}
