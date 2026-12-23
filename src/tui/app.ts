import {
  BoxRenderable,
  type CliRenderer,
  InputRenderable,
  InputRenderableEvents,
  ScrollBoxRenderable,
  TextRenderable,
} from "@opentui/core";
import type { MatchEvent } from "../core/index.ts";
import { boardText, moveLine, refusal, rejectionLine, resultText } from "./format.ts";
import type { Session } from "./session.ts";

/** What the interface needs from the program. */
export interface AppOptions {
  /** Creates the game shown at start and on each `/new`. */
  newSession: () => Session;
  /** Shown above the board, such as the model in use. */
  title: string;
}

const HELP = "Type a move (e4, Nf3, O-O). Commands: /new /resign /retry /quit";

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
  let modelRejections: number;
  let warned: boolean;

  function statusText(): string {
    const { game, thinking, error } = session.match.snapshot();
    if (game.outcome) {
      const usage = session.usage();
      const tokens = usage ? `, ${usage.inputTokens} tokens in, ${usage.outputTokens} out` : "";
      return `${resultText(game.outcome)}. Type /new to play again.\nModel: ${modelRejections} rejected ${modelRejections === 1 ? "attempt" : "attempts"}${tokens}`;
    }
    // One line: a server can answer with a whole HTML page.
    if (error) return `Type /retry to ask again, or /new.\n${error.message.replace(/\s+/g, " ")}`;
    if (notice) return notice;
    if (thinking === "black") {
      return game.turn === "black"
        ? "Black is thinking…"
        : "Black is finishing its turn, wait to move…";
    }
    return "Your move (white).";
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
    status.content = statusText();
  }

  function onEvent(event: MatchEvent): void {
    if (event.type === "move") {
      const ply = session.match.snapshot().game.history.length;
      lines.push(moveLine(event.color, event.move, ply));
      // What was said about the previous position no longer applies.
      notice = undefined;
    } else if (event.type === "comment") {
      lines.push(`   “${event.text}”`);
    } else if (event.type === "rejected" && event.color === "black") {
      modelRejections += 1;
      lines.push(rejectionLine(event.color, event.rejection, event.input));
    } else if (event.type === "late_error") {
      lines.push(`! ${event.error.message}`);
    }
    draw();
  }

  function newGame(): void {
    session?.match.dispose();
    session = newSession();
    lines = [];
    notice = undefined;
    modelRejections = 0;
    warned = false;
    session.match.subscribe(onEvent);
    session.match.start();
    draw();
  }

  function submit(text: string): void {
    notice = undefined;
    if (text === "/quit") return renderer.destroy();
    if (text === "/new") return newGame();
    if (text === "/resign") session.match.resign("white");
    else if (text === "/retry") session.match.retry();
    else if (text.startsWith("/")) notice = `Unknown command: ${text}. ${HELP}`;
    else if (!session.match.snapshot().game.outcome) {
      const result = session.human.submit(text);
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
  renderer.once("destroy", () => session.match.dispose());
  input.focus();
  newGame();
}
