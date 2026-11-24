import { writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { badgeColor, badgeMarkdown, badgeUrl } from "../src/badge.js";
import { badgeCommand } from "../src/commands/badge.js";
import { testCommand } from "../src/commands/test.js";
import { MockRunner } from "../src/runners/mock.js";
import { makeSkillDir, writeTestsFile } from "./helpers.js";

const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

describe("badge", () => {
  it.each([
    [100, "brightgreen"],
    [90, "brightgreen"],
    [85, "green"],
    [70, "yellowgreen"],
    [55, "yellow"],
    [40, "orange"],
    [10, "red"],
    [null, "lightgrey"],
  ])("colors a score of %s %s", (score, color) => {
    expect(badgeColor(score)).toBe(color);
  });

  it("builds a shields.io static badge URL with the globe label", () => {
    expect(badgeUrl(87)).toBe("https://img.shields.io/badge/%F0%9F%8C%8D%20babel%20score-87-green");
    expect(badgeUrl(null)).toBe(
      "https://img.shields.io/badge/%F0%9F%8C%8D%20babel%20score-n%2Fa-lightgrey",
    );
  });

  it("prints Markdown, optionally linked", () => {
    expect(badgeMarkdown(87)).toBe(`![babel score 87](${badgeUrl(87)})`);
    expect(badgeMarkdown(87, "https://example.com")).toBe(
      `[![babel score 87](${badgeUrl(87)})](https://example.com)`,
    );
  });
});

describe("skillbabel badge", () => {
  async function skillWithRun() {
    const dir = await makeSkillDir();
    await writeTestsFile(dir, ["en", "es"]);
    const runner = new MockRunner(({ prompt }) => ({
      activated: prompt.includes("positive") && (prompt.startsWith("en") || prompt.includes("one")),
    }));
    await testCommand(
      dir,
      { agent: "claude", trials: 1, concurrency: 2, timeout: 90, yes: true },
      { runner, write: () => {} },
    );
    return dir;
  }

  it("prints the badge of the last run", async () => {
    const dir = await skillWithRun();
    let output = "";
    await badgeCommand(dir, {}, (text) => {
      output += text;
    });
    // es: 1 of 3 positives (pos-1 yes, pos-2 no, mixed no) → 33% ÷ 100% = 33
    expect(output).toBe(`${badgeMarkdown(33)}\n`);
  });

  it("warns when SKILL.md changed after the last run", async () => {
    const dir = await skillWithRun();
    const file = path.join(dir, "SKILL.md");
    await writeFile(file, "---\nname: commit-helper\ndescription: Something else.\n---\n");
    stderr.mockClear();
    await badgeCommand(dir, {}, () => {});
    expect(stderr.mock.calls.join("")).toMatch(/different description/);
  });

  it("asks for a test run first", async () => {
    const dir = await makeSkillDir();
    await expect(badgeCommand(dir)).rejects.toMatchObject({
      hint: expect.stringContaining("skillbabel test"),
    });
  });
});
