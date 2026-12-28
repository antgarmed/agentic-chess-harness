import { type Color, legalUciMoves, type MatchEvent, opponentOf } from "../core/index.ts";
import type { PendingRetry, TokenUsage } from "../llm/index.ts";
import type { Picked } from "./board.ts";
import {
  canTalk,
  findCommand,
  helpText,
  matchingCommands,
  readTyped,
  type Command,
  type CommandContext,
} from "./commands.ts";
import { attemptText, refusal, resultText, SIDE } from "./format.ts";
import type { Session } from "./session.ts";
import type { Line } from "./text.ts";
import { createTranscript, type Message } from "./transcript.ts";

/** Pieces can come faster than the screen is drawn, which would make the mark look still. */
const BEAT_MS = 100;

/** How one side stands, for the panel beside the board. */
export interface Side {
  /** `You`, or the name of the player or its model. */
  name: string;
  color: Color;
  /** Whether it is its turn or its player is still at work. */
  active: boolean;
  /** What its model has cost so far. Absent for the user and for an engine. */
  model?: { rejected: number } & Partial<TokenUsage>;
  /** The limit of its engine, if one plays it. */
  engine?: string;
}

/** Something a model said, or an attempt of its that was refused. */
export interface Remark {
  name: string;
  color: Color;
  text: string;
  refused: boolean;
}

/** The figures of a game, for the panel beside the board. */
export interface Figures {
  /** What the user has picked with the mouse. */
  picked: Picked;
  /** The side of the user, who sees the board from it. Absent when two models play. */
  user?: Color;
  /** Number of the move being played. */
  move: number;
  /** The accepted moves in standard notation, oldest first. */
  moves: readonly string[];
  /** What the models and the user have said, oldest first, under their names. */
  chat: readonly Message[];
  /** The remarks of the models, oldest first. */
  remarks: readonly Remark[];
  /** Whether no new turn will be given until the game is resumed. */
  paused: boolean;
  /** The winner of a finished game, if it has one. */
  winner?: Color;
  /** Whether the game is over. */
  over: boolean;
  /** The last thing that went wrong with the program rather than the game. */
  warning?: string;
  /** The last accepted move in UCI notation, to mark it on the board. */
  lastMove?: string;
  white: Side;
  black: Side;
}

/**
 * What one game has to say on screen. The game state stays in the match: this only keeps the
 * transcript and what it has to tell the user, and draws nothing.
 */
export interface GameView {
  /** What can be typed during this game. */
  readonly help: string;
  /** Whether the user has an opponent to write to. */
  readonly talks: boolean;
  /** Takes in an event of the match. */
  handle(event: MatchEvent): void;
  /** Takes in that a failed request is waiting to be sent again, or no longer is. */
  retrying(pending: PendingRetry | undefined): void;
  /** Takes in what came of a copy, to be shown until the next move or line. */
  copied(message: string): void;
  /** Acts on a line the user sent: a command, a move or a message to the model. */
  submit(text: string, actions: Omit<CommandContext, "session" | "explain">): void;
  /**
   * Takes in a click on a square of the board: it picks a piece of the user, moves the picked one or
   * chooses what a pawn becomes. Without a square, the click was elsewhere on the board. Nothing
   * happens out of the user's turn, and no click counts as an illegal attempt.
   */
  click(square: string | undefined): void;
  /** What Enter will do with `typed`, to say it before. Empty when there is no doubt. */
  hint(typed: string): string;
  /** The lines of the game so far, oldest first. */
  transcript(): readonly Line[];
  /** The commands to offer for what is being typed. */
  commands(typed: string): readonly Command[];
  /** How the game stands. */
  figures(): Figures;
  /** What is going on now, in up to {@link GameView.statusHeight} lines. */
  status(): string;
  /** Lines the status needs: the result of two models takes one more. */
  statusHeight(): number;
}

/**
 * Creates the view of `session`, to be used for that game only.
 *
 * @param now The clock behind the seconds of a request, in milliseconds.
 */
export function createGameView(session: Session, now: () => number = Date.now): GameView {
  /** The side of the user, if they play. */
  const user = session.human?.color;
  /** The side the user plays against, if they play. */
  const rival = user && opponentOf(user);
  /** The limit of the engine of a side, if one plays it. */
  const engine = (color: Color) => session.engines?.[color];
  const talks = canTalk(session);
  const name = (color: Color) => (color === user ? "You" : (session.names[color] ?? SIDE[color]));
  const transcript = createTranscript(name);
  let notice: string | undefined;
  /** What came of the last copy. It has a line of its own, so it hides no result or error. */
  let copy: string | undefined;
  const rejections: Record<Color, number> = { white: 0, black: 0 };
  const queries: Record<Color, number> = { white: 0, black: 0 };
  /** Queries of the turn going on. */
  let asked = 0;
  /** When the model was last asked. */
  let askedAt = 0;
  /** Turns over while the answer of the model arrives, and stands still when it stalls. */
  let beat: "/" | "\\" = "/";
  let beatAt = 0;
  /** Attempts the model had left after its last rejection. */
  let attemptsLeft: number | undefined;
  let warned = false;
  let warning: string | undefined;
  const remarks: Remark[] = [];
  const remark = (color: Color, text: string, refused = false) => {
    remarks.push({ name: name(color), color, text, refused });
  };
  /** The failed request that is waiting to be sent again. */
  let retry: PendingRetry | undefined;
  const help = helpText(session);
  /** The square of the piece picked with the mouse. */
  let selected: string | undefined;
  /** Where the picked pawn goes, while the user chooses what it becomes. */
  let promoting: string | undefined;

  function unpick(): void {
    selected = undefined;
    promoting = undefined;
  }

  /** The pieces offered, on the square of the promotion and the three next to it on its file. */
  function choices(to: string) {
    const step = to[1] === "8" ? -1 : 1;
    return ["q", "n", "r", "b"].map((letter, index) => ({
      square: `${to[0]}${Number(to[1]) + step * index}`,
      letter,
      piece: user === "white" ? letter.toUpperCase() : letter,
    }));
  }

  /** The legal moves of the picked piece to `to`: four for a promotion. */
  function movesTo(to: string): string[] {
    const { fen } = session.match.snapshot().game;
    return legalUciMoves(fen).filter((move) => move.startsWith(`${selected}${to}`));
  }

  /** Whether the piece on `square` belongs to the user. */
  function owns(square: string): boolean {
    const [placement = ""] = session.match.snapshot().game.fen.split(" ");
    const rank = placement.split("/")[8 - Number(square[1])] ?? "";
    const squares = rank.replace(/\d/g, (empty) => " ".repeat(Number(empty)));
    const piece = squares["abcdefgh".indexOf(square[0] ?? "")] ?? " ";
    return piece !== " " && (piece === piece.toUpperCase()) === (user === "white");
  }

  function play(move: string): void {
    const result = session.human?.submit(move);
    // The piece stays picked, to be moved once the turn is given.
    if (!result) notice = "It is not your turn yet.";
    else unpick();
  }

  function click(square: string | undefined): void {
    const { game } = session.match.snapshot();
    if (game.outcome || !user) return;
    notice = undefined;
    copy = undefined;
    if (promoting !== undefined) {
      const choice = choices(promoting).find((offered) => offered.square === square);
      if (choice) play(`${selected}${promoting}${choice.letter}`);
      else unpick();
      return;
    }
    if (square === undefined || square === selected) return unpick();
    if (owns(square)) {
      selected = square;
      return;
    }
    if (selected === undefined) return;
    if (game.turn !== user) {
      notice = "It is not your turn yet.";
      return;
    }
    const moves = movesTo(square);
    if (moves.length > 1) promoting = square;
    else if (moves[0]) play(moves[0]);
    else unpick();
  }

  /** The result and, for each model, what it cost. */
  function summary(): string {
    const { outcome } = session.match.snapshot().game;
    if (!outcome) return "";
    const figures = (color: Color) => {
      const usage = session.usage(color);
      const reasoning = usage?.reasoningTokens;
      const part = reasoning === undefined ? "" : ` (${reasoning} of them reasoning)`;
      const tokens = usage
        ? `, ${usage.inputTokens} tokens in, ${usage.outputTokens} out${part}`
        : "";
      const count = rejections[color];
      const made = queries[color];
      const looked = made ? `, ${made} ${made === 1 ? "query" : "queries"}` : "";
      return `${count} rejected ${count === 1 ? "attempt" : "attempts"}${looked}${tokens}`;
    };
    const sides: readonly Color[] = rival ? [rival] : ["white", "black"];
    const models = sides
      .filter((color) => !engine(color))
      .map((color) => `${rival ? "Model" : SIDE[color]}: ${figures(color)}`);
    return [`${resultText(outcome, user)}. Type /new to play again.`, ...models].join("\n");
  }

  function state(): string {
    const { game, thinking, activity, error, paused } = session.match.snapshot();
    if (game.outcome) return summary();
    // One line: a server can answer with a whole HTML page.
    if (error) return `Type /retry to ask again, or /new.\n${error.message.replace(/\s+/g, " ")}`;
    if (promoting) return "Click the new piece, or elsewhere to cancel.";
    if (notice) return notice;
    if (paused && !thinking) return "Paused. Type /resume to go on.";
    // The side of a model that is at work, never the user's.
    const { replying } = session.match.snapshot();
    const model = thinking === rival || !user ? thinking : replying;
    if (model && retry) {
      const left = Math.max(0, Math.ceil((retry.at - now()) / 1000));
      return `Retrying in ${left} s…\n${retry.error.message.replace(/\s+/g, " ")}`;
    }
    if (replying) {
      const then = thinking === replying && game.turn === replying ? ", then moves" : "";
      const move = user && game.turn === user ? `Your move (${user}). ` : "";
      return `${move}${name(replying)} is replying${then}…`;
    }
    if (model) {
      // Two models are told apart by their names, as on the rest of the screen.
      const side = session.human ? SIDE[model] : name(model);
      if (game.turn !== model && session.human)
        return `Your move (${user}). ${side} is finishing its turn…`;
      // Attempts are counted per turn, so both figures belong to this one.
      const tries = game.illegalAttempts;
      const attempt =
        tries > 0 && attemptsLeft !== undefined
          ? ` (attempt ${tries + 1} of ${tries + attemptsLeft})`
          : "";
      const looked = asked ? ` · ${asked} ${asked === 1 ? "query" : "queries"}` : "";
      const waiting = `${looked}${paused ? " (pausing after this turn)" : ""}`;
      if (!activity) return `${side} is thinking…${attempt}${waiting}`;
      const seconds = `${Math.floor((now() - askedAt) / 1000)} s`;
      return activity === "waiting"
        ? `Waiting for ${session.human ? "the model" : side}… ${seconds}${attempt}${waiting}`
        : `${side} is thinking… ${seconds} ${beat}${attempt}${waiting}`;
    }
    return user ? `Your move (${user}).` : "";
  }

  /** Whether the copy needs a line besides the two the state can take. */
  function crowded(): boolean {
    const { game, error } = session.match.snapshot();
    return copy !== undefined && (game.outcome !== undefined || error !== undefined);
  }

  function status(): string {
    if (!copy) return state();
    // Otherwise the state is one line, and the copy goes above it.
    return `${copy}\n${state()}`;
  }

  function warn(message: string): void {
    warning = message;
    transcript.warn(message);
  }

  /** Puts a failure to save the game in the transcript, once. */
  function checkSaving(): void {
    const unsaved = session.recordingError();
    if (unsaved && !warned) {
      warned = true;
      warn(`This game is no longer being saved: ${unsaved.message}`);
    }
  }

  /** @param ply - Of a move that was played before the game was resumed. */
  function handle(event: MatchEvent, ply?: number): void {
    if (event.type === "move") {
      const at = ply ?? session.match.snapshot().game.history.length;
      const called = event.color !== user && !engine(event.color);
      transcript.move(event.color, event.move, at, called);
      asked = 0;
      // The model's move leaves the user's piece picked, unless it takes it.
      if (event.color === user || (selected !== undefined && !owns(selected))) unpick();
      else promoting = undefined;
      // What was said about the previous position no longer applies.
      notice = undefined;
      copy = undefined;
    } else if (event.type === "query") {
      queries[event.color] += 1;
      asked += 1;
      transcript.queried(event.color, event.name, event.arguments, event.result);
    } else if (event.type === "message") {
      transcript.said(event.text);
    } else if (event.type === "reply_error") {
      warn(`No reply: ${event.error.message}`);
    } else if (event.type === "comment") {
      const reply = event.replyTo !== undefined;
      transcript.comment(event.color, event.text, reply, event.closing);
      const text = event.text.trim();
      if (text) remark(event.color, `“${text}”`);
    } else if (event.type === "rejected" && event.color !== user) {
      rejections[event.color] += 1;
      attemptsLeft = event.rejection.attemptsLeft;
      const listed = session.listsLegalMoves(event.color);
      transcript.rejected(event.color, event.rejection, event.input, listed);
      const { call, reason } = attemptText(event.rejection, event.input, listed);
      remark(event.color, `✗ ${call === undefined ? "" : `${call}, `}${reason}`, true);
    } else if (event.type === "activity" && event.activity === "waiting") {
      askedAt = now();
      beat = "/";
      beatAt = 0;
    } else if (event.type === "activity" && now() - beatAt >= BEAT_MS) {
      // The first piece of an answer only starts the mark.
      if (beatAt !== 0) beat = beat === "/" ? "\\" : "/";
      beatAt = now();
    } else if (event.type === "late_error") {
      warn(event.error.message);
    }
  }

  function submit(text: string, actions: Omit<CommandContext, "session" | "explain">): void {
    notice = undefined;
    copy = undefined;
    unpick();
    const { human } = session;
    const typed = readTyped(text);
    if (human && typed.type === "message") {
      if (!session.match.say(opponentOf(human.color), typed.text))
        notice = "This player cannot be talked to.";
      return;
    }
    const command = findCommand(session, text);
    const explain = (message: string) => {
      notice = message;
    };
    if (command) command.run({ session, explain, ...actions });
    else if (text.startsWith("/")) notice = `Unknown command: ${text}. ${help}`;
    else if (!human) notice = `You are watching. ${help}`;
    else if (!session.match.snapshot().game.outcome) {
      const result = human.submit(text);
      if (!result) {
        notice = "It is not your turn yet.";
      } else if (result.status === "rejected") {
        notice = refusal(text, result);
      }
    }
  }

  let replayed = 0;
  for (const event of session.past ?? []) {
    handle(event, event.type === "move" ? ++replayed : undefined);
  }

  return {
    help,
    talks,
    handle: (event) => handle(event),
    retrying(pending) {
      // The seconds of the next request count from when it goes out.
      if (!pending) askedAt = now();
      retry = pending;
    },
    copied(message) {
      copy = message;
    },
    submit,
    click,
    hint(typed) {
      const text = typed.trim();
      if (!session.human || !text) return "";
      const { type } = readTyped(text);
      if (type === "message") return talks ? "Enter: send message" : "";
      return type === "move" ? "Enter: move" : "";
    },
    transcript() {
      checkSaving();
      return transcript.lines();
    },
    commands: (typed) => matchingCommands(session, typed),
    figures() {
      checkSaving();
      const { game, thinking, paused } = session.match.snapshot();
      const side = (color: Color): Side => ({
        name: name(color),
        color,
        // A paused game between models asks nobody, though it is the turn of one of them.
        active:
          !game.outcome &&
          ((thinking ?? (paused && !session.human ? null : game.turn)) === color ||
            (color === user && game.turn === user)),
        ...(color !== user &&
          !engine(color) && {
            model: { rejected: rejections[color], ...session.usage(color) },
          }),
        ...(engine(color) !== undefined && { engine: engine(color)! }),
      });
      const last = game.history.at(-1);
      return {
        ...(user && { user }),
        picked: {
          ...(selected !== undefined && { selected }),
          ...(promoting !== undefined && { choices: choices(promoting) }),
        },
        move: Math.floor(game.history.length / 2) + 1,
        moves: game.history.map(({ san }) => san),
        remarks,
        paused: paused === true,
        over: game.outcome !== undefined,
        ...(game.outcome && "winner" in game.outcome && { winner: game.outcome.winner }),
        chat: transcript.chat(),
        ...(warning !== undefined && { warning }),
        ...(last && { lastMove: last.uci }),
        white: side("white"),
        black: side("black"),
      };
    },
    status,
    statusHeight: () =>
      (session.human || !session.match.snapshot().game.outcome ? 2 : 3) + (crowded() ? 1 : 0),
  };
}
