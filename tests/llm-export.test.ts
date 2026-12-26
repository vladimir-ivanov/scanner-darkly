import { describe, expect, it } from "vitest";
import {
  generateLlmExport,
  mountedPagePath,
  orderLlmExportPages,
  summarizeMarkdown,
} from "../packages/core/src/index.js";

describe("LLM context export", () => {
  it("maps mounted pages to stable viewer routes", () => {
    expect(mountedPagePath({ mount: "/", relPath: "README.md" })).toBe("/");
    expect(mountedPagePath({ mount: "/docs", relPath: "guide/README.mdx" })).toBe("/docs/guide/");
    expect(mountedPagePath({ mount: "docs/", relPath: "guide/topic.md" })).toBe(
      "/docs/guide/topic/",
    );
  });

  it("summarizes frontmatter descriptions and prose without markup", () => {
    expect(
      summarizeMarkdown("---\ndescription: Safe description\n---\n\n# Heading\n\nBody text."),
    ).toBe("Safe description");
    expect(
      summarizeMarkdown(
        [
          "---",
          "title: Demo",
          "---",
          "",
          "# Demo",
          "",
          "```ts",
          "const hidden = true;",
          "```",
          "",
          "Use **bold** [links](https://example.com) and `code` here.",
          "",
          "Second paragraph is ignored.",
        ].join("\n"),
      ),
    ).toBe("Use bold links and code here.");
    expect(summarizeMarkdown("# Only a heading\n\n" + "word ".repeat(60))).toContain("…");
  });

  it("orders pages by mounted path and builds index and full bundles", () => {
    const pages = [
      {
        sourceName: "app",
        mount: "/docs",
        relPath: "guide.md",
        title: "Guide",
        content: "---\ntitle: Guide\n---\n\n# Guide\n\nHow to use the app.",
      },
      {
        sourceName: "app",
        mount: "/",
        relPath: "README.md",
        title: "Home",
        content: "# Home\n\nWelcome to the docs.\n",
        sourceUrl: "https://github.com/acme/docs",
      },
    ];

    expect(orderLlmExportPages(pages).map((page) => page.title)).toEqual(["Home", "Guide"]);
    const result = generateLlmExport(pages, { title: "Acme Docs" });

    expect(result.llmsTxt).toContain("# Acme Docs");
    expect(result.llmsTxt.indexOf("[Home](/)")).toBeLessThan(
      result.llmsTxt.indexOf("[Guide](/docs/guide/)"),
    );
    expect(result.llmsTxt).toContain("- [Home](/): Welcome to the docs.");
    expect(result.llmsTxt).toContain("- [Guide](/docs/guide/): How to use the app.");
    expect(result.llmsFullTxt).toContain(
      "title: Home | source: app | path: / | url: https://github.com/acme/docs",
    );
    expect(result.llmsFullTxt).toContain("title: Guide | source: app | path: /docs/guide/");
    expect(result.llmsFullTxt).not.toContain("title: Guide\n---");
    expect(result.llmsFullTxt.indexOf("Welcome to the docs.")).toBeLessThan(
      result.llmsFullTxt.indexOf("How to use the app."),
    );
    expect(generateLlmExport(pages, { title: "Acme Docs" })).toEqual(result);
  });
});
