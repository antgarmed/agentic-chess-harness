import { describe, expect, test } from "bun:test";
import {
  createGame,
  createHumanPlayer,
  createMatch,
  type MatchEvent,
} from "../../src/core/index.ts";
import {
  createLlmPlayer,
  type LlmPlayerOptions,
  createMockProvider,
  type Goal,
  ProviderError,
  type Message,
  type ModelProvider,
  type ModelResponse,
  type ScriptStep,
} from "../../src/llm/index.ts";

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const say = (text: string): ModelResponse => ({ text, toolCalls: [] });
const call = (args: string, id = "c", name = "play_move"): ModelResponse => ({
  toolCalls: [{ id, name, arguments: args }],
});
const move = (san: string, id?: string) => call(JSON.stringify({ move: san }), id);

/** A human plays white against the scripted model, up to the model's first answer. */
async function setup(
  script: ScriptStep[],
  fen?: string,
  detailedRejections?: boolean,
  legalMovesOnRejection?: boolean,
) {
  const provider = createMockProvider(script);
  const human = createHumanPlayer();
  const match = createMatch(createGame({ maxIllegalAttempts: { black: 3 }, ...(fen && { fen }) }), {
    white: human,
    black: createLlmPlayer({
      provider,
      model: "m",
      ...(detailedRejections !== undefined && { detailedRejections }),
      ...(legalMovesOnRejection !== undefined && { legalMovesOnRejection }),
    }),
  });
  const events: MatchEvent[] = [];
  match.subscribe((event) => events.push(event));
  match.start();
  human.submit("e4");
  await flush();
  return { provider, human, match, events };
}

const roles = (messages: readonly Message[] | undefined) =>
  (messages ?? []).map((message) => message.role).join(" ");

const content = (message: Message | undefined) =>
  JSON.parse((message as { content: string }).content) as Record<string, unknown>;

describe("conversation", () => {
  test("announces the turn, plays through the tool and closes with a comment", async () => {
    const { provider, human, match, events } = await setup([
      { text: "Sicilian.", ...move("c5", "1") },
      say("Your move."),
      move("d6", "2"),
      say("Solid."),
    ]);
    const first = provider.requests[0];
    expect(first?.model).toBe("m");
    expect(first?.tools.map((tool) => tool.name)).toEqual(["play_move"]);
    expect(roles(first?.messages)).toBe("system user");
    expect((first?.messages[0] as { content: string }).content).toContain("as black");
    expect(content(first?.messages[1])).toMatchObject({ type: "turn", opponent_move: "e4" });
    expect(content(first?.messages[1])["board"]).toContain("4 . . . . P . . .\n");

    human.submit("Nf3");
    await flush();
    expect(match.snapshot().game.history.map((played) => played.san)).toEqual([
      "e4",
      "c5",
      "Nf3",
      "d6",
    ]);
    expect(roles(provider.requests[2]?.messages)).toBe("system user assistant tool assistant user");
    expect(events.filter((event) => event.type === "comment")).toHaveLength(3);
  });

  test("marks where each turn starts, through rejections and the closing comment", async () => {
    const { provider, human } = await setup([
      move("Ke4", "1"),
      say("Let me think."),
      move("c5", "2"),
      say("Your move."),
      move("d6", "3"),
      say("Solid."),
    ]);
    human.submit("Nf3");
    await flush();
    const starts = provider.requests.map((request) => request.turnStart);
    expect(starts.slice(0, 4)).toEqual([1, 1, 1, 1]);
    const next = provider.requests[4];
    const announced = (next?.messages.length ?? 0) - 1;
    expect(starts.slice(4)).toEqual([announced, announced]);
    expect(content(next?.messages[next.turnStart ?? 0])).toMatchObject({ type: "turn" });
  });

  test("says the turn is over once a move is accepted, and keeps the tool", async () => {
    const { provider } = await setup([move("e5"), say("ok")]);
    const closing = provider.requests[1];
    expect(content(closing?.messages.at(-1))).toEqual({
      status: "accepted",
      san: "e5",
      note: "Your turn is over. Don't call any tool until your next turn; you may add a short comment.",
    });
    expect(closing?.tools.map((tool) => tool.name)).toEqual(["play_move"]);
  });

  test("ends the turn, without another request, when the model calls again after its move", async () => {
    const { provider, match, events } = await setup([move("e5", "1"), move("e5", "2"), say("x")]);
    expect(provider.requests).toHaveLength(2);
    expect(events.filter((event) => event.type === "rejected")).toHaveLength(0);
    expect(match.snapshot()).toMatchObject({ game: { turn: "white", illegalAttempts: 0 } });
    expect(match.snapshot().error).toBeUndefined();
  });

  test("repeats the position after an illegal move", async () => {
    const { provider, match } = await setup([move("e4", "1"), move("e5", "2"), say("ok")]);
    expect(content(provider.requests[1]?.messages.at(-1))).toEqual({
      status: "rejected",
      reason: "illegal_move",
      attempts_left: 2,
      move: "e4",
      fen: expect.stringContaining(" b "),
      board: expect.stringContaining("a b c d e f g h"),
      legal_moves: expect.arrayContaining(["e5", "Nf6"]),
    });
    expect(match.snapshot().game.history).toHaveLength(2);
  });

  test("says only why and where when rejection details are off", async () => {
    const { provider } = await setup(
      [move("e4", "1"), say("x"), move("e5", "2"), say("ok")],
      undefined,
      false,
    );
    for (const request of [1, 2]) {
      const sent = content(provider.requests[request]?.messages.at(-1));
      expect(sent).toHaveProperty("fen");
      expect(sent).not.toHaveProperty("board");
      expect(sent).not.toHaveProperty("move");
    }
  });

  test("draws the board for a reply without a move and for an unreadable call", async () => {
    const { provider } = await setup([say("x"), call("{"), move("e5"), say("ok")]);
    for (const request of [1, 2]) {
      const sent = content(provider.requests[request]?.messages.at(-1));
      expect(sent).toHaveProperty("board");
      expect(sent).not.toHaveProperty("move");
    }
  });

  test("tells the model to call again, and echoes only the start of a huge move", async () => {
    const { provider } = await setup([move("x".repeat(1000)), move("e5"), say("ok")]);
    const first = provider.requests[0]?.messages[0] as { content: string };
    expect(first.content).toContain("call play_move again");
    expect(content(provider.requests[1]?.messages.at(-1))["move"]).toBe("x".repeat(40));
  });

  test("counts a reply without a move and sends a notice", async () => {
    const { provider } = await setup([say("Hmm."), move("e5"), say("ok")]);
    expect(content(provider.requests[1]?.messages.at(-1))).toMatchObject({
      type: "notice",
      attempts_left: 2,
    });
  });

  test.each([
    ["not json", "play_move", "bad_arguments"],
    ['{"san":"e5"}', "play_move", "bad_arguments"],
    ['{"move":5}', "play_move", "bad_arguments"],
    ['{"move":"e5"}', "resign", "unknown_tool"],
  ])("counts the call %p to %s as an attempt", async (args, name, reason) => {
    const { provider } = await setup([call(args, "1", name), move("e5"), say("ok")]);
    expect(content(provider.requests[1]?.messages.at(-1))).toMatchObject({
      reason,
      attempts_left: 2,
    });
  });

  test("forfeits after three failures without asking again", async () => {
    const { provider, match } = await setup([say("a"), move("e4"), call("x")]);
    expect(match.snapshot().game.outcome).toEqual({ kind: "illegal_attempts", winner: "white" });
    expect(provider.requests).toHaveLength(3);
    expect(match.snapshot().error).toBeUndefined();
  });

  test("answers every call and ends the turn on a second move", async () => {
    const two: ModelResponse = {
      toolCalls: [...move("e5", "1").toolCalls, ...move("d5", "2").toolCalls],
    };
    const { provider, human, match } = await setup([two, move("Nc6"), say("ok")]);
    expect(provider.requests).toHaveLength(1);
    human.submit("Nf3");
    await flush();
    const sent = provider.requests[1]?.messages ?? [];
    expect(roles(sent)).toBe("system user assistant tool tool user");
    expect(content(sent[4])).toMatchObject({ reason: "turn_over" });
    expect(match.snapshot().game.history).toHaveLength(4);
  });
});

describe("legal moves on rejection", () => {
  const rejected = [move("Ke4", "1"), say("Hm."), move("c5", "2"), say("Done.")];
  const listed = (provider: Awaited<ReturnType<typeof setup>>["provider"], request: number) =>
    content(provider.requests[request]?.messages.at(-1))["legal_moves"] as string[] | undefined;

  test("are listed by default", async () => {
    const { provider } = await setup([...rejected]);
    expect(listed(provider, 1)).toHaveLength(20);
  });

  test("are not listed when turned off", async () => {
    const { provider } = await setup([...rejected], undefined, undefined, false);
    expect(listed(provider, 1)).toBeUndefined();
  });

  test("are listed in order after an illegal move and a reply without one", async () => {
    const { provider } = await setup([...rejected], undefined, false, true);
    const moves = listed(provider, 1) ?? [];
    expect(moves).toHaveLength(20);
    expect(moves).toEqual(moves.toSorted());
    expect(moves).toContain("Nf6");
    // The reply without a move gets a notice.
    expect(listed(provider, 2)).toEqual(moves);
  });
});

describe("cancellation", () => {
  test("resigning aborts the request, and a late answer changes nothing", async () => {
    let signal: AbortSignal | undefined;
    let answer: (response: ModelResponse) => void = () => {};
    const provider: ModelProvider = {
      complete(_, given) {
        signal = given;
        // Ignores the abort on purpose, like an answer that was already on its way.
        return new Promise((resolve) => {
          answer = resolve;
        });
      },
    };
    const human = createHumanPlayer();
    const match = createMatch(createGame(), {
      white: human,
      black: createLlmPlayer({ provider, model: "m" }),
    });
    const events: MatchEvent[] = [];
    match.subscribe((event) => events.push(event));
    match.start();
    human.submit("e4");
    await flush();
    match.resign("white");
    expect(signal?.aborted).toBe(true);
    const seen = events.length;

    answer({ text: "too late", ...move("e5") });
    await flush();
    expect(events).toHaveLength(seen);
    expect(match.snapshot().game.history).toHaveLength(1);
  });
});

describe("technical errors", () => {
  test("retries from where it was, without announcing the turn again", async () => {
    const { provider, match } = await setup([
      move("e4", "1"),
      new ProviderError("network", "down"),
      move("e5", "2"),
      say("ok"),
    ]);
    expect(match.snapshot().error?.message).toBe("down");
    match.retry();
    await flush();
    expect(provider.requests[2]).toEqual(provider.requests[1]);
    expect(match.snapshot().game.history).toHaveLength(2);
  });

  test("keeps a valid conversation when the closing request fails", async () => {
    const { provider, human, events } = await setup([
      move("e5", "1"),
      new ProviderError("timeout", "slow"),
      move("Nc6", "2"),
      say("ok"),
    ]);
    expect(events.some((event) => event.type === "late_error")).toBe(true);
    human.submit("Nf3");
    await flush();
    expect(roles(provider.requests[2]?.messages)).toBe("system user assistant tool user");
  });
});

test("reports each request as waiting until its answer starts", async () => {
  const { events } = await setup([say("hm"), move("e5"), say("ok")]);
  const reported = events.flatMap((event) => (event.type === "activity" ? [event.activity] : []));
  expect(reported).toEqual(["waiting", "thinking", "waiting", "thinking", "waiting", "thinking"]);
});

describe("goal", () => {
  async function promptWith(goal?: Goal, extra: Partial<LlmPlayerOptions> = {}) {
    const provider = createMockProvider([move("c5"), say("")]);
    const human = createHumanPlayer();
    const match = createMatch(createGame({ maxIllegalAttempts: { black: 3 } }), {
      white: human,
      black: createLlmPlayer({
        provider,
        model: "m",
        ...(goal !== undefined && { goal }),
        ...extra,
      }),
    });
    match.start();
    human.submit("e4");
    await flush();
    match.dispose();
    return (provider.requests[0]?.messages[0] as { content: string }).content;
  }

  test.each([
    ["play", "Your goal is to play chess."],
    ["win", "Your goal is to win the game."],
    [
      "tutor",
      "Your goal is to teach your opponent. Every turn, once your move is accepted, comment briefly on their last move and yours. Say nothing before that.",
    ],
  ] as const)("%s adds only its sentence to the system prompt", async (goal, sentence) => {
    const plain = await promptWith();
    expect(plain).not.toContain("Your goal");
    expect(await promptWith(goal)).toBe(plain.replace("as black. ", `as black. ${sentence} `));
  });

  test("tutor between two models teaches the people watching", async () => {
    expect(await promptWith("tutor", { audience: "spectators" })).toContain(
      "Your goal is to teach the people watching. Every turn, once your move is accepted, " +
        "comment briefly on your opponent's last move and yours. Say nothing before that.",
    );
  });

  test.each([
    ["Attack the king.", "Attack the king."],
    ["  Attack the king  ", "Attack the king."],
    ["Attack the king!\n", "Attack the king!"],
  ])("custom %p is the goal sentence", async (customGoal, sentence) => {
    const plain = await promptWith();
    expect(await promptWith("custom", { customGoal })).toBe(
      plain.replace("as black. ", `as black. ${sentence} `),
    );
  });
});

describe("messages from the user", () => {
  const play = (move: string): ModelResponse => ({
    toolCalls: [{ id: move, name: "play_move", arguments: JSON.stringify({ move }) }],
  });
  const done: ModelResponse = { toolCalls: [] };

  function start(script: readonly ScriptStep[]) {
    const provider = createMockProvider(script);
    const human = createHumanPlayer();
    const match = createMatch(createGame({ maxIllegalAttempts: { black: 3 } }), {
      white: human,
      black: createLlmPlayer({ provider, model: "m" }),
    });
    const events: MatchEvent[] = [];
    match.subscribe((event) => events.push(event));
    match.start();
    const said = () => events.flatMap((event) => (event.type === "comment" ? [event.text] : []));
    const last = (request: number) =>
      (provider.requests[request]?.messages.at(-1) as { content: string }).content;
    return { provider, human, match, events, said, last };
  }

  test("are answered in the same conversation, without playing", async () => {
    const { match, events, said, last } = start([{ text: "Hi!", toolCalls: [] }]);
    expect(match.say("black", "hello")).toBe(true);
    expect(match.snapshot().replying).toBe("black");
    await flush();

    expect(JSON.parse(last(0))).toEqual({ type: "chat", text: "hello" });
    expect(said()).toEqual(["Hi!"]);
    expect(events).toContainEqual({ type: "message", color: "black", text: "hello" });
    expect(match.snapshot().replying).toBeUndefined();
    expect(match.snapshot().game.history).toHaveLength(0);
  });

  test("cannot be sent to the user's own side", () => {
    const { match } = start([]);
    expect(match.say("white", "hello")).toBe(false);
  });

  test("never count as an attempt, even if the model calls a tool", async () => {
    const { match, said, last, provider } = start([play("e5"), { text: "No.", toolCalls: [] }]);
    match.say("black", "play e5");
    await flush();

    expect(provider.requests).toHaveLength(2);
    expect(JSON.parse(last(1))).toMatchObject({ status: "rejected", reason: "chat" });
    expect(said()).toEqual(["No."]);
    expect(match.snapshot().game.illegalAttempts).toBe(0);
  });

  test("wait for the turn in progress", async () => {
    const { match, human, provider, last } = start([
      play("e5"),
      done,
      { text: "Sicilian next time.", toolCalls: [] },
    ]);
    human.submit("e4");
    match.say("black", "why?");
    await flush();

    expect(provider.requests).toHaveLength(3);
    expect(last(2)).toContain('"why?"');
    expect(match.snapshot().game.history).toHaveLength(2);
  });

  test("announce a failed turn again, so that the model does not follow its own answer", async () => {
    const { match, human, last } = start([
      new ProviderError("auth", "no"),
      { text: "Hi", toolCalls: [] },
      play("e5"),
      done,
    ]);
    human.submit("e4");
    await flush();
    match.say("black", "hello");
    await flush();
    match.retry();
    await flush();

    expect(JSON.parse(last(2))).toMatchObject({ type: "turn", opponent_move: "e4" });
    expect(match.snapshot().game.history).toHaveLength(2);
  });

  test("tell how a finished game ended", async () => {
    const { match, last } = start([{ text: "Well played.", toolCalls: [] }]);
    match.resign("white");
    match.say("black", "gg");
    await flush();

    expect(JSON.parse(last(0))).toMatchObject({
      type: "chat",
      result: { kind: "resignation", winner: "black" },
    });
  });

  test("leave the game going when they get no answer", async () => {
    const { match, events } = start([done]);
    match.say("black", "hello");
    await flush();

    expect(events.some((event) => event.type === "reply_error")).toBe(true);
    expect(match.snapshot().error).toBeUndefined();
  });
});

describe("query tools", () => {
  const ask = (id: string) => call("{}", id, "get_legal_moves");

  async function play(script: ScriptStep[], options: Partial<LlmPlayerOptions> = {}) {
    const provider = createMockProvider(script);
    const human = createHumanPlayer();
    const match = createMatch(createGame({ maxIllegalAttempts: { black: 3 } }), {
      white: human,
      black: createLlmPlayer({ provider, model: "m", tools: ["get_legal_moves"], ...options }),
    });
    const events: MatchEvent[] = [];
    match.subscribe((event) => events.push(event));
    match.start();
    human.submit("e4");
    await flush();
    return { provider, match, events };
  }

  test("answers a query before the move, at no attempt", async () => {
    const { provider, match, events } = await play([ask("q"), move("c5"), say("Done.")]);
    expect(provider.requests[0]?.tools.map((tool) => tool.name)).toEqual([
      "play_move",
      "get_legal_moves",
    ]);
    expect(content(provider.requests[1]?.messages.at(-1))["legal_moves"]).toContain("c5");
    expect(events.filter((event) => event.type === "query")).toHaveLength(1);
    expect(events.filter((event) => event.type === "rejected")).toEqual([]);
    expect(match.snapshot().game.history).toHaveLength(2);
  });

  test("does not tell the limit, and counts each query over it as an attempt", async () => {
    const script = [ask("1"), ask("2"), ask("3"), ask("4")];
    const { provider, match, events } = await play(script, { maxToolQueries: 1 });
    expect(events.filter((event) => event.type === "query")).toHaveLength(1);
    const [system] = provider.requests[0]?.messages ?? [];
    expect((system as { content: string }).content).not.toMatch(/quer|limit/i);
    expect(content(provider.requests[1]?.messages.at(-1))).not.toHaveProperty("queries_left");
    expect(content(provider.requests[2]?.messages.at(-1))).toMatchObject({
      status: "rejected",
      reason: "query_limit",
      attempts_left: 2,
    });
    expect(match.snapshot().game.outcome).toEqual({ kind: "illegal_attempts", winner: "white" });
  });

  test("starts the count again in the next turn", async () => {
    const provider = createMockProvider([ask("1"), move("c5"), say("."), ask("2"), say(".")]);
    const human = createHumanPlayer();
    const events: MatchEvent[] = [];
    const match = createMatch(createGame({ maxIllegalAttempts: { black: 3 } }), {
      white: human,
      black: createLlmPlayer({
        provider,
        model: "m",
        tools: ["get_legal_moves"],
        maxToolQueries: 1,
      }),
    });
    match.subscribe((event) => events.push(event));
    match.start();
    human.submit("e4");
    await flush();
    human.submit("Nf3");
    await flush();
    expect(events.filter((event) => event.type === "query")).toHaveLength(2);
  });

  test("treats a tool that is off as unknown", async () => {
    const { events, provider } = await play([ask("q"), move("c5"), say(".")], { tools: [] });
    expect(events.filter((event) => event.type === "query")).toEqual([]);
    expect(content(provider.requests[1]?.messages.at(-1))["reason"]).toBe("unknown_tool");
  });

  test("answers no query after the move", async () => {
    const both = { toolCalls: [...move("c5", "m").toolCalls, ...ask("q").toolCalls] };
    const { events, match } = await play([both]);
    expect(events.filter((event) => event.type === "query")).toEqual([]);
    expect(match.snapshot().game.history).toHaveLength(2);
  });
});
