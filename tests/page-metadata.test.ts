import { execFile as execFileCallback } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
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

describe("per-page metadata and actions", () => {
  it("stages local source metadata with editor and assistant actions", async () => {
    const siteDir = await mkdtemp(join(tmpdir(), "darkly-page-meta-"));
    try {
      const commit = "0123456789abcdef0123456789abcdef01234567";
      await stageRspress(siteDir, {
        title: "Docs",
        base: "/",
        maxDepth: 4,
        port: 3000,
        audience: {
          tabs: [{ id: "consume", label: "Readers" }],
          required: false,
          fallback: "consume",
        },
        pages: [
          {
            ...page("guide.md", "# Guide\n"),
            title: "Guide",
            sourcePath: "docs/guide.md",
            sourceCommit: commit,
            localPath: "/workspace/repo/docs/guide.md",
            localRoot: "/workspace/repo",
            audience: "consume",
          },
        ],
      });

      const component = await readFile(join(siteDir, "darkly-page-meta.tsx"), "utf8");
      expect(component).toContain("useLocation");
      expect(component).toContain("darkly-page-meta__actions");
      expect(component).toContain("Document actions");

      const theme = await readFile(join(siteDir, "theme/index.tsx"), "utf8");
      expect(theme).toContain("DarklyPageMeta");
      expect(theme).toContain("beforeDocContent");
      expect(theme).toContain('"path":"docs/guide.md"');
      expect(theme).toContain(`"shortCommit":"${commit.slice(0, 12)}"`);
      expect(theme).toContain('"audience":"Readers"');
      expect(theme).toContain(`"href":"file:///workspace/repo/docs/guide.md"`);
      expect(theme).toContain('"id":"claude"');
      expect(theme).toContain('"id":"chatgpt"');
      expect(theme).toContain('"id":"copilot"');
      expect(theme).toContain("https://github.com/copilot?prompt=");
      expect(theme).toContain('"id":"opencode"');
      expect(theme).toContain('"label":"Open in OpenCode"');
      expect(theme).toContain(
        '"href":"opencode://new-session?directory=%2Fworkspace%2Frepo&prompt=',
      );
      expect(theme).toContain('"id":"copilot-cli"');
      expect(theme).toContain('"label":"Copy Copilot CLI command"');
      expect(theme).toContain(`"copy":"cd '/workspace/repo' && copilot -i '`);
      expect(theme).toContain("File: @docs/guide.md");
      expect(theme).toContain("File%3A%20%40docs%2Fguide.md");
      expect(theme).toContain('"id":"opencode-cli"');
      expect(theme).toContain('"label":"Copy OpenCode CLI command"');
      expect(theme).toContain(`"copy":"cd '/workspace/repo' && opencode --prompt '`);
      expect(theme).toContain('"id":"vscode"');
      expect(theme).toContain('"href":"vscode://file/workspace/repo/docs/guide.md"');
      expect(theme).toContain('"id":"intellij"');
      expect(theme).toContain(
        '"href":"idea://open?file=%2Fworkspace%2Frepo%2Fdocs%2Fguide.md&line=1"',
      );

      const manifest = JSON.parse(
        await readFile(join(siteDir, ".darkly-manifest.json"), "utf8"),
      ) as { files: string[] };
      expect(manifest.files).toContain("darkly-page-meta.tsx");
      expect(manifest.files).toContain("theme/index.tsx");

      const css = await readFile(join(siteDir, "darkly-theme.css"), "utf8");
      expect(css).toContain(".darkly-page-meta__details");
      expect(css).toContain(".darkly-page-meta__actions");
    } finally {
      await rm(siteDir, { recursive: true, force: true });
    }
  });

  it("links remote source metadata to the resolved commit and provider URLs", async () => {
    const siteDir = await mkdtemp(join(tmpdir(), "darkly-page-meta-remote-"));
    try {
      const commit = "fedcba9876543210fedcba9876543210fedcba98";
      await stageRspress(siteDir, {
        title: "Docs",
        base: "/",
        maxDepth: 4,
        port: 3000,
        pages: [
          {
            ...page("guide.md", "# Guide\n"),
            title: "Guide",
            sourceUrl: "https://github.com/acme/handbook.git",
            sourceRef: "HEAD",
            sourceSubdir: "docs",
            sourcePath: "docs/guide.md",
            sourceCommit: commit,
          },
          {
            ...page("diagram.md", "# Diagram\n"),
            title: "Diagram",
            sourceName: "architecture",
            generated: true,
          },
        ],
      });

      const theme = await readFile(join(siteDir, "theme/index.tsx"), "utf8");
      expect(theme).toContain(
        `"href":"https://github.com/acme/handbook/blob/${commit}/docs/guide.md"`,
      );
      expect(theme).toContain(
        `"remoteUrl":"https://github.com/acme/handbook/blob/${commit}/docs/guide.md"`,
      );
      expect(theme).toContain(`"commitUrl":"https://github.com/acme/handbook/commit/${commit}"`);
      expect(theme).toContain(
        `https://vscode.dev/github/acme/handbook/blob/${commit}/docs/guide.md`,
      );
      expect(theme).toContain(`Commit%3A%20${commit}`);
      expect(theme).not.toContain('"id":"opencode"');
      expect(theme).toContain('"id":"copilot-cli"');
      expect(theme).toContain(`"copy":"copilot -i 'Help me review this documentation page: Guide`);
      expect(theme).toContain('"id":"opencode-cli"');
      expect(theme).toContain(`"copy":"opencode --prompt 'Help me review`);
      expect(theme).not.toContain("cd '");
      expect(theme).not.toContain('"id":"intellij"');
      expect(theme).not.toContain('"/diagram/"');
    } finally {
      await rm(siteDir, { recursive: true, force: true });
    }
  });

  it("records local Git commit, repository path, and editor links during a CLI build", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-page-meta-cli-"));
    try {
      await execFile("git", ["init", "--initial-branch=main", root]);
      await execFile("git", ["-C", root, "config", "user.name", "Scanner Darkly Tests"]);
      await execFile("git", ["-C", root, "config", "user.email", "tests@example.invalid"]);
      await writeFile(join(root, "README.md"), "# Home\n");
      await writeFile(join(root, "guide.md"), "# Guide\n\nGuide content.\n");
      await execFile("git", ["-C", root, "add", "."]);
      await execFile("git", ["-C", root, "commit", "-m", "add docs"]);
      const commit = (
        await execFile("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" })
      ).stdout.trim();

      await runCli(["build", "--no-open"], root);
      const realRoot = await realpath(root);
      const theme = await readFile(
        join(root, ".darkly-cache/site/rspress/theme/index.tsx"),
        "utf8",
      );
      expect(theme).toContain(`"commit":"${commit}"`);
      expect(theme).toContain('"path":"guide.md"');
      expect(theme).toContain(`"href":"${new URL(`file://${join(realRoot, "guide.md")}`).href}"`);
      expect(theme).toContain(`vscode://file${realRoot}/guide.md`);
      expect(theme).toContain(`idea://open?file=${encodeURIComponent(join(realRoot, "guide.md"))}`);
      const openCodeQuery = new URLSearchParams({ directory: realRoot }).toString();
      expect(theme).toContain(`"href":"opencode://new-session?${openCodeQuery}&prompt=`);
      expect(theme).toContain(`"copy":"cd '${realRoot}' && copilot -i '`);
      expect(theme).toContain(`"copy":"cd '${realRoot}' && opencode --prompt '`);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);

  it("anchors non-Git subdir sources at the source root for local actions", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-page-meta-subdir-"));
    try {
      await mkdir(join(root, "docs"));
      await writeFile(join(root, "docs", "guide.md"), "# Guide\n\nGuide content.\n");
      await writeFile(
        join(root, "darkly.toml"),
        '[[sources]]\nname = "project"\npath = "."\nsubdir = "docs"\n',
      );

      await runCli(["build", "--no-open"], root);
      const realRoot = await realpath(root);
      const theme = await readFile(
        join(root, ".darkly-cache/site/rspress/theme/index.tsx"),
        "utf8",
      );
      expect(theme).toContain('"path":"docs/guide.md"');
      expect(theme).toContain(
        `"href":"${new URL(`file://${join(realRoot, "docs", "guide.md")}`).href}"`,
      );
      expect(theme).toContain(
        `"href":"opencode://new-session?directory=${encodeURIComponent(realRoot)}&prompt=`,
      );
      expect(theme).toContain(`"copy":"cd '${realRoot}' && copilot -i '`);
      expect(theme).toContain("File: @docs/guide.md");
      expect(theme).not.toContain(`cd '${join(realRoot, "docs")}'`);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);
});
