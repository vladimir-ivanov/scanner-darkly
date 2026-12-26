import { execFile as execFileCallback } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const execFile = promisify(execFileCallback);
const cliPath = fileURLToPath(new URL("../packages/cli/src/main.ts", import.meta.url));
const tsxLoader = fileURLToPath(new URL("../node_modules/tsx/dist/loader.mjs", import.meta.url));
const skillSource = fileURLToPath(new URL("../SKILL.md", import.meta.url));

function runCli(args: string[], cwd: string, env: NodeJS.ProcessEnv = {}) {
  return execFile(process.execPath, ["--import", tsxLoader, cliPath, ...args], {
    cwd,
    env: { ...process.env, CI: "true", NO_COLOR: "1", ...env },
  });
}

describe("darkly export --llm", () => {
  it("writes ordered llms.txt and llms-full.txt files", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-llm-export-"));
    try {
      await mkdir(join(root, "guide"), { recursive: true });
      await writeFile(
        join(root, "darkly.toml"),
        `[site]
title = "Export Docs"

[[sources]]
name = "app"
path = "."
mount = "/docs"

[[sources]]
name = "short"
path = "short"
mount = "/short"
`,
      );
      await writeFile(
        join(root, "README.md"),
        "# Home\n\nWelcome to the exported documentation.\n",
      );
      await writeFile(
        join(root, "guide", "topic.md"),
        "# Topic\n\nRead this topic before deploying the service.\n",
      );
      await mkdir(join(root, "short"), { recursive: true });
      await writeFile(join(root, "short", "README.md"), "# Short\n\nTiny.\n");

      await runCli(
        [
          "export",
          "--llm",
          "--config",
          join(root, "darkly.toml"),
          "--min-readme-words",
          "5",
          "--output",
          join(root, "out"),
        ],
        root,
      );

      const index = await readFile(join(root, "out", "llms.txt"), "utf8");
      expect(index).toContain("# Export Docs");
      expect(index).toContain("- [Home](/docs/): Welcome to the exported documentation.");
      expect(index).toContain("- [Topic](/docs/guide/topic/): Read this topic");
      expect(index).not.toContain("[Short]");
      expect(index.indexOf("[Home]")).toBeLessThan(index.indexOf("[Topic]"));

      const full = await readFile(join(root, "out", "llms-full.txt"), "utf8");
      expect(full).toContain("title: Home | source: app | path: /docs/");
      expect(full).toContain("Read this topic before deploying the service.");
      expect(full).not.toContain("Tiny.");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("requires --llm", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-llm-export-"));
    try {
      await writeFile(join(root, "darkly.toml"), '[[sources]]\nname = "app"\npath = "."\n');
      await expect(runCli(["export"], root)).rejects.toMatchObject({
        stderr: expect.stringContaining("Specify --llm"),
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("darkly skill install", () => {
  it("installs the bundled skill into the project agent skills directory", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-skill-"));
    try {
      await runCli(["skill", "install"], root);
      const installed = await readFile(
        join(root, ".agents", "skills", "scanner-darkly", "SKILL.md"),
        "utf8",
      );
      expect(installed).toContain("name: scanner-darkly");
      expect(installed).toContain("darkly export --llm");
      expect(installed).toBe(await readFile(skillSource, "utf8"));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("supports global and custom skill directories", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-skill-"));
    const home = join(root, "home");
    try {
      await runCli(["skill", "install", "--global"], root, { HOME: home });
      for (const directory of [".agents", ".claude", ".cursor", ".gemini", ".copilot"]) {
        const installed = await readFile(
          join(home, directory, "skills", "scanner-darkly", "SKILL.md"),
          "utf8",
        );
        expect(installed).toBe(await readFile(skillSource, "utf8"));
      }

      const custom = join(root, "custom-skills");
      await runCli(["skill", "install", "--target", custom], root);
      expect(await readFile(join(custom, "scanner-darkly", "SKILL.md"), "utf8")).toBe(
        await readFile(skillSource, "utf8"),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
