/** A UCI engine as a child process: it is started, set up, asked for moves and stopped. */
import { type ChildProcessByStdio, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";

/** A value of an option of an engine, as written in the configuration. */
export type UciValue = string | number | boolean;

/** How far an engine searches for each move. */
export type SearchLimit = { movetimeMs: number } | { depth: number } | { nodes: number };

/** How to run an engine. */
export interface UciEngineSettings {
  /** The program, by its path or its name on the `PATH`. */
  command: string;
  /** Its arguments. */
  args?: readonly string[];
  /** Sent with `setoption`, once the engine has said which options it has. */
  options?: Readonly<Record<string, UciValue>>;
  limit: SearchLimit;
  /**
   * Longest wait for an engine that says nothing. With a time limit per move, it is the longest wait
   * beyond that time.
   */
  timeoutMs: number;
}

/** A position, as the moves that led to it, so that the engine knows about repetitions. */
export interface UciPosition {
  /** The position the game started from. */
  fen: string;
  /** The moves played since, in UCI notation. */
  moves: readonly string[];
  /** The first position asked of this game, so that nothing is carried over from another. */
  newGame: boolean;
}

/**
 * One engine, kept running between moves. A failure or a cancelled search stops its process, and the
 * next search starts a new one.
 */
export interface UciEngine {
  /** What the engine calls itself, if it does. */
  readonly name: string | undefined;
  /**
   * The options it was given, without those that take text: they usually hold paths of this
   * computer, which saved games must not have.
   */
  readonly savedOptions: Readonly<Record<string, UciValue>>;
  /**
   * Asks for a move. Only one search at a time.
   *
   * @returns What follows `bestmove`, which the caller has to check.
   * @throws {@link UciError} When the engine cannot be started, stops or takes too long.
   * @throws The reason of `signal` when it aborts.
   */
  bestMove(position: UciPosition, signal: AbortSignal): Promise<string>;
  /** Stops the process. Safe to call twice. */
  close(): void;
}

/** The engine cannot be used. The message says why. */
export class UciError extends Error {
  override readonly name = "UciError";
}

/** How long an engine is given to leave after `quit`, before it is killed. */
const QUIT_MS = 500;

const STANDARD_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

/** The words of a `go` command for a limit. */
function goCommand(limit: SearchLimit): string {
  if ("movetimeMs" in limit) return `go movetime ${limit.movetimeMs}`;
  return "depth" in limit ? `go depth ${limit.depth}` : `go nodes ${limit.nodes}`;
}

/** A limit as the user is told about it. */
export function describeLimit(limit: SearchLimit): string {
  if ("movetimeMs" in limit) return `${limit.movetimeMs} ms per move`;
  return "depth" in limit ? `depth ${limit.depth}` : `${limit.nodes} nodes`;
}

/** What an `option` line of the engine declares. */
interface Declared {
  name: string;
  type: string;
  min?: number;
  max?: number;
  choices: string[];
}

function readOption(line: string): Declared | undefined {
  const found = /^option name (.+?) type (\S+)(.*)$/.exec(line);
  if (!found) return undefined;
  const [, name = "", type = "", rest = ""] = found;
  const number = (key: string) => {
    const value = new RegExp(`\\b${key} (-?\\d+)`).exec(rest)?.[1];
    return value === undefined ? undefined : Number(value);
  };
  const min = number("min");
  const max = number("max");
  const choices = [...rest.matchAll(/\bvar (.+?)(?= var |$)/g)].map((match) => match[1] ?? "");
  return {
    name,
    type,
    choices,
    ...(min !== undefined && { min }),
    ...(max !== undefined && { max }),
  };
}

/** Says what is wrong with a value, which engines would ignore without a word. */
function wrong(option: Declared, value: UciValue): string | undefined {
  // A line break would be read as another command.
  if (/[\r\n]/.test(String(value))) return "must be a single line";
  if (option.type === "check") {
    return typeof value === "boolean" ? undefined : "must be true or false";
  }
  if (option.type === "spin") {
    const { min = -Infinity, max = Infinity } = option;
    const fits = Number.isInteger(value) && Number(value) >= min && Number(value) <= max;
    return typeof value === "number" && fits
      ? undefined
      : `must be an integer from ${min} to ${max}`;
  }
  if (option.type === "combo") {
    return option.choices.includes(String(value))
      ? undefined
      : `must be one of ${option.choices.join(", ")}`;
  }
  if (option.type === "string") return typeof value === "string" ? undefined : "must be text";
  return "is a button, which cannot be set";
}

/** A running process that has done the handshake. */
interface Running {
  send(line: string): void;
  /**
   * Reads lines until `done` accepts one. Rejects when the process is gone, on silence for
   * `silenceMs`, after `totalMs` or when `signal` aborts.
   */
  until(
    done: (line: string) => boolean,
    wait: { silenceMs?: number; totalMs?: number },
    signal?: AbortSignal,
  ): Promise<string>;
  alive(): boolean;
  stop(): void;
}

function launch({ command, args = [] }: UciEngineSettings): Running {
  const failed = (why: string) => new UciError(`The engine "${command}" ${why}`);
  let child: ChildProcessByStdio<Writable, Readable, null>;
  try {
    child = spawn(command, [...args], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
  } catch (cause) {
    throw new UciError(`The engine "${command}" cannot be started`, { cause });
  }
  let gone: UciError | undefined;
  /** Lines nobody has waited for yet. */
  const lines: string[] = [];
  let wake: (() => void) | undefined;
  const kill = () => void child.kill("SIGKILL");
  // So that no engine outlives a program that leaves without stopping it.
  process.once("exit", kill);
  const end = (error: UciError) => {
    gone ??= error;
    process.removeListener("exit", kill);
    wake?.();
  };
  child.on("error", () => end(failed("cannot be started")));
  child.on("close", () => end(failed("stopped unexpectedly")));
  // Writing to a process that is gone fails; `close` already says it.
  child.stdin.on("error", () => undefined);
  createInterface({ input: child.stdout }).on("line", (line) => {
    lines.push(line.trim());
    wake?.();
  });

  const send = (line: string) => {
    if (!gone) child.stdin.write(`${line}\n`);
  };

  return {
    send,
    alive: () => !gone,
    until(done, { silenceMs, totalMs }, signal) {
      return new Promise((resolve, reject) => {
        let silence: ReturnType<typeof setTimeout> | undefined;
        const late = () => finish(() => reject(failed("did not answer in time")));
        const total = totalMs === undefined ? undefined : setTimeout(late, totalMs);
        const listen = () => {
          clearTimeout(silence);
          if (silenceMs !== undefined) silence = setTimeout(late, silenceMs);
        };
        const aborted = () => finish(() => reject(signal?.reason as Error));
        function finish(settle: () => void) {
          clearTimeout(silence);
          clearTimeout(total);
          signal?.removeEventListener("abort", aborted);
          wake = undefined;
          settle();
        }
        const read = () => {
          listen();
          for (let line = lines.shift(); line !== undefined; line = lines.shift()) {
            if (done(line)) return finish(() => resolve(line));
          }
          if (gone) finish(() => reject(gone!));
        };
        if (signal?.aborted) return aborted();
        signal?.addEventListener("abort", aborted, { once: true });
        wake = read;
        read();
      });
    },
    stop() {
      if (gone) return;
      send("quit");
      child.stdin.end();
      const timer = setTimeout(kill, QUIT_MS);
      child.once("close", () => clearTimeout(timer));
    },
  };
}

/**
 * Starts an engine, checks its options and sets them.
 *
 * @throws {@link UciError} When it cannot be started, does not speak UCI or does not take an option.
 */
export async function startUciEngine(settings: UciEngineSettings): Promise<UciEngine> {
  const { command, options = {}, limit, timeoutMs } = settings;
  let running: Running | undefined;
  let name: string | undefined;
  let saved: Record<string, UciValue> = {};
  let closed = false;

  async function start(signal?: AbortSignal): Promise<Running> {
    const engine = launch(settings);
    running = engine;
    const declared = new Map<string, Declared>();
    engine.send("uci");
    await engine.until(
      (line) => {
        if (line.startsWith("id name ")) name = line.slice("id name ".length);
        const option = readOption(line);
        // Names of options are not case sensitive.
        if (option) declared.set(option.name.toLowerCase(), option);
        return line === "uciok";
      },
      { totalMs: timeoutMs },
      signal,
    );
    saved = {};
    for (const [key, value] of Object.entries(options)) {
      const option = declared.get(key.toLowerCase());
      if (!option) throw new UciError(`The engine "${command}" has no option "${key}"`);
      const problem = wrong(option, value);
      if (problem) throw new UciError(`The option "${key}" of "${command}" ${problem}`);
      if (option.type !== "string") saved[key] = value;
      engine.send(`setoption name ${option.name} value ${value}`);
    }
    engine.send("isready");
    await engine.until((line) => line === "readyok", { totalMs: timeoutMs }, signal);
    return engine;
  }

  /** Stops `engine`, unless another one has taken its place. */
  function drop(engine = running): void {
    engine?.stop();
    if (running === engine) running = undefined;
  }

  try {
    await start();
  } catch (error) {
    drop();
    throw error;
  }

  return {
    get name() {
      return name;
    },
    get savedOptions() {
      return saved;
    },
    async bestMove({ fen, moves, newGame }, signal) {
      if (closed) throw new UciError(`The engine "${command}" was closed`);
      signal.throwIfAborted();
      let engine = running?.alive() ? running : undefined;
      // At once, not when the search rejects: the next one may be asked for before that.
      const cancel = () => drop(engine);
      signal.addEventListener("abort", cancel, { once: true });
      try {
        if (!engine) {
          const starting = start(signal);
          engine = running;
          await starting;
        }
        if (!engine) throw new UciError(`The engine "${command}" cannot be started`);
        if (newGame) {
          engine.send("ucinewgame");
          engine.send("isready");
          await engine.until((line) => line === "readyok", { totalMs: timeoutMs }, signal);
        }
        const from = fen === STANDARD_FEN ? "startpos" : `fen ${fen}`;
        const played = moves.length > 0 ? ` moves ${moves.join(" ")}` : "";
        engine.send(`position ${from}${played}`);
        engine.send(goCommand(limit));
        const answer = await engine.until(
          (line) => line.startsWith("bestmove"),
          "movetimeMs" in limit
            ? { totalMs: limit.movetimeMs + timeoutMs }
            : { silenceMs: timeoutMs },
          signal,
        );
        return answer.split(/\s+/)[1] ?? "";
      } catch (error) {
        // Whatever it is doing now is not wanted.
        drop(engine);
        throw error;
      } finally {
        signal.removeEventListener("abort", cancel);
      }
    },
    close() {
      closed = true;
      drop();
    },
  };
}
