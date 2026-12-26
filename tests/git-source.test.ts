import { execFile as execFileCallback } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { resolveGitSource } from "../packages/cli/src/git-source.js";

const execFile = promisify(execFileCallback);
const cliPath = fileURLToPath(new URL("../packages/cli/src/main.ts", import.meta.url));

async function commitAll(repo: string, message: string): Promise<void> {
  await execFile("git", ["-C", repo, "add", "."]);
  await execFile("git", [
    "-C",
    repo,
    "-c",
    "user.name=Scanner Darkly Tests",
    "-c",
    "user.email=tests@example.invalid",
    "commit",
    "-m",
    message,
  ]);
}

describe("Git source checkout", () => {
  it("caches a shallow checkout and refreshes the selected ref", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-git-source-"));
    const repo = join(root, "repository");
    const cache = join(root, "cache");
    try {
      await execFile("git", ["init", "--initial-branch=main", repo]);
      await writeFile(join(repo, "README.md"), "# First revision\n");
      await commitAll(repo, "first revision");

      const sourceUrl = pathToFileURL(repo).href;
      const checkout = await resolveGitSource(sourceUrl, "main", cache);
      expect(await readFile(join(checkout, "README.md"), "utf8")).toContain("First revision");

      await writeFile(join(repo, "README.md"), "# Second revision\n");
      await commitAll(repo, "second revision");

      const refreshedCheckout = await resolveGitSource(sourceUrl, "main", cache);
      expect(refreshedCheckout).toBe(checkout);
      expect(await readFile(join(checkout, "README.md"), "utf8")).toContain("Second revision");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects unsupported protocols and option-like refs", async () => {
    await expect(
      resolveGitSource("ftp://example.com/repo.git", "main", "/tmp/cache"),
    ).rejects.toThrow("Unsupported Git URL protocol");
    await expect(
      resolveGitSource("https://github.com/example/repo.git", "--upload-pack=bad", "/tmp/cache"),
    ).rejects.toThrow('Invalid Git ref "--upload-pack=bad"');
  });

  it("builds from a Git source passed directly to the CLI", async () => {
    const root = await mkdtemp(join(process.cwd(), ".darkly-git-cli-"));
    const repo = join(root, "repository");
    const configPath = join(root, "darkly.toml");
    try {
      await execFile("git", ["init", "--initial-branch=main", repo]);
      await mkdir(join(repo, "docs"), { recursive: true });
      await writeFile(join(repo, "README.md"), "# Repository root\n");
      await writeFile(join(repo, "docs", "README.md"), "# Selected docs\n");
      await writeFile(join(repo, "docs", "guide.mdx"), "# Guide\n");
      await commitAll(repo, "add docs");
      await writeFile(configPath, 'cache_dir = "cache"\n\n[site]\ntitle = "Git source test"\n');

      await execFile(
        process.execPath,
        [
          "--import",
          "tsx",
          cliPath,
          "build",
          "--config",
          configPath,
          "--source",
          pathToFileURL(repo).href,
          "--ref",
          "main",
          "--subdir",
          "docs",
          "--no-open",
        ],
        { cwd: process.cwd(), timeout: 120_000, maxBuffer: 10 * 1024 * 1024 },
      );

      const stagedGuide = await readFile(
        join(root, "cache", "site", "rspress", "docs", "guide.mdx"),
        "utf8",
      );
      expect(stagedGuide).toContain("# Guide");
      const sourceReadme = await readFile(
        join(root, "cache", "site", "rspress", "docs", "repository-readme.md"),
        "utf8",
      );
      expect(sourceReadme).toContain("# Selected docs");
      const home = await readFile(
        join(root, "cache", "site", "rspress", "docs", "index.md"),
        "utf8",
      );
      expect(home).toContain("Generated content for Repository.");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
