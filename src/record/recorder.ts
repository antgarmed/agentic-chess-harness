import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, truncateSync } from "node:fs";
import { basename, join } from "node:path";
import type { Color, Match, MatchEvent } from "../core/index.ts";
import { ProviderError, type ModelProvider } from "../llm/index.ts";
import { type GameHeader, type GameLine, LOG_VERSION } from "./format.ts";
import type { SavedGame } from "./load.ts";
import { lockGame } from "./lock.ts";

/** Where and what to record. */
export interface RecorderOptions {
  /** Folder of the game files. Created when the first one is written. */
  directory: string;
  /** What identifies the game. It goes in the first line. */
  header: GameHeader;
  /** Goes on with this file instead of starting one. `header` then only gives the version. */
  resume?: Pick<SavedGame, "path" | "size" | "release">;
}

/**
 * Writes one game to a JSONL file, each line as it happens.
 *
 * The file is created with the first accepted move or the first request to the model, so a game
 * that is left untouched leaves nothing. It is claimed with a lock until {@link GameRecorder.close}
 * or the end of the process. Recording never fails the game: after the first write
 * error it stops, so that the file has no gaps, and {@link GameRecorder.failure} tells why.
 */
export interface GameRecorder {
  /**
   * Records what goes through `provider`. A request holds only the messages that are new since the
   * previous one, so call this once for each conversation. Its lines carry `color`, to tell the
   * sides apart.
   *
   * @param recorded - Messages of a resumed conversation that are already in the file.
   */
  provider(provider: ModelProvider, color: Color, recorded?: number): ModelProvider;
  /** Records the moves, rejections, messages, comments and result of `match`. Call it before it starts. */
  watch(match: Match): void;
  /** The error that stopped the recording, if any. */
  failure(): Error | undefined;
  /** The name of the file, or `undefined` while there is none or if it could not be kept whole. */
  id(): string | undefined;
  /** Gives the file up, once nothing more will be recorded. */
  close(): void;
}

/** Creates the recorder of one game. Nothing is written yet. */
export function createGameRecorder(options: RecorderOptions): GameRecorder {
  const { directory, header, resume } = options;
  const started = new Date().toISOString();
  // Windows does not allow colons in file names.
  const stamp = started.replace(/\.\d+Z$/, "Z").replaceAll(":", "-");
  const path = resume?.path ?? join(directory, `${stamp}-${randomUUID().slice(0, 4)}.jsonl`);
  let release = resume?.release;
  /** Lines held back until there is something worth a file. */
  let pending: string[] | undefined = resume ? undefined : [];
  let failure: Error | undefined;

  function write({ type, ...data }: GameLine, time = new Date().toISOString()): void {
    if (failure) return;
    try {
      const line = `${JSON.stringify({ type, time, ...data })}\n`;
      if (pending) {
        pending.push(line);
        if (type !== "move_played" && type !== "model_request") return;
        mkdirSync(directory, { recursive: true, mode: 0o700 });
        release = lockGame(path);
        appendFileSync(path, pending.join(""), { mode: 0o600 });
        pending = undefined;
      } else {
        appendFileSync(path, line);
      }
    } catch (thrown) {
      failure = thrown instanceof Error ? thrown : new Error(String(thrown));
    }
  }

  const { version, fen, white, black, maxMoves } = header;
  if (resume) {
    try {
      // A line cut off when the program was stopped would break the one that follows.
      truncateSync(path, resume.size);
    } catch (thrown) {
      failure = thrown instanceof Error ? thrown : new Error(String(thrown));
    }
    write({ type: "game_resumed", version });
  } else {
    write(
      {
        type: "game_started",
        v: LOG_VERSION,
        version,
        fen,
        white,
        black,
        ...(maxMoves !== undefined && { maxMoves }),
      },
      started,
    );
  }

  return {
    provider(provider, color, recorded = 0) {
      // From here on, `recorded` counts the messages of the conversation already in the file.

      return {
        async complete(request, signal, onProgress) {
          const fresh = request.messages.slice(recorded);
          write({
            type: "model_request",
            color,
            // Answers of the model are already there, as `model_response`.
            messages: fresh.filter((message) => message.role !== "assistant"),
            ...(recorded === 0 && { tools: request.tools }),
          });
          recorded = request.messages.length;

          const start = performance.now();
          const ms = () => Math.round(performance.now() - start);
          let settled = false;
          // Written as soon as it happens: on quit the process may not wait for the provider.
          const cancel = () => {
            settled = true;
            write({ type: "model_error", color, code: "cancelled", ms: ms() });
          };
          signal.addEventListener("abort", cancel, { once: true });

          try {
            const response = await provider.complete(request, signal, onProgress);
            if (!settled) {
              const { text, toolCalls, providerData, usage } = response;
              write({
                type: "model_response",
                color,
                ...(text !== undefined && { text }),
                toolCalls,
                ...(providerData !== undefined && { providerData }),
                ...(usage && { usage }),
                ms: ms(),
              });
            }
            return response;
          } catch (error) {
            if (!settled) {
              write({
                type: "model_error",
                color,
                ...(error instanceof ProviderError && { code: error.code }),
                message: error instanceof Error ? error.message : String(error),
                ms: ms(),
              });
            }
            throw error;
          } finally {
            signal.removeEventListener("abort", cancel);
          }
        },
      };
    },

    watch(match) {
      let finished = false;
      match.subscribe((event: MatchEvent) => {
        const { game } = match.snapshot();
        if (event.type === "move") {
          const { san, uci } = event.move;
          write({ type: "move_played", color: event.color, san, uci, fen: game.fen });
        } else if (event.type === "rejected") {
          const { reason, attemptsLeft } = event.rejection;
          write({
            type: "move_rejected",
            color: event.color,
            ...(event.input !== undefined && { input: event.input }),
            reason,
            ...(attemptsLeft !== undefined && { attemptsLeft }),
          });
        } else if (event.type === "query") {
          const { color, name, arguments: args, result } = event;
          write({ type: "tool_call", color, name, arguments: args, result });
        } else if (event.type === "message") {
          write({ type: "chat", color: event.color, text: event.text });
        } else if (event.type === "comment") {
          write({ type: "comment", color: event.color, text: event.text });
        }
        if (game.outcome && !finished) {
          finished = true;
          write({ type: "game_finished", outcome: game.outcome, fen: game.fen });
        }
      });
    },

    failure: () => failure,
    id: () => (pending || failure ? undefined : basename(path, ".jsonl")),
    close: () => release?.(),
  };
}
