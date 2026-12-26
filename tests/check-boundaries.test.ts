import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findBoundaryViolations } from "../scripts/check-boundaries.mjs";

describe("core package boundary check", () => {
  it("rejects a forbidden package import from core", async () => {
    const directory = await mkdtemp(join(tmpdir(), "darkly-boundary-"));
    try {
      const sourceDirectory = join(directory, "src");
      await mkdir(sourceDirectory);
      await writeFile(join(sourceDirectory, "bad.ts"), "import '@darkly/cli/internal';\n");

      expect(await findBoundaryViolations(directory)).toEqual([
        'src/bad.ts imports forbidden package "@darkly/cli/internal"',
      ]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
