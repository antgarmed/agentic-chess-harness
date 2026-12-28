import { describe, expect, test } from "bun:test";
import { createGame } from "../../src/core/index.ts";
import { type QueryTool, runQuery } from "../../src/llm/index.ts";

const start = createGame().snapshot().fen;
const ask = (tool: QueryTool, args: string) =>
  JSON.parse(runQuery(tool, args, start)) as Record<string, unknown>;

describe("queries", () => {
  test.each(["", "{}", '{"square":""}', '{"square":null}'])(
    "list every legal move with %p",
    (args) => {
      expect(ask("get_legal_moves", args)["legal_moves"]).toHaveLength(20);
    },
  );

  test("list the moves of a square", () => {
    expect(ask("get_legal_moves", '{"square":"G1"}')).toEqual({
      status: "ok",
      square: "g1",
      legal_moves: ["Nf3", "Nh3"],
    });
  });

  test("tell who attacks a square", () => {
    expect(ask("get_attackers", '{"square":"f3"}')).toEqual({
      status: "ok",
      square: "f3",
      attacked_by: { white: ["Pe2", "Ng1", "Pg2"], black: [] },
    });
  });

  test("simulate a line", () => {
    expect(ask("simulate_moves", '{"moves":["e4","Ke7"]}')).toMatchObject({
      status: "ok",
      illegal_move: "Ke7",
      moves_played: 1,
      check: false,
    });
  });

  test.each([
    ["get_attackers", "{}"],
    ["get_attackers", "nonsense"],
    ["get_legal_moves", '{"square":"z1"}'],
    ["simulate_moves", '{"moves":[]}'],
    ["simulate_moves", '{"moves":[1]}'],
  ] as const)("say why %s cannot answer %s", (tool, args) => {
    expect(ask(tool, args)).toHaveProperty("status", "error");
  });
});
