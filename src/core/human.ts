import type { Player, Turn } from "./player.ts";
import type { MoveResult } from "./types.ts";

/** A player driven by an interface. */
export interface HumanPlayer extends Player {
  /** Plays a move typed by the user. Returns `undefined` when it is not the user's turn. */
  submit(move: string): MoveResult | undefined;
}

/** A player whose turn lasts until the interface submits an accepted move. */
export function createHumanPlayer(): HumanPlayer {
  let pending: { turn: Turn; finish: () => void } | undefined;

  return {
    immediate: true,

    takeTurn(turn, signal) {
      return new Promise((resolve, reject) => {
        const abort = () => {
          pending = undefined;
          reject(new Error("Turn cancelled"));
        };
        if (signal.aborted) return abort();
        signal.addEventListener("abort", abort, { once: true });
        pending = {
          turn,
          finish: () => {
            signal.removeEventListener("abort", abort);
            resolve();
          },
        };
      });
    },

    submit(move) {
      const current = pending;
      if (!current) return undefined;
      const result = current.turn.play(move);
      if (current.turn.moved || current.turn.over) {
        if (pending === current) pending = undefined;
        current.finish();
      }
      return result;
    },
  };
}
