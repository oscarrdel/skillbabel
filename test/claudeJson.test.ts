import { describe, expect, it } from "vitest";
import { buildClaudeJsonArgs, parseClaudeJsonOutput } from "../src/runners/claudeJson.js";

describe("parseClaudeJsonOutput", () => {
  it("prefers structured_output (real Claude Code shape)", () => {
    const stdout = JSON.stringify({
      type: "result",
      subtype: "success",
      is_error: false,
      result: '{"prompts":["a"]}',
      structured_output: { prompts: ["a"] },
      total_cost_usd: 0.001,
    });
    expect(parseClaudeJsonOutput(stdout)).toEqual({ data: { prompts: ["a"] }, costUsd: 0.001 });
  });

  it("falls back to JSON inside the result text, with or without a code fence", () => {
    expect(parseClaudeJsonOutput(JSON.stringify({ result: '{"a":1}' })).data).toEqual({ a: 1 });
    expect(parseClaudeJsonOutput(JSON.stringify({ result: '```json\n{"a":2}\n```' })).data).toEqual(
      { a: 2 },
    );
  });

  it("raises agent errors", () => {
    expect(() =>
      parseClaudeJsonOutput(JSON.stringify({ is_error: true, result: "rate limited" })),
    ).toThrow(/rate limited/);
  });

  it("raises when the output is not JSON", () => {
    expect(() => parseClaudeJsonOutput("oops")).toThrow(/not JSON/);
  });
});

describe("buildClaudeJsonArgs", () => {
  it("disables tools and skills and passes the schema", () => {
    const args = buildClaudeJsonArgs({
      systemPrompt: "sys",
      prompt: "p",
      schema: { type: "object" },
    });
    expect(args).toEqual(
      expect.arrayContaining(["--disable-slash-commands", "--no-session-persistence"]),
    );
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(args[args.indexOf("--json-schema") + 1]).toBe('{"type":"object"}');
    expect(args).not.toContain("p");
  });
});
