import { execFile as execFileCallback } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { validateScannedPages } from "../packages/core/src/scan/validate.js";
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

describe("missing MDX components", () => {
  it("reports undefined components in MDX pages and ignores bindings, code, and markdown", () => {
    const findings = validateScannedPages([
      page(
        "guide.mdx",
        [
          "---",
          "title: Guide",
          "---",
          'import Imported, { Named as Alias } from "./widget";',
          'import * as Icons from "./icons";',
          "export const Local = () => null;",
          "",
          "<Imported />",
          "<Alias />",
          "<Icons />",
          "<Local />",
          "<svg><path /></svg>",
          "",
          "<MissingWidget>Hello</MissingWidget>",
          "",
          "<MissingLibrary.Thing />",
          "",
          "`<InlineMissing />`",
          "",
          "```mdx",
          "<FencedMissing />",
          "```",
          "",
          "{/* <CommentMissing /> */}",
          "",
          "{true && <MissingInExpression />}",
          "",
          "<Imported render={<NestedMissing />} />",
          "",
          "export function ExportedHelper() { return <MissingInExport />; }",
          "",
          "export const ExportedArrow = () => <MissingInArrow />;",
          "",
          "{items.map((Item) => <Item />)}",
          "",
          "export function LocallyBound() { const Local = () => null; return <Local />; }",
        ].join("\n"),
      ),
      page("notes.md", "# Notes\n\n<MarkdownHtml />\n"),
    ]);

    expect(findings.map((finding) => finding.rule)).toEqual(
      Array.from({ length: 6 }, () => "mdx/missing-component"),
    );
    expect(findings.map((finding) => finding.file.line)).toEqual([14, 16, 26, 28, 30, 32]);
    expect(findings.map((finding) => finding.severity)).toEqual(
      Array.from({ length: 6 }, () => "warning"),
    );
    expect(findings.map((finding) => finding.message)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('"MissingWidget"'),
        expect.stringContaining('"MissingLibrary.Thing"'),
        expect.stringContaining('"MissingInExpression"'),
        expect.stringContaining('"NestedMissing"'),
        expect.stringContaining('"MissingInExport"'),
        expect.stringContaining('"MissingInArrow"'),
      ]),
    );
    const messages = findings.map((finding) => finding.message).join("\n");
    expect(messages).not.toContain("Imported");
    expect(messages).not.toContain('"Item"');
    expect(messages).not.toContain('"Local"');
  });

  it("generates placeholder components and a custom theme for staged MDX pages", async () => {
    const siteDir = await mkdtemp(join(tmpdir(), "darkly-mdx-staging-"));
    try {
      const site = {
        title: "Docs",
        base: "/",
        maxDepth: 4,
        port: 3000,
        pages: [
          page("README.md", "# Home\n"),
          page(
            "guide.mdx",
            "# Guide\n\n<MissingWidget>Body copy</MissingWidget>\n\n<Icons.Warning />\n",
          ),
        ],
      };
      await stageRspress(siteDir, site);

      const config = await readFile(join(siteDir, "rspress.config.mjs"), "utf8");
      expect(config).toContain("themeDir");
      const theme = await readFile(join(siteDir, "theme/index.tsx"), "utf8");
      expect(theme).toContain('import { missingComponents } from "../darkly-missing-components";');
      expect(theme).toContain("components={{ ...(props.components ?? {}), ...missingComponents }}");
      expect(theme).not.toContain("DarklyAudience");
      const placeholders = await readFile(join(siteDir, "darkly-missing-components.tsx"), "utf8");
      expect(placeholders).toContain('["Icons.Warning","MissingWidget"]');
      expect(placeholders).toContain("Missing component: ");
      expect(placeholders).toContain('"data-darkly-missing-component"');
      expect(placeholders).toContain("children");
      const manifest = JSON.parse(
        await readFile(join(siteDir, ".darkly-manifest.json"), "utf8"),
      ) as { files: string[] };
      expect(manifest.files).toContain("darkly-missing-components.tsx");
      expect(manifest.files).toContain("theme/index.tsx");
      expect(manifest.files).not.toContain("darkly-audience.tsx");

      await stageRspress(siteDir, {
        ...site,
        pages: [page("README.md", "# Home\n"), page("guide.mdx", "# Guide\n")],
      });
      await expect(stat(join(siteDir, "darkly-missing-components.tsx"))).rejects.toThrow();
      const updatedTheme = await readFile(join(siteDir, "theme/index.tsx"), "utf8");
      expect(updatedTheme).not.toContain("missingComponents");
      expect(updatedTheme).toContain("DarklyPageMeta");
      const updatedManifest = JSON.parse(
        await readFile(join(siteDir, ".darkly-manifest.json"), "utf8"),
      ) as { files: string[] };
      expect(updatedManifest.files).not.toContain("darkly-missing-components.tsx");
      const updatedConfig = await readFile(join(siteDir, "rspress.config.mjs"), "utf8");
      expect(updatedConfig).toContain("themeDir");
    } finally {
      await rm(siteDir, { recursive: true, force: true });
    }
  });

  it("replaces unresolved imports with string placeholders in local sources", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-mdx-unresolved-imports-"));
    try {
      await writeFile(join(root, "README.md"), "# Home\n\nHome page.\n");
      await writeFile(
        join(root, "guide.mdx"),
        [
          'import { Badge } from "./components/badge";',
          'import * as icons from "./components/icons";',
          'import Widget from "./widget";',
          "",
          "# Guide",
          "",
          "<Badge>Badge text</Badge>",
          "",
          "<icons.warning>Warning text</icons.warning>",
          "",
          "<Widget />",
          "",
        ].join("\n"),
      );

      const { stderr } = await runCli(["build", "--no-open"], root);
      expect(stderr).toContain(
        "MDX imports not bundled with the source were replaced with placeholders:",
      );
      expect(stderr).toContain("./components/badge");
      expect(stderr).toContain("./components/icons");
      expect(stderr).toContain("./widget");

      const staged = await readFile(
        join(root, ".darkly-cache/site/rspress/docs/guide.mdx"),
        "utf8",
      );
      expect(staged).toContain("export const Badge = (() => {");
      expect(staged).toContain("export const icons = (() => {");
      expect(staged).toContain("export const Widget = (() => {");
      expect(staged).not.toContain('from "./components/');
      expect(staged).not.toContain('from "./widget"');

      const html = await readFile(
        join(root, ".darkly-cache/site/rspress/doc_build/guide.html"),
        "utf8",
      );
      expect(html).toContain("Badge text");
      expect(html).toContain("Warning text");
      expect(html).toContain("Widget");
      expect(html).not.toContain("React Router caught the following error");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);

  it("falls back to plain Markdown when MDX evaluation fails during rendering", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-mdx-plain-fallback-"));
    try {
      await writeFile(join(root, "README.md"), "# Home\n\nHome page.\n");
      await writeFile(
        join(root, "broken.mdx"),
        [
          "export const Broken = () => {",
          "  const theme = undefined;",
          "  return <div>{theme.palette.primary}</div>;",
          "};",
          "",
          "# Broken page",
          "",
          "Before.",
          "",
          "<Broken />",
          "",
          "After.",
          "",
        ].join("\n"),
      );

      const { stderr } = await runCli(["build", "--no-open"], root);
      expect(stderr).toContain("rendering fallback instead: broken.mdx");

      const siteDir = join(root, ".darkly-cache/site/rspress");
      await expect(stat(join(siteDir, "docs/broken.mdx"))).rejects.toThrow();
      const staged = await readFile(join(siteDir, "docs/broken.md"), "utf8");
      expect(staged).toContain("This page could not be rendered as MDX");
      expect(staged).toContain("plain Markdown");
      expect(staged).toContain("const theme = undefined;");
      expect(staged).not.toContain("```text");
      const manifest = JSON.parse(
        await readFile(join(siteDir, ".darkly-manifest.json"), "utf8"),
      ) as { files: string[] };
      expect(manifest.files).toContain("docs/broken.md");
      expect(manifest.files).not.toContain("docs/broken.mdx");
      const html = await readFile(join(siteDir, "doc_build/broken.html"), "utf8");
      expect(html).toContain("This page could not be rendered as MDX");
      expect(html).toContain("plain Markdown");
      expect(html).toContain("const theme = undefined;");
      expect(html).toContain("theme.palette.primary");
      expect(html).toContain("Before.");
      expect(html).toContain("After.");
      expect(html).not.toContain("React Router caught the following error");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);

  it("builds an MDX page with a placeholder and audit finding instead of crashing", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-mdx-build-"));
    try {
      await writeFile(join(root, "README.md"), "# Home\n\nHome page.\n");
      await writeFile(
        join(root, "guide.mdx"),
        [
          "export function ExportedHelper() {",
          "  return <MissingInExport />;",
          "}",
          "",
          "# Broken guide",
          "",
          "Before.",
          "",
          "<MissingWidget>Body copy</MissingWidget>",
          "",
          "<ExportedHelper />",
          "",
          "After.",
          "",
        ].join("\n"),
      );

      await runCli(["build", "--no-open"], root);

      const html = await readFile(
        join(root, ".darkly-cache/site/rspress/doc_build/guide.html"),
        "utf8",
      );
      expect(html).toContain('data-darkly-missing-component="MissingWidget"');
      expect(html).toContain("Missing component:");
      expect(html).toContain("Body copy");
      expect(html).toContain("Before.");
      expect(html).toContain("After.");
      expect(html).toContain('data-darkly-missing-component="MissingInExport"');
      const audit = await readFile(
        join(root, ".darkly-cache/site/rspress/docs/darkly-audit-report.md"),
        "utf8",
      );
      expect(audit).toContain("mdx/missing-component");
      expect(audit).toContain("MissingWidget");
      expect(audit).toContain("MissingInExport");
      expect(audit).toContain("guide.mdx:2");
      expect(audit).toContain("guide.mdx:9");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);
});
