import { UserError } from "./util/errors.js";

export interface Language {
  /** ISO 639-1 code used in tests.json and on the command line. */
  code: string;
  /** English name, used in reports and in generation prompts. */
  name: string;
  /** Extra guidance for the prompt generator (variant, script, typing habits). */
  generatorHint?: string;
  /**
   * Characters that a prompt written in this language must contain. Used to reject
   * generator output that came back in the wrong language. Omitted for Latin-script languages.
   */
  script?: RegExp;
}

/**
 * Supported languages. To add one, add an entry here (see CONTRIBUTING.md).
 * Order matters only for display: reports list languages in the order they were requested.
 */
export const LANGUAGES: Record<string, Language> = {
  en: { code: "en", name: "English" },
  es: { code: "es", name: "Spanish" },
  pt: {
    code: "pt",
    name: "Portuguese",
    generatorHint: "Use Brazilian Portuguese, the variant most developers type.",
  },
  fr: { code: "fr", name: "French" },
  de: { code: "de", name: "German" },
  it: { code: "it", name: "Italian" },
  nl: { code: "nl", name: "Dutch" },
  pl: { code: "pl", name: "Polish" },
  tr: { code: "tr", name: "Turkish" },
  id: { code: "id", name: "Indonesian" },
  vi: { code: "vi", name: "Vietnamese" },
  ru: { code: "ru", name: "Russian", script: /\p{Script=Cyrillic}/u },
  uk: { code: "uk", name: "Ukrainian", script: /\p{Script=Cyrillic}/u },
  zh: {
    code: "zh",
    name: "Chinese",
    generatorHint: "Use Simplified Chinese as typed in mainland China.",
    script: /\p{Script=Han}/u,
  },
  ja: {
    code: "ja",
    name: "Japanese",
    script: /[\p{Script=Hiragana}\p{Script=Katakana}]/u,
  },
  ko: { code: "ko", name: "Korean", script: /\p{Script=Hangul}/u },
  hi: {
    code: "hi",
    name: "Hindi",
    generatorHint: "Write the positive and negative prompts in Devanagari script.",
    script: /\p{Script=Devanagari}/u,
  },
  bn: { code: "bn", name: "Bengali", script: /\p{Script=Bengali}/u },
  ar: {
    code: "ar",
    name: "Arabic",
    generatorHint: "Use Modern Standard Arabic or common colloquial phrasing developers type.",
    script: /\p{Script=Arabic}/u,
  },
  fa: { code: "fa", name: "Persian", script: /\p{Script=Arabic}/u },
  he: { code: "he", name: "Hebrew", script: /\p{Script=Hebrew}/u },
  th: { code: "th", name: "Thai", script: /\p{Script=Thai}/u },
};

export const DEFAULT_LANGS = ["en", "es", "pt", "fr", "de", "zh", "ja", "ko", "hi", "ar"] as const;

export const BASELINE_LANG = "en";

export function getLanguage(code: string): Language {
  const lang = LANGUAGES[code];
  if (!lang) {
    throw new UserError(
      `Unknown language code "${code}".`,
      `Supported codes: ${Object.keys(LANGUAGES).join(", ")}. See CONTRIBUTING.md to add one.`,
    );
  }
  return lang;
}

/** Display name for a code that may not be in the registry (tests.json can be edited by hand). */
export function languageName(code: string): string {
  return LANGUAGES[code]?.name ?? code;
}

/**
 * PowerShell passes an unquoted `--langs en,es,ja` to native programs as three arguments:
 * `--langs en es ja`. This joins the known language codes that follow the value of `--langs`
 * back into it, so the command means what was typed in every shell.
 */
export function joinSplitLangs(args: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    out.push(arg);
    const next = args[i + 1];
    if (arg !== "--langs" || next === undefined) continue;
    let value = next;
    i++;
    for (
      let code = args[i + 1];
      code !== undefined && Object.hasOwn(LANGUAGES, code.toLowerCase());
      code = args[i + 1]
    ) {
      value += `,${code}`;
      i++;
    }
    out.push(value);
  }
  return out;
}

/** Parses "es,zh, ja" into ["es","zh","ja"], validating codes and removing duplicates. */
export function parseLangList(input: string): string[] {
  const codes = input
    .split(",")
    .map((code) => code.trim().toLowerCase())
    .filter(Boolean);
  if (codes.length === 0) {
    throw new UserError("--langs needs at least one language code, for example --langs es,zh,ja");
  }
  for (const code of codes) getLanguage(code);
  return [...new Set(codes)];
}
