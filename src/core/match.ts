import type { Game } from "./game.ts";
import type { Activity, Player, Query, Turn } from "./player.ts";
import type { Color, GameSnapshot, MoveResult, PlayedMove, Rejected } from "./types.ts";

/** The game plus what the match is doing. */
export interface MatchSnapshot {
  /** State of the referee. */
  readonly game: GameSnapshot;
  /**
   * The side whose player is still working. After a move it can differ from `game.turn`, also while
   * an immediate player already has its turn.
   */
  readonly thinking?: Color;
  /** The last thing that player reported in this turn, if it did. */
  readonly activity?: Activity;
  /**
   * The match gives no further turn by itself until {@link Match.resume}. The running one goes on,
   * and {@link Match.retry} still gives a failed one again.
   */
  readonly paused?: true;
  /** The side whose player has a message of the user still to answer. */
  readonly replying?: Color;
  /** Technical error that paused the match. `retry` resumes it. */
  readonly error?: Error;
}

/** What a subscriber is told. The snapshot, not the event order, is the truth. */
export type MatchEvent =
  /** The snapshot changed. */
  | { type: "update" }
  /** A move was accepted. */
  | { type: "move"; color: Color; move: PlayedMove }
  /** A side used up one of its attempts, or submitted while it has no limit. */
  | {
      type: "rejected";
      color: Color;
      rejection: Rejected;
      /** What the player submitted, as it wrote it. Absent for a reply without a move. */
      input?: string;
    }
  /** A player asked about the position. */
  | ({ type: "query"; color: Color } & Query)
  /** A player reported what it is doing, even if it is the same as before. */
  | { type: "activity"; color: Color; activity: Activity }
  /** The user said something to the player of `color`. */
  | { type: "message"; color: Color; text: string }
  /** A message got no answer. The game goes on. */
  | { type: "reply_error"; color: Color; error: Error }
  /** A player said something to the user. `replyTo` is the message it answers, if it answers one. */
  /** `closing` when it belongs to a turn whose opponent already has the next one. */
  | { type: "comment"; color: Color; text: string; replyTo?: string; closing?: true }
  /** A player failed after its move. The move stands and the match goes on. */
  | { type: "late_error"; color: Color; error: Error };

/**
 * Runs a game between two players, one turn at a time.
 *
 * A paused match has an `error` in its snapshot. Cancelled turns are aborted and whatever they
 * answer afterwards is ignored.
 */
export interface Match {
  /** Gives the first turn. Only the first call has an effect. */
  start(): void;
  /** Gives the turn again after a technical error, even while paused, which the match stays. */
  retry(): void;
  /** Stops giving turns once the running one ends. Ignored on a finished game. */
  pause(): void;
  /** Undoes {@link Match.pause} and gives the next turn if none is running. */
  resume(): void;
  /** Ends the game for `color` and aborts the running turn. */
  resign(color: Color): void;
  /**
   * Sends a message of the user to the player of `color`, at any moment, also once the game is over.
   * The answer arrives as a `comment` event. Returns whether that player can be talked to.
   */
  say(color: Color, text: string): boolean;
  /** Cancels the running turn and drops the match. A cancelled match has no result. */
  dispose(): void;
  /** The current state. */
  snapshot(): MatchSnapshot;
  /** Returns the function that unsubscribes. A listener that throws does not stop the match. */
  subscribe(listener: (event: MatchEvent) => void): () => void;
}

/** Settings of a match. */
export interface MatchOptions {
  /** Receives what a listener throws. By default it is rethrown outside the match. */
  onListenerError?: (error: unknown) => void;
}

interface RunningTurn {
  readonly color: Color;
  readonly handle: Turn;
  readonly controller: AbortController;
  expired: boolean;
  activity?: Activity;
}

/** Creates a match over `game`. Nothing happens until {@link Match.start}. */
export function createMatch(
  game: Game,
  players: Readonly<Record<Color, Player>>,
  options: MatchOptions = {},
): Match {
  const onListenerError =
    options.onListenerError ??
    ((thrown: unknown) =>
      queueMicrotask(() => {
        throw thrown;
      }));
  const listeners = new Set<(event: MatchEvent) => void>();
  let running: RunningTurn | undefined;
  /** A turn that has moved and is still going, while an immediate player has the next one. */
  let trailing: RunningTurn | undefined;
  let error: Error | undefined;
  let started = false;
  let disposed = false;
  let paused = false;
  const unanswered: Record<Color, number> = { white: 0, black: 0 };
  const conversation = new AbortController();

  function emit(event: MatchEvent): void {
    // A copy, so a listener can subscribe or unsubscribe during the event.
    for (const listener of [...listeners]) {
      // A broken view must not leave a turn half done.
      try {
        listener(event);
      } catch (thrown) {
        onListenerError(thrown);
      }
    }
  }

  function createTurn(color: Color): RunningTurn {
    const controller = new AbortController();
    let moved = false;
    let closed = false;

    function attempt(submit: () => MoveResult, input?: string): MoveResult {
      if (current.expired || moved) {
        closed = true;
        return { status: "rejected", reason: "turn_over" };
      }
      const result = submit();
      if (result.status === "accepted") {
        moved = true;
        emit({ type: "move", color, move: { san: result.san, uci: result.uci } });
      } else if (result.reason !== "turn_over") {
        emit({ type: "rejected", color, rejection: result, ...(input !== undefined && { input }) });
      }
      emit({ type: "update" });
      if (result.status === "accepted") handOver(current);
      return result;
    }

    const current: RunningTurn = {
      color,
      controller,
      expired: false,
      handle: {
        get snapshot() {
          return game.snapshot();
        },
        get moved() {
          return moved;
        },
        get over() {
          return current.expired || closed || game.snapshot().status === "finished";
        },
        play: (move) => attempt(() => game.submitMove(move), move),
        miss: (input, reason) => attempt(() => game.miss(reason), input),
        queried(query) {
          if (current.expired) return;
          emit({ type: "query", color, ...query });
        },
        report(activity) {
          if (current.expired) return;
          current.activity = activity;
          emit({ type: "activity", color, activity });
        },
        comment(text) {
          if (current.expired) return;
          emit({ type: "comment", color, text, ...(current === trailing && { closing: true }) });
        },
      },
    };
    return current;
  }

  /** Gives an immediate player its turn without waiting for the end of the one that moved. */
  function handOver(turn: RunningTurn): void {
    const { status, turn: next } = game.snapshot();
    // A listener may have paused, resigned or disposed the match during the move.
    if (running !== turn || trailing || disposed || paused || status === "finished") return;
    if (!players[next].immediate) return;
    trailing = turn;
    runTurn();
  }

  function runTurn(): void {
    const color = game.snapshot().turn;
    const turn = createTurn(color);
    running = turn;
    error = undefined;
    let done: Promise<void>;
    try {
      done = players[color].takeTurn(turn.handle, turn.controller.signal);
    } catch (thrown) {
      done = Promise.reject(toError(thrown));
    }
    void done.then(
      () => settle(turn),
      (reason: unknown) => settle(turn, toError(reason)),
    );
    // Announced once the player has the turn, so a listener can already act on it.
    emit({ type: "update" });
  }

  function settle(turn: RunningTurn, failure?: Error): void {
    // Late answers of cancelled turns are ignored.
    if (turn.expired) return;
    turn.expired = true;
    const trailed = turn === trailing;
    if (trailed) trailing = undefined;
    else running = undefined;
    if (failure && turn.handle.moved) {
      emit({ type: "late_error", color: turn.color, error: failure });
      // A listener may have resigned or disposed the match, or it may be over.
      if (disposed) return;
    }

    if (game.snapshot().status === "finished") {
      emit({ type: "update" });
    } else if (turn.handle.moved) {
      // The move stands even if the player failed afterwards. The next turn may be running, or be
      // of a player that is still closing the one before.
      if (paused || running || trailing?.color === game.snapshot().turn) emit({ type: "update" });
      else runTurn();
    } else {
      error = failure ?? new Error("The player ended its turn without moving");
      emit({ type: "update" });
    }
  }

  function cancelTurns(): void {
    const turns = [trailing, running];
    trailing = undefined;
    running = undefined;
    for (const turn of turns) {
      if (!turn) continue;
      turn.expired = true;
      turn.controller.abort();
    }
  }

  return {
    start() {
      if (started || disposed || game.snapshot().status === "finished") return;
      started = true;
      if (!paused) runTurn();
    },

    retry() {
      if (!disposed && error && game.snapshot().status !== "finished") runTurn();
    },

    pause() {
      if (disposed || paused || game.snapshot().status === "finished") return;
      paused = true;
      emit({ type: "update" });
    },

    resume() {
      if (disposed || !paused) return;
      paused = false;
      // After an error, the turn is given again by `retry`.
      const { status, turn } = game.snapshot();
      const free = !running && trailing?.color !== turn;
      if (started && free && !error && status !== "finished") runTurn();
      else emit({ type: "update" });
    },

    resign(color) {
      if (disposed || game.snapshot().status === "finished") return;
      game.resign(color);
      error = undefined;
      cancelTurns();
      emit({ type: "update" });
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      listeners.clear();
      cancelTurns();
      conversation.abort();
    },

    say(color, text) {
      const player = players[color];
      if (disposed || !player.reply) return false;
      unanswered[color] += 1;
      // Announced before the player is asked, so that a record has the message first.
      emit({ type: "message", color, text });
      const answered = (event: MatchEvent) => {
        unanswered[color] -= 1;
        if (disposed) return;
        emit(event);
        emit({ type: "update" });
      };
      const failed = (error: Error) => answered({ type: "reply_error", color, error });
      void Promise.resolve()
        .then(() => player.reply?.(text, () => game.snapshot(), conversation.signal))
        .then(
          (reply) =>
            reply?.trim()
              ? answered({ type: "comment", color, text: reply, replyTo: text })
              : failed(new Error("The player did not answer")),
          (reason: unknown) => failed(toError(reason)),
        );
      emit({ type: "update" });
      return true;
    },

    snapshot() {
      const snapshot = game.snapshot();
      const working = trailing ?? running;
      return {
        game: snapshot,
        ...(working &&
          snapshot.status !== "finished" && {
            thinking: working.color,
            ...(working.activity && { activity: working.activity }),
          }),
        ...(unanswered.black > 0 && { replying: "black" as const }),
        ...(unanswered.white > 0 && { replying: "white" as const }),
        ...(paused && snapshot.status !== "finished" && { paused }),
        ...(error && { error }),
      };
    },

    subscribe(listener) {
      if (!disposed) listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

function toError(thrown: unknown): Error {
  return thrown instanceof Error ? thrown : new Error(String(thrown));
}
