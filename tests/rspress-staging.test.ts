import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildRspressSidebar,
  stageRspress,
  type RspressPage,
} from "../packages/adapters/src/rspress/index.js";

function page(relPath: string, content: string): RspressPage {
  return {
    relPath,
    content,
    sourceName: "demo",
    mount: "/demo",
    title: relPath,
  };
}

function findSidebarItem(items: ReturnType<typeof buildRspressSidebar>, text: string) {
  for (const item of items) {
    if (item.text === text) return item;
    const nested = item.items && findSidebarItem(item.items, text);
    if (nested) return nested;
  }
  return undefined;
}

describe("Rspress staging", () => {
  it("stages README files as index pages and rewrites README links", async () => {
    const siteDir = await mkdtemp(join(tmpdir(), "darkly-rspress-"));
    try {
      await stageRspress(siteDir, {
        title: "Demo Docs",
        base: "/",
        maxDepth: 4,
        port: 3000,
        pages: [
          page(
            "README.md",
            "# Demo\n\n[Guide](guide/README.md#overview)\n\n`[not a link](guide/README.md)`\n",
          ),
          page("guide/README.md", "# Guide\n"),
        ],
      });

      expect(await readFile(join(siteDir, "docs/demo/index.md"), "utf8")).toContain(
        "[Guide](/demo/guide/#overview)",
      );
      expect(await readFile(join(siteDir, "docs/demo/index.md"), "utf8")).toContain(
        "`[not a link](guide/README.md)`",
      );
      expect(await readFile(join(siteDir, "docs/demo/guide/index.md"), "utf8")).toContain(
        "# Guide",
      );
      const config = await readFile(join(siteDir, "rspress.config.mjs"), "utf8");
      expect(config).toContain("Demo Docs");
      expect(config).toContain("config.globalStyles");
      expect(config).toContain("S C A N N E R  D A R K L Y");
      const theme = await readFile(join(siteDir, "darkly-theme.css"), "utf8");
      expect(theme).toContain("#121b35");
      expect(theme).toContain(".rp-home-hero__action");
      expect(theme).toContain("padding-inline: 1.75rem");
      const home = await readFile(join(siteDir, "docs/index.md"), "utf8");
      expect(home).toContain("pageType: home");
      expect(home).toContain("features:");
      expect(home).toContain("S C A N N E R  D A R K L Y");
      expect(home).toContain('name: "S C A N N E R  D A R K L Y"');
    } finally {
      await rm(siteDir, { recursive: true, force: true });
    }
  });

  it("removes staged pages that disappear from the source", async () => {
    const siteDir = await mkdtemp(join(tmpdir(), "darkly-rspress-"));
    try {
      const site = {
        title: "Demo Docs",
        base: "/",
        maxDepth: 4,
        port: 3000,
        pages: [page("old.md", "# Old\n")],
      };
      await stageRspress(siteDir, site);
      await stageRspress(siteDir, { ...site, pages: [] });

      await expect(stat(join(siteDir, "docs/demo/old.md"))).rejects.toThrow();
    } finally {
      await rm(siteDir, { recursive: true, force: true });
    }
  });

  it("normalizes scalar YAML frontmatter for Rspress route extraction", async () => {
    const siteDir = await mkdtemp(join(tmpdir(), "darkly-rspress-"));
    try {
      await stageRspress(siteDir, {
        title: "Demo Docs",
        base: "/",
        maxDepth: 4,
        port: 3000,
        pages: [page("yaml-example.md", "---\nFoo\n---\n\n# YAML example\n")],
      });

      expect(await readFile(join(siteDir, "docs/demo/yaml-example.md"), "utf8")).toContain(
        '---\ntitle: "Foo"\n---\n',
      );
    } finally {
      await rm(siteDir, { recursive: true, force: true });
    }
  });

  it("normalizes ignored code-fence languages for Rspress highlighting", async () => {
    const siteDir = await mkdtemp(join(tmpdir(), "darkly-rspress-"));
    try {
      await stageRspress(siteDir, {
        title: "Demo Docs",
        base: "/",
        maxDepth: 4,
        port: 3000,
        pages: [
          page(
            "code.md",
            "```rust,ignore\nfn example() {}\n```\n\n```js,ignore\nexample();\n```\n",
          ),
        ],
      });

      const content = await readFile(join(siteDir, "docs/demo/code.md"), "utf8");
      expect(content).toContain("```rust\nfn example() {}\n");
      expect(content).toContain("```js\nexample();\n");
    } finally {
      await rm(siteDir, { recursive: true, force: true });
    }
  });

  it("can skip link, anchor, and image validation for repository-wide scans", async () => {
    const siteDir = await mkdtemp(join(tmpdir(), "darkly-rspress-"));
    try {
      await stageRspress(siteDir, {
        title: "Repository Docs",
        base: "/",
        maxDepth: 4,
        validateLinks: false,
        port: 3000,
        pages: [page("README.md", "# Repository\n")],
      });

      const config = await readFile(join(siteDir, "rspress.config.mjs"), "utf8");
      expect(config).toContain('"checkDeadLinks": false');
      expect(config).toContain('"checkAnchors": false');
      expect(config).toContain('"checkDeadImages": false');
    } finally {
      await rm(siteDir, { recursive: true, force: true });
    }
  });

  it("nests navigation to the configured depth and flattens deeper pages", () => {
    const sidebar = buildRspressSidebar(
      [
        { ...page("packages/README.md", "# Packages\n"), title: "Packages" },
        { ...page("packages/core/README.md", "# Core\n"), title: "Core" },
        { ...page("packages/core/src/README.md", "# Core source\n"), title: "Core source" },
        {
          ...page("packages/core/src/config/README.md", "# Configuration\n"),
          title: "Configuration",
        },
        {
          ...page("packages/core/src/config/deep/README.md", "# Deep configuration\n"),
          title: "Deep configuration",
        },
        {
          ...page("packages/core/src/config/deep/details.md", "# Details\n"),
          title: "Details",
        },
      ],
      4,
    );

    expect(JSON.stringify(sidebar)).toContain('"text":"Packages"');
    expect(JSON.stringify(sidebar)).toContain('"text":"Core source"');
    expect(JSON.stringify(sidebar)).toContain('"text":"Configuration"');
    expect(JSON.stringify(sidebar)).toContain('"text":"Deep configuration (deep)"');
    expect(JSON.stringify(sidebar)).toContain('"text":"Details (deep)"');
  });

  it("omits the root README from navigation while keeping nested README entries", () => {
    const sidebar = buildRspressSidebar(
      [
        { ...page("README.md", "# Scanner Darkly\n"), title: "Scanner Darkly", mount: "/" },
        { ...page("docs/README.md", "# Documentation\n"), title: "Documentation", mount: "/" },
        {
          ...page("docs/architecture.md", "# Architecture\n"),
          title: "Architecture",
          mount: "/",
        },
      ],
      3,
    );

    expect(sidebar).toEqual([
      {
        text: "Documentation",
        link: "/docs/",
        items: [{ text: "Architecture", link: "/docs/architecture/" }],
      },
    ]);
  });

  it("hides transparent directories and nests their pages under the README title", () => {
    const sidebar = buildRspressSidebar(
      [
        { ...page("packages/cli/README.md", "# CLI\n"), title: "CLI" },
        { ...page("packages/adapters/README.md", "# Adapters\n"), title: "Adapters" },
        {
          ...page("packages/adapters/src/README.MDX", "# Core source layout\n"),
          title: "Core source layout",
        },
        { ...page("packages/adapters/src/layout.md", "# Layout\n"), title: "Layout" },
        {
          ...page("packages/adapters/src/rspress/README.md", "# Rspress adapter\n"),
          title: "Rspress adapter",
        },
        { ...page("packages/adapters/src/rspress/staging.md", "# Staging\n"), title: "Staging" },
      ],
      3,
      { transparentDirs: ["src"], collapseChains: true },
    );

    expect(findSidebarItem(sidebar, "Core source layout")).toEqual({
      text: "Core source layout",
      link: "/demo/packages/adapters/src/",
      items: [
        { text: "Layout", link: "/demo/packages/adapters/src/layout/" },
        {
          text: "Rspress adapter",
          link: "/demo/packages/adapters/src/rspress/",
          items: [{ text: "Staging", link: "/demo/packages/adapters/src/rspress/staging/" }],
        },
      ],
    });
    expect(findSidebarItem(sidebar, "Adapters")).toMatchObject({
      link: "/demo/packages/adapters/",
      items: [{ text: "Core source layout", link: "/demo/packages/adapters/src/" }],
    });
    expect(findSidebarItem(sidebar, "src")).toBeUndefined();
  });

  it("promotes children of transparent directories without a README", () => {
    const sidebar = buildRspressSidebar(
      [
        { ...page("packages/cli/README.md", "# CLI\n"), title: "CLI" },
        { ...page("packages/core/README.md", "# Core\n"), title: "Core" },
        { ...page("packages/core/src/config.md", "# Config\n"), title: "Config" },
        { ...page("packages/core/src/models/README.md", "# Models\n"), title: "Models" },
      ],
      3,
      { transparentDirs: ["src"], collapseChains: true },
    );

    expect(findSidebarItem(sidebar, "Core")).toMatchObject({
      link: "/demo/packages/core/",
      items: [
        { text: "Config", link: "/demo/packages/core/src/config/" },
        { text: "Models", link: "/demo/packages/core/src/models/" },
      ],
    });
  });

  it("keeps a single non-README file under a transparent directory README", () => {
    const sidebar = buildRspressSidebar(
      [
        { ...page("packages/cli/README.md", "# CLI\n"), title: "CLI" },
        { ...page("packages/core/README.md", "# Core\n"), title: "Core" },
        {
          ...page("packages/core/lib/README.md", "# Library layout\n"),
          title: "Library layout",
        },
        { ...page("packages/core/lib/entry.mdx", "# Entry\n"), title: "Entry" },
      ],
      3,
      { transparentDirs: ["lib"] },
    );

    expect(findSidebarItem(sidebar, "Library layout")).toEqual({
      text: "Library layout",
      link: "/demo/packages/core/lib/",
      items: [{ text: "Entry", link: "/demo/packages/core/lib/entry/" }],
    });
  });

  it("collapses single-child directories without changing page routes", () => {
    const sidebar = buildRspressSidebar(
      [
        { ...page("packages/README.md", "# Packages\n"), title: "Packages" },
        { ...page("packages/adapters/rspress/staging.md", "# Staging\n"), title: "Staging" },
      ],
      3,
      { collapseChains: true },
    );

    expect(sidebar).toContainEqual({
      text: "Packages",
      link: "/demo/packages/",
      items: [
        {
          text: "adapters / rspress",
          items: [{ text: "Staging", link: "/demo/packages/adapters/rspress/staging/" }],
        },
      ],
    });
  });

  it("uses README titles without adding directory-name prefixes", () => {
    const sidebar = buildRspressSidebar(
      [
        { ...page("packages/README.md", "# Packages\n"), title: "Packages" },
        {
          ...page("packages/platform/rspress/README.md", "# Rspress adapter\n"),
          title: "Rspress adapter",
        },
        {
          ...page("packages/platform/rspress/staging.md", "# Staging\n"),
          title: "Staging",
        },
      ],
      3,
      { collapseChains: true },
    );

    expect(sidebar).toContainEqual({
      text: "Packages",
      link: "/demo/packages/",
      items: [
        {
          text: "Rspress adapter",
          link: "/demo/packages/platform/rspress/",
          items: [
            {
              text: "Staging",
              link: "/demo/packages/platform/rspress/staging/",
            },
          ],
        },
      ],
    });
    expect(JSON.stringify(sidebar)).not.toMatch(/"\[platform\]/);
  });
});
