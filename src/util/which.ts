import { constants } from "node:fs";
import { access } from "node:fs/promises";
import path from "node:path";

async function isExecutable(file: string): Promise<boolean> {
  try {
    await access(file, process.platform === "win32" ? constants.F_OK : constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Finds a command on PATH (honoring PATHEXT on Windows) and returns its full path, or undefined.
 * Needed because on Windows a missing command is reported by cmd.exe in the user's locale
 * instead of as ENOENT.
 */
export async function findExecutable(
  command: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string | undefined> {
  const isWindows = process.platform === "win32";
  const extensions = isWindows
    ? ["", ...(env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean)]
    : [""];
  const hasDir = command.includes("/") || (isWindows && command.includes("\\"));
  const dirs = hasDir ? [""] : (env.PATH ?? env.Path ?? "").split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const extension of extensions) {
      const candidate = path.resolve(dir, command + extension);
      if (await isExecutable(candidate)) return candidate;
    }
  }
  return undefined;
}
