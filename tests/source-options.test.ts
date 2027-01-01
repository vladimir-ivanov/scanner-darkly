import { execFile as execFileCallback } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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

describe("repeatable --source", () => {
  it("scans multiple Git sources and gives duplicate repository names unique mounts", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-multi-source-"));
    const first = join(root, "a", "service");
    const second = join(root, "b", "service");
    try {
      await createRepository(first, "Orders");
      await createRepository(second, "Payments");
      const configPath = join(root, "darkly.toml");
      await writeFile(configPath, '[site]\ntitle = "Multi-source docs"\n');

      await runCli(
        [
          "export",
          "--llm",
          "--config",
          configPath,
          "--source",
          pathToFileURL(first).href,
          "--source",
          pathToFileURL(second).href,
          "--ref",
          "main",
          "--output",
          join(root, "out"),
        ],
        root,
        { DARKLY_SOURCE_CACHE_DIR: join(root, "source-cache") },
      );

      const index = await readFile(join(root, "out", "llms.txt"), "utf8");
      expect(index).toContain("- [Orders](/service/):");
      expect(index).toContain("- [Payments](/service-2/):");
      const full = await readFile(join(root, "out", "llms-full.txt"), "utf8");
      expect(full).toContain("title: Orders | source: service | path: /service/");
      expect(full).toContain("title: Payments | source: service-2 | path: /service-2/");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);
});
