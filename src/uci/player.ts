import { legalUciMoves, type Player } from "../core/index.ts";
import { type UciEngine, UciError } from "./engine.ts";

/**
 * A side played by an engine. It only gets the moves of the game, and only its move comes back:
 * nothing else it says, such as its evaluation, goes anywhere.
 *
 * An answer that is not a legal move is a fault of the engine: it rejects the turn, which pauses the
 * match, and never counts as an illegal attempt.
 *
 * @param fen - The position the game started from.
 */
export function createUciPlayer(engine: UciEngine, fen: string): Player {
  let newGame = true;
  return {
    immediate: true,
    async takeTurn(turn, signal) {
      const { fen: current, history } = turn.snapshot;
      const moves = history.map(({ uci }) => uci);
      const move = await engine.bestMove({ fen, moves, newGame }, signal);
      newGame = false;
      if (!legalUciMoves(current).includes(move)) {
        const shown = move.replace(/[^\w()-]/g, "").slice(0, 10);
        throw new UciError(`The engine answered "${shown}", which is not a legal move`);
      }
      turn.play(move);
    },
  };
}
