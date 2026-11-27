import { describe, expect, it } from "vitest";
import {
  DEFAULT_LANGS,
  joinSplitLangs,
  LANGUAGES,
  languageName,
  parseLangList,
} from "../src/langs.js";

describe("joinSplitLangs", () => {
  it("rejoins the codes PowerShell splits off an unquoted --langs en,es,ja", () => {
    expect(joinSplitLangs(["test", "skill", "--langs", "en", "es", "JA", "--yes"])).toEqual([
      "test",
      "skill",
      "--langs",
      "en,es,JA",
      "--yes",
    ]);
    expect(joinSplitLangs(["test", "--langs", "en", "es", "./skill"])).toEqual([
      "test",
      "--langs",
      "en,es",
      "./skill",
    ]);
  });

  it("leaves arguments alone when nothing was split", () => {
    const args = ["test", "skill", "--langs", "en,es", "--model", "haiku"];
    expect(joinSplitLangs(args)).toEqual(args);
    expect(joinSplitLangs(["test", "--langs"])).toEqual(["test", "--langs"]);
  });
});

describe("languages", () => {
  it("has every default language in the registry", () => {
    for (const code of DEFAULT_LANGS) expect(LANGUAGES[code]?.code).toBe(code);
  });

  it("parses, normalizes and de-duplicates --langs", () => {
    expect(parseLangList("es, ZH,ja,es")).toEqual(["es", "zh", "ja"]);
  });

  it("rejects unknown codes with the list of supported ones", () => {
    expect(() => parseLangList("es,xx")).toThrow(/Unknown language code "xx"/);
  });

  it("rejects an empty list", () => {
    expect(() => parseLangList(" , ")).toThrow(/at least one/);
  });

  it("falls back to the code for unknown languages in reports", () => {
    expect(languageName("es")).toBe("Spanish");
    expect(languageName("tlh")).toBe("tlh");
  });

  it("uses scripts that recognize real text", () => {
    expect(LANGUAGES.ja?.script?.test("コミットメッセージを書いて")).toBe(true);
    expect(LANGUAGES.ja?.script?.test("提交信息")).toBe(false);
    expect(LANGUAGES.ko?.script?.test("커밋 메시지")).toBe(true);
    expect(LANGUAGES.hi?.script?.test("कमिट मैसेज")).toBe(true);
    expect(LANGUAGES.ar?.script?.test("رسالة commit")).toBe(true);
  });
});
