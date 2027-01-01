import { execFile as execFileCallback } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile, mkdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { resolveGitSource } from "../packages/cli/src/git-source.js";
import { normalizeGitUrl } from "../packages/cli/src/git-source.js";

const execFile = promisify(execFileCallback);
const cliPath = fileURLToPath(new URL("../packages/cli/src/main.ts", import.meta.url));

async function commitAll(repo: string, message: string): Promise<void> {
  await execFile("git", ["-C", repo, "add", "."]);
  await execFile("git", [
    "-C",
    repo,
    "-c",
    "user.name=Scanner Darkly Tests",
    "-c",
    "user.email=tests@example.invalid",
    "commit",
    "-m",
    message,
  ]);
}

describe("Git source checkout", () => {
  it("normalizes remote URLs and caches sparse subdirectories", async () => {
    expect(normalizeGitUrl("https://user:token@GitHub.com/Org/Repo.git/")).toBe(
      "https://github.com/Org/Repo",
    );

    const root = await mkdtemp(join(tmpdir(), "darkly-git-sparse-"));
    const repo = join(root, "repository");
    const cache = join(root, "cache");
    try {
      await execFile("git", ["init", "--initial-branch=main", repo]);
      await mkdir(join(repo, "docs"), { recursive: true });
      await mkdir(join(repo, "src"), { recursive: true });
      await writeFile(join(repo, "docs", "README.md"), "# Docs\n");
      await writeFile(join(repo, "src", "index.ts"), "export {};\n");
      await commitAll(repo, "add docs and source");

      const sourceUrl = pathToFileURL(repo).href;
      const checkout = await resolveGitSource(sourceUrl, "main", cache, true, "docs");
      expect(await readFile(join(checkout, "docs", "README.md"), "utf8")).toContain("# Docs");
      await expect(stat(join(checkout, "src"))).rejects.toThrow();
      await expect(stat(join(cache))).resolves.toBeDefined();
      expect((await readdir(cache))[0]).toMatch(/repository-[a-f\d]{12}/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("caches a shallow checkout and refreshes the selected ref", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-git-source-"));
    const repo = join(root, "repository");
    const cache = join(root, "cache");
    try {
      await execFile("git", ["init", "--initial-branch=main", repo]);
      await writeFile(join(repo, "README.md"), "# First revision\n");
      await commitAll(repo, "first revision");

      const sourceUrl = pathToFileURL(repo).href;
      const checkout = await resolveGitSource(sourceUrl, "main", cache);
      expect(await readFile(join(checkout, "README.md"), "utf8")).toContain("First revision");

      await writeFile(join(repo, "README.md"), "# Second revision\n");
      await commitAll(repo, "second revision");

      const refreshedCheckout = await resolveGitSource(sourceUrl, "main", cache);
      expect(refreshedCheckout).toBe(checkout);
      expect(await readFile(join(checkout, "README.md"), "utf8")).toContain("Second revision");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects unsupported protocols and option-like refs", async () => {
    await expect(
      resolveGitSource("ftp://example.com/repo.git", "main", "/tmp/cache"),
    ).rejects.toThrow("Unsupported Git URL protocol");
    await expect(
      resolveGitSource("https://github.com/example/repo.git", "--upload-pack=bad", "/tmp/cache"),
    ).rejects.toThrow('Invalid Git ref "--upload-pack=bad"');
  });

  it("builds from a Git source passed directly to the CLI", async () => {
    const root = await mkdtemp(join(process.cwd(), ".darkly-git-cli-"));
    const repo = join(root, "repository");
    const configPath = join(root, "darkly.toml");
    let generatedOutputDir: string | undefined;
    try {
      await execFile("git", ["init", "--initial-branch=main", repo]);
      await mkdir(join(repo, "docs"), { recursive: true });
      await mkdir(join(repo, "docs", "images"), { recursive: true });
      await mkdir(join(repo, "docs", "src", "assets", "images"), { recursive: true });
      await mkdir(join(repo, "docs", "src", "docs", "img"), { recursive: true });
      await mkdir(join(repo, "docs", "public", "images"), { recursive: true });
      await mkdir(join(repo, "docs", "nested"), { recursive: true });
      await mkdir(join(repo, "docs", "internal"), { recursive: true });
      await mkdir(join(repo, "docs", "examples"), { recursive: true });
      await writeFile(join(repo, "README.md"), "# Repository root\n");
      await writeFile(join(repo, "docs", "README.md"), "# Selected docs\n");
      await writeFile(join(repo, "docs", "internal", "excluded.md"), "# Excluded page\n");
      await writeFile(join(repo, "docs", "examples", "excluded.md"), "# Excluded example\n");
      await writeFile(
        join(repo, "docs", "guide.mdx"),
        'import diagram from "images/diagram.svg";\nimport keyboard from "@/docs/img/keyboard.png";\nimport {\n  Figure as DemoFigure,\n} from "@/components/figure";\nimport * as Icons from "@/components/icons";\nimport * as icons from "@/components/icons";\nimport { badge } from "@/components/badge";\nimport { css } from "@/components/content";\nimport Link from "next/link";\n\n# Guide\n\n<DemoFigure>Preview</DemoFigure>\n\n<Icons.Warning>Remote icon</Icons.Warning>\n\n<icons.warning>Lower icon</icons.warning>\n\n{badge({ children: "Lower named" })}\n\n{css`color: red;`}\n\n<Link href="/guide">Guide</Link>\n\n<img src={require("./images/diagram.svg").default} alt="Required asset" />\n\n<img src={keyboard} alt="Keyboard" />\n\n![Diagram](images/diagram.svg)\n\n![Fallback](assets/images/fallback.svg)\n\n![Missing](missing-image.svg)\n\n[Missing guide](missing-guide.md)\n',
      );
      await writeFile(
        join(repo, "docs", "images", "diagram.svg"),
        '<svg xmlns="http://www.w3.org/2000/svg"></svg>\n',
      );
      await writeFile(
        join(repo, "docs", "src", "assets", "images", "fallback.svg"),
        '<svg xmlns="http://www.w3.org/2000/svg"><title>Fallback</title></svg>\n',
      );
      await writeFile(join(repo, "docs", "src", "docs", "img", "keyboard.png"), "test-image");
      await writeFile(
        join(repo, "docs", "nested", "guide.md"),
        "# Nested guide\n\n![Public asset](../images/public-asset.svg)\n\n![Root public](/images/public-asset.svg)\n\n![Missing root](/missing-root.svg)\n",
      );
      await writeFile(
        join(repo, "docs", "public", "images", "public-asset.svg"),
        '<svg xmlns="http://www.w3.org/2000/svg"><title>Public fallback</title></svg>\n',
      );
      await commitAll(repo, "add docs");
      const commit = (
        await execFile("git", ["-C", repo, "rev-parse", "HEAD"], { encoding: "utf8" })
      ).stdout.trim();
      await writeFile(configPath, 'cache_dir = "cache"\n\n[site]\ntitle = "Git source test"\n');

      const buildResult = await execFile(
        process.execPath,
        [
          "--import",
          "tsx",
          cliPath,
          "build",
          "--config",
          configPath,
          "--source",
          pathToFileURL(repo).href,
          "--ref",
          "main",
          "--subdir",
          "docs",
          "--exclude",
          "internal",
          "--exclude",
          "**/examples/**",
          "--no-open",
        ],
        { cwd: process.cwd(), timeout: 120_000, maxBuffer: 10 * 1024 * 1024 },
      );
      generatedOutputDir = buildResult.stdout.match(/Static site ([^\r\n]+)/)?.[1];
      expect(generatedOutputDir).toBeDefined();
      expect(generatedOutputDir?.startsWith(tmpdir())).toBe(true);
      await expect(stat(join(generatedOutputDir ?? "", "index.html"))).resolves.toBeDefined();
      const guideHtml = await readFile(join(generatedOutputDir ?? "", "guide.html"), "utf8");
      expect(guideHtml).toContain("Preview");
      expect(guideHtml).toContain("Remote icon");
      expect(guideHtml).toContain("Lower icon");
      expect(guideHtml).toContain("Lower named");
      await expect(
        stat(join(root, "cache", "site", "rspress", "docs", "internal", "excluded.md")),
      ).rejects.toThrow();
      await expect(
        stat(join(root, "cache", "site", "rspress", "docs", "examples", "excluded.md")),
      ).rejects.toThrow();

      const stagedGuide = await readFile(
        join(root, "cache", "site", "rspress", "docs", "guide.mdx"),
        "utf8",
      );
      expect(stagedGuide).toContain("# Guide");
      expect(stagedGuide).toMatch(
        /export const diagram = "\/static-assets\/[a-f\d]{16}\/diagram\.svg";/,
      );
      expect(stagedGuide).toMatch(
        /export const keyboard = "\/static-assets\/[a-f\d]{16}\/keyboard\.png";/,
      );
      expect(stagedGuide).toContain("export const DemoFigure = (() => { const create =");
      expect(stagedGuide).toContain("export const Icons = (() => { const create =");
      expect(stagedGuide).toContain("export const icons = (() => { const create =");
      expect(stagedGuide).toContain("export const badge = (() => { const create =");
      expect(stagedGuide).toContain("export const css = (() => { const create =");
      expect(stagedGuide).toContain("new Proxy(fallback");
      expect(stagedGuide).toContain('export const Link = "a";');
      expect(stagedGuide).not.toContain('require("./images/diagram.svg")');
      expect(stagedGuide).toMatch(/!\[Diagram\]\(\/static-assets\/[a-f\d]{16}\/diagram\.svg\)/);
      expect(stagedGuide).toMatch(/!\[Fallback\]\(\/static-assets\/[a-f\d]{16}\/fallback\.svg\)/);
      expect(stagedGuide).toMatch(
        /!\[Missing\]\(\/missing-assets\/[a-f\d]{16}\/missing-image\.svg\)/,
      );
      const stagedManifest = JSON.parse(
        await readFile(join(root, "cache", "site", "rspress", ".darkly-manifest.json"), "utf8"),
      ) as { files: string[] };
      const diagramPath = stagedManifest.files.find((file) => file.endsWith("/diagram.svg"));
      const fallbackPath = stagedManifest.files.find((file) => file.endsWith("/fallback.svg"));
      const publicAssetPath = stagedManifest.files.find((file) =>
        file.endsWith("/public-asset.svg"),
      );
      expect(
        await readFile(join(root, "cache", "site", "rspress", diagramPath ?? ""), "utf8"),
      ).toContain("<svg");
      expect(
        await readFile(join(root, "cache", "site", "rspress", fallbackPath ?? ""), "utf8"),
      ).toContain("<title>Fallback</title>");
      expect(
        await readFile(join(root, "cache", "site", "rspress", publicAssetPath ?? ""), "utf8"),
      ).toContain("<title>Public fallback</title>");
      const stagedNestedGuide = await readFile(
        join(root, "cache", "site", "rspress", "docs", "nested", "guide.md"),
        "utf8",
      );
      expect(stagedNestedGuide).toMatch(
        /!\[Root public\]\(\/static-assets\/[a-f\d]{16}\/public-asset\.svg\)/,
      );
      expect(stagedNestedGuide).toMatch(
        /!\[Missing root\]\(\/missing-assets\/[a-f\d]{16}\/missing-root\.svg\)/,
      );
      const audit = await readFile(
        join(root, "cache", "site", "rspress", "docs", "darkly-audit-report.md"),
        "utf8",
      );
      expect(audit).toContain("asset/missing");
      expect(audit).toContain("link/broken");
      expect(audit).toContain("Missing asset");
      expect(audit).toContain("missing-root.svg");
      expect(audit).toContain("guide.mdx");
      expect(
        await readFile(join(root, "cache", "site", "rspress", "rspress.config.mjs"), "utf8"),
      ).toContain('"text": "Audit"');
      const stagedTheme = await readFile(
        join(root, "cache", "site", "rspress", "theme", "index.tsx"),
        "utf8",
      );
      expect(stagedTheme).toContain(`"commit":"${commit}"`);
      expect(stagedTheme).toContain('"path":"docs/guide.mdx"');
      expect(stagedTheme).toContain(
        `"href":"${pathToFileURL(repo).href.replace(/\/$/, "")}/blob/${commit}/docs/guide.mdx"`,
      );
      const sourceReadme = await readFile(
        join(root, "cache", "site", "rspress", "docs", "repository-readme.md"),
        "utf8",
      );
      expect(sourceReadme).toContain("# Selected docs");
      const home = await readFile(
        join(root, "cache", "site", "rspress", "docs", "index.md"),
        "utf8",
      );
      expect(home).toContain("Generated content for Repository.");
    } finally {
      if (generatedOutputDir) await rm(generatedOutputDir, { recursive: true, force: true });
      await rm(root, { recursive: true, force: true });
    }
  });
});
