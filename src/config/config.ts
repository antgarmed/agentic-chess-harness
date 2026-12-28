import { homedir } from "node:os";
import { join } from "node:path";
import type { Color } from "../core/index.ts";
import { type Goal, GOALS, type ReasoningRetention } from "../llm/index.ts";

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

/** A player that `--white` or `--black` can name. */
export interface PlayerConfig {
  /** Its name in the file, which identifies it whatever model it uses. */
  name: string;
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
}

/** Settings that hold for any game. */
interface Rules {
  /** Rejected attempts in one turn that make a model forfeit. */
  maxIllegalAttempts: number;
  /** Whether a rejection tells the model its move again and draws the board. */
  detailedRejections: boolean;
  /** Moves of each side after which a game between models stops without a result. */
  maxMoves: number;
}

/** Names the user in `--white` and `--black`, so no player can be called it. */
export const HUMAN_PLAYER = "human";

/** Who was asked for each side, by name. A side left out is the user's. */
export type Sides = Readonly<Partial<Record<Color, string>>>;

/**
 * Settings of a game of the user against one model: a player, or else the model of `[defaults]`.
 * Holds no secrets, so it can be saved.
 */
export interface Config extends Rules {
  /** The player the user plays against. Absent for the model of `[defaults]`. */
  name?: string;
  /** The side of the user, when it is not White. */
  userColor?: "black";
  /** Where the model is. */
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
  /** Only in a {@link MatchConfig}. */
  match?: never;
}

/** Settings of a game between two `[players]`, which does not use `[defaults]`. */
export interface MatchConfig extends Rules {
  /** The players that were asked for. */
  match: Record<Color, PlayerConfig>;
  /** Only in a {@link Config}. */
  provider?: never;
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

[game.rules]
max_illegal_move_attempts_per_turn = 3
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
export async function loadConfig(path?: string): Promise<Config | undefined>;
export async function loadConfig(
  path: string,
  sides: Sides,
): Promise<Config | MatchConfig | undefined>;
export async function loadConfig(
  path = defaultConfigPath(),
  sides?: Sides,
): Promise<Config | MatchConfig | undefined> {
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
export function parseConfig(text: string): Config;
export function parseConfig(text: string, sides: Sides | undefined): Config | MatchConfig;
export function parseConfig(text: string, sides: Sides = {}): Config | MatchConfig {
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
    root["game"] === undefined ? {} : table(root["game"], "[game]", ["rules", "feedback"]);
  const rules =
    game["rules"] === undefined
      ? {}
      : table(game["rules"], "[game.rules]", ["max_illegal_move_attempts_per_turn", "max_moves"]);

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
  };

  const player = (key: string): PlayerConfig => {
    const section = `[players.${key}]`;
    if (!Object.hasOwn(named, key)) {
      const known = Object.keys(named).join(", ") || "none";
      throw new ConfigError(`No player is called "${key}". Players: ${known}`);
    }
    const entry = table(named[key], section, [
      "provider",
      "model",
      "reasoning_effort",
      "preserve_reasoning",
      "legal_moves_on_rejection",
      "goal",
      "custom_goal",
    ]);
    const connection = withRetention(
      entry,
      section,
      readProvider(providers(), requiredString(entry, "provider", section)),
    );
    const effort = readEffort(entry, section, connection);
    const goal = readGoal(entry, section);
    return {
      name: key,
      provider: connection,
      model: requiredString(entry, "model", section),
      legalMovesOnRejection: readFlag(entry, section, "legal_moves_on_rejection") ?? listMoves,
      ...(effort !== undefined && { reasoningEffort: effort }),
      ...goal,
    };
  };

  const asked = (color: Color) => (sides[color] === HUMAN_PLAYER ? undefined : sides[color]);
  const white = asked("white");
  const black = asked("black");
  if (white !== undefined && black !== undefined) {
    return { ...shared, match: { white: player(white), black: player(black) } };
  }
  // Naming yourself on a side gives the other one to the model.
  const userColor =
    white !== undefined || sides.black === HUMAN_PLAYER ? ({ userColor: "black" } as const) : {};
  const opponent = white ?? black;
  if (opponent !== undefined) return { ...shared, ...player(opponent), ...userColor };

  if (root["defaults"] === undefined) {
    throw new ConfigError(
      "Missing table [defaults], the model you play against when no player is named",
    );
  }
  const defaults = table(root["defaults"], "[defaults]", [
    "provider",
    "model",
    "reasoning_effort",
    "preserve_reasoning",
    "legal_moves_on_rejection",
    "goal",
    "custom_goal",
  ]);
  const provider = withRetention(
    defaults,
    "[defaults]",
    readProvider(providers(), requiredString(defaults, "provider", "[defaults]")),
  );
  const reasoningEffort = readEffort(defaults, "[defaults]", provider);
  const goal = readGoal(defaults, "[defaults]");
  return {
    ...shared,
    ...userColor,
    provider,
    model: requiredString(defaults, "model", "[defaults]"),
    legalMovesOnRejection:
      readFlag(defaults, "[defaults]", "legal_moves_on_rejection") ?? listMoves,
    ...(reasoningEffort !== undefined && { reasoningEffort }),
    ...goal,
  };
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
 * Reads the API key from the environment.
 *
 * @returns `undefined` when the provider needs none.
 * @throws {@link ConfigError} When the named variable is not set.
 */
export function readApiKey(
  config: Pick<Config, "provider">,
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

/** Reads a `true` or `false` of a section. */
function readFlag(from: Table, section: string, key: string): boolean | undefined {
  const value = from[key];
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") {
    throw new ConfigError(`${section} "${key}" must be true or false`);
  }
  return value;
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
