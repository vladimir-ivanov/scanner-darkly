import { execFile as execFileCallback } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  discoverSources,
  formatDiscoveredSourcesToml,
  parseConfig,
} from "../packages/core/src/index.js";

const execFile = promisify(execFileCallback);
const cliPath = fileURLToPath(new URL("../packages/cli/src/main.ts", import.meta.url));
const tsxLoader = fileURLToPath(new URL("../node_modules/tsx/dist/loader.mjs", import.meta.url));

function runCli(args: string[], cwd: string) {
  return execFile(process.execPath, ["--import", tsxLoader, cliPath, ...args], {
    cwd,
    env: { ...process.env, CI: "true", NO_COLOR: "1" },
  });
}

describe("repository discovery", () => {
  it("reads generic YAML catalogs without assuming a language or audience", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-discovery-catalog-"));
    try {
      const catalogPath = join(root, "services.yaml");
      await writeFile(
        catalogPath,
        `services:
  - name: orders-service
    repo: https://github.com/acme/orders-service/tree/main/docs
    mount: /services/orders
  - name: web
    url: https://github.com/acme/web.git
  - name: billing
    url: https://github.com/acme/billing
    label: Billing API
    ref: release
    subdir: ./docs/
`,
      );

      const result = await discoverSources(
        { catalogs: [catalogPath] },
        { configDirectory: root, mountPrefix: "/apps" },
      );
      expect(result.warnings).toEqual([]);
      expect(result.sources).toEqual([
        {
          name: "orders-service",
          label: "Orders Service",
          url: "https://github.com/acme/orders-service",
          ref: "main",
          subdir: "docs",
          mount: "/services/orders",
        },
        {
          name: "web",
          label: "Web",
          url: "https://github.com/acme/web",
          mount: "/apps/web",
        },
        {
          name: "billing",
          label: "Billing API",
          url: "https://github.com/acme/billing",
          ref: "release",
          subdir: "docs",
          mount: "/apps/billing",
        },
      ]);
      expect(JSON.stringify(result.sources)).not.toContain("audience");

      const toml = formatDiscoveredSourcesToml(result.sources);
      const config = parseConfig(`${toml}\n`, join(root, "darkly.toml"));
      expect(config.sources.map((source) => source.name)).toEqual([
        "orders-service",
        "web",
        "billing",
      ]);
      expect(config.sources[0]?.label).toBe("Orders Service");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("accepts keyed catalogs, string locations, and provider URL variants", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-discovery-shapes-"));
    try {
      const catalogPath = join(root, "catalog.yaml");
      await writeFile(
        catalogPath,
        `sources:
  - https://github.com/acme/tools.git
projects:
  orders:
    path: repos/orders
    mount: /team/orders
  legacy: https://github.com/acme/legacy/tree/feature%2Fdocs/docs
  bitbucket: https://bitbucket.org/acme/web/src/main/docs
  azure: https://dev.azure.com/acme/project/_git/payments?path=/docs&version=GBmain
`,
      );

      const result = await discoverSources({ catalogs: [catalogPath] }, { configDirectory: root });
      expect(result.warnings).toEqual([]);
      expect(result.sources).toEqual([
        {
          name: "tools",
          label: "Tools",
          url: "https://github.com/acme/tools",
          mount: "/tools",
        },
        {
          name: "orders",
          label: "Orders",
          path: "repos/orders",
          mount: "/team/orders",
        },
        {
          name: "legacy",
          label: "Legacy",
          url: "https://github.com/acme/legacy",
          ref: "feature/docs",
          subdir: "docs",
          mount: "/legacy",
        },
        {
          name: "bitbucket",
          label: "Bitbucket",
          url: "https://bitbucket.org/acme/web",
          ref: "main",
          subdir: "docs",
          mount: "/bitbucket",
        },
        {
          name: "azure",
          label: "Azure",
          url: "https://dev.azure.com/acme/project/_git/payments",
          ref: "main",
          subdir: "docs",
          mount: "/azure",
        },
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("reads Backstage catalogs with source-location annotations", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-discovery-backstage-"));
    try {
      const catalogPath = join(root, "catalog-info.yaml");
      await writeFile(
        catalogPath,
        `apiVersion: backstage.io/v1alpha1
kind: Component
metadata:
  name: payments
  title: Payments Service
  annotations:
    backstage.io/source-location: url:https://github.com/acme/payments/tree/main/docs
spec:
  type: service
---
apiVersion: backstage.io/v1alpha1
kind: Component
metadata:
  name: frontend
  annotations:
    backstage.io/source-location: url:https://gitlab.com/acme/web/-/blob/main/apps/web/README.md
spec:
  type: website
---
apiVersion: backstage.io/v1alpha1
kind: Group
metadata:
  name: platform
`,
      );

      const result = await discoverSources({ catalogs: [catalogPath] }, { configDirectory: root });
      expect(result.warnings).toEqual([]);
      expect(result.sources).toEqual([
        {
          name: "payments",
          label: "Payments Service",
          url: "https://github.com/acme/payments",
          ref: "main",
          subdir: "docs",
          mount: "/payments",
        },
        {
          name: "frontend",
          label: "Frontend",
          url: "https://gitlab.com/acme/web",
          ref: "main",
          subdir: "apps/web",
          mount: "/frontend",
        },
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("suggests clean source names and editable labels from workspace folders", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-discovery-workspace-"));
    try {
      const workspace = join(root, "workspace");
      for (const name of ["orders-service-local", "payments-service", "frontend", "not-a-repo"]) {
        await mkdir(join(workspace, name), { recursive: true });
      }
      await mkdir(join(workspace, "orders-service-local", ".git"));
      await mkdir(join(workspace, "payments-service", ".git"));
      await mkdir(join(workspace, "frontend", ".git"));
      await mkdir(join(workspace, "group", "team", "nested-service", ".git"), { recursive: true });
      await mkdir(join(workspace, "node_modules", "ignored", ".git"), { recursive: true });

      const result = await discoverSources(
        { workspaces: [workspace] },
        { configDirectory: root, mountPrefix: "/services" },
      );
      expect(result.warnings).toEqual([]);
      expect(result.sources).toEqual([
        {
          name: "frontend",
          label: "Frontend",
          path: "workspace/frontend",
          mount: "/services/frontend",
        },
        {
          name: "nested",
          label: "Nested",
          path: "workspace/group/team/nested-service",
          mount: "/services/nested",
        },
        {
          name: "orders",
          label: "Orders",
          path: "workspace/orders-service-local",
          mount: "/services/orders",
        },
        {
          name: "payments",
          label: "Payments",
          path: "workspace/payments-service",
          mount: "/services/payments",
        },
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("skips existing locations and reserves existing source names", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-discovery-existing-"));
    try {
      const catalogPath = join(root, "catalog.yaml");
      await writeFile(
        catalogPath,
        `sources:
  - name: orders
    url: https://github.com/acme/orders-service
  - name: orders
    url: https://github.com/other/orders-service
`,
      );

      const result = await discoverSources(
        { catalogs: [catalogPath] },
        {
          configDirectory: root,
          existing: [
            {
              name: "orders",
              url: "https://github.com/acme/orders-service.git",
            },
          ],
        },
      );
      expect(result.sources).toEqual([
        expect.objectContaining({
          name: "orders-2",
          url: "https://github.com/other/orders-service",
          mount: "/orders-2",
        }),
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("reserves existing mounts and refs and warns on conflicting explicit mounts", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-discovery-collisions-"));
    try {
      const catalogPath = join(root, "catalog.yaml");
      await writeFile(
        catalogPath,
        `sources:
  - name: orders
    url: https://github.com/acme/orders
  - name: orders-main
    url: https://github.com/acme/orders
    ref: main
  - name: conflict
    url: https://github.com/acme/conflict
    mount: /orders
`,
      );

      const result = await discoverSources(
        { catalogs: [catalogPath] },
        {
          configDirectory: root,
          existing: [
            {
              name: "orders",
              url: "https://github.com/acme/orders.git",
              ref: "main",
              mount: "/orders",
            },
          ],
        },
      );
      expect(result.sources).toEqual([
        {
          name: "orders-2",
          label: "Orders 2",
          url: "https://github.com/acme/orders",
          mount: "/orders-2",
        },
      ]);
      expect(result.warnings).toEqual([expect.stringContaining('duplicate mount "/orders"')]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("darkly discover", () => {
  it("prints candidates for review and writes them when requested", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-discover-cli-"));
    try {
      const catalogPath = join(root, "services.yaml");
      await writeFile(
        catalogPath,
        `services:
  - name: orders
    url: https://github.com/acme/orders
    mount: /services/orders
  - name: web
    url: https://github.com/acme/web
    label: Web App
`,
      );
      const configPath = join(root, "darkly.toml");
      await writeFile(configPath, '[site]\ntitle = "Company Docs"\n');

      const preview = await runCli(
        [
          "discover",
          "--config",
          configPath,
          "--catalog",
          catalogPath,
          "--mount-prefix",
          "/services",
        ],
        root,
      );
      expect(preview.stdout).toContain("[[sources]]");
      expect(preview.stdout).toContain('label = "Web App"');
      expect(preview.stdout).toContain('mount = "/services/web"');
      expect(await readFile(configPath, "utf8")).toBe('[site]\ntitle = "Company Docs"\n');

      const json = await runCli(
        ["discover", "--config", configPath, "--catalog", catalogPath, "--json"],
        root,
      );
      expect(JSON.parse(json.stdout)).toHaveLength(2);

      const written = await runCli(
        [
          "discover",
          "--config",
          configPath,
          "--catalog",
          catalogPath,
          "--mount-prefix",
          "/services",
          "--write",
        ],
        root,
      );
      expect(written.stdout).toContain("Added 2 source(s)");
      const config = parseConfig(await readFile(configPath, "utf8"), configPath);
      expect(config.site.title).toBe("Company Docs");
      expect(config.sources).toMatchObject([
        {
          name: "orders",
          label: "Orders",
          url: "https://github.com/acme/orders",
          mount: "/services/orders",
        },
        {
          name: "web",
          label: "Web App",
          url: "https://github.com/acme/web",
          mount: "/services/web",
        },
      ]);

      const repeat = await runCli(
        [
          "discover",
          "--config",
          configPath,
          "--catalog",
          catalogPath,
          "--mount-prefix",
          "/services",
          "--write",
        ],
        root,
      );
      expect(repeat.stdout).toContain("No new sources discovered.");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("requires a catalog or workspace input", async () => {
    await expect(runCli(["discover"], process.cwd())).rejects.toMatchObject({
      stderr: expect.stringContaining("Specify at least one --catalog or --workspace"),
    });
  });

  it("creates a config file when --write targets a missing file", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-discover-new-config-"));
    try {
      const catalogPath = join(root, "catalog.json");
      await writeFile(
        catalogPath,
        JSON.stringify({ repositories: [{ name: "api", url: "https://github.com/acme/api" }] }),
      );
      const configPath = join(root, "nested", "darkly.toml");
      await runCli(["discover", "--config", configPath, "--catalog", catalogPath, "--write"], root);
      const config = parseConfig(await readFile(configPath, "utf8"), configPath);
      expect(config.sources).toMatchObject([
        { name: "api", label: "API", url: "https://github.com/acme/api", mount: "/api" },
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("builds discovered workspace sources with root-level repository navigation", async () => {
    const root = await mkdtemp(join(process.cwd(), ".darkly-discover-build-"));
    try {
      const workspace = join(root, "workspace");
      for (const [folder, files] of [
        ["orders-service-local", ["API.md", "Runbook.md"]],
        ["payments-service", ["API.md", "Runbook.md"]],
      ] as const) {
        const repository = join(workspace, folder);
        await mkdir(join(repository, ".git"), { recursive: true });
        for (const file of files) {
          await writeFile(join(repository, file), `# ${file.replace(/\.md$/, "")}\n`);
        }
      }
      const configPath = join(root, "darkly.toml");
      await writeFile(configPath, 'cache_dir = "cache"\n\n[site]\ntitle = "Workspace Docs"\n');

      await runCli(
        [
          "discover",
          "--config",
          configPath,
          "--workspace",
          workspace,
          "--mount-prefix",
          "/services",
          "--write",
        ],
        root,
      );
      const config = parseConfig(await readFile(configPath, "utf8"), configPath);
      expect(config.sources).toMatchObject([
        { name: "orders", label: "Orders", mount: "/services/orders" },
        { name: "payments", label: "Payments", mount: "/services/payments" },
      ]);

      await runCli(
        ["build", "--config", configPath, "--no-open", "--output", join(root, "out")],
        root,
      );
      const rspressConfig = await readFile(
        join(root, "cache", "site", "rspress", "rspress.config.mjs"),
        "utf8",
      );
      expect(rspressConfig).not.toContain('"text": "Services"');
      expect(rspressConfig).toContain('"text": "Orders"');
      expect(rspressConfig).toContain('"text": "Payments"');
      expect(rspressConfig).toContain('"link": "/services/orders/API/"');
      expect(rspressConfig).not.toContain("orders-service-local");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 120_000);
});
