import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scanLocalSource } from "../packages/core/src/scan/discover.js";

describe("local Markdown discovery", () => {
  it("applies include and exclude patterns and does not follow symlinks", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-scan-"));
    const outside = await mkdtemp(join(tmpdir(), "darkly-outside-"));
    try {
      await mkdir(join(root, "docs"), { recursive: true });
      await mkdir(join(root, "node_modules", "package"), { recursive: true });
      await writeFile(join(root, "README.md"), "# Home\n");
      await writeFile(join(root, "docs", "guide.md"), "# Guide\n");
      await writeFile(join(root, "node_modules", "package", "hidden.md"), "# Hidden\n");
      await writeFile(join(outside, "secret.md"), "# External\n");
      await symlink(join(outside, "secret.md"), join(root, "linked.md"));

      const documents = await scanLocalSource(root, ["**/*.md"], ["**/node_modules/**"]);

      expect(documents.map(({ relPath }) => relPath)).toEqual(["README.md", "docs/guide.md"]);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });
});
