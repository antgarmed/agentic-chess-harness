/** Reads a game file back into what is needed to go on with it. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type Color,
  createGame,
  type Game,
  type MatchEvent,
  type MoveResult,
} from "../core/index.ts";
import {
  chatToolResult,
  type Message,
  type TokenUsage,
  type ToolCall,
  toolResult,
} from "../llm/index.ts";
import { ResumeError } from "./error.ts";
import { type GameHeader, type GameLine, LOG_VERSION, type PlayerEntry } from "./format.ts";
import { lockGame } from "./lock.ts";

/** The conversation of one model, as its player left it. */
export interface SavedConversation {
  /** Every message, with a result for each tool call. */
  messages: readonly Message[];
  /** How many of them are in the file. The rest were never sent, and are written with the next. */
  recorded: number;
  /** Moves that had been played when the model was last told of a turn. */
  announced?: number;
}

/** An unfinished game read from its file, which stays claimed for this process. */
export interface SavedGame {
  /** The file. */
  path: string;
  /** Bytes of the file up to its last whole line. What follows was cut off while being written. */
  size: number;
  /** What identifies the game, as it was saved. */
  header: GameHeader;
  /** When the game started. */
  startedAt: Date;
  /** The referee, with every move and refused attempt applied. */
  game: Game;
  /** The conversation of each side that had asked its model something. */
  conversations: Partial<Record<Color, SavedConversation>>;
  /** Tokens spent by each side, as far as they were reported. */
  usage: Partial<Record<Color, TokenUsage>>;
  /** What happened, oldest first, as the match told it. */
  events: readonly MatchEvent[];
  /** Gives the file up. */
  release: () => void;
}

/** A line as it is in the file. */
type Line = GameLine & { time: string };

/** The tool calls of the last answer of a model, until a request shows what they were told. */
interface Pending {
  calls: readonly ToolCall[];
  results: string[];
}

function parseLines(text: string, path: string): Line[] {
  return text
    .split("\n")
    .filter((line) => line !== "")
    .map((line, index) => {
      try {
        return JSON.parse(line) as Line;
      } catch {
        throw new ResumeError(`${path}: line ${index + 1} is not valid JSON`);
      }
    });
}

/** The `type` of a message of the harness, such as `turn` or `chat`. */
function kindOf(message: Message): unknown {
  if (message.role !== "user") return undefined;
  return (JSON.parse(message.content) as { type?: unknown }).type;
}

function readMove({ arguments: args }: ToolCall): string | undefined {
  try {
    const { move } = JSON.parse(args) as { move?: unknown };
    return typeof move === "string" ? move : undefined;
  } catch {
    return undefined;
  }
}

function replay(lines: Line[]): Omit<SavedGame, "path" | "size" | "release"> {
  const [first, ...rest] = lines;
  if (first?.type !== "game_started") throw new ResumeError("It does not start with a game");
  if (first.v !== LOG_VERSION) {
    throw new ResumeError(
      `It was saved in format ${String(first.v)}, which this version cannot read`,
    );
  }
  const { type: _, v: __, time, ...header } = first;
  const { white, black, fen, maxMoves } = header;
  const limit = (player: PlayerEntry) =>
    player.type === "llm" ? player.maxIllegalAttempts : undefined;
  const limits = { white: limit(white), black: limit(black) };
  const game = createGame({
    fen,
    maxIllegalAttempts: {
      ...(limits.white !== undefined && { white: limits.white }),
      ...(limits.black !== undefined && { black: limits.black }),
    },
    ...(white.type !== "human" && black.type !== "human" && maxMoves !== undefined && { maxMoves }),
  });

  const messages: Record<Color, Message[]> = { white: [], black: [] };
  const announced: Partial<Record<Color, number>> = {};
  /** Whether the last thing each model was told of is a message of the user. */
  const chatting: Record<Color, boolean> = { white: false, black: false };
  const pending: Partial<Record<Color, Pending>> = {};
  const usage: Partial<Record<Color, TokenUsage>> = {};
  const events: MatchEvent[] = [];
  /** Whether each side has moved and not been told of another turn since. */
  const closing: Record<Color, boolean> = { white: false, black: false };

  /** Notes what the next call of the last answer of `color` was told. */
  function told(color: Color, result: MoveResult): void {
    const open = pending[color];
    const call = open?.calls[open.results.length];
    const player = color === "white" ? white : black;
    if (!open || !call || chatting[color] || player.type !== "llm") return;
    const move = readMove(call);
    const detail = player.detailedRejections ? { ...(move !== undefined && { move }) } : undefined;
    open.results.push(
      toolResult(result, game.snapshot(), detail, player.legalMovesOnRejection ?? false),
    );
  }

  for (const line of rest) {
    if (line.type === "model_request") {
      const { color } = line;
      delete pending[color];
      for (const message of line.messages) {
        messages[color].push(message);
        const kind = kindOf(message);
        if (message.role === "user") chatting[color] = kind === "chat";
        if (kind === "turn") {
          announced[color] = game.snapshot().history.length;
          closing[color] = false;
        }
      }
    } else if (line.type === "model_response") {
      const { color, text, toolCalls, providerData } = line;
      messages[color].push({
        role: "assistant",
        ...(text !== undefined && { content: text }),
        toolCalls,
        ...(providerData !== undefined && { providerData }),
      });
      if (toolCalls.length > 0) pending[color] = { calls: toolCalls, results: [] };
      if (line.usage) {
        const { inputTokens, outputTokens, reasoningTokens } = line.usage;
        const spent = usage[color];
        const reasoning = spent?.reasoningTokens;
        usage[color] = {
          inputTokens: (spent?.inputTokens ?? 0) + inputTokens,
          outputTokens: (spent?.outputTokens ?? 0) + outputTokens,
          ...((reasoning ?? reasoningTokens) !== undefined && {
            reasoningTokens: (reasoning ?? 0) + (reasoningTokens ?? 0),
          }),
        };
      }
    } else if (line.type === "move_played") {
      const { color, san, uci } = line;
      if (game.submitMove(uci).status !== "accepted") {
        throw new ResumeError(`The move ${san} cannot be played where it is`);
      }
      events.push({ type: "move", color, move: { san, uci } });
      closing[color] = true;
      told(color, { status: "accepted", san, uci });
    } else if (line.type === "move_rejected") {
      const { color, input, reason, attemptsLeft } = line;
      game.miss(reason === "query_limit" ? reason : "no_move");
      const rejection = {
        status: "rejected" as const,
        reason,
        ...(attemptsLeft !== undefined && { attemptsLeft }),
      };
      events.push({ type: "rejected", color, rejection, ...(input !== undefined && { input }) });
      told(color, rejection);
    } else if (line.type === "tool_call") {
      const { color, name, arguments: args, result } = line;
      events.push({ type: "query", color, name, arguments: args, result });
      pending[color]?.results.push(result);
    } else if (line.type === "chat") {
      events.push({ type: "message", color: line.color, text: line.text });
    } else if (line.type === "comment") {
      const { color, text } = line;
      // The file does not say what it answers; that it answers is what sets it apart.
      events.push({
        type: "comment",
        color,
        text,
        ...(chatting[color] ? { replyTo: "" } : closing[color] && { closing: true }),
      });
    } else if (line.type === "game_finished") {
      throw new ResumeError("The game is over");
    }
  }
  // Also when the program was stopped before it could write the result.
  if (game.snapshot().status === "finished") throw new ResumeError("The game is over");

  const conversations: SavedGame["conversations"] = {};
  for (const color of ["white", "black"] as const) {
    const recorded = messages[color].length;
    if (recorded === 0) continue;
    // A call without a result would make the next request invalid.
    const open = pending[color];
    for (const [index, call] of (open?.calls ?? []).entries()) {
      const content = chatting[color]
        ? chatToolResult()
        : (open?.results[index] ??
          toolResult({ status: "rejected", reason: "turn_over" }, game.snapshot()));
      messages[color].push({ role: "tool", toolCallId: call.id, content });
    }
    const at = announced[color];
    conversations[color] = {
      messages: messages[color],
      recorded,
      ...(at !== undefined && { announced: at }),
    };
  }
  return { header, startedAt: new Date(time), game, conversations, usage, events };
}

/**
 * Reads the unfinished game called `id` in `directory` and claims its file.
 *
 * @param id - The name of the file, with or without `.jsonl`.
 * @throws {@link ResumeError} When there is no such game, another process has it, it is over or its
 *   file cannot be read.
 */
export function openSavedGame(directory: string, id: string): SavedGame {
  const name = id.replace(/\.jsonl$/, "");
  // A name, never a path.
  if (!/^[\w-]+$/.test(name)) throw new ResumeError(`"${id}" is not the id of a game`);
  const path = join(directory, `${name}.jsonl`);
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch {
    throw new ResumeError(`There is no saved game ${name} in ${directory}`);
  }
  const release = lockGame(path);
  try {
    // Read again, now that no one else can be writing.
    bytes = readFileSync(path);
    const size = bytes.lastIndexOf("\n") + 1;
    const lines = parseLines(bytes.subarray(0, size).toString("utf8"), path);
    try {
      return { path, size, release, ...replay(lines) };
    } catch (error) {
      if (error instanceof ResumeError) throw new ResumeError(`${path}: ${error.message}`);
      throw new ResumeError(`${path}: it cannot be read`, { cause: error });
    }
  } catch (error) {
    release();
    throw error;
  }
}
