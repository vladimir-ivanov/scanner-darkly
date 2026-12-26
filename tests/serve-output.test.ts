import { execFile as execFileCallback, spawn, type ChildProcess } from "node:child_process";
import { createServer, type AddressInfo } from "node:net";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { startRspressPreview } from "@darkly/adapters";

const execFile = promisify(execFileCallback);
const cliPath = fileURLToPath(new URL("../packages/cli/src/main.ts", import.meta.url));
const wordmark = "S C A N N E R  D A R K L Y";

async function availablePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address() as AddressInfo;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  return address.port;
}

function launchServe(configPath: string, port: number, verbose: boolean) {
  const args = [
    "--import",
    "tsx",
    cliPath,
    "serve",
    "--config",
    configPath,
    "--port",
    String(port),
    ...(verbose ? ["--verbose"] : []),
  ];
  const child = spawn(process.execPath, args, {
    cwd: process.cwd(),
    stdio: ["ignore", "pipe", "pipe"],
  });
  const output = { stdout: "", stderr: "" };
  child.stdout?.on("data", (chunk: Buffer) => {
    output.stdout += chunk.toString();
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    output.stderr += chunk.toString();
  });
  return { child, output };
}

async function waitForReadyBanner(
  child: ChildProcess,
  stdout: () => string,
  expectedUrl: string,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error("Timed out waiting for the serve-ready banner."));
    }, 20_000);
    const check = () => {
      if (stdout().includes(wordmark) && stdout().includes(expectedUrl)) {
        cleanup();
        resolve();
      }
    };
    const onClose = (code: number | null, signal: NodeJS.Signals | null) => {
      cleanup();
      reject(new Error(`Serve exited before ready (${code ?? signal}).`));
    };
    const cleanup = () => {
      clearTimeout(timeout);
      child.stdout?.off("data", check);
      child.stderr?.off("data", check);
      child.off("close", onClose);
    };

    child.stdout?.on("data", check);
    child.stderr?.on("data", check);
    child.once("close", onClose);
    check();
  });
}

async function waitForOutput(
  child: ChildProcess,
  output: () => string,
  expected: string,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for output: ${expected}`));
    }, 20_000);
    const check = () => {
      if (output().includes(expected)) {
        cleanup();
        resolve();
      }
    };
    const onClose = (code: number | null, signal: NodeJS.Signals | null) => {
      cleanup();
      reject(new Error(`Serve exited before output (${code ?? signal}).`));
    };
    const cleanup = () => {
      clearTimeout(timeout);
      child.stdout?.off("data", check);
      child.stderr?.off("data", check);
      child.off("close", onClose);
    };

    child.stdout?.on("data", check);
    child.stderr?.on("data", check);
    child.once("close", onClose);
    check();
  });
}

async function waitForFileContent(path: string, expected: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try {
      if ((await readFile(path, "utf8")).includes(expected)) return;
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out waiting for file content: ${expected}`);
}

async function stopServe(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const closed = new Promise<void>((resolve) => child.once("close", () => resolve()));
  child.kill("SIGTERM");
  await closed;
}

describe("serve output", () => {
  it("keeps Rspress logs quiet by default and enables them with --verbose", async () => {
    const root = await mkdtemp(join(process.cwd(), ".darkly-serve-output-"));
    try {
      await mkdir(join(root, "docs"));
      const sourcePage = join(root, "docs", "README.md");
      const sourceAsset = join(root, "docs", "diagram.svg");
      await writeFile(
        sourcePage,
        "# Guide\n\nA small guide for testing.\n\n```markdown file=specs/plan.md\nA documented example.\n```\n\n![Diagram](diagram.svg)\n",
      );
      await writeFile(
        sourceAsset,
        '<svg xmlns="http://www.w3.org/2000/svg"><title>before</title></svg>\n',
      );
      const configPath = join(root, "darkly.toml");
      await writeFile(
        configPath,
        `cache_dir = ".darkly"

[site]
title = "Serve UX test"
base = "/"

[[sources]]
name = "fixture"
path = "docs"
mount = "/guide"
include = ["**/*.md"]
exclude = []
`,
      );

      const quietPort = await availablePort();
      const quiet = launchServe(configPath, quietPort, false);
      try {
        const expectedUrl = `http://localhost:${quietPort}/`;
        await waitForReadyBanner(quiet.child, () => quiet.output.stdout, expectedUrl);
        expect(quiet.output.stdout).toContain(expectedUrl);
        expect(quiet.output.stdout).not.toContain("Rspress v");
        expect(quiet.output.stdout).not.toContain("start   build");
        const styles = await fetch(`http://127.0.0.1:${quietPort}/static/css/styles.css`);
        const stylesheet = await styles.text();
        expect(stylesheet).toContain("#087e8b");
        expect(stylesheet).toContain("#121b35");
        expect(stylesheet).toContain("#66f0df");
      } finally {
        await stopServe(quiet.child);
      }

      const verbose = launchServe(configPath, await availablePort(), true);
      try {
        await waitForReadyBanner(verbose.child, () => verbose.output.stdout, "http://localhost:");
        expect(`${verbose.output.stdout}${verbose.output.stderr}`).toContain("Rspress v");
        expect(verbose.output.stdout).toContain("http://localhost:");
        await writeFile(
          sourcePage,
          "# Guide\n\nUpdated while the viewer is running.\n\n```markdown file=specs/plan.md\nA documented example.\n```\n\n![Diagram](diagram.svg)\n",
        );
        await waitForOutput(
          verbose.child,
          () => verbose.output.stdout,
          "Updated staged documentation.",
        );
        const updatedStagedPage = await readFile(
          join(root, ".darkly", "site", "rspress", "docs", "guide", "index.md"),
          "utf8",
        );
        expect(updatedStagedPage).toContain("Updated while the viewer is running.");
        expect(updatedStagedPage).not.toContain("file=specs/plan.md");
        const manifest = JSON.parse(
          await readFile(join(root, ".darkly", "site", "rspress", ".darkly-manifest.json"), "utf8"),
        ) as { files: string[] };
        const stagedAsset = manifest.files.find((file) => file.endsWith("/diagram.svg"));
        if (!stagedAsset) throw new Error("The staged asset is missing from the manifest.");
        await writeFile(
          sourceAsset,
          '<svg xmlns="http://www.w3.org/2000/svg"><title>after</title></svg>\n',
        );
        await waitForFileContent(
          join(root, ".darkly", "site", "rspress", stagedAsset),
          "<title>after</title>",
        );
      } finally {
        await stopServe(verbose.child);
      }

      const buildArgs = ["--import", "tsx", cliPath, "build", "--config", configPath];
      const quietBuild = await execFile(process.execPath, buildArgs, {
        cwd: process.cwd(),
        timeout: 120_000,
      });
      const outputDir = join(root, ".darkly", "site", "rspress", "doc_build");
      expect(quietBuild.stdout).toContain(wordmark);
      expect(quietBuild.stdout).toContain(outputDir);
      expect(quietBuild.stdout).not.toContain("Rspress v");
      await expect(stat(join(outputDir, "index.html"))).resolves.toBeDefined();

      const customOutputDir = join(root, "custom-static-site");
      await mkdir(customOutputDir, { recursive: true });
      await writeFile(join(customOutputDir, "stale.txt"), "stale");
      const customBuild = await execFile(
        process.execPath,
        [...buildArgs, "--output", customOutputDir],
        { cwd: process.cwd(), timeout: 120_000 },
      );
      expect(customBuild.stdout).toContain(customOutputDir);
      await expect(stat(join(customOutputDir, "index.html"))).resolves.toBeDefined();
      await expect(stat(join(customOutputDir, "stale.txt"))).rejects.toThrow();

      const preview = await startRspressPreview(join(root, ".darkly", "site", "rspress"));
      const previewExit = preview.wait();
      try {
        const pageResponse = await fetch(preview.url);
        const page = await pageResponse.text();
        expect(pageResponse.ok).toBe(true);
        expect(page).toContain("Audit");
        const auditResponse = await fetch(new URL("darkly-audit-report.html", preview.url));
        expect(auditResponse.ok).toBe(true);
        expect(await auditResponse.text()).toContain("Audit report");
        const stylesheetPath = page.match(/<link href="([^"]+\.css)" rel="stylesheet">/)?.[1];
        if (!stylesheetPath) throw new Error("The static page does not reference a stylesheet.");
        const stylesheetResponse = await fetch(new URL(stylesheetPath, preview.url));
        expect(stylesheetResponse.ok).toBe(true);
        const staticStylesheet = await stylesheetResponse.text();
        expect(staticStylesheet).toContain("#087e8b");
        expect(staticStylesheet).toContain("#121b35");
        expect(staticStylesheet).toContain("#66f0df");
      } finally {
        await preview.stop();
      }
      const previewStatus = await previewExit;
      expect(previewStatus.code !== null || previewStatus.signal !== null).toBe(true);

      const verboseBuild = await execFile(process.execPath, [...buildArgs, "--verbose"], {
        cwd: process.cwd(),
        timeout: 120_000,
      });
      expect(verboseBuild.stdout).toContain("Rspress v");
      expect(verboseBuild.stdout).toContain(outputDir);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 20_000);
});
