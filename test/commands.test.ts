import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { initCommand } from "../src/commands/init.js";
import { type TestOptions, testCommand } from "../src/commands/test.js";
import type { Report } from "../src/report/report.js";
import type { JsonGenerator } from "../src/runners/claudeJson.js";
import { MockRunner } from "../src/runners/mock.js";
import { makeSkillDir, tempDir, writeTestsFile } from "./helpers.js";

vi.spyOn(process.stderr, "write").mockImplementation(() => true);

const options: TestOptions = { agent: "claude", trials: 1, concurrency: 2, timeout: 90, yes: true };

/** English always activates; other languages only on positive (non-mixed) prompts. */
const runner = () =>
  new MockRunner(({ prompt }) => ({
    activated: prompt.includes("positive") && (prompt.startsWith("en") || !prompt.includes("two")),
  }));

async function run(extra: Partial<TestOptions> = {}, langs = ["en", "es", "ja"]) {
  const dir = await makeSkillDir();
  await writeTestsFile(dir, langs);
  let output = "";
  const code = await testCommand(
    dir,
    { ...options, ...extra },
    {
      runner: runner(),
      color: false,
      write: (text) => {
        output += text;
      },
    },
  );
  return { dir, code, output };
}

describe("skillbabel test", () => {
  it("prints a table per language with the Babel Score", async () => {
    const { code, output } = await run();
    expect(code).toBe(0);
    expect(output).toMatch(/en English\s+█+\s+100%\s+2\/2/);
    expect(output).toMatch(/es Spanish\s+[█░]+\s+33%\s+1\/3/);
    expect(output).toContain("Babel Score");
    expect(output).toContain("33/100");
  });

  it("writes last-run.json and a .gitignore for it", async () => {
    const { dir } = await run();
    const report = JSON.parse(
      await readFile(path.join(dir, ".skillbabel", "last-run.json"), "utf8"),
    ) as Report;
    expect(report.summary.babel.score).toBe(33);
    expect(await readFile(path.join(dir, ".skillbabel", ".gitignore"), "utf8")).toContain(
      "last-run.json",
    );
  });

  it("prints JSON with --json", async () => {
    const { output } = await run({ json: true });
    const report = JSON.parse(output) as Report;
    expect(report.agent).toMatchObject({ id: "mock", version: "0.0.0", model: null });
    expect(report.cases[0]?.trials).toHaveLength(1);
  });

  it("writes a Markdown report", async () => {
    const file = path.join(await tempDir(), "report.md");
    await run({ markdown: file });
    const markdown = await readFile(file, "utf8");
    expect(markdown).toContain("**Babel Score: 33/100**");
    expect(markdown).toContain("| Spanish (`es`) | 33% (1/3) |");
    expect(markdown).toContain("<summary>Runs that went the wrong way</summary>");
  });

  it("exits with 1 when below --min-score and 0 when above", async () => {
    expect((await run({ minScore: 50 })).code).toBe(1);
    expect((await run({ minScore: 30 })).code).toBe(0);
  });

  it("exits with 1 when any language is below --min-activation", async () => {
    // es and ja activate on 1 of 3 positives (33%); English on all.
    expect((await run({ minActivation: 34 })).code).toBe(1);
    expect((await run({ minActivation: 33 })).code).toBe(0);
    expect((await run({ minScore: 30, minActivation: 50 })).code).toBe(1);
  });

  it("filters languages with --langs", async () => {
    const { output } = await run({ langs: "en,ja" });
    expect(output).toContain("ja Japanese");
    expect(output).not.toContain("es Spanish");
  });

  it("explains how to add languages that have no prompts", async () => {
    await expect(run({ langs: "en,ko" })).rejects.toThrow(/no prompts for: ko/);
  });

  it("explains a missing tests.json", async () => {
    const dir = await makeSkillDir();
    await expect(testCommand(dir, options, { runner: runner() })).rejects.toMatchObject({
      message: expect.stringContaining("No tests found"),
      hint: expect.stringContaining("skillbabel init"),
    });
  });

  it("reports when English never activates", async () => {
    const dir = await makeSkillDir();
    await writeTestsFile(dir, ["en", "es"]);
    let output = "";
    await testCommand(dir, options, {
      runner: new MockRunner(() => ({ activated: false })),
      color: false,
      write: (text) => {
        output += text;
      },
    });
    expect(output).toContain("never activated in English");
  });
});

describe("skillbabel init", () => {
  const generate: JsonGenerator = async (request) => {
    const isEnglish = request.prompt.includes("in English");
    return {
      data: {
        positives: ["p one", "p two", "p three"].map((p) => `${p} ${isEnglish ? "en" : "es"}`),
        negatives: ["n one", "n two"].map((p) => `${p} ${isEnglish ? "en" : "es"}`),
        ...(isEnglish ? {} : { mixed: ["mixed es"] }),
      },
    };
  };

  it("writes tests.json and refuses to overwrite it without --force", async () => {
    const dir = await makeSkillDir();
    await initCommand(dir, { langs: "en,es" }, { generate, generatorVersion: "9.9.9" });
    const file = JSON.parse(await readFile(path.join(dir, ".skillbabel", "tests.json"), "utf8"));
    expect(file).toMatchObject({ version: 1, skill: "commit-helper", languages: ["en", "es"] });
    expect(file.cases).toHaveLength(11);

    await expect(
      initCommand(dir, { langs: "en,es" }, { generate, generatorVersion: "9.9.9" }),
    ).rejects.toThrow(/already exists/);
    await initCommand(dir, { langs: "es", force: true }, { generate, generatorVersion: "9.9.9" });
    const regenerated = JSON.parse(
      await readFile(path.join(dir, ".skillbabel", "tests.json"), "utf8"),
    );
    expect(regenerated.languages).toEqual(["es"]);
  });
});
