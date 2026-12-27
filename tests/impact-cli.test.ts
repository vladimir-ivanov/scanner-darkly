import { execFile as execFileCallback } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const execFile = promisify(execFileCallback);
const cliPath = fileURLToPath(new URL("../packages/cli/src/main.ts", import.meta.url));
const tsxLoader = fileURLToPath(new URL("../node_modules/tsx/dist/loader.mjs", import.meta.url));

async function setupRepository(root: string): Promise<void> {
  await mkdir(join(root, "packages", "core"), { recursive: true });
  await mkdir(join(root, "packages", "api"), { recursive: true });
  await mkdir(join(root, "packages", "web"), { recursive: true });
  await mkdir(join(root, "docs"), { recursive: true });
  await writeFile(
    join(root, "package.json"),
    JSON.stringify({ name: "root", workspaces: ["packages/*"] }),
  );
  await writeFile(
    join(root, "packages", "core", "package.json"),
    JSON.stringify({ name: "@demo/core" }),
  );
  await writeFile(
    join(root, "packages", "api", "package.json"),
    JSON.stringify({ name: "@demo/api", dependencies: { "@demo/core": "workspace:*" } }),
  );
  await writeFile(
    join(root, "packages", "web", "package.json"),
    JSON.stringify({ name: "@demo/web", dependencies: { "@demo/api": "workspace:*" } }),
  );
  await writeFile(join(root, "packages", "core", "README.md"), "# Core\n");
  await writeFile(join(root, "packages", "api", "README.md"), "# API\n");
  await writeFile(join(root, "packages", "web", "README.md"), "# Web\n");
  await writeFile(
    join(root, "docs", "guide.md"),
    "---\ntitle: Guide\npackages: [@demo/core]\n---\n\n# Guide\n",
  );
  await writeFile(
    join(root, "darkly.toml"),
    '[site]\ntitle = "Demo"\n\n[[sources]]\nname = "repo"\npath = "."\nmount = "/"\n',
  );
}

function runCli(args: string[], cwd: string) {
  return execFile(process.execPath, ["--import", tsxLoader, cliPath, ...args], {
    cwd,
    env: { ...process.env, CI: "true", NO_COLOR: "1" },
  });
}

describe("darkly impact", () => {
  it("emits JSON impact results for a package", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-impact-"));
    try {
      await setupRepository(root);
      const { stdout } = await runCli(
        ["impact", "@demo/core", "--json", "--config", join(root, "darkly.toml")],
        root,
      );
      const result = JSON.parse(stdout) as {
        targets: Array<{ name: string }>;
        directDependents: Array<{ name: string }>;
        transitiveDependents: Array<{ name: string }>;
        documents: Array<{ relPath: string; route: string; reasons: string[] }>;
      };
      expect(result.targets.map((node) => node.name)).toEqual(["@demo/core"]);
      expect(result.directDependents.map((node) => node.name)).toEqual(["@demo/api"]);
      expect(result.transitiveDependents.map((node) => node.name)).toEqual(["@demo/web"]);
      expect(result.documents.map((document) => document.relPath)).toEqual([
        "docs/guide.md",
        "packages/api/README.md",
        "packages/core/README.md",
        "packages/web/README.md",
      ]);
      expect(
        result.documents.find((document) => document.relPath === "packages/api/README.md"),
      ).toMatchObject({ route: "/packages/api/", reasons: ["package-readme"] });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("prints a readable summary and fails for unknown targets", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-impact-"));
    try {
      await setupRepository(root);
      const { stdout } = await runCli(
        ["impact", "@demo/core", "-c", join(root, "darkly.toml")],
        root,
      );
      expect(stdout).toContain("Direct dependents (1):");
      expect(stdout).toContain("package @demo/api (repo:packages/api)");
      expect(stdout).toContain("Indirect dependents (1):");
      expect(stdout).toContain("Documentation to review (4):");

      await expect(
        runCli(["impact", "unknown-service", "-c", join(root, "darkly.toml")], root),
      ).rejects.toMatchObject({
        stderr: expect.stringContaining("No package, service, or source path"),
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
