import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { type FixOptions, fixCommand } from "../src/commands/fix.js";
import { testCommand } from "../src/commands/test.js";
import type { Report } from "../src/report/report.js";
import type { JsonGenerator, JsonRequest } from "../src/runners/claudeJson.js";
import { type MockBehavior, MockRunner } from "../src/runners/mock.js";
import { parseSkill } from "../src/skill.js";
import { makeSkillDir, SKILL_MD, writeTestsFile } from "./helpers.js";

vi.spyOn(process.stderr, "write").mockImplementation(() => true);

/**
 * A fake agent driven by markers in the installed SKILL.md:
 * TRIG-<lang> makes that language activate, OVERBROAD makes negatives activate,
 * BREAKS-EN makes English stop activating.
 */
const agent: MockBehavior = ({ prompt, skill }) => {
  const md = skill.skillMd ?? "";
  const lang = prompt.split(" ")[0] ?? "";
  if (prompt.includes("negative")) return { activated: md.includes("OVERBROAD") };
  if (lang === "en") return { activated: !md.includes("BREAKS-EN") };
  return { activated: md.includes(`TRIG-${lang}`) };
};

const CORE = "Writes Conventional Commits messages from staged changes.";

function generator(descriptions: string[]) {
  const requests: JsonRequest[] = [];
  const generate: JsonGenerator = async (request) => {
    requests.push(request);
    const description = descriptions[Math.min(requests.length, descriptions.length) - 1];
    return { data: { description, rationale: "Added trigger phrases." }, costUsd: 0.01 };
  };
  return { generate, requests };
}

const options: FixOptions = {
  agent: "claude",
  trials: 1,
  concurrency: 2,
  timeout: 90,
  attempts: 3,
  yes: true,
};

async function setup(langs = ["en", "es", "ja"]) {
  const dir = await makeSkillDir();
  await writeTestsFile(dir, langs);
  return dir;
}

async function fix(
  dir: string,
  extra: Partial<FixOptions>,
  runner: MockRunner,
  generate: JsonGenerator,
) {
  let output = "";
  const code = await fixCommand(
    dir,
    { ...options, ...extra },
    {
      runner,
      generate,
      color: false,
      write: (text) => {
        output += text;
      },
    },
  );
  return { code, output };
}

const exists = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  );

describe("skillbabel fix", () => {
  it("tries candidates until one passes, then shows a dry-run diff", async () => {
    const dir = await setup();
    const runner = new MockRunner(agent);
    const { generate, requests } = generator([
      `${CORE} OVERBROAD TRIG-es TRIG-ja`, // more false activations: rejected
      `${CORE} TRIG-es TRIG-ja BREAKS-EN`, // English drops: rejected
      `${CORE} TRIG-es TRIG-ja`, // accepted
    ]);
    const { code, output } = await fix(dir, {}, runner, generate);

    expect(code).toBe(0);
    // Baseline + 3 attempts, 11 cases each.
    expect(runner.calls).toHaveLength(44);
    expect(requests).toHaveLength(3);
    expect(requests[1]?.prompt).toContain("false activations increased");
    expect(requests[2]?.prompt).toContain("English activation dropped");
    expect(output).toContain("{+");
    expect(output).toMatch(/es Spanish\s+0%\s+→\s+100% ▲/);
    expect(output).toMatch(/Babel Score\s+0\s+→\s+100 ▲/);
    // Dry run: SKILL.md untouched, proposal saved.
    expect(await readFile(path.join(dir, "SKILL.md"), "utf8")).toBe(SKILL_MD);
    expect(await exists(path.join(dir, ".skillbabel", "fix-proposal.json"))).toBe(true);
    expect(await readFile(path.join(dir, ".skillbabel", ".gitignore"), "utf8")).toContain(
      "fix-proposal.json",
    );
  });

  it("applies the saved proposal with --write without running anything again", async () => {
    const dir = await setup();
    await fix(dir, {}, new MockRunner(agent), generator([`${CORE} TRIG-es TRIG-ja`]).generate);

    const runner = new MockRunner(agent);
    const { generate, requests } = generator(["unused"]);
    const { code } = await fix(dir, { write: true }, runner, generate);

    expect(code).toBe(0);
    expect(runner.calls).toHaveLength(0);
    expect(requests).toHaveLength(0);
    const updated = await readFile(path.join(dir, "SKILL.md"), "utf8");
    expect(parseSkill(updated, dir).description).toBe(`${CORE} TRIG-es TRIG-ja`);
    expect(updated.split("\n").slice(3)).toEqual(SKILL_MD.split("\n").slice(3));
    expect(await exists(path.join(dir, ".skillbabel", "fix-proposal.json"))).toBe(false);
    const lastRun = JSON.parse(
      await readFile(path.join(dir, ".skillbabel", "last-run.json"), "utf8"),
    ) as Report;
    expect(lastRun.skill.description).toBe(`${CORE} TRIG-es TRIG-ja`);
    expect(lastRun.summary.babel.score).toBe(100);
  });

  it("ignores a proposal made with a different model", async () => {
    const dir = await setup();
    await fix(dir, {}, new MockRunner(agent), generator([`${CORE} TRIG-es TRIG-ja`]).generate);
    const runner = new MockRunner(agent);
    await fix(dir, { model: "haiku" }, runner, generator([`${CORE} TRIG-es TRIG-ja`]).generate);
    expect(runner.calls.length).toBeGreaterThan(0);
  });

  it("writes directly with --write and reuses the last test run as the baseline", async () => {
    const dir = await setup();
    await testCommand(dir, options, { runner: new MockRunner(agent), write: () => {} });

    const runner = new MockRunner(agent);
    const { code } = await fix(
      dir,
      { write: true },
      runner,
      generator([`${CORE} TRIG-es TRIG-ja`]).generate,
    );
    expect(code).toBe(0);
    expect(runner.calls).toHaveLength(11); // only the candidate, no baseline
    const updated = await readFile(path.join(dir, "SKILL.md"), "utf8");
    expect(parseSkill(updated, dir).description).toBe(`${CORE} TRIG-es TRIG-ja`);
  });

  it("exits 1 and changes nothing when no candidate passes", async () => {
    const dir = await setup();
    const { generate, requests } = generator([`${CORE} OVERBROAD TRIG-es`]);
    const { code } = await fix(dir, { attempts: 2 }, new MockRunner(agent), generate);
    expect(code).toBe(1);
    expect(requests).toHaveLength(2);
    expect(await readFile(path.join(dir, "SKILL.md"), "utf8")).toBe(SKILL_MD);
    expect(await exists(path.join(dir, ".skillbabel", "fix-proposal.json"))).toBe(false);
  });

  it("does nothing when every language already activates", async () => {
    const dir = await setup();
    const { generate, requests } = generator(["unused"]);
    const { code } = await fix(
      dir,
      {},
      new MockRunner(({ prompt }) => ({ activated: !prompt.includes("negative") })),
      generate,
    );
    expect(code).toBe(0);
    expect(requests).toHaveLength(0);
  });

  it("refuses when the skill never activates in English", async () => {
    const dir = await setup();
    await expect(
      fix(dir, {}, new MockRunner(() => ({ activated: false })), generator(["x"]).generate),
    ).rejects.toThrow(/never activated in English/);
  });

  it("needs English in the tests", async () => {
    const dir = await setup(["es", "ja"]);
    await expect(fix(dir, {}, new MockRunner(agent), generator(["x"]).generate)).rejects.toThrow(
      /needs English/,
    );
  });
});
