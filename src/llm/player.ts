import {
  type Color,
  type GameSnapshot,
  type MoveResult,
  opponentOf,
  type Player,
  type Turn,
} from "../core/index.ts";
import {
  type Audience,
  chatMessage,
  chatToolResult,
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
  /** The sentence of the `custom` goal. */
  customGoal?: string;
  /** Who the model is told that reads its comments. Its opponent by default. */
  audience?: Audience;
  /** The conversation of a game that is resumed, with a result for each tool call. */
  history?: {
    /** Every message so far, the rules first. */
    messages: readonly Message[];
    /** Moves that had been played when the model was last told of a turn. */
    announced?: number;
  };
}

/** Requests made to get an answer to a message from a model that keeps calling tools. */
const MAX_REPLY_REQUESTS = 3;

/**
 * A player backed by a model. It keeps one conversation for the whole game, so use a new player for
 * each game. The side it plays needs an illegal attempt limit, or a model that never moves would
 * be asked forever.
 *
 * It answers messages in the same conversation, one request at a time: a message sent while it
 * takes its turn waits for the turn to end, and the other way round.
 */
export function createLlmPlayer(options: LlmPlayerOptions): Player {
  const { provider, model, reasoningEffort, detailedRejections = true, audience, goal } = options;
  const { legalMovesOnRejection = true, history, customGoal } = options;
  const messages: Message[] = [...(history?.messages ?? [])];
  /** History length of the last announced turn, so that a retry does not announce it again. */
  let announced = history?.announced;
  /** Where the current turn begins in `messages`. A retry does not move it. */
  let turnStart = Math.max(
    0,
    messages.findLastIndex((message) => isOfType(message, "turn")),
  );

  /** Whether the last turn ended without saying it was complete. */
  let unfinished = false;
  // In a resumed game, a message of the user can have followed the turn that was left.
  if (messages.findLastIndex((message) => isOfType(message, "chat")) > turnStart) {
    announced = undefined;
  }
  /** The request in progress and those waiting for it. */
  let busy: Promise<void> | undefined;

  /** Runs `task` once nothing else is using the conversation, at once if nothing is. */
  function alone<T>(task: () => Promise<T>): Promise<T> {
    const run = busy ? busy.then(task) : task();
    const done: Promise<void> = run.then(free, free);
    function free(): void {
      if (busy === done) busy = undefined;
    }
    busy = done;
    return run;
  }

  function open(color: Color): void {
    if (messages.length === 0) {
      messages.push({ role: "system", content: systemPrompt(color, audience, goal, customGoal) });
    }
  }

  async function takeTurn(turn: Turn, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    unfinished = true;
    const start = turn.snapshot;
    open(start.turn);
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
        if (turn.moved || turn.over) break;
        const missed = turn.miss();
        if (turn.over) break;
        const left = missed.status === "rejected" ? missed.attemptsLeft : undefined;
        messages.push({
          role: "user",
          content: noticeMessage(turn.snapshot, left, detailedRejections, legalMovesOnRejection),
        });
      }
    }
    unfinished = false;
  }

  async function reply(
    text: string,
    game: () => GameSnapshot,
    signal: AbortSignal,
  ): Promise<string | undefined> {
    signal.throwIfAborted();
    const snapshot = game();
    // Before its first turn, the model has the other side of whoever moves first.
    open(snapshot.history.length === 0 ? opponentOf(snapshot.turn) : snapshot.turn);
    // A turn that failed is announced again, so that the model is not left after its own answer.
    if (unfinished) announced = undefined;
    const from = messages.length;
    messages.push({ role: "user", content: chatMessage(text, snapshot) });

    const said: string[] = [];
    for (let request = 0; request < MAX_REPLY_REQUESTS && said.length === 0; request++) {
      const answer = await provider.complete(
        {
          model,
          ...(reasoningEffort !== undefined && { reasoningEffort }),
          messages,
          turnStart: from,
          // The same as in a turn, so that the start of the conversation does not change.
          tools: [PLAY_MOVE],
        },
        signal,
      );
      signal.throwIfAborted();
      if (answer.text?.trim()) said.push(answer.text);
      messages.push(
        {
          role: "assistant",
          ...(answer.text !== undefined && { content: answer.text }),
          toolCalls: answer.toolCalls,
          ...(answer.providerData !== undefined && { providerData: answer.providerData }),
        },
        ...answer.toolCalls.map((call): Message => ({
          role: "tool",
          toolCallId: call.id,
          content: chatToolResult(),
        })),
      );
      if (answer.toolCalls.length === 0) break;
    }
    return said[0];
  }

  return {
    takeTurn: (turn, signal) => alone(() => takeTurn(turn, signal)),
    reply: (text, game, signal) => alone(() => reply(text, game, signal)),
  };
}

function isOfType(message: Message, type: string): boolean {
  return (
    message.role === "user" && (JSON.parse(message.content) as { type?: string }).type === type
  );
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
