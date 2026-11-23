import { describe, expect, it } from "vitest";
import {
  buildGenerationPrompt,
  generateTests,
  generationSchema,
  toTestCases,
  validateGenerated,
} from "../src/generate.js";
import { getLanguage } from "../src/langs.js";
import type { JsonGenerator, JsonRequest } from "../src/runners/claudeJson.js";

const skill = {
  name: "commit-helper",
  description: "Writes commit messages from staged changes.",
  body: "# Commit Helper\nRun git diff --staged.",
};

const goodEs = {
  positives: [
    "hazme el commit",
    "escríbeme un mensaje de commit para esto",
    "¿qué pongo en el -m?",
  ],
  negatives: ["¿cómo deshago el último commit?", "configura un hook de pre-commit"],
  mixed: ["hazme el commit message de estos cambios"],
};

describe("buildGenerationPrompt", () => {
  it("asks for natural prompts, near-miss negatives and a mixed prompt", () => {
    const prompt = buildGenerationPrompt(skill, getLanguage("es"));
    expect(prompt).toContain("Skill description: Writes commit messages");
    expect(prompt).toContain("native Spanish speaker");
    expect(prompt).toContain("Do NOT translate or paraphrase");
    expect(prompt).toContain('"mixed"');
  });

  it("does not ask for a mixed prompt in English", () => {
    expect(buildGenerationPrompt(skill, getLanguage("en"))).not.toContain('"mixed"');
    expect(generationSchema(getLanguage("en")).required).toEqual(["positives", "negatives"]);
  });

  it("includes language-specific hints", () => {
    expect(buildGenerationPrompt(skill, getLanguage("zh"))).toContain("Simplified Chinese");
  });
});

describe("validateGenerated", () => {
  it("accepts a well-formed answer", () => {
    expect(validateGenerated(goodEs, getLanguage("es")).mixed).toHaveLength(1);
  });

  it("rejects wrong counts", () => {
    expect(() =>
      validateGenerated({ ...goodEs, positives: ["only one"] }, getLanguage("es")),
    ).toThrow(/wrong shape/);
  });

  it("rejects duplicates", () => {
    const answer = { ...goodEs, negatives: ["hazme el commit", "otra cosa"] };
    expect(() => validateGenerated(answer, getLanguage("es"))).toThrow(/different/);
  });

  it("rejects prompts in the wrong script", () => {
    const answer = {
      positives: [
        "コミットメッセージ書いて",
        "write my commit message",
        "差分見てコミット文を考えて",
      ],
      negatives: ["リベースのやり方を教えて", "コンフリクトを直して"],
      mixed: ["staged changesのcommit messageを書いて"],
    };
    expect(() => validateGenerated(answer, getLanguage("ja"))).toThrow(/not written in Japanese/);
  });

  it("requires English words in the mixed prompt for non-Latin scripts", () => {
    const answer = {
      positives: ["帮我写个提交信息", "暂存区的改动帮我写说明", "这次提交该怎么描述"],
      negatives: ["怎么合并提交", "推送被拒绝了"],
      mixed: ["帮我写提交说明"],
    };
    expect(() => validateGenerated(answer, getLanguage("zh"))).toThrow(
      /combine Chinese and English/,
    );
  });
});

describe("toTestCases", () => {
  it("assigns stable ids and kinds", () => {
    const cases = toTestCases("es", validateGenerated(goodEs, getLanguage("es")));
    expect(cases.map((c) => c.id)).toEqual([
      "es-pos-1",
      "es-pos-2",
      "es-pos-3",
      "es-mix-1",
      "es-neg-1",
      "es-neg-2",
    ]);
    expect(cases.find((c) => c.id === "es-mix-1")).toMatchObject({ kind: "positive", mixed: true });
  });
});

describe("generateTests", () => {
  it("generates every language and retries a rejected answer with feedback", async () => {
    const requests: JsonRequest[] = [];
    let esAttempts = 0;
    const generate: JsonGenerator = async (request) => {
      requests.push(request);
      if (request.prompt.includes("in English")) {
        return {
          data: {
            positives: ["a commit msg pls", "write the commit", "what do I put in -m"],
            negatives: ["squash commits", "set up husky"],
          },
          costUsd: 0.01,
        };
      }
      esAttempts += 1;
      return { data: esAttempts === 1 ? { positives: [] } : goodEs, costUsd: 0.01 };
    };
    const { file, costUsd } = await generateTests({
      skill,
      langs: ["en", "es"],
      generate,
      generatedBy: "test",
    });
    expect(file.languages).toEqual(["en", "es"]);
    expect(file.cases).toHaveLength(5 + 6);
    expect(esAttempts).toBe(2);
    expect(requests.at(-1)?.prompt).toContain("previous answer was rejected");
    expect(costUsd).toBeCloseTo(0.03);
  });

  it("fails after repeated bad answers", async () => {
    const generate: JsonGenerator = async () => ({ data: { nope: true } });
    await expect(
      generateTests({ skill, langs: ["es"], generate, generatedBy: "test" }),
    ).rejects.toThrow(/Could not generate Spanish prompts/);
  });
});
