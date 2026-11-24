import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { z } from "zod";
import { errorMessage, UserError } from "./util/errors.js";

export const SKILL_FILE = "SKILL.md";
export const MAX_NAME_LENGTH = 64;
export const MAX_DESCRIPTION_LENGTH = 1024;

const NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const XML_TAG_PATTERN = /<\/?[A-Za-z][\w.:-]*(?:\s[^<>]*)?\/?>/;
// `d` gives match indices, used to rewrite the frontmatter in place. U+FEFF is an optional BOM.
const FRONTMATTER_PATTERN = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/d;

export interface Skill {
  /** Absolute path of the skill directory. */
  dir: string;
  /** Absolute path of SKILL.md. */
  file: string;
  name: string;
  description: string;
  /** All frontmatter fields, including ones skillbabel does not use. */
  frontmatter: Record<string, unknown>;
  body: string;
  /** Full SKILL.md content as read from disk. */
  raw: string;
  warnings: string[];
}

/** Length in Unicode code points, which is what "characters" means in the Agent Skills spec. */
export function charLength(text: string): number {
  return [...text].length;
}

/** Returns the problems with a description, or an empty list if it follows the standard. */
export function validateDescription(description: string): string[] {
  const problems: string[] = [];
  if (description.trim().length === 0) problems.push("description must not be empty");
  const length = charLength(description);
  if (length > MAX_DESCRIPTION_LENGTH) {
    problems.push(`description is ${length} characters; the maximum is ${MAX_DESCRIPTION_LENGTH}`);
  }
  if (XML_TAG_PATTERN.test(description)) problems.push("description must not contain XML tags");
  return problems;
}

const frontmatterSchema = z.looseObject({
  name: z
    .string({ error: "name is required and must be a string" })
    .min(1, "name must not be empty")
    .max(MAX_NAME_LENGTH, `name must be at most ${MAX_NAME_LENGTH} characters`)
    .regex(
      NAME_PATTERN,
      "name must use only lowercase letters, numbers and single hyphens (e.g. commit-helper)",
    ),
  description: z
    .string({ error: "description is required and must be a string" })
    .superRefine((value, ctx) => {
      for (const problem of validateDescription(value))
        ctx.addIssue({ code: "custom", message: problem });
    }),
});

export interface ParsedSkillFile {
  frontmatter: Record<string, unknown>;
  frontmatterText: string;
  body: string;
}

/** Splits SKILL.md into its YAML frontmatter and Markdown body. */
export function splitFrontmatter(raw: string): ParsedSkillFile {
  const match = FRONTMATTER_PATTERN.exec(raw);
  if (!match) {
    throw new UserError(
      `${SKILL_FILE} must start with YAML frontmatter between two "---" lines.`,
      "Example:\n---\nname: my-skill\ndescription: What it does and when to use it.\n---",
    );
  }
  const frontmatterText = match[1] ?? "";
  let data: unknown;
  try {
    data = YAML.parse(frontmatterText);
  } catch (error) {
    throw new UserError(`Invalid YAML in ${SKILL_FILE} frontmatter: ${errorMessage(error)}`);
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    throw new UserError(`${SKILL_FILE} frontmatter must be a YAML mapping (key: value pairs).`);
  }
  return { frontmatter: data as Record<string, unknown>, frontmatterText, body: match[2] ?? "" };
}

/** Parses and validates SKILL.md content. `dir` is only used for warnings and paths. */
export function parseSkill(raw: string, dir: string): Skill {
  const { frontmatter, body } = splitFrontmatter(raw);
  const result = frontmatterSchema.safeParse(frontmatter);
  if (!result.success) {
    const problems = result.error.issues.map((issue) => `  - ${issue.message}`).join("\n");
    throw new UserError(`Invalid ${SKILL_FILE} frontmatter:\n${problems}`);
  }
  const { name, description } = result.data;
  const warnings: string[] = [];
  const dirName = path.basename(dir);
  if (dirName !== name) {
    warnings.push(
      `Directory "${dirName}" does not match the skill name "${name}". The Agent Skills spec expects them to match; skillbabel installs the skill as "${name}".`,
    );
  }
  if (/anthropic|claude/.test(name)) {
    warnings.push(
      `The name "${name}" contains a reserved word ("anthropic" or "claude"); some platforms reject it.`,
    );
  }
  if (frontmatter["disable-model-invocation"] === true) {
    warnings.push(
      "disable-model-invocation is true: agents never activate this skill on their own, so positive tests will fail.",
    );
  }
  return {
    dir,
    file: path.join(dir, SKILL_FILE),
    name,
    description,
    frontmatter,
    body,
    raw,
    warnings,
  };
}

/**
 * Returns SKILL.md content with only the `description` value replaced. Everything else
 * (other keys, comments, key order, line endings, the body) is kept byte for byte.
 */
export function replaceDescription(raw: string, description: string): string {
  const match = FRONTMATTER_PATTERN.exec(raw);
  const span = match?.indices?.[1];
  if (!span) throw new UserError(`${SKILL_FILE} has no YAML frontmatter.`);
  const [start, end] = span;
  const frontmatter = raw.slice(start, end);
  const doc = YAML.parseDocument(frontmatter);
  const pair = YAML.isMap(doc.contents)
    ? doc.contents.items.find((item) => YAML.isScalar(item.key) && item.key.value === "description")
    : undefined;
  const node = pair?.value;
  if (!YAML.isNode(node) || !node.range) {
    throw new UserError(`${SKILL_FILE} has no description to replace.`);
  }
  const [valueStart, valueEnd] = node.range;
  // Block scalars include their final line break in the range; keep it.
  const trailing = /\s*$/.exec(frontmatter.slice(valueStart, valueEnd))?.[0] ?? "";
  const rendered = YAML.stringify(description, { lineWidth: 0 }).trimEnd();
  const updated =
    frontmatter.slice(0, valueStart) + rendered + trailing + frontmatter.slice(valueEnd);
  const result = raw.slice(0, start) + updated + raw.slice(end);
  if (splitFrontmatter(result).frontmatter.description !== description) {
    throw new Error("Internal error: the new description did not survive a YAML round trip.");
  }
  return result;
}

/** Loads a skill from its directory (or from a path to its SKILL.md). */
export async function loadSkill(target: string): Promise<Skill> {
  let dir = path.resolve(target);
  if (path.basename(dir) === SKILL_FILE) dir = path.dirname(dir);
  const file = path.join(dir, SKILL_FILE);
  let raw: string;
  try {
    const info = await stat(dir);
    if (!info.isDirectory()) throw new UserError(`${target} is not a directory.`);
    raw = await readFile(file, "utf8");
  } catch (error) {
    if (error instanceof UserError) throw error;
    throw new UserError(`Could not read ${file}.`, "Pass the directory that contains SKILL.md.");
  }
  return parseSkill(raw, dir);
}
