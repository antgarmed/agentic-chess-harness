import {
  BoxRenderable,
  type CliRenderer,
  InputRenderable,
  InputRenderableEvents,
  ScrollBoxRenderable,
  TextRenderable,
} from "@opentui/core";
import { boardText } from "./board.ts";
import { figureLines, menuText, paint, sideLine } from "./paint.ts";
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
/** From this size on there are borders, the figures of the game and the keys. */
const FULL_WIDTH = 72;
const FULL_HEIGHT = 24;

/** The panel beside the board: its border and a space on each side around the 27 of the board. */
const PANEL_WIDTH = 31;
const BORDER = "#3b4261";
const ACCENT = "#7dcfff";

/**
 * Shows games in `renderer` until it is destroyed: the screen and the keyboard. What each game has
 * to say comes from its {@link GameView}.
 */
export function mountApp(renderer: CliRenderer, { newSession, title }: AppOptions): void {
  // Passing `renderer` fails under `exactOptionalPropertyTypes` with OpenTUI 0.9.19.
  const ctx = renderer.root.ctx;
  const screen = new BoxRenderable(ctx, { flexDirection: "column", width: "100%", height: "100%" });
  const main = new BoxRenderable(ctx, { flexDirection: "row", flexGrow: 1, gap: 2 });
  const talk = new BoxRenderable(ctx, { flexDirection: "column", flexGrow: 1 });
  const transcript = new ScrollBoxRenderable(ctx, {
    flexGrow: 1,
    stickyScroll: true,
    stickyStart: "bottom",
  });
  const log = new TextRenderable(ctx, { content: "" });
  const status = new TextRenderable(ctx, { content: "", height: 2, flexShrink: 0 });
  const menu = new TextRenderable(ctx, { content: "", flexShrink: 0, visible: false });
  const prompt = new BoxRenderable(ctx, {
    flexShrink: 0,
    borderStyle: "rounded",
    borderColor: ACCENT,
    paddingLeft: 1,
  });
  const input = new InputRenderable(ctx, { width: "100%" });
  const keys = new TextRenderable(ctx, {
    content: "Enter send · PgUp/PgDn scroll · Ctrl+C quit",
    fg: "#8f99c0",
    height: 1,
    flexShrink: 0,
  });
  const panel = new BoxRenderable(ctx, {
    flexDirection: "column",
    flexShrink: 0,
    borderStyle: "rounded",
    borderColor: BORDER,
  });
  const top = new TextRenderable(ctx, { content: "", height: 1, flexShrink: 0 });
  const board = new TextRenderable(ctx, { width: 27, height: 9, flexShrink: 0 });
  const bottom = new TextRenderable(ctx, { content: "", height: 1, flexShrink: 0 });
  const figures = new TextRenderable(ctx, { content: "", marginTop: 1, flexShrink: 0 });

  transcript.add(log);
  prompt.add(input);
  for (const part of [transcript, status, menu, prompt, keys]) talk.add(part);
  for (const part of [top, board, bottom, figures]) panel.add(part);
  main.add(talk);
  main.add(panel);
  screen.add(new TextRenderable(ctx, { content: title, flexShrink: 0 }));
  screen.add(main);
  // Without room for the game, only the notice to enlarge the terminal is left.
  const notice = new TextRenderable(ctx, { content: "", visible: false });
  screen.add(notice);
  renderer.root.add(screen);

  let session: Session;
  let view: GameView;

  /** The command marked in the menu. */
  let chosen = 0;

  function drawPanel(full: boolean): void {
    const figured = view.figures();
    panel.border = full;
    panel.width = full ? PANEL_WIDTH : 27;
    panel.paddingLeft = full ? 1 : 0;
    for (const part of [top, bottom, figures]) part.visible = full;
    board.content = boardText(session.match.snapshot().game.fen, figured.lastMove);
    top.content = paint([sideLine(figured.black)]);
    bottom.content = paint([sideLine(figured.white)]);
    figures.content = paint(figureLines(figured, 27));
  }

  function drawMenu(full: boolean): void {
    const commands = view.commands(input.value);
    chosen = Math.min(chosen, Math.max(0, commands.length - 1));
    menu.visible = commands.length > 0;
    menu.height = commands.length;
    menu.content = menuText(commands, chosen, full);
  }

  function draw(): void {
    const small = renderer.width < MIN_WIDTH || renderer.height < MIN_HEIGHT;
    main.visible = !small;
    notice.visible = small;
    if (small) {
      notice.content = `Enlarge the terminal to ${MIN_WIDTH}x${MIN_HEIGHT} or more.`;
      return;
    }
    const full = renderer.width >= FULL_WIDTH && renderer.height >= FULL_HEIGHT;
    prompt.border = full;
    prompt.paddingLeft = full ? 1 : 0;
    keys.visible = full;
    log.content = paint(view.transcript());
    status.height = view.statusHeight();
    status.content = view.status();
    drawMenu(full);
    drawPanel(full);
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

  input.on(InputRenderableEvents.INPUT, () => {
    chosen = 0;
    draw();
  });
  input.on(InputRenderableEvents.ENTER, () => {
    // With the menu open, Enter runs the marked command.
    const text = view.commands(input.value)[chosen]?.name ?? input.value.trim();
    if (!text) return;
    input.value = "";
    submit(text);
  });
  renderer.on("resize", draw);
  renderer.keyInput.on("keypress", (key) => {
    const offered = view.commands(input.value).length;
    if (offered > 0 && (key.name === "up" || key.name === "down")) {
      chosen = (chosen + (key.name === "up" ? offered - 1 : 1)) % offered;
      draw();
    } else if (offered > 0 && key.name === "escape") {
      input.value = "";
      draw();
    } else if (key.name === "pageup") transcript.scrollBy(-transcript.height);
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
