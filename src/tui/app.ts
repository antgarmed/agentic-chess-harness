import {
  BoxRenderable,
  type CliRenderer,
  InputRenderable,
  InputRenderableEvents,
  ScrollBoxRenderable,
  TextRenderable,
} from "@opentui/core";
import type { Color, MatchEvent } from "../core/index.ts";
import type { PendingRetry } from "../llm/index.ts";
import { boardText, moveLine, refusal, rejectionLine, resultText, SIDE } from "./format.ts";
import type { Session } from "./session.ts";

/** What the interface needs from the program. */
export interface AppOptions {
  /** Creates the game shown at start and on each `/new`. */
  newSession: () => Session;
  /** Shown above the board, such as the model in use. */
  title: string;
}

const HELP = "Type a move (e4, Nf3, O-O). Commands: /new /resign /retry /quit";
/** What can be typed while two models play. */
const WATCH_HELP = "Commands: /pause /resume /new /retry /quit";

/** Pieces can come faster than the screen is drawn, which would make the mark look still. */
const BEAT_MS = 100;

/** Room for the title, the board, two lines of status and the input. */
const MIN_WIDTH = 40;
const MIN_HEIGHT = 13;

/**
 * Shows games in `renderer` until it is destroyed. The game state stays in the match: the interface
 * only keeps the transcript and what it has to tell the user.
 */
export function mountApp(renderer: CliRenderer, { newSession, title }: AppOptions): void {
  // Passing `renderer` fails under `exactOptionalPropertyTypes` with OpenTUI 0.9.19.
  const ctx = renderer.root.ctx;
  const screen = new BoxRenderable(ctx, { flexDirection: "column", width: "100%", height: "100%" });
  const main = new BoxRenderable(ctx, { flexDirection: "row", flexGrow: 1, gap: 2 });
  const board = new TextRenderable(ctx, { width: 27, height: 9, flexShrink: 0 });
  const transcript = new ScrollBoxRenderable(ctx, {
    flexGrow: 1,
    stickyScroll: true,
    stickyStart: "bottom",
  });
  const log = new TextRenderable(ctx, { content: "" });
  const status = new TextRenderable(ctx, { content: "", height: 2, flexShrink: 0 });
  const input = new InputRenderable(ctx, { placeholder: HELP, flexShrink: 0 });

  transcript.add(log);
  main.add(board);
  main.add(transcript);
  screen.add(new TextRenderable(ctx, { content: title, flexShrink: 0 }));
  screen.add(main);
  screen.add(status);
  screen.add(input);
  renderer.root.add(screen);

  let session: Session;
  let lines: string[];
  let notice: string | undefined;
  let rejections: Record<Color, number>;
  /** When the model was last asked. */
  let askedAt = 0;
  /** Turns over while the answer of the model arrives, and stands still when it stalls. */
  let beat: "/" | "\\" = "/";
  let beatAt = 0;
  /** Attempts the model had left after its last rejection. */
  let attemptsLeft: number | undefined;
  let warned: boolean;
  /** The failed request that is waiting to be sent again. */
  let retry: PendingRetry | undefined;

  /** The result and, for each model, what it cost. */
  function summary(): string {
    const { outcome } = session.match.snapshot().game;
    if (!outcome) return "";
    const watching = !session.human;
    const figures = (color: Color) => {
      const usage = session.usage(color);
      const tokens = usage ? `, ${usage.inputTokens} tokens in, ${usage.outputTokens} out` : "";
      const count = rejections[color];
      return `${count} rejected ${count === 1 ? "attempt" : "attempts"}${tokens}`;
    };
    const lines = watching
      ? [`White: ${figures("white")}`, `Black: ${figures("black")}`]
      : [`Model: ${figures("black")}`];
    return [`${resultText(outcome, watching)}. Type /new to play again.`, ...lines].join("\n");
  }

  function statusText(): string {
    const { game, thinking, activity, error, paused } = session.match.snapshot();
    if (game.outcome) return summary();
    // One line: a server can answer with a whole HTML page.
    if (error) return `Type /retry to ask again, or /new.\n${error.message.replace(/\s+/g, " ")}`;
    if (notice) return notice;
    if (paused && !thinking) return "Paused. Type /resume to go on.";
    // The side of a model that is at work, never the user's.
    const model = thinking === "black" || !session.human ? thinking : undefined;
    if (model && retry) {
      const left = Math.max(0, Math.ceil((retry.at - Date.now()) / 1000));
      return `Retrying in ${left} s…\n${retry.error.message.replace(/\s+/g, " ")}`;
    }
    if (model) {
      const side = SIDE[model];
      if (game.turn !== model && session.human)
        return `${side} is finishing its turn, wait to move…`;
      // Attempts are counted per turn, so both figures belong to this one.
      const tries = game.illegalAttempts;
      const attempt =
        tries > 0 && attemptsLeft !== undefined
          ? ` (attempt ${tries + 1} of ${tries + attemptsLeft})`
          : "";
      const waiting = paused ? " (pausing after this turn)" : "";
      if (!activity) return `${side} is thinking…${attempt}${waiting}`;
      const seconds = `${Math.floor((Date.now() - askedAt) / 1000)} s`;
      return activity === "waiting"
        ? `Waiting for ${session.human ? "the model" : side}… ${seconds}${attempt}${waiting}`
        : `${side} is thinking… ${seconds} ${beat}${attempt}${waiting}`;
    }
    return session.human ? "Your move (white)." : "";
  }

  function draw(): void {
    const small = renderer.width < MIN_WIDTH || renderer.height < MIN_HEIGHT;
    main.visible = !small;
    if (small) {
      status.content = `Enlarge the terminal to ${MIN_WIDTH}x${MIN_HEIGHT} or more.`;
      return;
    }
    const unsaved = session.recordingError();
    if (unsaved && !warned) {
      warned = true;
      lines.push(`! This game is no longer being saved: ${unsaved.message}`);
    }
    board.content = boardText(session.match.snapshot().game.fen);
    log.content = lines.join("\n");
    status.height = session.human || !session.match.snapshot().game.outcome ? 2 : 3;
    status.content = statusText();
  }

  function onEvent(event: MatchEvent): void {
    if (event.type === "move") {
      const ply = session.match.snapshot().game.history.length;
      lines.push(moveLine(event.color, event.move, ply));
      // What was said about the previous position no longer applies.
      notice = undefined;
    } else if (event.type === "comment") {
      // Some models pad what they say with line breaks. The game file keeps it as it was sent.
      const text = event.text.trim();
      const speaker = session.human ? "" : `${SIDE[event.color]}: `;
      if (text) lines.push(`   ${speaker}“${text}”`);
    } else if (event.type === "rejected" && (event.color === "black" || !session.human)) {
      rejections[event.color] += 1;
      attemptsLeft = event.rejection.attemptsLeft;
      lines.push(rejectionLine(event.color, event.rejection, event.input));
    } else if (event.type === "activity" && event.activity === "waiting") {
      askedAt = Date.now();
      beat = "/";
      beatAt = 0;
    } else if (event.type === "activity" && Date.now() - beatAt >= BEAT_MS) {
      // The first piece of an answer only starts the mark.
      if (beatAt !== 0) beat = beat === "/" ? "\\" : "/";
      beatAt = Date.now();
    } else if (event.type === "late_error") {
      lines.push(`! ${event.error.message}`);
    }
    draw();
  }

  function newGame(): void {
    session?.match.dispose();
    session = newSession();
    input.placeholder = session.human ? HELP : WATCH_HELP;
    lines = [];
    notice = undefined;
    rejections = { white: 0, black: 0 };
    warned = false;
    retry = undefined;
    const watched = session;
    watched.watchRetries((pending) => {
      // A game that was left can still end its wait.
      if (watched !== session) return;
      // The seconds of the next request count from when it goes out.
      if (!pending) askedAt = Date.now();
      retry = pending;
      draw();
    });
    session.match.subscribe(onEvent);
    session.match.start();
    draw();
  }

  function submit(text: string): void {
    notice = undefined;
    if (text === "/quit") return renderer.destroy();
    if (text === "/new") return newGame();
    const { human } = session;
    if (text === "/resign" && human) session.match.resign("white");
    else if (text === "/pause" && !human) session.match.pause();
    else if (text === "/resume" && !human) session.match.resume();
    else if (text === "/retry") session.match.retry();
    else if (text.startsWith("/"))
      notice = `Unknown command: ${text}. ${human ? HELP : WATCH_HELP}`;
    else if (!human) notice = `You are watching. ${WATCH_HELP}`;
    else if (!session.match.snapshot().game.outcome) {
      const result = human.submit(text);
      if (!result) {
        notice = "It is not your turn yet.";
      } else if (result.status === "rejected") {
        notice = refusal(text, result);
      }
    }
    draw();
  }

  input.on(InputRenderableEvents.ENTER, () => {
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    submit(text);
  });
  renderer.on("resize", draw);
  renderer.keyInput.on("keypress", (key) => {
    if (key.name === "pageup") transcript.scrollBy(-transcript.height);
    else if (key.name === "pagedown") transcript.scrollBy(transcript.height);
  });
  // Keeps the seconds of a request moving while nothing else happens.
  const clock = setInterval(() => {
    if (session.match.snapshot().activity) draw();
  }, 1000);
  renderer.once("destroy", () => {
    clearInterval(clock);
    session.match.dispose();
  });
  input.focus();
  newGame();
}
