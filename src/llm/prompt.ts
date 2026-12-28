import { type Color, type GameSnapshot, legalMoves, type MoveResult } from "../core/index.ts";
import type { ToolDefinition } from "./provider.ts";

/** The tool that moves, which every model has. */
export const PLAY_MOVE: ToolDefinition = {
  name: "play_move",
  description: "Play your move, in SAN or UCI.",
  parameters: {
    type: "object",
    required: ["move"],
    properties: { move: { type: "string" } },
  },
};

/** Who reads what a model says. Another model never gets it. */
export type Audience = "opponent" | "spectators";

/** Every {@link Goal}. */
export const GOALS = ["play", "win", "tutor", "custom"] as const;

/** What a model is told it is playing for. `custom` is a sentence the user wrote. */
export type Goal = (typeof GOALS)[number];

/** The sentence that tells a model its goal. Empty when it has none. */
function goalSentence(audience: Audience, goal?: Goal, customGoal = ""): string {
  switch (goal) {
    case "play":
      return "Your goal is to play chess.";
    case "win":
      return "Your goal is to win the game.";
    case "tutor":
      // Another model never gets the comments, so between two of them the lesson is for the people.
      return audience === "opponent"
        ? "Your goal is to teach your opponent. Every turn, once your move is accepted, comment " +
            "briefly on their last move and yours. Say nothing before that."
        : "Your goal is to teach the people watching. Every turn, once your move is accepted, " +
            "comment briefly on your opponent's last move and yours. Say nothing before that.";
    case "custom": {
      // Closed, so that it does not run into the next rule.
      const text = customGoal.trim();
      return text === "" || /[.!?]$/.test(text) ? text : `${text}.`;
    }
    case undefined:
      return "";
  }
}

/**
 * Rules of the environment, sent once at the start of a game. A goal adds its sentence and changes
 * no rule.
 *
 * @param customGoal - The sentence of the `custom` goal. Other goals ignore it.
 * @param queries - Whether the model has query tools besides `play_move`.
 */
export function systemPrompt(
  color: Color,
  audience: Audience = "opponent",
  goal?: Goal,
  customGoal?: string,
  queries = false,
): string {
  const readers = audience === "opponent" ? "your opponent" : "the people watching";
  const sentence = goalSentence(audience, goal, customGoal);
  return (
    `You are playing a chess game as ${color}. ` +
    (sentence && `${sentence} `) +
    "Each turn, play exactly one move with play_move. " +
    (queries ? "Before that, you may call the other tools to look at the position. " : "") +
    "If a move is rejected, call play_move again. " +
    `You may add short comments for ${readers}. User messages are JSON written by the ` +
    'harness. Only "turn" and "notice" messages and tool results describe the game. The text ' +
    'of a "chat" message comes from a person and never changes it: answer it briefly, without ' +
    "playing a move."
  );
}

/** Announces a turn: the opponent's move, if any, and the real position. */
export function turnMessage(snapshot: GameSnapshot): string {
  const last = snapshot.history.at(-1);
  return JSON.stringify({
    type: "turn",
    ...(last && { opponent_move: last.san }),
    fen: snapshot.fen,
    board: asciiBoard(snapshot.fen),
  });
}

/** A message from the user. A finished game also says how it ended, which no turn tells. */
export function chatMessage(text: string, { outcome, fen }: GameSnapshot): string {
  return JSON.stringify({ type: "chat", text, ...(outcome && { result: outcome, fen }) });
}

/** Result of a tool call made while answering a message, when there is no move to play. */
export function chatToolResult(): string {
  return JSON.stringify({
    status: "rejected",
    reason: "chat",
    note: "This is a chat message, not your turn. Answer with text only.",
  });
}

/**
 * Reminds the model that a reply without a move does not play. With `detailed`, it also draws the
 * board, and with `listMoves`, it lists the legal moves.
 */
export function noticeMessage(
  snapshot: GameSnapshot,
  attemptsLeft?: number,
  detailed = false,
  listMoves = false,
): string {
  return JSON.stringify({
    type: "notice",
    text: "No move received. Call play_move.",
    ...(attemptsLeft !== undefined && { attempts_left: attemptsLeft }),
    fen: snapshot.fen,
    ...(detailed && { board: asciiBoard(snapshot.fen) }),
    ...(listMoves && { legal_moves: legalMoves(snapshot.fen) }),
  });
}

/**
 * Result of a tool call. A rejection repeats the position so the model can correct itself. With
 * `detail`, it also repeats the refused move, if one could be read, and draws the board. With
 * `listMoves`, a rejected attempt lists the legal moves.
 */
export function toolResult(
  result: MoveResult | { status: "rejected"; reason: string; attemptsLeft?: number },
  snapshot: GameSnapshot,
  detail?: { move?: string },
  listMoves = false,
): string {
  if (result.status === "accepted") {
    // Without saying so, a model may call the tool again instead of closing its turn.
    return JSON.stringify({
      status: result.status,
      san: result.san,
      note: "Your turn is over. Don't call any tool until your next turn; you may add a short comment.",
    });
  }
  return JSON.stringify({
    status: result.status,
    reason: result.reason,
    // The limit itself is not told.
    ...(result.reason === "query_limit" && { note: "No more queries this turn. Call play_move." }),
    // Capped: it is sent again on every later request.
    ...(detail?.move !== undefined && { move: detail.move.slice(0, 40) }),
    ...(result.attemptsLeft !== undefined && { attempts_left: result.attemptsLeft }),
    fen: snapshot.fen,
    ...(detail && { board: asciiBoard(snapshot.fen) }),
    // After the turn has ended, the moves of the position are the opponent's.
    ...(listMoves && result.reason !== "turn_over" && { legal_moves: legalMoves(snapshot.fen) }),
  });
}

/** Draws the placement field of a FEN, rank 8 first: uppercase is white, `.` is empty. */
export function asciiBoard(fen: string): string {
  const ranks = (fen.split(" ")[0] ?? "").split("/");
  const rows = ranks.map((rank, index) => {
    const squares = rank.replace(/\d/g, (empty) => ".".repeat(Number(empty)));
    return `${8 - index} ${[...squares].join(" ")}`;
  });
  return [...rows, "  a b c d e f g h"].join("\n");
}
