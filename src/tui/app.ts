import {
  BoxRenderable,
  type CliRenderer,
  InputRenderable,
  InputRenderableEvents,
  type MouseEvent,
  ScrollBoxRenderable,
  TextRenderable,
} from "@opentui/core";
import { BIG_BOARD, bigBoardText, boardText, SMALL_BOARD, squareAt } from "./board.ts";
import { systemClipboard, type CopyResult, type CopyText } from "./clipboard.ts";
import { createMatchCenter, MATCH_CENTER } from "./match-center.ts";
import { figureLines, menuText, moveRows, paint, sideLine, tallyLines } from "./paint.ts";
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
  /** Gives up what every game shares, such as a running engine, as the interface closes. */
  close?: () => void;
  /** Called once, with the game that was on screen, as the interface closes. */
  onLeave?: (session: Session) => void;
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
/** How long a first Ctrl+C waits for the second one. */
const QUIT_WINDOW_MS = 2000;
/** Moves in sight beside the big board; the rest are a scroll away. */
const MOVE_ROWS = 4;

/** What the panel takes besides its board: its border and a space on each side. */
const PANEL_FRAME = 4;
/** The panel draws the big board only if it leaves this many columns to the transcript. */
const TRANSCRIPT_WIDTH = 72;
const BORDER = "#3b4261";
const ACCENT = "#7dcfff";

/**
 * What the renderer given to {@link mountApp} has to be created with: the app handles Ctrl+C itself,
 * so that one press never leaves it.
 */
export const RENDERER_OPTIONS = { exitOnCtrlC: false } as const;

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
  // Dragging over a board would otherwise select its text.
  const bigBoard = new TextRenderable(ctx, { ...BIG_BOARD, selectable: false });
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
  // Both follow what is new, unless the user has scrolled up.
  const following = () => {
    const box = new ScrollBoxRenderable(ctx, {
      flexGrow: 1,
      stickyScroll: true,
      stickyStart: "bottom",
    });
    // A click on it would otherwise take the keyboard from the input.
    box.focusable = false;
    return box;
  };
  const movesBox = titled("Moves");
  const moveList = following();
  const moves = new TextRenderable(ctx, { content: "" });
  // The conversation takes the rows that the rest of the column leaves.
  const chatBox = titled("Chat");
  chatBox.flexGrow = 1;
  chatBox.flexShrink = 1;
  const chat = following();
  // A header and a body for each message, so that wrapped lines keep the indentation.
  const messages: { header: TextRenderable; body: TextRenderable }[] = [];
  const tally = new TextRenderable(ctx, { content: "", flexShrink: 0 });
  // Under the match center, which takes the whole width: the status and the input.
  const below = new BoxRenderable(ctx, { flexDirection: "column", flexShrink: 0, visible: false });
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
  const board = new TextRenderable(ctx, { ...SMALL_BOARD, flexShrink: 0, selectable: false });
  const bottom = new TextRenderable(ctx, { content: "", height: 1, flexShrink: 0 });
  const figures = new TextRenderable(ctx, { content: "", marginTop: 1, flexShrink: 0 });

  const center = createMatchCenter(ctx, { border: BORDER, title: ACCENT });
  transcript.add(log);
  prompt.add(input);
  moveList.add(moves);
  movesBox.add(moveList);
  chatBox.add(chat);
  for (const part of [movesBox, chatBox, tally]) aside.add(part);
  for (const part of [opponent, bigBoard, player]) stage.add(part);
  for (const part of [aside, transcript, status, menu, prompt, keys]) talk.add(part);
  for (const part of [top, board, bottom, figures]) panel.add(part);
  main.add(stage);
  main.add(talk);
  main.add(panel);
  screen.add(new TextRenderable(ctx, { content: title, flexShrink: 0 }));
  screen.add(center.box);
  screen.add(main);
  screen.add(below);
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

  /** Whether this game, on this terminal, has a view other than the transcript. */
  const boardFits = () => {
    const room = session.human
      ? { width: BOARD_VIEW_WIDTH, height: BOARD_VIEW_HEIGHT }
      : MATCH_CENTER;
    return renderer.width >= room.width && renderer.height >= room.height;
  };

  /**
   * The status, menu, input and keys sit beside the board, or under the match center, which needs
   * the whole width.
   */
  function place(under: boolean): void {
    const parts = [status, menu, prompt, keys];
    const home = under ? below : talk;
    if (status.parent === home) return;
    for (const part of parts) {
      part.parent?.remove(part);
      home.add(part);
    }
    input.focus();
  }

  function drawChat(said: Figures["chat"]): void {
    for (const [index, { header, body }] of said.entries()) {
      let shown = messages[index];
      if (!shown) {
        shown = {
          header: new TextRenderable(ctx, { content: "", marginTop: index > 0 ? 1 : 0 }),
          body: new TextRenderable(ctx, { content: "", marginLeft: 2 }),
        };
        messages.push(shown);
        chat.add(shown.header);
        chat.add(shown.body);
      }
      shown.header.content = paint([header]);
      shown.body.content = paint(body);
      shown.body.visible = body.length > 0;
    }
    // Those of a game that was left.
    for (const { header, body } of messages.splice(said.length)) {
      header.destroy();
      body.destroy();
    }
  }

  /** The sides as they sit at the board: the user's at the bottom. */
  function seats({ user, white, black }: Figures): [Figures["white"], Figures["black"]] {
    return user === "black" ? [white, black] : [black, white];
  }

  function drawBoardView(figured: Figures): void {
    const { fen } = session.match.snapshot().game;
    bigBoard.content = bigBoardText(fen, figured.lastMove, figured.user, figured.picked);
    const [above, below] = seats(figured);
    opponent.content = paint([sideLine(above)]);
    player.content = paint([sideLine(below)]);
    // Two borders and at least one move.
    movesBox.height = Math.max(1, Math.min(MOVE_ROWS, Math.ceil(figured.moves.length / 2))) + 2;
    moves.content = paint(moveRows(figured.moves));
    // An engine says nothing, but a warning still goes there.
    chatBox.visible = view.talks || figured.chat.length > 0;
    drawChat(figured.chat);
    const lines = tallyLines(figured, renderer.width - BIG_BOARD.width - 2);
    tally.height = lines.length;
    tally.content = paint(lines);
  }

  function drawPanel(full: boolean, figured: Figures): void {
    // Two models take all the rows of the smallest terminal that shows this panel.
    const numbered = session.human !== undefined || renderer.height > FULL_HEIGHT;
    // The big board needs the title, the border, both names and the figures to fit around it.
    const rows = 1 + 2 + 2 + BIG_BOARD.height + 1 + figureLines(figured, 0).length;
    // The columns beside it are the two of the gap and the transcript.
    const drawn =
      renderer.width >= BIG_BOARD.width + PANEL_FRAME + 2 + TRANSCRIPT_WIDTH &&
      renderer.height >= rows;
    const size = drawn ? BIG_BOARD : SMALL_BOARD;
    panel.border = full;
    panel.width = size.width + (full ? PANEL_FRAME : 0);
    panel.paddingLeft = full ? 1 : 0;
    for (const part of [top, bottom, figures]) part.visible = full;
    board.width = size.width;
    board.height = size.height;
    const { fen } = session.match.snapshot().game;
    board.content = (drawn ? bigBoardText : boardText)(
      fen,
      figured.lastMove,
      figured.user,
      figured.picked,
    );
    const [above, below] = seats(figured);
    top.content = paint([sideLine(above)]);
    bottom.content = paint([sideLine(below)]);
    figures.marginTop = numbered ? 1 : 0;
    figures.content = paint(figureLines(figured, size.width, numbered));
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
      center.box.visible = false;
      below.visible = false;
      notice.content = `Enlarge the terminal to ${MIN_WIDTH}x${MIN_HEIGHT} or more.`;
      return;
    }
    const fits = boardFits();
    const other = fits && wanted === "board";
    const big = other && session.human !== undefined;
    const watching = other && !big;
    const full = other || (renderer.width >= FULL_WIDTH && renderer.height >= FULL_HEIGHT);
    place(watching);
    main.visible = !watching;
    center.box.visible = watching;
    below.visible = watching;
    stage.visible = big;
    aside.visible = big;
    transcript.visible = !other;
    panel.visible = !other;
    prompt.border = full;
    // On the border, so that it takes no row.
    prompt.title = full ? view.hint(input.value) : "";
    prompt.paddingLeft = full ? 1 : 0;
    // A pending exit is said even where the keys do not fit.
    keys.visible = full || quitting !== undefined;
    const others = [...(fits ? ["Ctrl+T view"] : []), "Ctrl+C quit"].join(" · ");
    const scroll = `PgUp/PgDn scroll · ${others}`;
    // The column beside the big board can be too narrow to name every key.
    keys.content = big && scroll.length > renderer.width - BIG_BOARD.width - 2 ? others : scroll;
    if (quitting !== undefined) keys.content = "Press Ctrl+C again to exit";
    // The whole help does not fit beside the big board.
    const short = view.talks ? "Move, message or / for commands" : "Move or / for commands";
    input.placeholder = big ? short : view.help;
    const figured = view.figures();
    // The cards already count the rejections that follow a result.
    const result = watching && figured.over;
    const state = view.status();
    // A result keeps its line, below the one of a copy if there is one.
    const lines = result ? view.statusHeight() - 2 : view.statusHeight();
    status.height = lines;
    status.content = result ? state.split("\n").slice(0, lines).join("\n") : state;
    drawMenu(full);
    if (big) drawBoardView(figured);
    else if (watching) {
      const { fen } = session.match.snapshot().game;
      // The header, the status, the menu, the input with its border and the keys.
      const taken = 1 + lines + view.commands(input.value).length + 3 + 1;
      const height = renderer.height - taken;
      center.update(figured, fen, renderer.width, height, renderer.height);
    } else {
      log.content = paint(view.transcript());
      drawPanel(full, figured);
    }
  }

  function newGame(): void {
    session?.match.dispose();
    session?.close?.();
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
    // Whatever was being read further up, the answer to this line comes at the end.
    chat.scrollTo(chat.scrollHeight);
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

  /** Set from a first Ctrl+C until it expires or another key follows. */
  let quitting: ReturnType<typeof setTimeout> | undefined;

  function disarm(): void {
    clearTimeout(quitting);
    quitting = undefined;
    draw();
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
  /** Passes a left click on `shown` to the game, as a square of the board drawn in it. */
  const clickable = (shown: TextRenderable) => {
    shown.onMouseDown = (event: MouseEvent) => {
      if (event.button !== 0) return;
      // The panel draws either board.
      const size = shown.width === BIG_BOARD.width ? BIG_BOARD : SMALL_BOARD;
      const side = session.human?.color;
      view.click(squareAt(event.x - shown.x, event.y - shown.y, size, side));
      draw();
    };
  };
  clickable(bigBoard);
  clickable(board);
  renderer.on("resize", draw);
  renderer.keyInput.on("keypress", (key) => {
    if (key.ctrl && key.name === "c") {
      if (quitting !== undefined) return renderer.destroy();
      quitting = setTimeout(disarm, QUIT_WINDOW_MS);
      input.value = "";
      chosen = 0;
      draw();
      return;
    }
    if (quitting !== undefined) disarm();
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
    } else if (key.name === "pageup" || key.name === "pagedown") {
      const pages = key.name === "pageup" ? -1 : 1;
      const shown = stage.visible ? chat : transcript;
      if (center.box.visible) center.scroll(pages);
      else shown.scrollBy(pages * shown.height);
    }
  });
  // Keeps the seconds of a request moving while nothing else happens.
  const clock = setInterval(() => {
    const { activity, replying } = session.match.snapshot();
    if (activity || replying) draw();
  }, 1000);
  renderer.once("destroy", () => {
    clearInterval(clock);
    clearTimeout(quitting);
    session.match.dispose();
    // After the last line has been written, which may have failed.
    options.onLeave?.(session);
    session.close?.();
    options.close?.();
  });
  input.focus();
  newGame();
}
