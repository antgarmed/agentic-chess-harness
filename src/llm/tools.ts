/**
 * The query tools: what a model may ask about the position before it moves. They give facts of the
 * rules only, never an evaluation or a ranking of moves.
 */
import { attackers, isSquare, legalMoves, simulate } from "../core/index.ts";
import { asRecord } from "./json.ts";
import { asciiBoard } from "./prompt.ts";
import type { ToolDefinition } from "./provider.ts";

/** Every query tool, in the order a model is given them. */
export const QUERY_TOOLS = ["get_legal_moves", "get_attackers", "simulate_moves"] as const;

/** The name of a query tool. */
export type QueryTool = (typeof QUERY_TOOLS)[number];

/** Longest line that can be simulated. */
const MAX_LINE = 10;

/** Whether `name` is a query tool. */
export function isQueryTool(name: string): name is QueryTool {
  return (QUERY_TOOLS as readonly string[]).includes(name);
}

/** How each tool is described to a model. */
export const QUERY_DEFINITIONS: Readonly<Record<QueryTool, ToolDefinition>> = {
  get_legal_moves: {
    name: "get_legal_moves",
    description:
      "The legal moves of the current position, in alphabetical order. With a square, only those " +
      "of the piece on it.",
    parameters: { type: "object", properties: { square: { type: "string" } } },
  },
  get_attackers: {
    name: "get_attackers",
    description:
      "The pieces of both colors that attack a square of the current position; those of the color " +
      "of its piece defend it. A pinned piece is listed though it may not be able to capture.",
    parameters: {
      type: "object",
      required: ["square"],
      properties: { square: { type: "string" } },
    },
  },
  simulate_moves: {
    name: "simulate_moves",
    description:
      `The position after up to ${MAX_LINE} moves, alternating colors, starting with the side ` +
      "to move. Nothing is played.",
    parameters: {
      type: "object",
      required: ["moves"],
      properties: { moves: { type: "array", items: { type: "string" }, maxItems: MAX_LINE } },
    },
  },
};

const failed = (error: string) => JSON.stringify({ status: "error", error });

/**
 * Answers one query about `fen`, as the text the model gets. Arguments that cannot be used give an
 * answer that says why.
 *
 * @param args - As the model wrote them.
 */
export function runQuery(tool: QueryTool, args: string, fen: string): string {
  let parsed: Record<string, unknown> | undefined;
  try {
    // Some models send nothing at all when every argument is optional.
    parsed = asRecord(JSON.parse(args.trim() || "{}"));
  } catch {
    parsed = undefined;
  }
  if (!parsed) return failed("The arguments must be a JSON object.");

  if (tool === "simulate_moves") {
    const { moves } = parsed;
    if (!Array.isArray(moves) || moves.length === 0 || moves.length > MAX_LINE) {
      return failed(`"moves" must be a list of 1 to ${MAX_LINE} moves.`);
    }
    if (!moves.every((move): move is string => typeof move === "string")) {
      return failed('Every item of "moves" must be a string.');
    }
    const { stopped, outcome, check, fen: reached } = simulate(fen, moves);
    return JSON.stringify({
      status: "ok",
      // Capped: it is sent again on every later request.
      ...(stopped && { illegal_move: stopped.move.slice(0, 40), moves_played: stopped.index }),
      fen: reached,
      board: asciiBoard(reached),
      check,
      ...(outcome && { result: outcome }),
    });
  }

  const square = typeof parsed["square"] === "string" ? parsed["square"].toLowerCase() : "";
  // Models fill optional arguments with an empty string or null.
  const absent = parsed["square"] === undefined || parsed["square"] === null || square === "";
  if (tool === "get_legal_moves" && absent) {
    return JSON.stringify({ status: "ok", legal_moves: legalMoves(fen) });
  }
  if (!isSquare(square)) return failed('"square" must be a square, such as "e4".');
  if (tool === "get_legal_moves") {
    return JSON.stringify({ status: "ok", square, legal_moves: legalMoves(fen, square) });
  }

  const { occupant, attackedBy } = attackers(fen, square);
  const listed = (color: "white" | "black") => attackedBy[color].map(({ piece }) => piece);
  const pinned = [...attackedBy.white, ...attackedBy.black]
    .filter((attacker) => attacker.pinned)
    .map(({ piece }) => piece);
  return JSON.stringify({
    status: "ok",
    square,
    ...(occupant && { piece: `${occupant.color} ${occupant.piece}` }),
    attacked_by: { white: listed("white"), black: listed("black") },
    ...(pinned.length > 0 && { pinned }),
  });
}
