import type { Color, Outcome, Rejected } from "../core/index.ts";

/** How each side is called on screen. */
export const SIDE: Record<Color, string> = { white: "White", black: "Black" };

/** The model wrote it: keep it to one short, printable line. */
function shorten(input: string): string {
  const characters = Array.from(
    input
      .replace(/\s+/g, " ")
      .replace(/[\p{Cc}\p{Cf}]/gu, "")
      .trim(),
  );
  return characters.length > 60 ? `${characters.slice(0, 60).join("")}…` : characters.join("");
}

/**
 * A refused attempt as the transcript tells it: the call, if anything was sent, and why not. With
 * `listed`, it also says that the model got the legal moves, unless it has no attempt left to use
 * them.
 */
export function attemptText(
  rejection: Rejected,
  input?: string,
  listed = false,
): { call?: string; reason: string } {
  const left =
    rejection.attemptsLeft === undefined
      ? ""
      : `, ${rejection.attemptsLeft} ${rejection.attemptsLeft === 1 ? "attempt" : "attempts"} left`;
  // `no_move` also covers calls that could not be read, which come with the whole call.
  const unread = rejection.reason === "no_move";
  const reason = unread ? "no readable move" : rejection.reason.replaceAll("_", " ");
  const sent = input === undefined ? "" : shorten(input);
  return {
    ...(sent && { call: unread ? sent : `play_move(${sent})` }),
    reason: `${reason}${left}${listed && rejection.attemptsLeft !== 0 ? " · legal moves sent" : ""}`,
  };
}

/** What to tell the user when the move they typed is refused. */
export function refusal(input: string, rejection: Rejected): string {
  return rejection.reason === "promotion_required"
    ? `Name the new piece, for example ${input.replace(/(\s*e\.p\.)?[+#!?.]*$/, "")}=Q`
    : `Not a legal move: ${input}`;
}

/** The result of a game, from the point of view of the user, who plays white, unless `watching`. */
export function resultText(outcome: Outcome, watching = false): string {
  if (outcome.kind === "move_limit") return "No result: the move limit was reached";
  if (outcome.kind === "draw") return `Draw: ${outcome.reason.replaceAll("_", " ")}`;
  const how = {
    checkmate: "by checkmate",
    resignation: "by resignation",
    illegal_attempts: "by illegal attempts",
  }[outcome.kind];
  if (watching) return `${SIDE[outcome.winner]} wins ${how}`;
  return `${outcome.winner === "white" ? "You win" : "You lose"} ${how}`;
}
