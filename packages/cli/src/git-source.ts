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

export function normalizeGitUrl(url: string): string {
  if (/^git@[^/:]+:.+/.test(url)) {
    const [hostAndUser, ...pathParts] = url.split(":");
    const host = (hostAndUser ?? "").replace(/^git@/i, "").toLowerCase();
    const path = pathParts
      .join(":")
      .replace(/\/+$/, "")
      .replace(/\.git$/i, "");
    return `git@${host}:${path}`;
  }

  const parsed = new URL(url);
  parsed.username = "";
  parsed.password = "";
  parsed.hostname = parsed.hostname.toLowerCase();
  parsed.pathname = parsed.pathname.replace(/\/+$/, "").replace(/\.git$/i, "");
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString().replace(/\/+$/, "");
}

function cacheSlug(url: string): string {
  const name = url
    .replace(/^.*[/:]/, "")
    .replace(/\.git$/i, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  return name || "repository";
}

async function runGit(args: string[], cwd?: string, nonInteractive = true): Promise<string> {
  try {
    const { stdout } = await execFile("git", args, {
      ...(cwd ? { cwd } : {}),
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
      timeout: 600_000,
      env: {
        ...process.env,
        ...(nonInteractive ? { GIT_TERMINAL_PROMPT: "0" } : {}),
        ...(process.env.DARKLY_GIT_TOKEN
          ? {
              GIT_HTTP_EXTRAHEADER: [
                process.env.GIT_HTTP_EXTRAHEADER,
                `Authorization: Bearer ${process.env.DARKLY_GIT_TOKEN}`,
              ]
                .filter(Boolean)
                .join("\n"),
            }
          : {}),
      },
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

export interface GitMetadata {
  root?: string;
  commit?: string;
}

async function tryRunGit(args: string[], cwd: string): Promise<string | undefined> {
  try {
    return await runGit(args, cwd);
  } catch {
    return undefined;
  }
}

export async function resolveGitMetadata(directory: string): Promise<GitMetadata> {
  const root = await tryRunGit(["rev-parse", "--show-toplevel"], directory);
  const commit = await tryRunGit(["rev-parse", "HEAD"], directory);
  return {
    ...(root ? { root } : {}),
    ...(commit && /^[a-f\d]{40}(?:[a-f\d]{24})?$/i.test(commit) ? { commit } : {}),
  };
}

export async function resolveGitSource(
  url: string,
  ref: string,
  sourcesCacheDir: string,
  refresh = true,
  subdir = ".",
  nonInteractive = true,
): Promise<string> {
  validateGitUrl(url);
  if (!ref || ref.startsWith("-") || hasControlCharacter(ref)) {
    throw new Error(`Invalid Git ref "${ref}".`);
  }

  const normalizedUrl = normalizeGitUrl(url);
  const cacheKey = createHash("sha256").update(`${normalizedUrl}\0${ref}`).digest("hex");
  const checkoutDir = join(sourcesCacheDir, `${cacheSlug(normalizedUrl)}-${cacheKey.slice(0, 12)}`);
  const rawSha = /^[a-f\d]{40}(?:[a-f\d]{24})?$/i.test(ref);
  const sparseSubdir = subdir.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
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
    await runGit(
      [
        "clone",
        "--filter=blob:none",
        "--no-checkout",
        "--no-tags",
        ...(rawSha ? [] : ["--depth=1"]),
        "--",
        url,
        checkoutDir,
      ],
      undefined,
      nonInteractive,
    );
  } else {
    const valid = await runGit(["rev-parse", "--is-inside-work-tree"], checkoutDir).then(
      (result) => result === "true",
      () => false,
    );
    if (!valid) {
      needsFetch = true;
      await rm(checkoutDir, { recursive: true, force: true });
      await mkdir(sourcesCacheDir, { recursive: true });
      await runGit(
        [
          "clone",
          "--filter=blob:none",
          "--no-checkout",
          "--no-tags",
          ...(rawSha ? [] : ["--depth=1"]),
          "--",
          url,
          checkoutDir,
        ],
        undefined,
        nonInteractive,
      );
    }
  }

  if (needsFetch) {
    await runGit(
      ["fetch", ...(rawSha ? [] : ["--depth=1"]), "origin", ref],
      checkoutDir,
      nonInteractive,
    );
    await runGit(["checkout", "--force", "--detach", "FETCH_HEAD"], checkoutDir, nonInteractive);
  }

  if (sparseSubdir && sparseSubdir !== ".") {
    await runGit(
      ["sparse-checkout", "set", "--cone", "--", sparseSubdir],
      checkoutDir,
      nonInteractive,
    );
  }

  return checkoutDir;
}
