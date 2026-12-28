/**
 * A stand-in for a UCI engine. Its first argument is a file where it writes what it is sent; the
 * others are `key=value` settings: `moves` (what it answers, instead of following a game) and `fault`
 * (`crash`, `hang`, `crash-once`, `hang-once` or `stubborn`, which ignores `quit` and the end of its input).
 */
import { appendFileSync, existsSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const [log = "", ...rest] = process.argv.slice(2);
const settings = new Map(rest.map((part) => part.split("=") as [string, string]));
/** A game to play, a move for each ply, unless `moves` says what to answer instead. */
const GAME = ["e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "g8f6"];
const answer = settings.get("moves");
/** Moves of the last position it was told. */
let ply = 0;
const fault = settings.get("fault");

const say = (line: string) => process.stdout.write(`${line}\n`);
appendFileSync(log, `pid ${process.pid}\n`);
if (fault === "stubborn") setInterval(() => undefined, 1000);

createInterface({ input: process.stdin }).on("line", (line) => {
  appendFileSync(log, `${line}\n`);
  if (line === "uci") {
    say("id name Fake 1");
    say("option name Skill Level type spin default 20 min 0 max 20");
    say("option name UCI_LimitStrength type check default false");
    say("option name Style type combo default Normal var Solid var Normal");
    say("option name SyzygyPath type string default <empty>");
    say("option name Clear Hash type button");
    say("uciok");
  } else if (line === "isready") say("readyok");
  else if (line.startsWith("position")) ply = line.split(" moves ")[1]?.split(" ").length ?? 0;
  else if (line.startsWith("go")) {
    say("info depth 1 score cp 900 pv e7e5");
    if (fault === "hang") return;
    if (fault === "hang-once" && !existsSync(`${log}.hung`)) {
      writeFileSync(`${log}.hung`, "");
      return;
    }
    if (fault === "crash") process.exit(1);
    if (fault === "crash-once" && !existsSync(`${log}.crashed`)) {
      writeFileSync(`${log}.crashed`, "");
      process.exit(1);
    }
    say(`bestmove ${answer ?? GAME[ply]} ponder a2a3`);
  } else if (line === "quit" && fault !== "stubborn") process.exit(0);
});
