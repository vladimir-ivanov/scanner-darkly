import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfigIfExists, parseConfig } from "../packages/core/src/config/load.js";

describe("darkly config", () => {
  it("loads defaults for an empty config", () => {
    const config = parseConfig("", "/repo/darkly.toml");

    expect(config.site.title).toBe("Engineering Docs");
    expect(config.viewer.target).toBe("rspress");
    expect(config.nav.max_depth).toBe(4);
    expect(config.nav.transparent).toEqual([]);
    expect(config.nav.collapse_chains).toBe(false);
    expect(config.viewer.rspress.port).toBe(3000);
    expect(config.audience.tabs.map(({ id }) => id)).toEqual([
      "consume",
      "contribute",
      "guideline",
    ]);
    expect(config.audience.fallback).toBe("consume");
    expect(config.cache_sources).toBe(true);
    expect(config.refresh_sources).toBe(true);
  });

  it("returns undefined only when the configuration file does not exist", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-config-optional-"));
    try {
      const configPath = join(root, "darkly.toml");
      expect(await loadConfigIfExists(configPath)).toBeUndefined();

      await writeFile(configPath, '[[sources]]\nname = "docs"\npath = "."\nmount = "/"\n');
      const config = await loadConfigIfExists(configPath);
      expect(config?.sources[0]?.name).toBe("docs");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("accepts audience fallback and source audience defaults", () => {
    const config = parseConfig(
      `[audience]
required = false
fallback = "guideline"

[[sources]]
name = "docs"
path = "../docs"
audience_defaults = [
  { match = "contributing/**", audience = "contribute" },
  { match = "**/*.md", audience = "consume" },
]
`,
      "/repo/darkly.toml",
    );

    expect(config.audience).toMatchObject({
      required: false,
      fallback: "guideline",
    });
    expect(config.sources[0]?.audience_defaults).toEqual([
      { match: "contributing/**", audience: "contribute" },
      { match: "**/*.md", audience: "consume" },
    ]);
  });

  it("excludes test fixtures and changelogs from source defaults", () => {
    const config = parseConfig(
      '[[sources]]\nname = "docs"\npath = "../docs"\n',
      "/repo/darkly.toml",
    );

    expect(config.sources[0]?.exclude).toContain("**/tests/**");
    expect(config.sources[0]?.exclude).toContain("**/benches/**");
    expect(config.sources[0]?.exclude).toContain("**/CHANGELOG*.md");
  });

  it("accepts a source with exactly one location", () => {
    const config = parseConfig(
      '[[sources]]\nname = "docs"\npath = "../docs"\n',
      "/repo/darkly.toml",
    );

    expect(config.sources[0]?.path).toBe("../docs");
  });

  it("accepts Git sources with a selected ref and repository subdirectory", () => {
    const config = parseConfig(
      '[[sources]]\nname = "biome"\nurl = "https://github.com/biomejs/biome"\nref = "main"\nsubdir = "crates"\n',
      "/repo/darkly.toml",
    );

    expect(config.sources[0]).toMatchObject({
      name: "biome",
      url: "https://github.com/biomejs/biome",
      ref: "main",
      subdir: "crates",
    });
  });

  it("accepts transparent directories and chain collapsing navigation options", () => {
    const config = parseConfig(
      '[nav]\nmax_depth = 3\ntransparent = ["src", "lib"]\ncollapse_chains = true\n',
      "/repo/darkly.toml",
    );

    expect(config.nav.transparent).toEqual(["src", "lib"]);
    expect(config.nav.collapse_chains).toBe(true);
  });

  it("accepts Git source cache and refresh flags", () => {
    const config = parseConfig(
      'source_cache_dir = "~/.cache/scanner-darkly/sources"\ncache_sources = false\nrefresh_sources = false\n',
      "/repo/darkly.toml",
    );

    expect(config.source_cache_dir).toBe("~/.cache/scanner-darkly/sources");
    expect(config.cache_sources).toBe(false);
    expect(config.refresh_sources).toBe(false);
  });

  it("accepts opt-in diagram generators and a custom mount", () => {
    const config = parseConfig(
      '[diagrams]\nenabled = ["workspace-deps", "repo-map", "prisma-erd", "contract-topology"]\nmount = "/architecture"\n',
      "/repo/darkly.toml",
    );

    expect(config.diagrams).toEqual({
      enabled: ["workspace-deps", "repo-map", "prisma-erd", "contract-topology"],
      mount: "/architecture",
    });
  });

  it("reports the file and invalid key for a bad config value", () => {
    expect(() => parseConfig("[nav]\nmax_depth = 9\n", "/repo/darkly.toml")).toThrow(
      '/repo/darkly.toml: invalid configuration ("nav.max_depth"',
    );
  });

  it("rejects AI configuration rather than enabling unsupported behavior", () => {
    expect(() => parseConfig("[ai]\nenabled = true\n", "/repo/darkly.toml")).toThrow(
      '/repo/darkly.toml: invalid configuration ("ai"',
    );
  });
});
