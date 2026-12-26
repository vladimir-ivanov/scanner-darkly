import { execFile as execFileCallback, spawn, type ChildProcess } from "node:child_process";
import { createServer, type AddressInfo } from "node:net";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const execFile = promisify(execFileCallback);
const cliPath = fileURLToPath(new URL("../packages/cli/src/main.ts", import.meta.url));
const require = createRequire(import.meta.url);
const rspressBin = resolve(
  dirname(require.resolve("@rspress/core/package.json")),
  "bin/rspress.js",
);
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

function launchPreview(siteDir: string, port: number) {
  const child = spawn(process.execPath, [rspressBin, "preview", "--port", String(port)], {
    cwd: siteDir,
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
      await writeFile(sourcePage, "# Guide\n\nA small guide for testing.\n");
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
        await writeFile(sourcePage, "# Guide\n\nUpdated while the viewer is running.\n");
        await waitForOutput(
          verbose.child,
          () => verbose.output.stdout,
          "Updated staged documentation.",
        );
        expect(
          await readFile(
            join(root, ".darkly", "site", "rspress", "docs", "guide", "index.md"),
            "utf8",
          ),
        ).toContain("Updated while the viewer is running.");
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

      const previewPort = await availablePort();
      const preview = launchPreview(join(root, ".darkly", "site", "rspress"), previewPort);
      try {
        await waitForOutput(
          preview.child,
          () => preview.output.stdout,
          `http://localhost:${previewPort}`,
        );
        const previewUrl = `http://localhost:${previewPort}/`;
        const pageResponse = await fetch(previewUrl);
        const page = await pageResponse.text();
        expect(pageResponse.ok).toBe(true);
        const stylesheetPath = page.match(/<link href="([^"]+\.css)" rel="stylesheet">/)?.[1];
        if (!stylesheetPath) throw new Error("The static page does not reference a stylesheet.");
        const stylesheetResponse = await fetch(new URL(stylesheetPath, previewUrl));
        expect(stylesheetResponse.ok).toBe(true);
        const staticStylesheet = await stylesheetResponse.text();
        expect(staticStylesheet).toContain("#087e8b");
        expect(staticStylesheet).toContain("#121b35");
        expect(staticStylesheet).toContain("#66f0df");
      } finally {
        await stopServe(preview.child);
      }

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
