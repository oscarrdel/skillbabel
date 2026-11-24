import { describe, expect, it } from "vitest";
import {
  buildFixPrompt,
  checkCandidate,
  type FixRequest,
  normalizeDescription,
  sharedCharRun,
  sharedWordRun,
  writeCandidate,
} from "../src/fix/candidate.js";
import { renderWordDiff, wordDiff } from "../src/fix/diff.js";
import { failingLanguages, judgeCandidate, overallFalseActivation } from "../src/fix/judge.js";
import { renderComparison } from "../src/fix/render.js";
import type { Report } from "../src/report/report.js";
import type { JsonGenerator } from "../src/runners/claudeJson.js";
import type { LanguageScore, Summary } from "../src/score.js";
import { computeBabelScore } from "../src/score.js";

function lang(code: string, activated: number, total: number, falseActivated = 0): LanguageScore {
  return {
    lang: code,
    positives: { activated, total, errors: 0 },
    mixed: { activated: 0, total: 0, errors: 0 },
    negatives: { activated: falseActivated, total: 2, errors: 0 },
    activationRate: total === 0 ? null : activated / total,
    falseActivationRate: falseActivated / 2,
    mixedRate: null,
    otherSkills: {},
  };
}

function summary(...languages: LanguageScore[]): Summary {
  return { languages, babel: computeBabelScore(languages), runs: 0, errors: 0, reportedCostUsd: 0 };
}

describe("judgeCandidate", () => {
  const before = summary(lang("en", 3, 3), lang("es", 1, 4), lang("ja", 2, 4));

  it("accepts better non-English activation with English intact", () => {
    const after = summary(lang("en", 3, 3), lang("es", 3, 4), lang("ja", 2, 4));
    expect(judgeCandidate(before, after)).toEqual({ accepted: true, reasons: [] });
  });

  it("rejects when English drops", () => {
    const after = summary(lang("en", 2, 3), lang("es", 4, 4), lang("ja", 4, 4));
    expect(judgeCandidate(before, after).reasons).toEqual([
      "English activation dropped (100% → 67%)",
    ]);
  });

  it("rejects when non-English does not improve", () => {
    const after = summary(lang("en", 3, 3), lang("es", 2, 4), lang("ja", 1, 4));
    expect(judgeCandidate(before, after).reasons[0]).toMatch(/did not improve \(38% → 38%\)/);
  });

  it("rejects descriptions that start matching negatives", () => {
    const after = summary(lang("en", 3, 3), lang("es", 4, 4, 1), lang("ja", 4, 4));
    expect(judgeCandidate(before, after).reasons).toEqual([
      "false activations increased (0% → 17%)",
    ]);
  });

  it("lists failing languages and overall false activation", () => {
    expect(failingLanguages(before).map((l) => l.lang)).toEqual(["es", "ja"]);
    expect(overallFalseActivation(summary(lang("en", 1, 1, 1), lang("es", 1, 1)))).toBe(0.25);
  });
});

describe("wordDiff", () => {
  it("keeps the shared core and marks the added part", () => {
    const parts = wordDiff("Writes commit messages.", "Writes commit messages. Also: es commit.");
    expect(parts).toEqual([
      { type: "same", text: "Writes commit messages." },
      { type: "added", text: " Also: es commit." },
    ]);
    expect(renderWordDiff(parts, false)).toBe("Writes commit messages.{+ Also: es commit.+}");
  });

  it("marks removals", () => {
    expect(renderWordDiff(wordDiff("a b c", "a c"), false)).toBe("a [-b -]c");
  });
});

describe("renderComparison", () => {
  it("shows before, after and direction per language", () => {
    const text = renderComparison(
      summary(lang("en", 3, 3), lang("es", 1, 4)),
      summary(lang("en", 3, 3), lang("es", 4, 4)),
      false,
    );
    expect(text).toMatch(/es Spanish\s+25%\s+→\s+100% ▲/);
    expect(text).toMatch(/Babel Score\s+25\s+→\s+100 ▲/);
    expect(text).toMatch(/en English\s+100%\s+→\s+100%$/m);
  });
});

const baseline = {
  cases: [
    {
      id: "es-pos-1",
      lang: "es",
      kind: "positive",
      prompt: "hazme el mensaje de commit de lo que tengo en staged",
      trials: [{ activated: false, otherSkills: [], durationMs: 1 }],
    },
    {
      id: "es-pos-2",
      lang: "es",
      kind: "positive",
      prompt: "escríbeme el commit",
      trials: [{ activated: true, otherSkills: [], durationMs: 1 }],
    },
    {
      id: "es-neg-1",
      lang: "es",
      kind: "negative",
      prompt: "¿cómo deshago el último commit?",
      trials: [{ activated: true, otherSkills: [], durationMs: 1 }],
    },
  ],
} as unknown as Report;

const request: FixRequest = {
  skill: { name: "commit-helper", description: "Writes commit messages.", body: "# Body" },
  baseline,
  targets: [lang("es", 1, 2)],
  previous: [],
};

describe("buildFixPrompt", () => {
  it("lists missed requests and negatives, and asks to keep the English core", () => {
    const prompt = buildFixPrompt(request);
    expect(prompt).toContain("Spanish (es): activated on 1 of 2 test requests");
    expect(prompt).toContain('"hazme el mensaje de commit de lo que tengo en staged"');
    expect(prompt).not.toContain('"escríbeme el commit"\n'); // activated, not listed as missed
    expect(prompt).toContain(
      '"¿cómo deshago el último commit?" (it wrongly activated on this one)',
    );
    expect(prompt).toContain("Keeps the current English description as its core");
    expect(prompt).toContain("Never reuse 4 or more consecutive words");
  });

  it("includes rejected attempts", () => {
    const prompt = buildFixPrompt({
      ...request,
      previous: [
        {
          description: "Too broad.",
          reasons: ["false activations increased (0% → 50%)"],
          summary: summary(lang("en", 1, 1), lang("es", 1, 1)),
        },
      ],
    });
    expect(prompt).toContain('Attempt 1: "Too broad."');
    expect(prompt).toContain("Rejected because false activations increased");
  });
});

describe("checkCandidate", () => {
  const prompts = baseline.cases.map((c) => c.prompt);

  it("accepts a compact multilingual description", () => {
    expect(
      checkCandidate(
        'Writes commit messages. es: "mensaje de commit".',
        "Writes commit messages.",
        prompts,
      ),
    ).toEqual([]);
  });

  it("rejects copying a test prompt, ignoring case and punctuation", () => {
    const problems = checkCandidate(
      "Writes commit messages, e.g. Hazme el mensaje de commit, de lo que tengo en staged!",
      "Writes commit messages.",
      prompts,
    );
    expect(problems.join()).toMatch(/copies the test request/);
  });

  it("rejects unchanged, too long and XML descriptions", () => {
    expect(checkCandidate("Writes commit messages.", "Writes commit messages.", [])).toContain(
      "it is identical to the current description",
    );
    expect(checkCandidate("a".repeat(1100), "x", []).join()).toMatch(/1100 characters/);
    expect(checkCandidate("Use <b>this</b>", "x", []).join()).toMatch(/XML/);
  });

  // Real overfitting caught in a live run: the writer lifted clauses from the test prompts.
  it("rejects clauses lifted from test prompts, in spaced and unspaced scripts", () => {
    const es =
      "Ya tengo los cambios listos para subir pero nunca sé qué poner al guardarlos en el historial, ¿puedes mirar lo que he preparado y escribirme algo claro que explique qué hice y por qué?";
    expect(sharedWordRun('es: "explicar qué hice y por qué"', es)).toBe("qué hice y por");
    const hi =
      "मेरे स्टेज्ड बदलावों को देखकर बताओ कि इतिहास में इन्हें किस लाइन से दर्ज करूँ, ताकि टीम को बाद में समझ आए कि ये क्यों किया गया था।";
    expect(sharedWordRun('hi: "इतिहास में किस लाइन से दर्ज करूँ"', hi)).toBe("किस लाइन से दर्ज");
    const zh = "我刚把登录模块token过期重试的bug修了，文件都暂存了，帮我按规范写一条提交说明";
    expect(sharedCharRun('zh: "按规范写一条提交说明"', zh)).toBe("按规范写一条提交");
    expect(
      checkCandidate('Writes commits. es: "explicar qué hice y por qué"', "Writes commits.", [
        es,
      ]).join(),
    ).toMatch(/reuses "qué hice y por"/);
  });

  it("allows short core vocabulary and katakana loanwords", () => {
    const ja = "ステージしたやつのコミットメッセージ書いて";
    expect(sharedCharRun('ja: "コミットメッセージ", "ステージした変更"', ja)).toBeUndefined();
    const es = "hazme el mensaje de commit para lo que tengo en staged";
    expect(sharedWordRun('es: "mensaje de commit", "hazme el commit"', es)).toBeUndefined();
  });

  it("does not count wording the description already had", () => {
    const en = "Use when the user asks to write a commit message today";
    const current = "Writes commits. Use when the user asks to write a commit message.";
    expect(checkCandidate(`${current} es: "mensaje de commit".`, current, [en])).toEqual([]);
  });

  it("collapses whitespace to one line", () => {
    expect(normalizeDescription("  Line one.\n  Line   two. ")).toBe("Line one. Line two.");
  });
});

describe("writeCandidate", () => {
  it("feeds problems back and returns the first valid description", async () => {
    const prompts: string[] = [];
    const answers = [
      { description: "a".repeat(1100), rationale: "long" },
      { description: "Writes commit messages. es: commit.", rationale: "added es" },
    ];
    const generate: JsonGenerator = async (req) => {
      prompts.push(req.prompt);
      return { data: answers[prompts.length - 1], costUsd: 0.01 };
    };
    const candidate = await writeCandidate(request, generate);
    expect(candidate).toEqual({
      description: "Writes commit messages. es: commit.",
      rationale: "added es",
      costUsd: 0.02,
    });
    expect(prompts[1]).toMatch(/rejected because description is 1100 characters/);
  });

  it("gives up after three invalid answers", async () => {
    const generate: JsonGenerator = async () => ({
      data: { description: "<x>bad</x>", rationale: "" },
    });
    await expect(writeCandidate(request, generate)).rejects.toThrow(/after 3 tries.*XML/);
  });
});
