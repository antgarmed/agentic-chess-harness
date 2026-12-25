import {
  BoxRenderable,
  type CliRenderer,
  InputRenderable,
  InputRenderableEvents,
  ScrollBoxRenderable,
  TextRenderable,
} from "@opentui/core";
import { BIG_BOARD, bigBoardText, boardText } from "./board.ts";
import { systemClipboard, type CopyResult, type CopyText } from "./clipboard.ts";
import { figureLines, menuText, moveRows, paint, sideLine } from "./paint.ts";
import type { Session } from "./session.ts";
import { createGameView, type Figures, type GameView } from "./view.ts";

/** What the interface needs from the program. */
export interface AppOptions {
  /** Creates the game shown at start and on each `/new`. */
  newSession: () => Session;
  /** Shown above the board, such as the model in use. */
  title: string;
  /** Replaces the clipboard of the system. */
  copy?: CopyText;
}

/** Room for the title, the board, two lines of status and the input. */
const MIN_WIDTH = 40;
const MIN_HEIGHT = 13;
/** From this size on there are borders, the figures of the game and the keys. */
const FULL_WIDTH = 72;
const FULL_HEIGHT = 24;

/** The big board takes its own size, a title, two names and a column of 36 beside it. */
const BOARD_VIEW_WIDTH = 96;
const BOARD_VIEW_HEIGHT = BIG_BOARD.height + 3;
/** Lines of the last comment beside the big board. */
const COMMENT_LINES = 4;

/** The panel beside the board: its border and a space on each side around the 27 of the board. */
const PANEL_WIDTH = 31;
const BORDER = "#3b4261";
const ACCENT = "#7dcfff";

/**
 * Shows games in `renderer` until it is destroyed: the screen and the keyboard. What each game has
 * to say comes from its {@link GameView}.
 */
export function mountApp(renderer: CliRenderer, options: AppOptions): void {
  const { newSession, title, copy = systemClipboard(renderer) } = options;
  // Passing `renderer` fails under `exactOptionalPropertyTypes` with OpenTUI 0.9.19.
  const ctx = renderer.root.ctx;
  const screen = new BoxRenderable(ctx, { flexDirection: "column", width: "100%", height: "100%" });
  const main = new BoxRenderable(ctx, { flexDirection: "row", flexGrow: 1, gap: 2 });
  const talk = new BoxRenderable(ctx, { flexDirection: "column", flexGrow: 1 });
  // The view of the big board: the board on the left, and what goes with it above the input.
  const stage = new BoxRenderable(ctx, { flexDirection: "column", flexShrink: 0, visible: false });
  const opponent = new TextRenderable(ctx, { content: "", height: 1 });
  const bigBoard = new TextRenderable(ctx, { ...BIG_BOARD });
  const player = new TextRenderable(ctx, { content: "", height: 1 });
  const titled = (title: string) =>
    new BoxRenderable(ctx, {
      title,
      // Without it, the title takes the colour of the border, too dim to read.
      titleColor: ACCENT,
      borderStyle: "rounded",
      borderColor: BORDER,
      paddingLeft: 1,
      flexShrink: 0,
      overflow: "hidden",
    });
  const aside = new BoxRenderable(ctx, { flexDirection: "column", flexGrow: 1, visible: false });
  const movesBox = titled("Moves");
  const moves = new TextRenderable(ctx, { content: "" });
  const saysBox = titled("");
  const says = new TextRenderable(ctx, { content: "", width: "100%" });
  const tally = new TextRenderable(ctx, { content: "", flexShrink: 0, height: 4 });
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
    content: "",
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
  movesBox.add(moves);
  saysBox.add(says);
  for (const part of [movesBox, saysBox, tally]) aside.add(part);
  for (const part of [opponent, bigBoard, player]) stage.add(part);
  for (const part of [aside, transcript, status, menu, prompt, keys]) talk.add(part);
  for (const part of [top, board, bottom, figures]) panel.add(part);
  main.add(stage);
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
  /** The view the user wants, which a game against a model can have if there is room. */
  let wanted: "board" | "transcript" = "board";

  /** Whether this game, on this terminal, can be shown with the big board. */
  const boardFits = () =>
    session.human !== undefined &&
    renderer.width >= BOARD_VIEW_WIDTH &&
    renderer.height >= BOARD_VIEW_HEIGHT;

  function drawBoardView(figured: Figures): void {
    bigBoard.content = bigBoardText(session.match.snapshot().game.fen, figured.lastMove);
    opponent.content = paint([sideLine(figured.black)]);
    player.content = paint([sideLine(figured.white)]);
    const { comment, warning } = figured;
    saysBox.title = warning === undefined && comment ? `${comment.name} says` : "";
    saysBox.height = COMMENT_LINES + 2;
    says.content = warning === undefined ? (comment?.text ?? "") : `! ${warning}`;
    tally.content = paint(figureLines(figured, renderer.width - BIG_BOARD.width - 2));
    // The moves take the rows that the rest of the column leaves.
    const taken = COMMENT_LINES + 2 + 4 + view.statusHeight() + view.commands(input.value).length;
    const rows = Math.max(1, renderer.height - 1 - taken - 3 - 1 - 2);
    movesBox.height = rows + 2;
    moves.content = paint(moveRows(figured.moves, rows));
  }

  function drawPanel(full: boolean, figured: Figures): void {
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
    const fits = boardFits();
    const big = fits && wanted === "board";
    const full = big || (renderer.width >= FULL_WIDTH && renderer.height >= FULL_HEIGHT);
    stage.visible = big;
    aside.visible = big;
    transcript.visible = !big;
    panel.visible = !big;
    prompt.border = full;
    prompt.paddingLeft = full ? 1 : 0;
    keys.visible = full;
    keys.content = [
      ...(big ? [] : ["PgUp/PgDn scroll"]),
      ...(fits ? ["Ctrl+T view"] : []),
      "Ctrl+C quit",
    ].join(" · ");
    // The whole help does not fit beside the big board.
    input.placeholder = big ? "Type a move, or / for commands" : view.help;
    status.height = view.statusHeight();
    status.content = view.status();
    drawMenu(full);
    const figured = view.figures();
    if (big) drawBoardView(figured);
    else {
      log.content = paint(view.transcript());
      drawPanel(full, figured);
    }
  }

  function newGame(): void {
    session?.match.dispose();
    session = newSession();
    view = createGameView(session);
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

  function copyFor(shown: GameView) {
    return (text: string, what: string): void => {
      const done = (result: CopyResult) => {
        // The game it was copied from may have been left, or the program.
        if (shown !== view || renderer.isDestroyed) return;
        shown.copied(
          {
            copied: `${what} copied to the clipboard.`,
            terminal: `${what} sent to the terminal's clipboard.`,
            failed: `Could not copy the ${what} to the clipboard.`,
          }[result],
        );
        draw();
      };
      void copy(text).then(done, () => done("failed"));
    };
  }

  function submit(text: string): void {
    const shown = view;
    let quit = false;
    shown.submit(text, {
      newGame,
      copy: copyFor(shown),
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
    if (key.ctrl && key.name === "t") {
      if (!boardFits()) return;
      wanted = wanted === "board" ? "transcript" : "board";
      draw();
      return;
    }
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
