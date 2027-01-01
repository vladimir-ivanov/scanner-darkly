import { execFile as execFileCallback } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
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

      const configText = await readFile(configPath, "utf8");
      const config = parseConfig(configText, configPath);
      expect(configText).toContain('cache_dir = ".darkly-cache"');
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

describe("contract topology diagrams", () => {
  it("stages contract topology pages from protobuf and Avro IDL files", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-contract-cli-"));
    const outputDir = await mkdtemp(join(tmpdir(), "darkly-contract-output-"));
    try {
      await mkdir(join(root, "contracts"), { recursive: true });
      await writeFile(
        join(root, "README.md"),
        "# Service docs\n\nDocumentation for the service.\n",
      );
      await writeFile(
        join(root, "contracts", "orders.proto"),
        `syntax = "proto3";
message OrderRequest { string id = 1; }
message OrderReply { OrderRequest order = 1; }
service Orders {
  rpc GetOrder (OrderRequest) returns (OrderReply);
}
`,
      );
      await writeFile(
        join(root, "contracts", "events.avdl"),
        `protocol Events {
  record OrderCreated { string id; }
}
`,
      );
      const configPath = join(root, "darkly.toml");
      await writeFile(
        configPath,
        `cache_dir = "cache"

[audience]
required = false

[[sources]]
name = "service"
path = "."
mount = "/"

[diagrams]
enabled = ["contract-topology"]
mount = "/architecture"
`,
      );
      await execFile(
        process.execPath,
        [
          "--import",
          tsxLoader,
          cliPath,
          "build",
          "--config",
          configPath,
          "--output",
          outputDir,
          "--no-open",
        ],
        {
          cwd: root,
          env: { ...process.env, CI: "true", NO_COLOR: "1" },
          timeout: 120_000,
          maxBuffer: 10 * 1024 * 1024,
        },
      );
      const staged = await readFile(
        join(
          root,
          "cache",
          "site",
          "rspress",
          "docs",
          "architecture",
          "contract-topology-service.mdx",
        ),
        "utf8",
      );
      expect(staged).toContain("service Contract Topology");
      expect(staged).toContain("Orders");
      expect(staged).toContain("OrderRequest");
      expect(staged).toContain("Events");
      expect(staged).toContain("<svg");
      await expect(stat(join(outputDir, "index.html"))).resolves.toBeDefined();
    } finally {
      await rm(outputDir, { recursive: true, force: true });
      await rm(root, { recursive: true, force: true });
    }
  });
});
