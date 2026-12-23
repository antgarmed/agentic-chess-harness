import { createGame, createHumanPlayer, createMatch } from "./core/index.ts";
import { createLlmPlayer, type ModelProvider } from "./llm/index.ts";
import type { Session, TokenUsage } from "./tui/session.ts";

/** What the games of one run are played with. */
export interface SessionSettings {
  /** Connection to the model that plays black. */
  provider: ModelProvider;
  /** Model identifier. */
  model: string;
  /** Rejected attempts in one turn that make the model forfeit. The user has no limit. */
  maxIllegalAttempts: number;
  /** Whether a rejection repeats the refused move to the model and draws the board. */
  detailedRejections?: boolean;
}

/** Wires a new game for each call: the user as white against the model as black. */
export function createSessionFactory(settings: SessionSettings): () => Session {
  return () => {
    let usage: TokenUsage | undefined;
    const provider: ModelProvider = {
      async complete(request, signal, onProgress) {
        const response = await settings.provider.complete(request, signal, onProgress);
        if (response.usage) {
          usage = {
            inputTokens: (usage?.inputTokens ?? 0) + response.usage.inputTokens,
            outputTokens: (usage?.outputTokens ?? 0) + response.usage.outputTokens,
          };
        }
        return response;
      },
    };
    const human = createHumanPlayer();
    const game = createGame({ maxIllegalAttempts: { black: settings.maxIllegalAttempts } });
    const black = createLlmPlayer({
      provider,
      model: settings.model,
      ...(settings.detailedRejections !== undefined && {
        detailedRejections: settings.detailedRejections,
      }),
    });
    return {
      match: createMatch(game, { white: human, black }),
      human,
      usage: () => usage,
    };
  };
}
