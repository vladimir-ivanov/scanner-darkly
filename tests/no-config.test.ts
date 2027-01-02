import { execFile as execFileCallback } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const execFile = promisify(execFileCallback);
const cliPath = fileURLToPath(new URL("../packages/cli/src/main.ts", import.meta.url));
const tsxLoader = fileURLToPath(new URL("../node_modules/tsx/dist/loader.mjs", import.meta.url));

function runCli(args: string[], cwd: string, extraEnv: NodeJS.ProcessEnv = {}) {
  return execFile(process.execPath, ["--import", tsxLoader, cliPath, ...args], {
    cwd,
    env: { ...process.env, CI: "true", NO_COLOR: "1", ...extraEnv },
  });
}

async function createRepository(directory: string, title: string): Promise<void> {
  await mkdir(directory, { recursive: true });
  await execFile("git", ["init", "--initial-branch=main", directory]);
  await writeFile(join(directory, "README.md"), `# ${title}\n\n${title} documentation.\n`);
  await execFile("git", ["-C", directory, "add", "."]);
  await execFile("git", [
    "-C",
    directory,
    "-c",
    "user.name=Scanner Darkly Tests",
    "-c",
    "user.email=tests@example.invalid",
    "commit",
    "-m",
    `add ${title}`,
  ]);
}

describe("zero-config mode", () => {
  it("exports docs from the current directory without a darkly.toml", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-no-config-local-"));
    try {
      await writeFile(join(root, "README.md"), "# Home\n\nWelcome to local mode.\n");
      await writeFile(join(root, "guide.md"), "# Guide\n\nLocal guide content.\n");

      await runCli(["export", "--llm", "--output", join(root, "out")], root);

      const index = await readFile(join(root, "out", "llms.txt"), "utf8");
      expect(index).toContain("- [Home](/): Welcome to local mode.");
      expect(index).toContain("- [Guide](/guide/): Local guide content.");
      const full = await readFile(join(root, "out", "llms-full.txt"), "utf8");
      expect(full).toContain("title: Home | source: local | path: /");
      await expect(stat(join(root, "darkly.toml"))).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);

  it("supports --source one-off commands without a darkly.toml", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-no-config-source-"));
    const workspace = join(root, "workspace");
    const repository = join(root, "repository", "service");
    try {
      await mkdir(workspace, { recursive: true });
      await createRepository(repository, "Orders");

      await runCli(
        [
          "export",
          "--llm",
          "--source",
          pathToFileURL(repository).href,
          "--ref",
          "main",
          "--output",
          join(root, "out"),
        ],
        workspace,
        { DARKLY_SOURCE_CACHE_DIR: join(root, "source-cache") },
      );

      const index = await readFile(join(root, "out", "llms.txt"), "utf8");
      expect(index).toContain("- [Orders](/): Orders documentation.");
      const full = await readFile(join(root, "out", "llms-full.txt"), "utf8");
      expect(full).toContain("title: Orders | source: service | path: /");
      await expect(stat(join(workspace, "darkly.toml"))).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);

  it("builds a local docs folder without a darkly.toml", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-no-config-build-"));
    try {
      await writeFile(
        join(root, "README.md"),
        "---\naudience: consume\n---\n# Local Docs\n\nBuild without a config file.\n",
      );

      const build = await runCli(["build", "--no-open", "--timings"], root);
      expect(build.stdout).toContain("Timing summary:");
      expect(build.stdout).toContain("configuration");
      expect(build.stdout).toContain("source scanning");
      expect(build.stdout).toContain("page processing");
      expect(build.stdout).toContain("viewer staging");
      expect(build.stdout).toContain("Rspress build");
      expect(build.stdout).toContain("Total");

      const htmlPath = join(root, ".darkly-cache", "site", "rspress", "doc_build", "index.html");
      await expect(stat(htmlPath)).resolves.toBeDefined();
      expect(await readFile(htmlPath, "utf8")).toContain("Local Docs");
      const cacheGitignore = await readFile(join(root, ".darkly-cache", ".gitignore"), "utf8");
      expect(cacheGitignore).toContain("Scanner Darkly");
      expect(cacheGitignore).toContain("*");
      await execFile("git", ["init", "--initial-branch=main", root]);
      const status = await execFile("git", ["-C", root, "status", "--porcelain"], {
        encoding: "utf8",
      });
      expect(status.stdout).not.toContain(".darkly-cache");
      await expect(stat(join(root, "darkly.toml"))).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);
});
