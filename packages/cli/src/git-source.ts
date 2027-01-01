import { createHash } from "node:crypto";
import { execFile as execFileCallback } from "node:child_process";
import { rmSync } from "node:fs";
import { lstat, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";
import { artifactPatterns, documentationAssetExtensions } from "@darkly/core";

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

export interface SourceCacheDirOptions {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  home?: string;
}

function expandHomePath(value: string, home: string): string {
  if (value === "~") return home;
  if (value.startsWith("~/") || value.startsWith("~\\")) return join(home, value.slice(2));
  return value;
}

export function resolveSourceCacheDir(
  configDirectory: string,
  configuredDir?: string,
  options: SourceCacheDirOptions = {},
): string {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const home = options.home ?? homedir();
  const override = env.DARKLY_SOURCE_CACHE_DIR?.trim() || configuredDir?.trim();
  if (override) {
    const expanded = expandHomePath(override, home);
    return isAbsolute(expanded) ? resolve(expanded) : resolve(configDirectory, expanded);
  }
  if (!home) return join(tmpdir(), "scanner-darkly", "sources");
  if (platform === "win32") {
    const localAppData = env.LOCALAPPDATA?.trim();
    return join(
      localAppData || join(home, "AppData", "Local"),
      "scanner-darkly",
      "Cache",
      "sources",
    );
  }
  if (platform === "darwin") {
    return join(home, "Library", "Caches", "scanner-darkly", "sources");
  }
  const xdgCacheHome = env.XDG_CACHE_HOME?.trim();
  return join(xdgCacheHome || join(home, ".cache"), "scanner-darkly", "sources");
}

async function acquireCacheLock(lockDir: string): Promise<() => Promise<void>> {
  const timeoutMs = 120_000;
  const staleMs = 30 * 60_000;
  const started = Date.now();
  for (;;) {
    try {
      await mkdir(lockDir, { mode: 0o700 });
      return async () => {
        await rm(lockDir, { recursive: true, force: true });
      };
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
      try {
        const info = await lstat(lockDir);
        if (Date.now() - info.mtimeMs > staleMs) {
          await rm(lockDir, { recursive: true, force: true });
          continue;
        }
      } catch (statError) {
        if (statError instanceof Error && "code" in statError && statError.code === "ENOENT") {
          continue;
        }
        throw statError;
      }
      if (Date.now() - started > timeoutMs) {
        throw new Error(`Timed out waiting for another process to update Git cache: ${lockDir}`);
      }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
    }
  }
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

export interface GitSourceOptions {
  include?: readonly string[];
  exclude?: readonly string[];
  cache?: boolean;
}

const defaultIncludePatterns = ["**/*.md", "**/*.mdx"];

function normalizeSparsePattern(
  pattern: string,
  prefix: string,
  forceNegate: boolean,
): string | undefined {
  let value = pattern.trim().replaceAll("\\", "/");
  if (!value) return undefined;
  const localNegation = value.startsWith("!");
  if (localNegation) value = value.slice(1);
  value = value
    .replace(/^(?:\.\/)+/, "")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "");
  if (!value) return undefined;
  const combined = prefix ? `${prefix}/${value}` : value;
  const negated = localNegation !== forceNegate;
  return `${negated ? "!" : ""}${combined}`;
}

export function createSparseCheckoutPatterns(
  subdir: string,
  include: readonly string[] = defaultIncludePatterns,
  exclude: readonly string[] = [],
): string[] {
  const normalizedSubdir = subdir.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
  const prefix = normalizedSubdir && normalizedSubdir !== "." ? normalizedSubdir : "";
  const patterns: string[] = [];
  const add = (pattern: string | undefined) => {
    if (pattern && !patterns.includes(pattern)) patterns.push(pattern);
  };
  for (const pattern of include) add(normalizeSparsePattern(pattern, prefix, false));
  for (const pattern of artifactPatterns) add(normalizeSparsePattern(pattern, prefix, false));
  for (const extension of documentationAssetExtensions) {
    add(normalizeSparsePattern(`**/*.${extension}`, prefix, false));
  }
  for (const pattern of exclude) add(normalizeSparsePattern(pattern, prefix, true));
  return patterns;
}

async function applySparseCheckout(
  checkoutDir: string,
  patterns: readonly string[],
  nonInteractive: boolean,
): Promise<void> {
  await runGit(
    ["sparse-checkout", "set", "--no-cone", "--", ...patterns],
    checkoutDir,
    nonInteractive,
  );
}

const temporaryCheckoutRoots = new Set<string>();
let temporaryCleanupRegistered = false;

function registerTemporaryCheckout(root: string): void {
  temporaryCheckoutRoots.add(root);
  if (temporaryCleanupRegistered) return;
  temporaryCleanupRegistered = true;
  process.once("exit", () => cleanupTemporaryGitSources());
}

export function cleanupTemporaryGitSources(): void {
  for (const root of temporaryCheckoutRoots) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // Best-effort temp cleanup on process exit.
    }
  }
  temporaryCheckoutRoots.clear();
}

async function ensureSourceCacheIgnore(cacheDir: string): Promise<void> {
  await mkdir(cacheDir, { recursive: true, mode: 0o700 });
  const gitignorePath = join(cacheDir, ".gitignore");
  try {
    await lstat(gitignorePath);
    return;
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }

  const entries = await readdir(cacheDir).catch(() => [] as string[]);
  const looksGenerated = (name: string): boolean =>
    /^.+-(?:[a-f\d]{12})(?:\.lock)?$/.test(name) || name.endsWith(".lock");
  const containsUserData = entries.some((name) => name !== ".gitignore" && !looksGenerated(name));
  if (containsUserData) return;

  try {
    await writeFile(
      gitignorePath,
      `# Scanner Darkly Git source cache.\n# Safe to delete; checkouts are recreated or refreshed on the next scan.\n*\n`,
      { flag: "wx", encoding: "utf8" },
    );
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") return;
    throw error;
  }
}

export async function resolveGitSource(
  url: string,
  ref: string,
  sourcesCacheDir: string,
  refresh = true,
  subdir = ".",
  nonInteractive = true,
  options: GitSourceOptions = {},
): Promise<string> {
  validateGitUrl(url);
  if (!ref || ref.startsWith("-") || hasControlCharacter(ref)) {
    throw new Error(`Invalid Git ref "${ref}".`);
  }

  const normalizedUrl = normalizeGitUrl(url);
  const normalizedSubdir = subdir.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "") || ".";
  const sparsePatterns = createSparseCheckoutPatterns(
    normalizedSubdir,
    options.include ?? defaultIncludePatterns,
    options.exclude ?? [],
  );
  const cacheKey = createHash("sha256")
    .update(`${normalizedUrl}\0${ref}\0${normalizedSubdir}\0${sparsePatterns.join("\0")}`)
    .digest("hex");
  const useCache = options.cache !== false;
  let checkoutDir: string;
  if (useCache) {
    checkoutDir = join(sourcesCacheDir, `${cacheSlug(normalizedUrl)}-${cacheKey.slice(0, 12)}`);
  } else {
    const temporaryRoot = await mkdtemp(join(tmpdir(), "darkly-git-"));
    registerTemporaryCheckout(temporaryRoot);
    checkoutDir = join(temporaryRoot, "repository");
  }
  let releaseLock: (() => Promise<void>) | undefined;
  if (useCache) {
    await ensureSourceCacheIgnore(sourcesCacheDir);
    releaseLock = await acquireCacheLock(`${checkoutDir}.lock`);
  }
  try {
    const rawSha = /^[a-f\d]{40}(?:[a-f\d]{24})?$/i.test(ref);
    let exists = false;
    let needsFetch = refresh;
    try {
      exists = (await lstat(checkoutDir)).isDirectory();
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    }

    if (exists) {
      const valid = await runGit(["rev-parse", "--is-inside-work-tree"], checkoutDir).then(
        (result) => result === "true",
        () => false,
      );
      if (!valid) {
        needsFetch = true;
        await rm(checkoutDir, { recursive: true, force: true });
        exists = false;
      }
    }

    let created = false;
    let applySparse = false;
    if (!exists) {
      needsFetch = true;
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
      created = true;
      applySparse = true;
    } else {
      const currentHead = await tryRunGit(["rev-parse", "--verify", "HEAD"], checkoutDir);
      if (!currentHead) {
        needsFetch = true;
        applySparse = true;
      } else if (rawSha && refresh) {
        // Commit SHAs are immutable; reuse the cached checkout without refetching.
        needsFetch = currentHead.toLowerCase() !== ref.toLowerCase();
      }
    }

    if (needsFetch) {
      await runGit(
        ["fetch", ...(rawSha ? [] : ["--depth=1"]), "origin", ref],
        checkoutDir,
        nonInteractive,
      );
      if (applySparse) await applySparseCheckout(checkoutDir, sparsePatterns, nonInteractive);
      const fetchHead = await runGit(["rev-parse", "FETCH_HEAD"], checkoutDir, nonInteractive);
      const currentHead = created ? undefined : await tryRunGit(["rev-parse", "HEAD"], checkoutDir);
      if (created || currentHead !== fetchHead) {
        await runGit(
          ["checkout", "--force", "--detach", "FETCH_HEAD"],
          checkoutDir,
          nonInteractive,
        );
      }
    }

    return checkoutDir;
  } finally {
    if (releaseLock) await releaseLock();
  }
}
