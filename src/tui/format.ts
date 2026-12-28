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
  // Over the limit, what was sent is a query rather than a move.
  const whole = unread || rejection.reason === "query_limit";
  const reason = unread ? "no readable move" : rejection.reason.replaceAll("_", " ");
  const sent = input === undefined ? "" : shorten(input);
  return {
    ...(sent && { call: whole ? sent : `play_move(${sent})` }),
    reason: `${reason}${left}${listed && rejection.attemptsLeft !== 0 ? " · legal moves sent" : ""}`,
  };
}

function parsed(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const listOf = (value: unknown) => (Array.isArray(value) ? value.map(String) : []);

/** A query as the transcript tells it: the call, and the gist of what the model was answered. */
export function queryText(
  name: string,
  args: string,
  result: string,
): { call: string; answer: string; failed: boolean } {
  const { square, moves } = parsed(args);
  const given =
    typeof square === "string" ? square : Array.isArray(moves) ? listOf(moves).join(" ") : "";
  const call = `${name}(${shorten(given)})`;
  const answer = parsed(result);
  if (answer["status"] !== "ok")
    return { call, answer: shorten(String(answer["error"])), failed: true };
  if (name === "get_legal_moves") {
    const count = listOf(answer["legal_moves"]).length;
    return { call, answer: `${count} ${count === 1 ? "move" : "moves"}`, failed: false };
  }
  if (name === "get_attackers") {
    const by = parsed(JSON.stringify(answer["attacked_by"] ?? {}));
    const side = (color: Color) => listOf(by[color]).join(" ") || "none";
    return { call, answer: `white: ${side("white")} · black: ${side("black")}`, failed: false };
  }
  const illegal = answer["illegal_move"];
  if (typeof illegal === "string") {
    return { call, answer: `${shorten(illegal)} is illegal`, failed: true };
  }
  const { kind, reason } = parsed(JSON.stringify(answer["result"] ?? {}));
  const reached =
    typeof kind === "string"
      ? [kind, reason]
          .filter((part) => typeof part === "string")
          .join(": ")
          .replaceAll("_", " ")
      : `${String(answer["fen"]).split(" ")[1] === "w" ? "white" : "black"} to move`;
  return { call, answer: `${reached}${answer["check"] && !kind ? ", check" : ""}`, failed: false };
}

/** What to tell the user when the move they typed is refused. */
export function refusal(input: string, rejection: Rejected): string {
  return rejection.reason === "promotion_required"
    ? `Name the new piece, for example ${input.replace(/(\s*e\.p\.)?[+#!?.]*$/, "")}=Q`
    : `Not a legal move: ${input}`;
}

/** The result of a game, from the point of view of the user, or of nobody without `user`. */
export function resultText(outcome: Outcome, user?: Color): string {
  if (outcome.kind === "move_limit") return "No result: the move limit was reached";
  if (outcome.kind === "draw") return `Draw: ${outcome.reason.replaceAll("_", " ")}`;
  const how = {
    checkmate: "by checkmate",
    resignation: "by resignation",
    illegal_attempts: "by illegal attempts",
  }[outcome.kind];
  if (!user) return `${SIDE[outcome.winner]} wins ${how}`;
  return `${outcome.winner === user ? "You win" : "You lose"} ${how}`;
}
