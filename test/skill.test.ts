import { describe, expect, it } from "vitest";
import { charLength, loadSkill, parseSkill, validateDescription } from "../src/skill.js";
import { UserError } from "../src/util/errors.js";
import { makeSkillDir, SKILL_MD } from "./helpers.js";

const skillMd = (frontmatter: string, body = "# Body\n") => `---\n${frontmatter}\n---\n\n${body}`;

describe("parseSkill", () => {
  it("parses name, description and body", () => {
    const skill = parseSkill(SKILL_MD, "/skills/commit-helper");
    expect(skill.name).toBe("commit-helper");
    expect(skill.description).toMatch(/^Writes clear/);
    expect(skill.body).toContain("# Commit Helper");
    expect(skill.warnings).toEqual([]);
  });

  it("accepts CRLF line endings and a BOM", () => {
    const raw = `﻿${SKILL_MD.replaceAll("\n", "\r\n")}`;
    expect(parseSkill(raw, "/x/commit-helper").name).toBe("commit-helper");
  });

  it("keeps unknown frontmatter fields", () => {
    const skill = parseSkill(skillMd("name: a\ndescription: b\nlicense: MIT"), "/x/a");
    expect(skill.frontmatter.license).toBe("MIT");
  });

  it("rejects a file without frontmatter", () => {
    expect(() => parseSkill("# Just markdown", "/x/a")).toThrow(/must start with YAML frontmatter/);
  });

  it("rejects invalid YAML", () => {
    expect(() => parseSkill(skillMd("name: [unclosed"), "/x/a")).toThrow(/Invalid YAML/);
  });

  it.each([
    ["Commit_Helper", /lowercase letters/],
    ["-leading", /lowercase letters/],
    ["double--hyphen", /lowercase letters/],
    ["a".repeat(65), /at most 64/],
  ])("rejects the name %s", (name, message) => {
    expect(() => parseSkill(skillMd(`name: ${name}\ndescription: ok`), "/x/a")).toThrow(message);
  });

  it("requires a description", () => {
    expect(() => parseSkill(skillMd("name: a"), "/x/a")).toThrow(/description is required/);
  });

  it("warns when the directory does not match the name", () => {
    const skill = parseSkill(skillMd("name: a\ndescription: b"), "/x/other");
    expect(skill.warnings.join()).toMatch(/does not match/);
  });

  it("warns when model invocation is disabled", () => {
    const skill = parseSkill(
      skillMd("name: a\ndescription: b\ndisable-model-invocation: true"),
      "/x/a",
    );
    expect(skill.warnings.join()).toMatch(/never activate/);
  });

  it("raises UserError so the CLI prints it without a stack", () => {
    expect(() => parseSkill("nope", "/x/a")).toThrow(UserError);
  });
});

describe("validateDescription", () => {
  it("accepts exactly 1024 characters, counting code points", () => {
    expect(validateDescription("日".repeat(1024))).toEqual([]);
    expect(validateDescription("😀".repeat(1024))).toEqual([]);
  });

  it("rejects more than 1024 characters", () => {
    expect(validateDescription("a".repeat(1025))).toEqual([
      "description is 1025 characters; the maximum is 1024",
    ]);
  });

  it("rejects XML tags but allows comparison signs", () => {
    expect(validateDescription("Use <example>this</example>")).toContain(
      "description must not contain XML tags",
    );
    expect(validateDescription("Use when size < 10 and > 2")).toEqual([]);
  });

  it("rejects blank descriptions", () => {
    expect(validateDescription("   ")).toContain("description must not be empty");
  });

  it("counts characters as code points", () => {
    expect(charLength("a😀日")).toBe(3);
  });
});

describe("loadSkill", () => {
  it("loads from the directory or from the SKILL.md path", async () => {
    const dir = await makeSkillDir();
    expect((await loadSkill(dir)).dir).toBe(dir);
    expect((await loadSkill(`${dir}/SKILL.md`)).dir).toBe(dir);
  });

  it("explains a missing SKILL.md", async () => {
    await expect(loadSkill("/definitely/not/here")).rejects.toThrow(/Could not read/);
  });
});
