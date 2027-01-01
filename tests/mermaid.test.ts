import { execFile as execFileCallback } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { stageRspress, type RspressPage } from "../packages/adapters/src/rspress/index.js";

const execFile = promisify(execFileCallback);
const cliPath = fileURLToPath(new URL("../packages/cli/src/main.ts", import.meta.url));
const tsxLoader = fileURLToPath(new URL("../node_modules/tsx/dist/loader.mjs", import.meta.url));

function page(relPath: string, content: string): RspressPage {
  return {
    relPath,
    content,
    sourceName: "docs",
    mount: "/",
    title: relPath,
  };
}

function runCli(args: string[], cwd: string) {
  return execFile(process.execPath, ["--import", tsxLoader, cliPath, ...args], {
    cwd,
    env: { ...process.env, CI: "true", NO_COLOR: "1" },
    maxBuffer: 10 * 1024 * 1024,
  });
}

describe("mermaid diagrams", () => {
  it("enables mermaid rendering only when a page contains a mermaid fence", async () => {
    const siteDir = await mkdtemp(join(tmpdir(), "darkly-mermaid-staging-"));
    try {
      const site = {
        title: "Docs",
        base: "/",
        maxDepth: 4,
        port: 3000,
        pages: [page("README.md", "# Home\n"), page("guide.mdx", "# Guide\n")],
      };
      await stageRspress(siteDir, site);
      expect(await readFile(join(siteDir, "rspress.config.mjs"), "utf8")).not.toContain(
        "mdx-mermaid",
      );
      const plainTheme = await readFile(join(siteDir, "theme/index.tsx"), "utf8");
      expect(plainTheme).not.toContain("mdx-mermaid");
      expect(plainTheme).not.toContain("Mermaid");

      await stageRspress(siteDir, {
        ...site,
        pages: [
          page("README.md", "# Home\n\n```mermaid\ngraph TD\n  A --> B\n```\n"),
          page("guide.mdx", "# Guide\n\n```mermaid\ngraph LR\n  C --> D\n```\n"),
        ],
      });
      const config = await readFile(join(siteDir, "rspress.config.mjs"), "utf8");
      expect(config).toContain("import mdxMermaid from");
      expect(config).toContain("mdx-mermaid");
      expect(config).toContain("config.markdown.remarkPlugins = [[mdxMermaid]];");
      const theme = await readFile(join(siteDir, "theme/index.tsx"), "utf8");
      expect(theme).toContain("import { Mermaid } from");
      expect(theme).toContain("mdx-mermaid");
      expect(theme).toContain("mermaid: Mermaid");
      expect(theme).toContain("Mermaid");
    } finally {
      await rm(siteDir, { recursive: true, force: true });
    }
  });

  it("renders mermaid fences in both Markdown and MDX builds", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-mermaid-build-"));
    try {
      await writeFile(join(root, "README.md"), "# Home\n\nHome page.\n");
      await writeFile(
        join(root, "markdown-diagram.md"),
        "# Markdown diagram\n\n```mermaid\ngraph TD\n  A[Start] --> B[Done]\n```\n",
      );
      await writeFile(
        join(root, "mdx-diagram.mdx"),
        ["# MDX diagram", "", "```mermaid", "graph LR", "  Input --> Output", "```", ""].join("\n"),
      );

      await runCli(["build", "--no-open"], root);
      const siteDir = join(root, ".darkly-cache/site/rspress");
      const config = await readFile(join(siteDir, "rspress.config.mjs"), "utf8");
      expect(config).toContain("mdx-mermaid");

      for (const [file, diagram] of [
        ["markdown-diagram.html", "graph TD"],
        ["mdx-diagram.html", "graph LR"],
      ] as const) {
        const html = await readFile(join(siteDir, "doc_build", file), "utf8");
        expect(html).toContain('class="mermaid"');
        expect(html).toContain("data-mermaid-src");
        expect(html).toContain(diagram);
        expect(html).not.toContain("This page could not be rendered as MDX");
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);
});
