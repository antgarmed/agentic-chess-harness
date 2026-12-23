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

export interface GameOptions {
  /** Starting position. Defaults to the standard one. */
  fen?: string;
  /** Rejected attempts in one turn that forfeit the game. A side without a value has no limit. */
  maxIllegalAttempts?: Partial<Record<Color, number>>;
}

/** The referee: it owns the real state and applies only legal moves. */
export interface Game {
  /** Accepts SAN or UCI. */
  submitMove(move: string): MoveResult;
  /** Records a reply without a move, which counts as a rejected attempt. */
  miss(): Rejected;
  resign(color: Color): void;
  snapshot(): GameSnapshot;
}

export function createGame(options: GameOptions = {}): Game {
  const chess = new Chess(options.fen);
  const limits = { ...options.maxIllegalAttempts };
  for (const limit of Object.values(limits)) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new RangeError("maxIllegalAttempts must be a positive integer");
    }
  }

  const history: PlayedMove[] = [];
  let illegalAttempts = 0;
  let outcome: Outcome | undefined = boardOutcome(chess);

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
      outcome = boardOutcome(chess);
      return { status: "accepted", ...played };
    },

    miss: () => reject("no_move"),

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
 * Matches the input against the legal moves only. The permissive parser of chess.js is avoided on
 * purpose: it finds moves inside free text and promotes to a knight when no piece is named.
 */
function findMove(legal: Move[], input: string): Move | "illegal_move" | "promotion_required" {
  const text = input.trim();

  const uci = /^([a-h][1-8][a-h][1-8])([qrbnQRBN])?$/.exec(text);
  if (uci) {
    const [, squares = "", promotion = ""] = uci;
    const lan = squares + promotion.toLowerCase();
    const move = legal.find((candidate) => candidate.lan === lan);
    if (move) return move;
    if (legal.some((candidate) => candidate.lan.slice(0, 4) === lan)) return "promotion_required";
    // Not UCI after all if nothing matched: fall through, as no SAN move has this shape.
  }

  const san = normalizeSan(text);
  const move = legal.find((candidate) => normalizeSan(candidate.san) === san);
  if (move) return move;
  const needsPiece = legal.some(
    (candidate) => candidate.promotion && normalizeSan(candidate.san).slice(0, -1) === san,
  );
  return needsPiece ? "promotion_required" : "illegal_move";
}

/** Drops check, mate and annotation marks and the optional `=`, and accepts zeros for castling. */
function normalizeSan(san: string): string {
  return san
    .replace(/[+#]?[!?]*$/, "")
    .replace("=", "")
    .replace(/^0-0(-0)?$/, (castle) => castle.replaceAll("0", "O"));
}

function boardOutcome(chess: Chess): Outcome | undefined {
  // Checkmate goes first: it wins even on the move that would also complete a draw rule.
  if (chess.isCheckmate()) {
    return { kind: "checkmate", winner: chess.turn() === "w" ? "black" : "white" };
  }
  if (chess.isStalemate()) return { kind: "draw", reason: "stalemate" };
  if (chess.isInsufficientMaterial()) return { kind: "draw", reason: "insufficient_material" };
  if (chess.isThreefoldRepetition()) return { kind: "draw", reason: "threefold_repetition" };
  if (chess.isDrawByFiftyMoves()) return { kind: "draw", reason: "fifty_moves" };
  return undefined;
}
