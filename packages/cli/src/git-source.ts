import { createHash } from "node:crypto";
import { execFile as execFileCallback } from "node:child_process";
import { lstat, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const execFile = promisify(execFileCallback);

function validateGitUrl(url: string): void {
  if (/^git@[^/:]+:.+/.test(url)) return;

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Unsupported Git URL "${url}". Use an HTTPS or SSH repository URL.`);
  }

  if (!["https:", "ssh:", "file:"].includes(parsed.protocol)) {
    throw new Error(`Unsupported Git URL protocol "${parsed.protocol}". Use HTTPS or SSH.`);
  }
  if (parsed.password || (parsed.protocol !== "ssh:" && parsed.username)) {
    throw new Error("Git URLs must not contain embedded credentials.");
  }
}

function hasControlCharacter(value: string): boolean {
  return [...value].some((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code < 0x20 || code === 0x7f;
  });
}

async function runGit(args: string[], cwd?: string): Promise<string> {
  try {
    const { stdout } = await execFile("git", args, {
      ...(cwd ? { cwd } : {}),
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
      timeout: 600_000,
    });
    return stdout.trim();
  } catch (error) {
    const details =
      error && typeof error === "object" && "stderr" in error && typeof error.stderr === "string"
        ? error.stderr.trim()
        : error instanceof Error
          ? error.message
          : String(error);
    throw new Error(`Git command failed: ${details}`);
  }
}

export async function resolveGitSource(
  url: string,
  ref: string,
  sourcesCacheDir: string,
  refresh = true,
): Promise<string> {
  validateGitUrl(url);
  if (!ref || ref.startsWith("-") || hasControlCharacter(ref)) {
    throw new Error(`Invalid Git ref "${ref}".`);
  }

  const cacheKey = createHash("sha256").update(`${url}\0${ref}`).digest("hex");
  const checkoutDir = join(sourcesCacheDir, cacheKey);
  let exists = false;
  let needsFetch = refresh;
  try {
    exists = (await lstat(checkoutDir)).isDirectory();
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }

  if (!exists) {
    needsFetch = true;
    await mkdir(sourcesCacheDir, { recursive: true });
    await runGit([
      "clone",
      "--filter=blob:none",
      "--no-checkout",
      "--no-tags",
      "--depth=1",
      "--",
      url,
      checkoutDir,
    ]);
  } else {
    const valid = await runGit(["rev-parse", "--is-inside-work-tree"], checkoutDir).then(
      (result) => result === "true",
      () => false,
    );
    if (!valid) {
      needsFetch = true;
      await rm(checkoutDir, { recursive: true, force: true });
      await mkdir(sourcesCacheDir, { recursive: true });
      await runGit([
        "clone",
        "--filter=blob:none",
        "--no-checkout",
        "--no-tags",
        "--depth=1",
        "--",
        url,
        checkoutDir,
      ]);
    }
  }

  if (needsFetch) {
    await runGit(["fetch", "--depth=1", "origin", ref], checkoutDir);
    await runGit(["checkout", "--force", "--detach", "FETCH_HEAD"], checkoutDir);
  }

  return checkoutDir;
}
