import { Chess } from "chess.js";
import type { ModelProvider, ModelRequest, ModelResponse } from "./provider.ts";

/**
 * An offline stand-in for a model, to try the game without configuring one. It plays some legal
 * move, chosen with no regard to its quality, and comments after it.
 */
export function createDemoProvider(): ModelProvider {
  return {
    complete(request, signal, onProgress) {
      return Promise.resolve().then(() => {
        signal.throwIfAborted();
        onProgress?.();
        return answer(request);
      });
    },
  };
}

function answer({ messages }: ModelRequest): ModelResponse {
  const last = messages.at(-1);
  const data =
    last?.role === "user" || last?.role === "tool"
      ? (JSON.parse(last.content) as { type?: string; status?: string; fen?: string })
      : {};
  if (data.type === "chat") return { text: "I am the offline mock. I only play.", toolCalls: [] };
  if (data.status === "accepted" || data.fen === undefined) {
    return { text: "I am the offline mock. Your move.", toolCalls: [] };
  }
  const moves = new Chess(data.fen).moves();
  // Varies with the position, and is the same every time for the same one.
  const seed = [...data.fen].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  const move = moves[seed % moves.length];
  return {
    toolCalls: [{ id: `demo_${seed}`, name: "play_move", arguments: JSON.stringify({ move }) }],
  };
}
