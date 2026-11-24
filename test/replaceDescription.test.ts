import { describe, expect, it } from "vitest";
import { parseSkill, replaceDescription } from "../src/skill.js";
import { SKILL_MD } from "./helpers.js";

const NEW =
  'Writes commit messages. Also use for: es: "mensaje de commit"; zh: 提交信息; ja: コミット';

describe("replaceDescription", () => {
  it("replaces a plain scalar and keeps everything else byte for byte", () => {
    const result = replaceDescription(SKILL_MD, NEW);
    expect(parseSkill(result, "/x/commit-helper").description).toBe(NEW);
    // Line 2 is the description; every other line is untouched.
    const after = result.split("\n");
    const before = SKILL_MD.split("\n");
    expect(after).toHaveLength(before.length);
    expect(after.filter((_, i) => i !== 2)).toEqual(before.filter((_, i) => i !== 2));
  });

  it("replaces a folded block scalar without swallowing the next key", () => {
    const raw =
      "---\nname: a\ndescription: >-\n  folded text\n  over lines\nlicense: MIT\n---\n# Body\n";
    const result = replaceDescription(raw, "New text");
    expect(result).toBe("---\nname: a\ndescription: New text\nlicense: MIT\n---\n# Body\n");
  });

  it("replaces a quoted scalar and keeps comments", () => {
    const raw =
      "---\n# owner: docs team\nname: a\ndescription: 'Old: text' # inline note\n---\nBody\n";
    const result = replaceDescription(raw, "New: text");
    expect(result).toContain("# owner: docs team\n");
    expect(result).toContain("# inline note");
    expect(parseSkill(result, "/x/a").description).toBe("New: text");
  });

  it("keeps CRLF line endings", () => {
    const raw = SKILL_MD.replaceAll("\n", "\r\n");
    const result = replaceDescription(raw, NEW);
    expect(result.split("\r\n").length).toBe(raw.split("\r\n").length);
    expect(parseSkill(result, "/x/commit-helper").description).toBe(NEW);
  });

  it("round-trips Arabic, Hindi and quotes", () => {
    const text = 'Use for "commit" — رسالة commit · कमिट मैसेज: yes';
    expect(parseSkill(replaceDescription(SKILL_MD, text), "/x/commit-helper").description).toBe(
      text,
    );
  });

  it("explains a missing description", () => {
    expect(() => replaceDescription("---\nname: a\n---\nBody", "x")).toThrow(/no description/);
  });
});
