/** Turns a conversation into what the SDK sends. */
import type {
  LanguageModelV4Message,
  LanguageModelV4Prompt,
  LanguageModelV4ReasoningPart,
  LanguageModelV4TextPart,
  LanguageModelV4ToolCallPart,
  SharedV4ProviderOptions,
} from "@ai-sdk/provider";
import { asRecord } from "./json.ts";
import type { Message, ModelRequest, ReasoningRetention, ToolCall } from "./provider.ts";

type ReplayPart =
  LanguageModelV4TextPart | LanguageModelV4ReasoningPart | LanguageModelV4ToolCallPart;

/** The parts of an earlier answer, as kept in `providerData`. */
export type AnswerPart =
  | { type: "text" | "reasoning"; text: string; providerOptions?: SharedV4ProviderOptions }
  | (ToolCall & { type: "tool-call"; providerOptions?: SharedV4ProviderOptions });

/** How earlier answers are sent back. */
export interface PromptOptions {
  /** How long reasoning goes back to the model. `"turn"` by default. */
  preserveReasoning?: ReasoningRetention;
  /** Leaves out earlier answers with nothing in them, for servers that refuse them. */
  skipEmptyAnswers?: boolean;
}

/** The conversation of a request, as the SDK takes it. */
export function toPrompt(
  { messages, turnStart = 0 }: ModelRequest,
  { preserveReasoning: retention = "turn", skipEmptyAnswers }: PromptOptions,
): LanguageModelV4Prompt {
  const names = new Map<string, string>();
  return messages.flatMap((message, index): LanguageModelV4Message[] => {
    if (message.role === "assistant") {
      for (const call of message.toolCalls) names.set(call.id, wireName(call.name));
      const reasoning = retention === "game" || (retention === "turn" && index >= turnStart);
      const content = replay(message, reasoning);
      if (content.length === 0 && skipEmptyAnswers) return [];
      return [{ role: "assistant", content }];
    }
    if (message.role === "tool") {
      return [
        {
          role: "tool",
          content: [
            {
              type: "tool-result",
              toolCallId: message.toolCallId,
              toolName: names.get(message.toolCallId) ?? "unknown",
              output: { type: "text", value: message.content },
            },
          ],
        },
      ];
    }
    return message.role === "system"
      ? [{ role: "system", content: message.content }]
      : [{ role: "user", content: [{ type: "text", text: message.content }] }];
  });
}

function replay(
  message: Extract<Message, { role: "assistant" }>,
  withReasoning: boolean,
): ReplayPart[] {
  // An answer from somewhere else has no parts of its own, only what the port describes.
  const described: AnswerPart[] = [
    ...(message.content === undefined ? [] : [{ type: "text" as const, text: message.content }]),
    ...message.toolCalls.map((call) => ({ type: "tool-call" as const, ...call })),
  ];
  const parts = (message.providerData as AnswerPart[] | undefined) ?? described;
  return parts.flatMap((part): ReplayPart[] => {
    if (part.type === "reasoning" && !withReasoning) return [];
    const options = part.providerOptions && { providerOptions: part.providerOptions };
    if (part.type !== "tool-call") return [{ type: part.type, text: part.text, ...options }];
    return [
      {
        type: part.type,
        toolCallId: part.id,
        toolName: wireName(part.name),
        input: wireArguments(part.arguments),
        ...options,
      },
    ];
  });
}

// Servers refuse a whole conversation over one malformed call of the model, on every later request.
// The tool result already tells the model what was wrong.
function wireName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64) || "unknown";
}

function wireArguments(args: string): Record<string, unknown> {
  try {
    return asRecord(JSON.parse(args)) ?? {};
  } catch {
    return {};
  }
}
