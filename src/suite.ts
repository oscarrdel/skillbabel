import type { AgentRunner, RunResult, SkillUnderTest } from "./runners/types.js";
import type { TestCase } from "./testsFile.js";
import { mapLimit } from "./util/concurrency.js";
import { UserError } from "./util/errors.js";

export interface CaseResult {
  case: TestCase;
  trials: RunResult[];
}

export interface SuiteProgress {
  done: number;
  total: number;
  testCase: TestCase;
  result: RunResult;
}

export interface SuiteOptions {
  runner: AgentRunner;
  skill: SkillUnderTest;
  cases: TestCase[];
  trials: number;
  concurrency: number;
  timeoutMs: number;
  model?: string;
  onProgress?: (progress: SuiteProgress) => void;
}

/** If this many runs fail before any succeeds, something is wrong with the setup: stop. */
const FAIL_FAST_AFTER = 4;

export function countRuns(cases: readonly TestCase[], trials: number): number {
  return cases.length * trials;
}

/** Runs every case `trials` times against the agent with bounded concurrency. */
export async function runSuite(options: SuiteOptions): Promise<CaseResult[]> {
  const jobs = options.cases.flatMap((testCase, caseIndex) =>
    Array.from({ length: options.trials }, (_, trial) => ({ testCase, caseIndex, trial })),
  );
  const results: CaseResult[] = options.cases.map((testCase) => ({
    case: testCase,
    trials: new Array<RunResult>(options.trials),
  }));
  const abort = new AbortController();
  let fatal: string | undefined;
  let done = 0;
  let succeeded = 0;
  let failed = 0;

  await mapLimit(jobs, options.concurrency, async ({ testCase, caseIndex, trial }) => {
    if (abort.signal.aborted) return;
    const result = await options.runner.run({
      prompt: testCase.prompt,
      skill: options.skill,
      timeoutMs: options.timeoutMs,
      signal: abort.signal,
      ...(options.model ? { model: options.model } : {}),
    });
    if (abort.signal.aborted) return;
    (results[caseIndex] as CaseResult).trials[trial] = result;
    done += 1;
    if (result.error) failed += 1;
    else succeeded += 1;
    options.onProgress?.({ done, total: jobs.length, testCase, result });

    if (result.fatal) {
      fatal = result.error ?? "fatal agent error";
      abort.abort();
    } else if (succeeded === 0 && failed >= Math.min(FAIL_FAST_AFTER, jobs.length)) {
      fatal = `The first ${failed} runs all failed. Last error: ${result.error}`;
      abort.abort();
    }
  });

  if (fatal) {
    throw new UserError(
      `Stopped: ${fatal}`,
      'Check that the agent works on its own (for example `claude -p "hi"`) and that you are signed in.',
    );
  }
  return results;
}
