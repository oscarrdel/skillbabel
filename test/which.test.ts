import { describe, expect, it } from "vitest";
import { findExecutable } from "../src/util/which.js";

describe("findExecutable", () => {
  it("finds node itself by absolute path", async () => {
    expect(await findExecutable(process.execPath)).toBeTruthy();
  });

  it("finds a command on PATH", async () => {
    expect(await findExecutable("node")).toBeTruthy();
  });

  it("returns undefined for a missing command", async () => {
    expect(await findExecutable("definitely-not-a-real-command-xyz")).toBeUndefined();
  });
});
