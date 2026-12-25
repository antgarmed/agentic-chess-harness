import {
  BoxRenderable,
  type CliRenderer,
  InputRenderable,
  InputRenderableEvents,
  ScrollBoxRenderable,
  TextRenderable,
} from "@opentui/core";
import { boardText } from "./board.ts";
import type { Session } from "./session.ts";
import { createGameView, type GameView } from "./view.ts";

/** What the interface needs from the program. */
export interface AppOptions {
  /** Creates the game shown at start and on each `/new`. */
  newSession: () => Session;
  /** Shown above the board, such as the model in use. */
  title: string;
}

/** Room for the title, the board, two lines of status and the input. */
const MIN_WIDTH = 40;
const MIN_HEIGHT = 13;

/**
 * Shows games in `renderer` until it is destroyed: the screen and the keyboard. What each game has
 * to say comes from its {@link GameView}.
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
  const input = new InputRenderable(ctx, { flexShrink: 0 });

  transcript.add(log);
  main.add(board);
  main.add(transcript);
  screen.add(new TextRenderable(ctx, { content: title, flexShrink: 0 }));
  screen.add(main);
  screen.add(status);
  screen.add(input);
  renderer.root.add(screen);

  let session: Session;
  let view: GameView;

  function draw(): void {
    const small = renderer.width < MIN_WIDTH || renderer.height < MIN_HEIGHT;
    main.visible = !small;
    if (small) {
      status.content = `Enlarge the terminal to ${MIN_WIDTH}x${MIN_HEIGHT} or more.`;
      return;
    }
    log.content = view.transcript().join("\n");
    board.content = boardText(session.match.snapshot().game.fen);
    status.height = view.statusHeight();
    status.content = view.status();
  }

  function newGame(): void {
    session?.match.dispose();
    session = newSession();
    view = createGameView(session);
    input.placeholder = view.help;
    const shown = view;
    session.watchRetries((pending) => {
      // A game that was left can still end its wait.
      if (shown !== view) return;
      shown.retrying(pending);
      draw();
    });
    session.match.subscribe((event) => {
      shown.handle(event);
      draw();
    });
    session.match.start();
    draw();
  }

  function submit(text: string): void {
    const shown = view;
    let quit = false;
    shown.submit(text, {
      newGame,
      quit: () => {
        quit = true;
        renderer.destroy();
      },
    });
    // A new game has drawn itself, and there is no screen left after quitting.
    if (!quit && shown === view) draw();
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
