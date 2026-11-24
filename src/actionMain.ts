// Entry point of the GitHub Action (bundled into action/dist/index.mjs by `npm run build:action`).
import { escapeCommand, runAction } from "./action.js";
import { cleanupSandboxesSync } from "./sandbox.js";
import { UserError } from "./util/errors.js";

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    cleanupSandboxesSync();
    process.exit(1);
  });
}

try {
  process.exitCode = await runAction();
} catch (error) {
  const message =
    error instanceof UserError
      ? [error.message, error.hint].filter(Boolean).join("\n")
      : error instanceof Error
        ? (error.stack ?? error.message)
        : String(error);
  process.stdout.write(`::error title=skillbabel::${escapeCommand(message)}\n`);
  process.exitCode = error instanceof UserError ? 2 : 1;
}
