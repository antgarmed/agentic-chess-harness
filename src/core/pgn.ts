import { Chess } from "chess.js";
import type { Color, GameSnapshot, Outcome } from "./types.ts";

/** Who played a side, as written in a PGN. */
export interface PgnPlayer {
  /** What the player is called. */
  name: string;
  /** Model that played. Absent for a person. */
  model?: string;
  /** How much the model was asked to reason, if it was. */
  reasoningEffort?: string;
}

/** What a PGN says about a game besides its moves. */
export interface PgnDetails {
  white: PgnPlayer;
  black: PgnPlayer;
  /** When the game started. Written as a date of the local time zone. */
  startedAt: Date;
}

/**
 * Writes a game in Portable Game Notation, finished or not. A game without a winner or a draw has
 * the result `*`, and its `Termination` tag tells a game still on from one cut off.
 *
 * The moves are replayed from the standard starting position.
 *
 * @throws {@link Error} If the game started from another position.
 */
export function toPgn(game: GameSnapshot, { white, black, startedAt }: PgnDetails): string {
  const chess = new Chess();
  const { outcome } = game;
  const two = (value: number) => String(value).padStart(2, "0");
  const tags: [string, string | number | undefined][] = [
    ["Event", "Agentic Chess Harness game"],
    ["Site", "?"],
    [
      "Date",
      `${startedAt.getFullYear()}.${two(startedAt.getMonth() + 1)}.${two(startedAt.getDate())}`,
    ],
    ["Round", "-"],
    ["White", white.name],
    ["Black", black.name],
    ["Result", result(outcome)],
    ...playerTags("White", white),
    ...playerTags("Black", black),
    ["PlyCount", game.history.length],
    ["Termination", termination(outcome)],
  ];
  for (const [name, value] of tags) {
    // chess.js writes values as they are and cannot read an escaped quote back.
    if (value !== undefined) chess.setHeader(name, String(value).replace(/["\\]/g, "'"));
  }
  for (const { san } of game.history) chess.move(san);
  const ending = outcome && comment(outcome);
  if (ending) chess.setComment(ending);
  // One line per tag and a last one with all the moves. chess.js can wrap that one itself, but it
  // then glues a move number to the move before it when a final comment does not fit.
  const lines = chess.pgn().trim().split("\n");
  const movetext = lines.pop()!;
  return `${lines.filter(Boolean).join("\n")}\n\n${wrap(movetext, 80)}\n`;
}

/** Breaks movetext into lines of at most `width`, never between a move number and its move. */
function wrap(movetext: string, width: number): string {
  const lines: string[] = [];
  let line = "";
  for (const token of movetext.match(/(?:\d+\. )?\S+/g) ?? []) {
    if (line && line.length + 1 + token.length > width) {
      lines.push(line);
      line = token;
    } else {
      line = line ? `${line} ${token}` : token;
    }
  }
  return [...lines, line].join("\n");
}

function playerTags(side: "White" | "Black", player: PgnPlayer): [string, string | undefined][] {
  return [
    [`${side}Type`, player.model === undefined ? "human" : "program"],
    [`${side}Model`, player.model],
    [`${side}ReasoningEffort`, player.reasoningEffort],
  ];
}

function result(outcome: Outcome | undefined): string {
  if (!outcome || outcome.kind === "move_limit") return "*";
  if (outcome.kind === "draw") return "1/2-1/2";
  return outcome.winner === "white" ? "1-0" : "0-1";
}

/** One of the values the PGN standard defines for the tag. */
function termination(outcome: Outcome | undefined): string {
  if (!outcome) return "unterminated";
  if (outcome.kind === "illegal_attempts") return "rules infraction";
  return outcome.kind === "move_limit" ? "adjudication" : "normal";
}

/** What the result and the board alone do not say. */
function comment(outcome: Outcome): string | undefined {
  const loser = (winner: Color) => (winner === "white" ? "Black" : "White");
  switch (outcome.kind) {
    case "checkmate":
      return undefined;
    case "draw":
      return `Draw by ${outcome.reason.replaceAll("_", " ")}`;
    case "resignation":
      return `${loser(outcome.winner)} resigns`;
    case "illegal_attempts":
      return `${loser(outcome.winner)} forfeits by illegal move attempts`;
    case "move_limit":
      return "Stopped at the move limit";
  }
}
