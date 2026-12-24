import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Color, Match, MatchEvent } from "../core/index.ts";
import { ProviderError, type ModelProvider } from "../llm/index.ts";

/** Version of the file format. It changes when an existing line changes its meaning. */
export const LOG_VERSION = 1;

/** Where and what to record. */
export interface RecorderOptions {
  /** Folder of the game files. Created when the first one is written. */
  directory: string;
  /**
   * What identifies the game, such as players, model and settings. It goes in the first line and
   * must never hold credentials.
   */
  header: Readonly<Record<string, unknown>>;
}

/**
 * Writes one game to a JSONL file, each line as it happens.
 *
 * The file is created with the first accepted move or the first request to the model, so a game
 * that is left untouched leaves nothing. Recording never fails the game: after the first write
 * error it stops, so that the file has no gaps, and {@link GameRecorder.failure} tells why.
 */
export interface GameRecorder {
  /**
   * Records what goes through `provider`. A request holds only the messages that are new since the
   * previous one, so call this once for each conversation. Its lines carry `color`, to tell the
   * sides apart.
   */
  provider(provider: ModelProvider, color: Color): ModelProvider;
  /** Records the moves, rejections, comments and result of `match`. Call it before it starts. */
  watch(match: Match): void;
  /** The error that stopped the recording, if any. */
  failure(): Error | undefined;
}

/** Creates the recorder of one game. Nothing is written yet. */
export function createGameRecorder({ directory, header }: RecorderOptions): GameRecorder {
  const started = new Date().toISOString();
  // Windows does not allow colons in file names.
  const stamp = started.replace(/\.\d+Z$/, "Z").replaceAll(":", "-");
  const path = join(directory, `${stamp}-${randomUUID().slice(0, 4)}.jsonl`);
  /** Lines held back until there is something worth a file. */
  let pending: string[] | undefined = [];
  let failure: Error | undefined;

  function write(type: string, data: Readonly<Record<string, unknown>>, time?: string): void {
    if (failure) return;
    try {
      const line = `${JSON.stringify({ type, time: time ?? new Date().toISOString(), ...data })}\n`;
      if (pending) {
        pending.push(line);
        if (type !== "move_played" && type !== "model_request") return;
        mkdirSync(directory, { recursive: true, mode: 0o700 });
        appendFileSync(path, pending.join(""), { mode: 0o600 });
        pending = undefined;
      } else {
        appendFileSync(path, line);
      }
    } catch (thrown) {
      failure = thrown instanceof Error ? thrown : new Error(String(thrown));
    }
  }

  write("game_started", { v: LOG_VERSION, ...header }, started);

  return {
    provider(provider, color) {
      /** Messages of the conversation already in the file. */
      let recorded = 0;

      return {
        async complete(request, signal, onProgress) {
          const fresh = request.messages.slice(recorded);
          write("model_request", {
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
            write("model_error", { color, code: "cancelled", ms: ms() });
          };
          signal.addEventListener("abort", cancel, { once: true });

          try {
            const response = await provider.complete(request, signal, onProgress);
            if (!settled) write("model_response", { color, ...response, ms: ms() });
            return response;
          } catch (error) {
            if (!settled) {
              write("model_error", {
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
          write("move_played", { color: event.color, ...event.move, fen: game.fen });
        } else if (event.type === "rejected") {
          const { status: _, ...rejection } = event.rejection;
          write("move_rejected", { color: event.color, input: event.input, ...rejection });
        } else if (event.type === "comment") {
          write("comment", { color: event.color, text: event.text });
        }
        if (game.outcome && !finished) {
          finished = true;
          write("game_finished", { outcome: game.outcome, fen: game.fen });
        }
      });
    },

    failure: () => failure,
  };
}
