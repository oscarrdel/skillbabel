import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execa } from "execa";
import { UserError } from "../util/errors.js";
import type { ClaudeRunnerOptions } from "./claude.js";

export interface JsonRequest {
  /** Replaces Claude Code's default system prompt, which keeps these calls small and focused. */
  systemPrompt: string;
  prompt: string;
  /** JSON Schema the answer must follow (Claude Code's `--json-schema`). */
  schema: Record<string, unknown>;
  model?: string;
  timeoutMs?: number;
}

export interface JsonResponse {
  data: unknown;
  costUsd?: number;
}

/** Produces structured JSON from a prompt. Injected so tests can avoid real agent calls. */
export type JsonGenerator = (request: JsonRequest) => Promise<JsonResponse>;

export function buildClaudeJsonArgs(request: JsonRequest): string[] {
  const args = [
    "-p",
    "--output-format",
    "json",
    "--json-schema",
    JSON.stringify(request.schema),
    "--system-prompt",
    request.systemPrompt,
    // No tools and no skills: this is a plain text-to-JSON call.
    "--tools",
    "",
    "--disable-slash-commands",
    "--setting-sources",
    "project",
    "--strict-mcp-config",
    "--no-session-persistence",
  ];
  if (request.model) args.push("--model", request.model);
  return args;
}

function stripCodeFence(text: string): string {
  const match = /^\s*```(?:json)?\s*\n([\s\S]*?)\n\s*```\s*$/.exec(text);
  return match?.[1] ?? text;
}

/** Extracts the structured answer from `claude -p --output-format json` stdout. */
export function parseClaudeJsonOutput(stdout: string): JsonResponse {
  let envelope: Record<string, unknown>;
  try {
    envelope = JSON.parse(stdout) as Record<string, unknown>;
  } catch {
    throw new Error(`Claude Code returned output that is not JSON: ${stdout.slice(0, 200)}`);
  }
  const costUsd = typeof envelope.total_cost_usd === "number" ? envelope.total_cost_usd : undefined;
  if (envelope.is_error === true) {
    throw new Error(
      `Claude Code reported an error: ${String(envelope.result ?? envelope.subtype)}`,
    );
  }
  let data = envelope.structured_output;
  if (data === undefined && typeof envelope.result === "string") {
    try {
      data = JSON.parse(stripCodeFence(envelope.result));
    } catch {
      throw new Error("Claude Code's answer did not contain valid JSON.");
    }
  }
  if (data === undefined)
    throw new Error("Claude Code's answer did not contain structured output.");
  return costUsd === undefined ? { data } : { data, costUsd };
}

/** Creates a JsonGenerator backed by headless Claude Code, so no extra API key is needed. */
export function claudeJsonGenerator(options: ClaudeRunnerOptions = {}): JsonGenerator {
  const command = options.command ?? "claude";
  const commandArgs = options.commandArgs ?? [];
  return async (request) => {
    // Run in an empty directory so no project CLAUDE.md or settings leak into the prompt.
    const cwd = await mkdtemp(path.join(os.tmpdir(), "skillbabel-gen-"));
    try {
      const result = await execa(command, [...commandArgs, ...buildClaudeJsonArgs(request)], {
        cwd,
        input: request.prompt,
        reject: false,
        timeout: request.timeoutMs ?? 180_000,
        windowsHide: true,
      });
      if ((result as { code?: string }).code === "ENOENT") {
        throw new UserError(
          "Claude Code (`claude`) was not found on your PATH.",
          "Install Claude Code and sign in by running `claude` once, then try again.",
        );
      }
      if (result.timedOut) throw new Error("Claude Code timed out while generating.");
      if (!result.stdout.trim()) {
        throw new Error(
          `Claude Code exited with code ${result.exitCode ?? "?"}: ${(result.stderr || result.message || "no output").slice(0, 300)}`,
        );
      }
      return parseClaudeJsonOutput(result.stdout);
    } finally {
      await rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(
        () => {},
      );
    }
  };
}
