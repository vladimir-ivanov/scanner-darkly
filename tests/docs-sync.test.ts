import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkDocumentation,
  collectCliSurface,
  collectConfigKeys,
} from "../scripts/check-docs.mjs";

describe("documentation sync check", () => {
  it("collects nested CLI commands and long options", () => {
    const source = `
program
  .command("skill")
  .command("install")
  .option("--global", "install globally");
program
  .command("build")
  .option("-o, --output <directory>", "output directory")
  .option("--no-open", "skip preview");
`;
    expect(collectCliSurface(source)).toEqual({
      commands: ["build", "skill", "skill install"],
      options: ["--global", "--no-open", "--output"],
    });
  });

  it("collects configuration schema keys", () => {
    const source = `
export const configSchema = z.object({
  site: z.object({
    title: z.string(),
  }),
  sources: z.array(sourceSchema),
  audience: z.object({
    fallback: audienceSchema,
  }),
});
`;
    expect(collectConfigKeys(source)).toEqual(["audience", "fallback", "site", "sources", "title"]);
  });

  it("reports undocumented CLI, config, and package surfaces", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-docs-sync-"));
    try {
      await mkdir(join(root, "packages/cli/src"), { recursive: true });
      await mkdir(join(root, "packages/core/src/config"), { recursive: true });
      await mkdir(join(root, "docs"), { recursive: true });
      await writeFile(
        join(root, "packages/cli/package.json"),
        JSON.stringify({ name: "@darkly/cli" }),
      );
      await writeFile(
        join(root, "packages/cli/src/main.ts"),
        `
program
  .command("skill")
  .command("install")
  .option("--global", "install globally");
`,
      );
      await writeFile(
        join(root, "packages/core/src/config/schema.ts"),
        `
export const configSchema = z.object({
  site: z.object({
    title: z.string(),
  }),
});
`,
      );
      await writeFile(join(root, "README.md"), "# Fixture\n");
      await writeFile(join(root, "SKILL.md"), "# Skill\n");
      await writeFile(join(root, "darkly.example.toml"), 'title = "Docs"\n');
      await writeFile(join(root, "packages/cli/README.md"), "# CLI\n");
      await writeFile(join(root, "docs/guide.md"), "darkly skill install --global\nsite title\n");

      const issues = await checkDocumentation(root);
      expect(issues).toContain('Package "@darkly/cli" is not listed in README.md.');

      await writeFile(join(root, "README.md"), "# Fixture\n\nUse `@darkly/cli`.\n");
      await writeFile(join(root, "docs/guide.md"), "darkly skill install --global\nsite title\n");
      expect(await checkDocumentation(root)).toEqual([]);

      await writeFile(join(root, "docs/guide.md"), "darkly skill install\nsite\n");
      await writeFile(join(root, "darkly.example.toml"), "# no keys yet\n");
      const missing = await checkDocumentation(root);
      expect(missing).toEqual(
        expect.arrayContaining([
          expect.stringContaining('CLI option "--global"'),
          expect.stringContaining('Config key "title"'),
        ]),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
