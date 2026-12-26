import { execFile as execFileCallback } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseConfig } from "../packages/core/src/index.js";

const execFile = promisify(execFileCallback);
const cliPath = fileURLToPath(new URL("../packages/cli/src/main.ts", import.meta.url));
const tsxLoader = fileURLToPath(new URL("../node_modules/tsx/dist/loader.mjs", import.meta.url));

describe("darkly init", () => {
  it("creates a starter config without prompting in non-interactive environments", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-init-"));
    try {
      await mkdir(join(root, "packages", "core"), { recursive: true });
      await writeFile(
        join(root, "package.json"),
        JSON.stringify({ name: "demo", workspaces: ["packages/*"] }),
      );
      await writeFile(join(root, "packages", "core", "package.json"), '{"name":"@demo/core"}');
      await writeFile(join(root, "schema.prisma"), "model User {\n  id Int @id\n}\n");
      const configPath = join(root, "darkly.toml");

      await execFile(
        process.execPath,
        ["--import", tsxLoader, cliPath, "init", "--config", configPath],
        {
          cwd: root,
          env: { ...process.env, CI: "true", NO_COLOR: "1" },
        },
      );

      const config = parseConfig(await readFile(configPath, "utf8"), configPath);
      expect(config.sources).toHaveLength(1);
      expect(config.sources[0]).toMatchObject({ name: "local", path: ".", mount: "/" });
      expect(config.diagrams).toEqual({ enabled: [], mount: "/architecture" });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("refuses to overwrite an existing config", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-init-"));
    try {
      const configPath = join(root, "darkly.toml");
      await writeFile(configPath, '[site]\ntitle = "Existing"\n');

      await expect(
        execFile(process.execPath, ["--import", tsxLoader, cliPath, "init", "-c", configPath], {
          cwd: root,
          env: { ...process.env, CI: "true", NO_COLOR: "1" },
        }),
      ).rejects.toMatchObject({ stderr: expect.stringContaining("Configuration already exists") });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
