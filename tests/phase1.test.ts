import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { validateScannedPages } from "../packages/core/src/scan/validate.js";
import { mdBookHeadingId, stageMdBook, type RspressPage } from "../packages/adapters/src/index.js";

function page(relPath: string, content: string): RspressPage {
  return {
    relPath,
    content,
    sourceName: "demo",
    mount: "/demo",
    title: relPath,
  };
}

describe("Phase 1 validation", () => {
  it("reports broken docs and missing anchors with source positions", () => {
    const findings = validateScannedPages([
      {
        sourceName: "demo",
        mount: "/demo",
        relPath: "README.md",
        content: "# Home\n\n[Missing](missing.md)\n\n[Bad anchor](guide.md#not-there)\n",
      },
      {
        sourceName: "demo",
        mount: "/demo",
        relPath: "guide.md",
        content: "# Guide\n",
      },
    ]);

    expect(findings.map((finding) => finding.rule)).toEqual(
      expect.arrayContaining(["link/broken", "anchor/missing"]),
    );
    expect(findings.every((finding) => finding.file.relPath === "README.md")).toBe(true);
    expect(findings.every((finding) => typeof finding.file.line === "number")).toBe(true);
  });

  it("accepts valid relative links and duplicate-heading suffixes", () => {
    const findings = validateScannedPages([
      {
        sourceName: "demo",
        mount: "/",
        relPath: "README.md",
        content: "# Home\n\n[Guide](guide.md#guide)\n",
      },
      {
        sourceName: "demo",
        mount: "/",
        relPath: "guide.md",
        content: "# Guide\n\n## Use\n\n## Use\n\n[Back](README.md#home)\n",
      },
    ]);

    expect(findings).toEqual([]);
  });

  it("does not mark unresolved site-root links as broken repository-relative links", () => {
    const findings = validateScannedPages([
      {
        sourceName: "demo",
        mount: "/",
        relPath: "src/content/home.md",
        content: "[Guide](/learn/guide)\n",
      },
    ]);

    expect(findings).toEqual([]);
  });

  it("validates and reports cross-source links and anchors", () => {
    const findings = validateScannedPages([
      {
        sourceName: "docs",
        mount: "/docs",
        relPath: "README.md",
        content: [
          "# Docs",
          "",
          "[Guide](source:backend/docs/guide.md#setup)",
          "[Missing page](source:backend/docs/missing.md)",
          "[Unknown source](source:frontend/README.md)",
          "[Missing anchor](source:backend/docs/guide.md#nope)",
          "[Escape](source:backend/../secret.md)",
        ].join("\n"),
      },
      {
        sourceName: "backend",
        mount: "/backend",
        relPath: "docs/guide.md",
        content: "# Guide\n\n## Setup\n",
      },
    ]);

    expect(findings.map((finding) => finding.rule)).toEqual([
      "link/broken",
      "link/broken",
      "anchor/missing",
      "link/broken",
    ]);
    expect(findings.map((finding) => finding.message)).toEqual([
      'Broken cross-source link "source:backend/docs/missing.md".',
      'Broken cross-source link "source:frontend/README.md": unknown source "frontend".',
      'Missing anchor "#nope" in "backend:docs/guide.md".',
      'Invalid cross-source link "source:backend/../secret.md": path escapes its source.',
    ]);
  });

  it("uses a deterministic mdBook heading id and suffixes duplicates", () => {
    const seen = new Map<string, number>();
    expect(mdBookHeadingId("Getting Started!", seen)).toBe("getting-started");
    expect(mdBookHeadingId("Getting Started!", seen)).toBe("getting-started-2");
  });
});

describe("mdBook Phase 1 staging", () => {
  it("stages markdown only and creates a summary containing only existing chapters", async () => {
    const siteDir = await mkdtemp(join(tmpdir(), "darkly-mdbook-"));
    try {
      await stageMdBook(siteDir, {
        title: "Demo",
        pages: [
          page("README.md", "# Demo\n"),
          page("guide.md", "# Guide\n"),
          page("components.mdx", "# Skip this JSX file\n"),
        ],
      });

      expect(await readFile(join(siteDir, "book.toml"), "utf8")).toContain("Demo");
      expect(await readFile(join(siteDir, "src/SUMMARY.md"), "utf8")).toContain("guide.md");
      expect(await readFile(join(siteDir, "src/SUMMARY.md"), "utf8")).not.toContain(
        "components.mdx",
      );
      await expect(stat(join(siteDir, "src/demo/guide.md"))).resolves.toBeDefined();
      await expect(stat(join(siteDir, "src/demo/README.md"))).resolves.toBeDefined();
      await expect(stat(join(siteDir, "src/demo/components.mdx"))).rejects.toBeDefined();
    } finally {
      await rm(siteDir, { recursive: true, force: true });
    }
  });

  it("rewrites cross-source links to relative staged Markdown paths", async () => {
    const siteDir = await mkdtemp(join(tmpdir(), "darkly-mdbook-links-"));
    try {
      await stageMdBook(siteDir, {
        title: "Demo",
        pages: [
          {
            ...page("README.md", "# Demo\n\n[Backend](source:backend/docs/guide.md#setup)\n"),
          },
          {
            relPath: "docs/guide.md",
            content: "# Guide\n\n## Setup\n",
            sourceName: "backend",
            mount: "/backend",
            title: "Backend guide",
          },
        ],
      });

      const content = await readFile(join(siteDir, "src/demo/README.md"), "utf8");
      expect(content).toContain("[Backend](../backend/docs/guide.md#setup)");
    } finally {
      await rm(siteDir, { recursive: true, force: true });
    }
  });
});
