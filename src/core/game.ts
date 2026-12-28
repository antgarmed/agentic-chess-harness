import { Chess, type Move } from "chess.js";
import {
  opponentOf,
  type Color,
  type GameSnapshot,
  type MoveResult,
  type Outcome,
  type PlayedMove,
  type Rejected,
  type RejectionReason,
} from "./types.ts";

/** Settings of a new game. */
export interface GameOptions {
  /** Starting position. Defaults to the standard one. */
  fen?: string;
  /** Rejected attempts in one turn that forfeit the game. A side without a value has no limit. */
  maxIllegalAttempts?: Partial<Record<Color, number>>;
  /** Accepted moves of each side after which the game stops without a result. No limit if absent. */
  maxMoves?: number;
}

/** The referee: it owns the real state and applies only legal moves. */
export interface Game {
  /**
   * Applies a move if its intent is unequivocal: SAN, UCI and common variants of both.
   * An illegal move counts against the limit of the side to move and can forfeit the game.
   * On a finished game it returns `turn_over` and counts nothing.
   */
  submitMove(move: string): MoveResult;
  /**
   * Records a reply without a move, or a query over the limit of a turn, as a rejected attempt.
   */
  miss(reason?: "no_move" | "query_limit"): Rejected;
  /** Ends the game in favor of the opponent. Ignored if the game is already finished. */
  resign(color: Color): void;
  /** The current state, detached from the game. */
  snapshot(): GameSnapshot;
}

/**
 * Creates a referee for one game.
 *
 * @throws {@link RangeError} If a limit is not a positive integer.
 * @throws {@link Error} If `fen` is not a valid position.
 */
export function createGame(options: GameOptions = {}): Game {
  const chess = new Chess(options.fen);
  const limits = { ...options.maxIllegalAttempts };
  for (const limit of Object.values(limits)) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new RangeError("maxIllegalAttempts must be a positive integer");
    }
  }

  const { maxMoves } = options;
  if (maxMoves !== undefined && (!Number.isInteger(maxMoves) || maxMoves < 1)) {
    throw new RangeError("maxMoves must be a positive integer");
  }

  const history: PlayedMove[] = [];
  let illegalAttempts = 0;
  // Repetitions are counted here: chess.js tells apart positions that differ only in an en passant
  // capture that is not legal, which FIDE counts as the same position.
  const seen = new Map<string, number>();
  function recordPosition(): number {
    const position = chess.fen().split(" ").slice(0, 4).join(" ");
    const times = (seen.get(position) ?? 0) + 1;
    seen.set(position, times);
    return times;
  }
  recordPosition();
  let outcome: Outcome | undefined = boardOutcome(chess, 1);

  const sideToMove = (): Color => (chess.turn() === "w" ? "white" : "black");

  function reject(reason: RejectionReason): Rejected {
    if (outcome) return { status: "rejected", reason: "turn_over" };
    illegalAttempts += 1;
    const limit = limits[sideToMove()];
    if (limit === undefined) return { status: "rejected", reason };
    if (illegalAttempts >= limit) {
      outcome = { kind: "illegal_attempts", winner: opponentOf(sideToMove()) };
    }
    return { status: "rejected", reason, attemptsLeft: limit - illegalAttempts };
  }

  return {
    submitMove(input) {
      if (outcome) return { status: "rejected", reason: "turn_over" };
      const found = findMove(chess.moves({ verbose: true }), input);
      if (typeof found === "string") return reject(found);

      chess.move(found.san);
      const played = { san: found.san, uci: found.lan };
      history.push(played);
      illegalAttempts = 0;
      outcome = boardOutcome(chess, recordPosition());
      // A result on the board comes first.
      if (maxMoves !== undefined && history.length >= 2 * maxMoves) {
        outcome ??= { kind: "move_limit" };
      }
      return { status: "accepted", ...played };
    },

    miss: (reason = "no_move") => reject(reason),

    resign(color) {
      outcome ??= { kind: "resignation", winner: opponentOf(color) };
    },

    snapshot() {
      return {
        status: outcome ? "finished" : history.length > 0 ? "active" : "ready",
        turn: sideToMove(),
        fen: chess.fen(),
        history: [...history],
        illegalAttempts,
        ...(outcome && { outcome: { ...outcome } }),
      };
    },
  };
}

/**
 * Every legal move of a position in SAN, in alphabetical order and without the check and mate marks,
 * so that neither the order nor the spelling says which is better. With `from`, only those of the
 * piece on that square.
 *
 * @throws {@link Error} If `fen` is not a valid position.
 */
export function legalMoves(fen: string, from?: string): string[] {
  return new Chess(fen)
    .moves({ verbose: true })
    .filter((move) => from === undefined || move.from === from)
    .map(({ san }) => san.replace(/[+#]$/, ""))
    .sort();
}

/**
 * Every legal move of a position in UCI notation, in alphabetical order, for an interface to tell
 * which squares a piece can reach.
 *
 * @throws {@link Error} If `fen` is not a valid position.
 */
export function legalUciMoves(fen: string): string[] {
  return new Chess(fen)
    .moves({ verbose: true })
    .map(({ lan }) => lan)
    .sort();
}

const CASTLE = /^[O0o]-?[O0o](-?[O0o])?$/;

/** A move as typed, without what says nothing about which one is meant. */
function plainMove(input: string): string {
  // Check, mate, annotation and en passant marks add nothing, so they may be wrong or missing.
  return (
    input
      .trim()
      // A move number, as in `6...Nf6` or `6. Nf6`. It says nothing about which move is meant.
      .replace(/^(?:\d+\s*(?:\.(?:\s*(?:\.\.\.?|…))?|…(?:\s*\.\.\.)?)|\.\.\.|…)\s*/, "")
      // Figurines of either color stand for their letter.
      .replace(/[♔-♟]/g, (figurine) => "KQRBNPKQRBNP"[figurine.charCodeAt(0) - 0x2654] ?? figurine)
      .replace(/(\s*e\.p\.)?[+#!?.]*$/, "")
      // A space may separate two full squares, as in `Ng8 f6`.
      .replace(/^([KQRBNPkqrnp]?[a-h][1-8]) +(?=[a-h][1-8])/, "$1")
  );
}

/**
 * Piece, origin file and rank, capture or dash, target and promotion. A lowercase `b` is always the
 * pawn file, never a bishop.
 */
function parseMove(text: string): RegExpExecArray | null {
  return /^([KQRBNPkqrnp])?([a-h])?([1-8])?([x-])?([a-h][1-8])(?:=?([QRBNqrbn]))?$/.exec(
    // All capitals can only be coordinates, as in `E2E4`.
    /^([A-H][1-8]){2}[QRBN]?$/.test(text) ? text.toLowerCase() : text,
  );
}

/**
 * Whether `input` is written as a move, legal or not, in any of the spellings the referee reads. It
 * lets an interface tell a move from other text.
 */
export function isMoveNotation(input: string): boolean {
  const text = plainMove(input);
  return CASTLE.test(text) || parseMove(text) !== null;
}

/**
 * Accepts any spelling of a legal move whose intent is unequivocal, and nothing else: a hint that is
 * wrong, two possible moves or surrounding text are rejected. Only the legal moves are considered.
 * The permissive parser of chess.js is avoided on purpose: it finds moves inside free text and
 * promotes to a knight when no piece is named.
 */
function findMove(legal: Move[], input: string): Move | "illegal_move" | "promotion_required" {
  const text = plainMove(input);

  const castle = CASTLE.exec(text);
  if (castle) {
    const san = castle[1] ? "O-O-O" : "O-O";
    return legal.find((move) => move.san.replace(/[+#]$/, "") === san) ?? "illegal_move";
  }

  const parts = parseMove(text);
  if (!parts) return "illegal_move";
  const [, letter, file, rank, mark, to = "", promotion] = parts;
  const piece = letter?.toLowerCase();
  // Without a piece letter, two full squares name any piece, as in UCI.
  const fullOrigin = file !== undefined && rank !== undefined;

  const candidates = legal.filter(
    (move) =>
      move.to === to &&
      (piece ? move.piece === piece : fullOrigin || move.piece === "p") &&
      (!file || move.from[0] === file) &&
      (!rank || move.from[1] === rank) &&
      // `d5` alone is a push, so a pawn capture has to say where it comes from.
      (piece !== undefined || file !== undefined || move.from[0] === to[0]) &&
      (mark !== "x" || move.captured !== undefined),
  );
  const matches = candidates.filter((move) => move.promotion === promotion?.toLowerCase());
  const [match] = matches;
  if (match && matches.length === 1) return match;
  return !promotion && candidates.some((move) => move.promotion)
    ? "promotion_required"
    : "illegal_move";
}

function boardOutcome(chess: Chess, repetitions: number): Outcome | undefined {
  // Checkmate goes first: it wins even on the move that would also complete a draw rule.
  if (chess.isCheckmate()) {
    return { kind: "checkmate", winner: chess.turn() === "w" ? "black" : "white" };
  }
  if (chess.isStalemate()) return { kind: "draw", reason: "stalemate" };
  if (chess.isInsufficientMaterial()) return { kind: "draw", reason: "insufficient_material" };
  if (repetitions >= 3) return { kind: "draw", reason: "threefold_repetition" };
  if (chess.isDrawByFiftyMoves()) return { kind: "draw", reason: "fifty_moves" };
  return undefined;
}
