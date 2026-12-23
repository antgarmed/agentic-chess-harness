import type { ModelProvider, ModelRequest, ModelResponse } from "./provider.ts";

/** One scripted answer: a response, an error to throw, or a function of the request. */
export type ScriptStep = ModelResponse | Error | ((request: ModelRequest) => ModelResponse);

/** A provider that follows a script, for tests and offline use. */
export interface MockProvider extends ModelProvider {
  /** Copies of the requests received, oldest first. */
  readonly requests: readonly ModelRequest[];
}

/** Creates a provider that answers with each step in turn and fails once they run out. */
export function createMockProvider(script: readonly ScriptStep[]): MockProvider {
  const requests: ModelRequest[] = [];
  return {
    requests,
    complete(request, signal, onProgress) {
      // Inside a promise, so that what a step throws rejects instead of escaping the caller.
      return Promise.resolve().then(() => {
        signal.throwIfAborted();
        // The caller keeps appending to its conversation.
        requests.push(structuredClone(request));
        const step = script[requests.length - 1];
        if (!step) throw new Error("The mock script has no more answers");
        if (step instanceof Error) throw step;
        const response = structuredClone(typeof step === "function" ? step(request) : step);
        onProgress?.();
        return response;
      });
    },
  };
}
