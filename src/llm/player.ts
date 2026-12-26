import type { MoveResult, Player, Turn } from "../core/index.ts";
import {
  type Audience,
  type Goal,
  noticeMessage,
  PLAY_MOVE,
  systemPrompt,
  toolResult,
  turnMessage,
} from "./prompt.ts";
import type { Message, ModelProvider, ToolCall } from "./provider.ts";

/** What a model player plays with. */
export interface LlmPlayerOptions {
  /** Connection to the model. */
  provider: ModelProvider;
  /** Model identifier, as the provider names it. */
  model: string;
  /** How much the model is asked to reason. The server decides when absent. */
  reasoningEffort?: string;
  /** Whether a rejection repeats the refused move and draws the board. On by default. */
  detailedRejections?: boolean;
  /** Whether a rejection lists the legal moves. On by default. */
  legalMovesOnRejection?: boolean;
  /** What the model is told it is playing for. It is told nothing when absent. */
  goal?: Goal;
  /** Who the model is told that reads its comments. Its opponent by default. */
  audience?: Audience;
}

/**
 * A player backed by a model. It keeps one conversation for the whole game, so use a new player for
 * each game. The side it plays needs an illegal attempt limit, or a model that never moves would
 * be asked forever.
 */
export function createLlmPlayer(options: LlmPlayerOptions): Player {
  const { provider, model, reasoningEffort, detailedRejections = true, audience, goal } = options;
  const { legalMovesOnRejection = true } = options;
  const messages: Message[] = [];
  /** History length of the last announced turn, so that a retry does not announce it again. */
  let announced: number | undefined;
  /** Where the current turn begins in `messages`. A retry does not move it. */
  let turnStart = 0;

  return {
    async takeTurn(turn, signal) {
      const start = turn.snapshot;
      if (messages.length === 0) {
        messages.push({ role: "system", content: systemPrompt(start.turn, audience, goal) });
      }
      if (announced !== start.history.length) {
        announced = start.history.length;
        turnStart = messages.length;
        messages.push({ role: "user", content: turnMessage(start) });
      }

      while (!turn.over) {
        turn.report("waiting");
        const reply = await provider.complete(
          {
            model,
            ...(reasoningEffort !== undefined && { reasoningEffort }),
            messages,
            turnStart,
            tools: [PLAY_MOVE],
          },
          signal,
          () => turn.report("thinking"),
        );
        signal.throwIfAborted();
        if (reply.text) turn.comment(reply.text);
        // Appended together, so the conversation never holds a call without its result.
        messages.push(
          {
            role: "assistant",
            ...(reply.text !== undefined && { content: reply.text }),
            toolCalls: reply.toolCalls,
            ...(reply.providerData !== undefined && { providerData: reply.providerData }),
          },
          ...reply.toolCalls.map((call) =>
            run(call, turn, detailedRejections, legalMovesOnRejection),
          ),
        );

        if (reply.toolCalls.length === 0) {
          // A reply without calls after the move is the closing comment.
          if (turn.moved || turn.over) return;
          const missed = turn.miss();
          if (turn.over) return;
          const left = missed.status === "rejected" ? missed.attemptsLeft : undefined;
          messages.push({
            role: "user",
            content: noticeMessage(turn.snapshot, left, detailedRejections, legalMovesOnRejection),
          });
        }
      }
    },
  };
}

/** Runs one call. Calls that cannot be read count as an attempt, like an illegal move. */
function run(call: ToolCall, turn: Turn, detailed: boolean, listMoves: boolean): Message {
  const move = call.name === PLAY_MOVE.name ? readMove(call.arguments) : undefined;
  let result: MoveResult | { status: "rejected"; reason: string; attemptsLeft?: number };
  if (move !== undefined) {
    result = turn.play(move);
  } else {
    const missed = turn.miss(`${call.name} ${call.arguments}`);
    result =
      missed.status === "rejected" && missed.reason === "no_move"
        ? { ...missed, reason: call.name === PLAY_MOVE.name ? "bad_arguments" : "unknown_tool" }
        : missed;
  }
  const detail = detailed ? { ...(move !== undefined && { move }) } : undefined;
  return {
    role: "tool",
    toolCallId: call.id,
    content: toolResult(result, turn.snapshot, detail, listMoves),
  };
}

function readMove(args: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(args);
    if (typeof parsed !== "object" || parsed === null || !("move" in parsed)) return undefined;
    return typeof parsed.move === "string" ? parsed.move : undefined;
  } catch {
    return undefined;
  }
}
