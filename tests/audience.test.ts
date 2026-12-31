import { execFile as execFileCallback } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import {
  matchesAudiencePattern,
  resolveAudience,
  type AudienceDefault,
  type AudienceViewConfig,
} from "../packages/core/src/index.js";
import { validateScannedPages } from "../packages/core/src/scan/validate.js";
import { stageMdBook } from "../packages/adapters/src/mdbook/index.js";
import {
  buildRspressSidebar,
  stageRspress,
  type RspressPage,
} from "../packages/adapters/src/rspress/index.js";

const execFile = promisify(execFileCallback);
const cliPath = fileURLToPath(new URL("../packages/cli/src/main.ts", import.meta.url));

function page(relPath: string, content: string): RspressPage {
  return {
    relPath,
    content,
    sourceName: "demo",
    mount: "/demo",
    title: relPath,
  };
}

const audienceDefaults: AudienceDefault[] = [
  { match: "docs/**", audience: "contribute" },
  { match: "**/*.md", audience: "guideline" },
];

describe("audience metadata resolution", () => {
  it("resolves frontmatter before source defaults", () => {
    const resolution = resolveAudience(
      {
        relPath: "docs/guide.md",
        content: "---\naudience: consume\n---\n# Guide\n",
        audienceDefaults,
      },
      { required: true, fallback: "contribute" },
    );

    expect(resolution).toEqual({ audience: "consume", origin: "frontmatter" });
  });

  it("matches source audience_defaults globs in configured order", () => {
    expect(matchesAudiencePattern("docs/guides/start.md", "docs/{guides,reference}/**/*.md")).toBe(
      true,
    );
    expect(matchesAudiencePattern("docs/start.md", "docs/**")).toBe(true);
    expect(matchesAudiencePattern("README.md", "docs/**")).toBe(false);

    const resolution = resolveAudience({
      relPath: "docs/guide.md",
      content: "# Guide\n",
      audienceDefaults,
    });
    expect(resolution).toEqual({
      audience: "contribute",
      origin: "source-default",
      matchedPattern: "docs/**",
    });
    expect(
      resolveAudience({
        relPath: "README.md",
        content: "# Readme\n",
        audienceDefaults,
      }),
    ).toEqual({
      audience: "guideline",
      origin: "source-default",
      matchedPattern: "**/*.md",
    });
  });

  it("falls back with warnings for missing and invalid metadata", () => {
    expect(
      resolveAudience(
        { relPath: "notes.md", content: "# Notes\n", audienceDefaults: [] },
        { required: true, fallback: "consume" },
      ),
    ).toMatchObject({
      audience: "consume",
      origin: "fallback",
      warning: { rule: "audience/missing" },
    });
    expect(
      resolveAudience(
        { relPath: "notes.md", content: "# Notes\n" },
        { required: false, fallback: "consume" },
      ),
    ).toEqual({ audience: "consume", origin: "fallback" });
    expect(
      resolveAudience(
        {
          relPath: "notes.md",
          content: "---\naudience: internal\n---\n# Notes\n",
        },
        { fallback: "guideline" },
      ),
    ).toMatchObject({
      audience: "guideline",
      origin: "fallback",
      warning: { rule: "audience/invalid" },
    });
  });

  it("audits audience metadata when validation options enable it", () => {
    const pages = [
      {
        sourceName: "demo",
        mount: "/demo",
        relPath: "missing.md",
        content: "# Missing\n",
      },
      {
        sourceName: "demo",
        mount: "/demo",
        relPath: "invalid.md",
        content: "---\naudience: internal\n---\n# Invalid\n",
      },
      {
        sourceName: "demo",
        mount: "/demo",
        relPath: "valid.md",
        content: "---\naudience: contribute\n---\n# Valid\n",
      },
      {
        sourceName: "demo",
        mount: "/demo",
        relPath: "generated.md",
        content: "# Generated\n",
        skipAudience: true,
      },
    ];

    const required = validateScannedPages(pages, {
      audience: { required: true, fallback: "consume" },
    });
    expect(required.map((finding) => finding.rule)).toEqual([
      "audience/missing",
      "audience/invalid",
    ]);
    expect(required[0]?.severity).toBe("warning");
    expect(required[1]?.file.line).toBe(2);

    expect(
      validateScannedPages(pages, { audience: { required: false, fallback: "consume" } }).map(
        (finding) => finding.rule,
      ),
    ).toEqual(["audience/invalid"]);
  });
});

describe("mdBook audience parts", () => {
  it("groups SUMMARY.md into configured audience parts and preserves metadata", async () => {
    const siteDir = await mkdtemp(join(tmpdir(), "darkly-mdbook-audience-"));
    try {
      const audience: AudienceViewConfig = {
        tabs: [
          { id: "contribute", label: "Builders" },
          { id: "consume", label: "Readers" },
          { id: "guideline", label: "Rules" },
        ],
        required: true,
        fallback: "consume",
      };
      await stageMdBook(siteDir, {
        title: "Audience Book",
        audience,
        pages: [
          page("README.md", "---\naudience: consume\n---\n# Readme\n"),
          page("guide.md", "---\naudience: contribute\n---\n# Guide\n"),
          page("policy.md", "---\naudience: guideline\n---\n# Policy\n"),
          page("loose.md", "# Loose\n"),
        ],
      });

      expect(await readFile(join(siteDir, "src/SUMMARY.md"), "utf8")).toBe(
        [
          "# Summary",
          "",
          "# Builders",
          "",
          "- [guide.md](demo/guide.md)",
          "",
          "# Readers",
          "",
          "- [README.md](demo/README.md)",
          "- [loose.md](demo/loose.md)",
          "",
          "# Rules",
          "",
          "- [policy.md](demo/policy.md)",
          "",
        ].join("\n"),
      );
      expect(await readFile(join(siteDir, "src/demo/guide.md"), "utf8")).toContain(
        "audience: contribute",
      );
    } finally {
      await rm(siteDir, { recursive: true, force: true });
    }
  });
});

describe("Rspress audience views", () => {
  it("preserves audience frontmatter and generates filtered navigation support", async () => {
    const siteDir = await mkdtemp(join(tmpdir(), "darkly-rspress-audience-"));
    try {
      const audience: AudienceViewConfig = {
        tabs: [
          { id: "consume", label: "Readers" },
          { id: "contribute", label: "Builders" },
        ],
        required: true,
        fallback: "consume",
      };
      await stageRspress(siteDir, {
        title: "Audience Docs",
        base: "/",
        maxDepth: 4,
        port: 3000,
        audience,
        pages: [
          page("README.md", "---\naudience: consume\n---\n# Readme\n"),
          page("guide.md", "---\naudience: contribute\n---\n# Guide\n"),
          page("loose.md", "# Loose\n"),
        ],
      });

      expect(await readFile(join(siteDir, "docs/demo/guide.md"), "utf8")).toContain(
        'audience: "contribute"',
      );
      const config = await readFile(join(siteDir, "rspress.config.mjs"), "utf8");
      expect(config).toContain("themeDir");
      expect(config).not.toContain("globalUIComponents");
      expect(config).toContain('"context": "contribute"');
      expect(config).toContain('"link": "/demo/guide/"');
      expect(config).not.toContain('"/demo/guide/contribute/"');

      const component = await readFile(join(siteDir, "darkly-audience.tsx"), "utf8");
      expect(component).toContain("Audience view");
      expect(component).toContain("rp-sidebar-item[data-context]");
      expect(component).toContain("rp-sidebar-group");
      expect(component).toContain("No pages in this view.");
      expect(component).toContain("darkly-audience-empty");
      expect(component).not.toContain("element.style.display");
      expect(component).toContain("localStorage");
      const theme = await readFile(join(siteDir, "theme/index.tsx"), "utf8");
      expect(theme).toContain("@rspress/core/theme-original");
      expect(theme).toContain("beforeRightNavItems");
      expect(theme).toContain("<DarklyAudience {...audience} />");
      expect(theme).toContain('"label":"Builders"');
      expect(theme).toContain('"/demo/guide/":"contribute"');
      expect(theme).toContain('"/demo/loose/":"consume"');
      const themeCss = await readFile(join(siteDir, "darkly-theme.css"), "utf8");
      expect(themeCss).toContain(".rp-nav .darkly-audience");
      expect(themeCss).toContain('[data-darkly-audience-hidden="true"]');
      expect(themeCss).toContain(".darkly-audience-empty");
      expect(themeCss).not.toContain("position: fixed;\n  left: 1.25rem");
      const manifest = JSON.parse(
        await readFile(join(siteDir, ".darkly-manifest.json"), "utf8"),
      ) as { files: string[] };
      expect(manifest.files).toContain("darkly-audience.tsx");
      expect(manifest.files).toContain("theme/index.tsx");
      await expect(stat(join(siteDir, "darkly-audience.tsx"))).resolves.toBeDefined();
      await expect(stat(join(siteDir, "theme/index.tsx"))).resolves.toBeDefined();
    } finally {
      await rm(siteDir, { recursive: true, force: true });
    }
  });

  it("adds audience context to Rspress sidebar items", () => {
    const sidebar = buildRspressSidebar(
      [
        page("README.md", "---\naudience: consume\n---\n# Readme\n"),
        page("guide.md", "---\naudience: contribute\n---\n# Guide\n"),
      ],
      4,
      {
        audience: {
          tabs: [
            { id: "consume", label: "Consume" },
            { id: "contribute", label: "Contribute" },
            { id: "guideline", label: "Guidelines" },
          ],
          required: true,
          fallback: "consume",
        },
      },
    );

    expect(sidebar).toEqual([
      {
        text: "README.md",
        link: "/demo/",
        items: [
          {
            text: "guide.md",
            link: "/demo/guide/",
            context: "contribute",
          },
        ],
      },
    ]);
  });

  it("reports audience findings from darkly scan", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-audience-scan-"));
    try {
      await writeFile(join(root, "guide.md"), "# Guide\n");
      const configPath = join(root, "darkly.toml");
      await writeFile(
        configPath,
        `[[sources]]
name = "docs"
path = "."
mount = "/"
include = ["**/*.md"]
exclude = []

[audience]
required = true
fallback = "contribute"
`,
      );

      const result = await execFile(
        process.execPath,
        ["--import", "tsx", cliPath, "scan", "--config", configPath, "--json"],
        { cwd: process.cwd(), timeout: 30_000 },
      );
      const findings = JSON.parse(result.stdout) as Array<{
        rule: string;
        file: { source: string; relPath: string };
      }>;
      expect(findings).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            rule: "audience/missing",
            file: expect.objectContaining({ source: "docs", relPath: "guide.md" }),
          }),
        ]),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
