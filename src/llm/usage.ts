import type { ModelProvider } from "./provider.ts";

/** Tokens spent by one model in a game, as far as the provider reports them. */
export interface TokenUsage {
  /** Tokens sent, the whole conversation each time. */
  inputTokens: number;
  /** Tokens received. */
  outputTokens: number;
  /** The part of those spent reasoning, as far as the provider reports it. */
  reasoningTokens?: number;
}

/**
 * Adds up the tokens of every answer of `provider`. `onUsage` gets the total so far after each
 * answer that reports them.
 */
export function withUsage(
  provider: ModelProvider,
  onUsage: (total: TokenUsage) => void,
): ModelProvider {
  let total: TokenUsage | undefined;
  return {
    async complete(request, signal, onProgress) {
      const response = await provider.complete(request, signal, onProgress);
      if (response.usage) {
        const { inputTokens, outputTokens, reasoningTokens } = response.usage;
        const spent = total?.reasoningTokens;
        total = {
          inputTokens: (total?.inputTokens ?? 0) + inputTokens,
          outputTokens: (total?.outputTokens ?? 0) + outputTokens,
          ...((spent ?? reasoningTokens) !== undefined && {
            reasoningTokens: (spent ?? 0) + (reasoningTokens ?? 0),
          }),
        };
        onUsage(total);
      }
      return response;
    },
  };
}
