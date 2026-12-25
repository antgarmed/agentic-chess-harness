/** The view of a game between two models: a card for each side, the board and what they say. */
import { BoxRenderable, type RenderContext, TextRenderable } from "@opentui/core";
import { BIG_BOARD, bigBoardText, boardText } from "./board.ts";
import { paint } from "./paint.ts";
import type { Line } from "./text.ts";
import type { Figures, Side } from "./view.ts";

/** The smallest terminal it fits in. */
export const MATCH_CENTER = { width: 80, height: 24 };

/** From this size on the pieces are drawn. */
const DRAWN = { width: 106, height: 38 };
/** The letter board, rank and file names included. */
const SMALL_BOARD = { width: 27, height: 9 };

/** The colours the view shares with the rest of the screen. */
export interface MatchCenterColors {
  border: string;
  title: string;
}

/** The components of the view. */
export interface MatchCenter {
  /** Everything it draws. */
  box: BoxRenderable;
  /**
   * Draws the game in a terminal of `width` columns.
   *
   * @param height The rows it may take, the header of the program not included.
   */
  update(figures: Figures, fen: string, width: number, height: number, rows: number): void;
}

/** Cuts `text` to one line of at most `width` characters. */
function clip(text: string, width: number): string {
  const characters = Array.from(text.replace(/\s+/g, " "));
  return characters.length > width
    ? `${characters.slice(0, width - 1).join("")}…`
    : characters.join("");
}

function state(side: Side, { over, winner, paused }: Figures): Line {
  if (over) {
    if (!winner) return [{ text: "no winner", tone: "dim" }];
    return winner === side.color
      ? [{ text: "★ wins", tone: "good", bold: true }]
      : [{ text: "lost", tone: "dim" }];
  }
  if (side.active) return [{ text: "● thinking", tone: "busy", bold: true }];
  return paused ? [{ text: "‖ paused", tone: "white" }] : [{ text: "○ waiting", tone: "dim" }];
}

function card(side: Side, figures: Figures, width: number, spaced: boolean): Line[] {
  const last = figures.moves.length - 1;
  // White moves first, so its moves are the even ones.
  const own = side.color === "white" ? last - (last % 2) : last - ((last + 1) % 2);
  const row = (label: string, value: string | number | undefined): Line => [
    { text: label, tone: "dim" },
    { text: String(value ?? "–").padStart(width - label.length) },
  ];
  return [
    [{ text: clip(side.name, width), bold: true }],
    state(side, figures),
    // The letter board leaves no row to spare.
    ...(spaced ? [[]] : []),
    row("Last move", figures.moves[own]),
    row("Rejected", side.model?.rejected),
    row("Tokens in", side.model?.inputTokens),
    row("Tokens out", side.model?.outputTokens),
    // A part of the line above, not a figure to add to it.
    row("  reasoning", side.model?.reasoningTokens),
  ];
}

/** The moves on one line, leaving out the oldest that do not fit. */
function moveList(moves: readonly string[], width: number): Line {
  const pairs: string[] = [];
  for (let index = 0; index < moves.length; index += 2) {
    pairs.push(`${index / 2 + 1}. ${moves.slice(index, index + 2).join(" ")}`);
  }
  let text = pairs.join("  ");
  while (text.length > width && pairs.length > 1) {
    pairs.shift();
    text = `…  ${pairs.join("  ")}`;
  }
  return [{ text }];
}

/** Creates the view, empty. */
export function createMatchCenter(ctx: RenderContext, colors: MatchCenterColors): MatchCenter {
  const titled = (title: string) =>
    new BoxRenderable(ctx, {
      title,
      titleColor: colors.title,
      borderStyle: "rounded",
      borderColor: colors.border,
      paddingLeft: 1,
      paddingRight: 1,
      overflow: "hidden",
    });
  const box = new BoxRenderable(ctx, { flexDirection: "column", flexShrink: 0, visible: false });
  const top = new BoxRenderable(ctx, { flexDirection: "row", gap: 1, flexShrink: 0 });
  const cards = { white: titled("White"), black: titled("Black") };
  const texts = {
    white: new TextRenderable(ctx, { content: "" }),
    black: new TextRenderable(ctx, { content: "" }),
  };
  const board = new TextRenderable(ctx, { ...SMALL_BOARD, flexShrink: 0 });
  const game = titled("Game");
  const talk = new TextRenderable(ctx, { content: "" });

  cards.white.add(texts.white);
  cards.black.add(texts.black);
  for (const part of [cards.white, board, cards.black]) top.add(part);
  game.add(talk);
  box.add(top);
  box.add(game);

  return {
    box,
    update(figures, fen, width, height, rows) {
      const drawn = width >= DRAWN.width && rows >= DRAWN.height;
      const size = drawn ? BIG_BOARD : SMALL_BOARD;
      board.width = size.width;
      board.height = size.height;
      board.content = (drawn ? bigBoardText : boardText)(fen, figures.lastMove);
      // Two gaps around the board, and the rest shared by the cards.
      const cardWidth = Math.floor((width - size.width - 2) / 2);
      for (const color of ["white", "black"] as const) {
        cards[color].width = cardWidth;
        cards[color].height = size.height;
        texts[color].content = paint(card(figures[color], figures, cardWidth - 4, drawn));
      }
      // What the board leaves: the border, the moves, a rule and then the latest remarks.
      const space = Math.max(3, height - size.height);
      game.height = space;
      const inner = width - 4;
      const room = Math.max(0, space - 4);
      const remarks = figures.remarks
        .slice(figures.remarks.length - room)
        .map(({ name, color, text, refused }): Line => [
          { text: `${clip(name, 14).padEnd(15)}`, tone: refused ? "bad" : color, bold: true },
          { text: clip(text, inner - 15) },
        ]);
      talk.content = paint([
        moveList(figures.moves, inner),
        [{ text: "─".repeat(inner), tone: "dim" }],
        ...(figures.warning === undefined
          ? remarks
          : [[{ text: clip(`! ${figures.warning}`, inner), tone: "bad" as const }]]),
      ]);
    },
  };
}
