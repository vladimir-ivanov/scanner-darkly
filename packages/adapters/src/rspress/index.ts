import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { basename, dirname, join, posix, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { get as httpGet } from "node:http";
import { createServer, type AddressInfo } from "node:net";
import type {
  AudienceDefault,
  AudienceId,
  AudienceViewConfig,
  Finding,
  PageLinkIndex,
} from "@darkly/core";
import {
  appendSourceLinkSuffix,
  createPageLinkIndex,
  findMissingMdxComponents,
  mountedPageRoute,
  resolvePageAudience,
  rewriteSourceLinks,
} from "@darkly/core";
import { loadFrontMatter } from "@rspress/shared/node-utils";
import type { ScannedDocument } from "@darkly/core";
import { darklyThemeCss } from "./theme.js";

export interface RspressPage extends ScannedDocument {
  sourceName: string;
  sourceLabel?: string;
  mount: string;
  title: string;
  sourceUrl?: string;
  sourceRef?: string;
  sourceSubdir?: string;
  sourcePath?: string;
  sourceCommit?: string;
  localPath?: string;
  localRoot?: string;
  audience?: AudienceId;
  audienceDefaults?: readonly AudienceDefault[];
  generated?: boolean;
}

export interface RspressSite {
  title: string;
  base: string;
  maxDepth: number;
  remoteSourceNames?: string[];
  transparentDirs?: string[];
  collapseChains?: boolean;
  validateLinks?: boolean;
  port: number;
  pages: RspressPage[];
  assets?: RspressAsset[];
  missingAssets?: RspressMissingAsset[];
  auditFindings?: Finding[];
  outDir?: string;
  audience?: AudienceViewConfig;
}

export interface RspressAsset {
  sourceName: string;
  pageRelPath: string;
  relPath: string;
  sourcePath: string;
}

export interface RspressMissingAsset {
  sourceName: string;
  pageRelPath: string;
  relPath: string;
  line: number;
}

export interface SidebarItem {
  text: string;
  link?: string;
  context?: string;
  items?: SidebarItem[];
}

interface SidebarNode {
  name: string;
  label?: string;
  sourceRoot?: boolean;
  transparent?: boolean;
  indexPage?: RspressPage;
  pages: RspressPage[];
  children: Map<string, SidebarNode>;
}

interface Manifest {
  files: string[];
}

const require = createRequire(import.meta.url);
const rspressPackagePath = require.resolve("@rspress/core/package.json");
const rspressBin = resolve(dirname(rspressPackagePath), "bin/rspress.js");
const rspressCoreEntry = import.meta.resolve("@rspress/core");
const mdxMermaidEntry = import.meta.resolve("mdx-mermaid");
const mermaidComponentPath = require.resolve("mdx-mermaid/Mermaid");
const ansiColorCodes = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");

export const scannerDarklyWordmark = "S C A N N E R  D A R K L Y";

function safeRelativePath(path: string): string {
  const normalized = path.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
  if (normalized.split("/").some((segment) => segment === ".." || segment === ".")) {
    throw new Error(`Unsafe staged path: ${path}`);
  }
  return normalized;
}

function stagedPath(page: RspressPage): string {
  const mount = safeRelativePath(page.mount);
  const sourcePath = safeRelativePath(page.relPath);
  const targetPath = sourcePath.replace(/(^|\/)README(?=\.mdx?$)/i, "$1index");
  return [mount, targetPath].filter(Boolean).join("/");
}

function rewriteLinksOutsideInlineCode(line: string, page: RspressPage): string {
  const fragments = line.split(/(`+[^`]*`+)/g);
  return fragments
    .map((fragment, index) =>
      index % 2 === 0
        ? fragment.replace(
            /(!?\[[^\]]*\]\()([^)]+)(\))/g,
            (match, prefix: string, destination: string, suffix: string) => {
              const [target, ...fragmentParts] = destination.split("#");
              if (
                !target ||
                target.startsWith("/") ||
                /^[a-z][a-z\d+.-]*:/i.test(target) ||
                target.startsWith("//")
              ) {
                return match;
              }
              if (!/\/README\.mdx?$/i.test(target) && !/^README\.mdx?$/i.test(target)) return match;

              const rewrittenTarget = target.replace(/README(?=\.mdx?$)/i, "index");
              const resolvedTarget = posix.normalize(
                posix.join(posix.dirname(page.relPath), rewrittenTarget),
              );
              if (resolvedTarget === ".." || resolvedTarget.startsWith("../")) return match;

              const route = [safeRelativePath(page.mount), resolvedTarget]
                .filter(Boolean)
                .join("/");
              const link = `/${route}`.replace(/\/index\.mdx?$/i, "/");
              return `${prefix}${link}${fragmentParts.length > 0 ? `#${fragmentParts.join("#")}` : ""}${suffix}`;
            },
          )
        : fragment,
    )
    .join("");
}

interface RemoteRepository {
  base: string;
  hostname: string;
  pathname: string;
}

function remoteRepository(sourceUrl: string): RemoteRepository | undefined {
  let url = sourceUrl.trim();
  const sshMatch = url.match(/^git@([^:]+):(.+)$/);
  if (sshMatch) url = `https://${sshMatch[1]}/${sshMatch[2]}`;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  parsed.username = "";
  parsed.password = "";
  parsed.search = "";
  parsed.hash = "";
  const base = parsed
    .toString()
    .replace(/\/+$/, "")
    .replace(/\.git$/i, "");
  let pathname = "";
  try {
    pathname = new URL(base).pathname.replace(/^\/+|\/+$/g, "");
  } catch {
    return undefined;
  }
  return { base, hostname: parsed.hostname, pathname };
}

function remoteRef(page: RspressPage): string | undefined {
  if (page.sourceCommit) return page.sourceCommit;
  if (!page.sourceRef) return undefined;
  return page.sourceRef === "HEAD" ? "main" : page.sourceRef;
}

function remoteBlobUrl(page: RspressPage, repositoryPath: string): string | undefined {
  if (!page.sourceUrl) return undefined;
  const ref = remoteRef(page);
  const repository = remoteRepository(page.sourceUrl);
  if (!ref || !repository) return undefined;
  const path = repositoryPath.replace(/^\/+/, "");

  if (/github\.com$/i.test(repository.hostname)) {
    return `${repository.base}/blob/${encodeURIComponent(ref)}/${path}`;
  }
  if (/gitlab/i.test(repository.hostname) || /\/-\/?/.test(repository.pathname)) {
    return `${repository.base}/-/blob/${encodeURIComponent(ref)}/${path}`;
  }
  if (
    /visualstudio\.com$/i.test(repository.hostname) ||
    /dev\.azure\.com$/i.test(repository.hostname)
  ) {
    const query = new URLSearchParams({ path: `/${path}`, version: `GB${ref}` });
    return `${repository.base}?${query.toString()}`;
  }
  return `${repository.base}/blob/${encodeURIComponent(ref)}/${path}`;
}

function remoteCommitUrl(page: RspressPage): string | undefined {
  if (!page.sourceUrl || !page.sourceCommit) return undefined;
  const repository = remoteRepository(page.sourceUrl);
  if (!repository) return undefined;
  const ref = encodeURIComponent(page.sourceCommit);
  if (/gitlab/i.test(repository.hostname) || /\/-\/?/.test(repository.pathname)) {
    return `${repository.base}/-/commit/${ref}`;
  }
  return `${repository.base}/commit/${ref}`;
}

function encodedFilePath(path: string): string {
  const normalized = path.replaceAll("\\", "/");
  const prefixed = normalized.startsWith("/") ? normalized : `/${normalized}`;
  return prefixed
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function localVscodeUrl(localPath: string): string {
  return `vscode://file${encodedFilePath(localPath)}`;
}

function localIntellijUrl(localPath: string): string {
  return `idea://open?file=${encodeURIComponent(localPath)}&line=1`;
}

function remoteVscodeUrl(page: RspressPage, repositoryPath: string): string | undefined {
  if (!page.sourceUrl) return undefined;
  const repository = remoteRepository(page.sourceUrl);
  const ref = remoteRef(page);
  if (!repository || !ref) return undefined;
  if (!/^github\.com$/i.test(repository.hostname) || !repository.pathname) return undefined;
  const path = repositoryPath
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `https://vscode.dev/github/${repository.pathname}/blob/${encodeURIComponent(ref)}/${path}`;
}

function pageSourcePath(page: RspressPage): string {
  if (page.sourcePath) return page.sourcePath.replaceAll("\\", "/");
  const subdir = (page.sourceSubdir ?? ".").replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
  return posix.normalize(posix.join(subdir || ".", page.relPath));
}

export interface RspressPageAction {
  id: string;
  label: string;
  href?: string;
  external?: boolean;
  copy?: string;
}

function isOpenCodeDirectory(directory: string): boolean {
  if (
    [...directory].some((character) => {
      const code = character.codePointAt(0) ?? 0;
      return code < 0x20 || code === 0x7f;
    })
  ) {
    return false;
  }
  if (/^[\\/]{2}/.test(directory)) return false;
  if (!/^(?:\/|[a-z]:[\\/])/i.test(directory)) return false;
  const segments = directory.split(/[\\/]/);
  if (segments.some((segment) => segment === "." || segment === "..")) return false;
  if (directory.startsWith("/") && segments[1]?.toLowerCase() === "net") return false;
  return true;
}

function openCodeNewSessionUrl(directory: string, prompt: string): string {
  return `opencode://new-session?directory=${encodeURIComponent(directory)}&prompt=${encodeURIComponent(prompt)}`;
}

function shellSingleQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function cliCommand(tool: "copilot" | "opencode", prompt: string, directory?: string): string {
  const invocation =
    tool === "copilot"
      ? `copilot -i ${shellSingleQuote(prompt)}`
      : `opencode --prompt ${shellSingleQuote(prompt)}`;
  return directory ? `cd ${shellSingleQuote(directory)} && ${invocation}` : invocation;
}

export interface RspressPageMetadata {
  title: string;
  source: string;
  path: string;
  href?: string;
  remoteUrl?: string;
  commit?: string;
  shortCommit?: string;
  commitUrl?: string;
  audience?: string;
  actions: RspressPageAction[];
}

function assistantPrompt(page: RspressPage, metadata: RspressPageMetadata): string {
  const lines = [
    `Help me review this documentation page: ${page.title}`,
    `Source: ${metadata.source}`,
    `Path: ${metadata.path}`,
  ];
  if (metadata.href) lines.push(`Link: ${metadata.href}`);
  if (metadata.commit) lines.push(`Commit: ${metadata.commit}`);
  lines.push("", "Summarize the page and suggest concrete improvements.");
  return lines.join("\n");
}

function buildPageMetadata(site: RspressSite): Record<string, RspressPageMetadata> {
  const entries: Record<string, RspressPageMetadata> = {};
  for (const page of site.pages) {
    if (page.generated) continue;
    const sourcePath = pageSourcePath(page);
    const remoteUrl = remoteBlobUrl(page, sourcePath);
    const href = remoteUrl ?? (page.localPath ? pathToFileURL(page.localPath).href : undefined);
    const commitUrl = remoteCommitUrl(page);
    const audienceLabel = page.audience
      ? (site.audience?.tabs.find((tab) => tab.id === page.audience)?.label ?? page.audience)
      : undefined;
    const metadata: RspressPageMetadata = {
      title: page.title,
      source: page.sourceLabel ?? page.sourceName,
      path: sourcePath,
      ...(href ? { href } : {}),
      ...(remoteUrl ? { remoteUrl } : {}),
      ...(page.sourceCommit
        ? {
            commit: page.sourceCommit,
            shortCommit: page.sourceCommit.slice(0, 12),
          }
        : {}),
      ...(commitUrl ? { commitUrl } : {}),
      ...(audienceLabel ? { audience: audienceLabel } : {}),
      actions: [],
    };
    const prompt = assistantPrompt(page, metadata);
    const localDirectory = page.localRoot ?? (page.localPath ? dirname(page.localPath) : undefined);
    const openCodeDirectory =
      localDirectory && isOpenCodeDirectory(localDirectory) ? localDirectory : undefined;
    const cliPrompt =
      !remoteUrl && openCodeDirectory ? `${prompt}\nFile: @${metadata.path}` : prompt;
    const openCodeUrl = openCodeDirectory
      ? openCodeNewSessionUrl(openCodeDirectory, cliPrompt)
      : undefined;
    const vscodeUrl =
      (page.localPath ? localVscodeUrl(page.localPath) : undefined) ??
      remoteVscodeUrl(page, sourcePath);
    const intellijUrl = page.localPath ? localIntellijUrl(page.localPath) : undefined;
    metadata.actions = [
      {
        id: "claude",
        label: "Open in Claude",
        href: `https://claude.ai/new?q=${encodeURIComponent(prompt)}`,
        external: true,
      },
      {
        id: "chatgpt",
        label: "Open in ChatGPT",
        href: `https://chatgpt.com/?q=${encodeURIComponent(prompt)}`,
        external: true,
      },
      {
        id: "copilot",
        label: "Open in GitHub Copilot",
        href: `https://github.com/copilot?prompt=${encodeURIComponent(prompt)}`,
        external: true,
      },
      ...(openCodeUrl
        ? [
            {
              id: "opencode",
              label: "Open in OpenCode",
              href: openCodeUrl,
              external: false,
            },
          ]
        : []),
      {
        id: "copilot-cli",
        label: "Copy Copilot CLI command",
        copy: cliCommand("copilot", cliPrompt, openCodeDirectory),
      },
      {
        id: "opencode-cli",
        label: "Copy OpenCode CLI command",
        copy: cliCommand("opencode", cliPrompt, openCodeDirectory),
      },
      ...(vscodeUrl
        ? [
            {
              id: "vscode",
              label: "Open in VS Code",
              href: vscodeUrl,
              external: vscodeUrl.startsWith("https://"),
            },
          ]
        : []),
      ...(intellijUrl
        ? [
            {
              id: "intellij",
              label: "Open in IntelliJ IDEA",
              href: intellijUrl,
              external: false,
            },
          ]
        : []),
    ];
    entries[pageRoute(page)] = metadata;
  }
  return entries;
}

function rewriteProviderLinks(line: string, page: RspressPage): string {
  return line.replace(
    /(!?\[[^\]]*\]\()([^)]+)(\))/g,
    (match, prefix: string, destination: string, suffix: string) => {
      const [target, ...fragmentParts] = destination.split("#");
      if (
        !target ||
        target.startsWith("/") ||
        target.startsWith("//") ||
        /^[a-z][a-z\d+.-]*:/i.test(target)
      ) {
        return match;
      }
      const targetPath = target.split(/[?#]/, 1)[0] ?? "";
      const decodedTarget = decodeURIComponent(targetPath).replaceAll("\\", "/");
      const resolved = posix.normalize(posix.join(posix.dirname(page.relPath), decodedTarget));
      const insideMarkdownTree =
        resolved !== ".." &&
        !resolved.startsWith("../") &&
        (/\.mdx?$/i.test(targetPath) || targetPath === "");
      if (insideMarkdownTree) return match;

      const subdir = (page.sourceSubdir ?? ".").replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
      const repoPath =
        subdir && subdir !== "."
          ? posix.normalize(posix.join(subdir, posix.dirname(page.relPath), decodedTarget))
          : posix.normalize(posix.join(posix.dirname(page.relPath), decodedTarget));
      const remote = remoteBlobUrl(page, repoPath);
      if (!remote) return match;
      return `${prefix}${remote}${fragmentParts.length > 0 ? `#${fragmentParts.join("#")}` : ""}${suffix}`;
    },
  );
}

function normalizeMarkdownAlertBlocks(content: string): string {
  return content.replace(
    /^>[ \t]*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*\r?\n((?:^[ \t]*>.*(?:\r?\n|$))+)/gim,
    (_match, kind: string, body: string) => {
      const container =
        kind.toUpperCase() === "WARNING" || kind.toUpperCase() === "CAUTION"
          ? "warning"
          : kind.toUpperCase() === "IMPORTANT"
            ? "info"
            : "tip";
      const normalizedBody = body
        .replace(/^[ \t]*>[ \t]?/gm, "")
        .replace(/\r?\n$/, "")
        .replace(/^\r?\n/, "");
      return `:::${container}\n${normalizedBody}\n:::\n`;
    },
  );
}

function rewriteReadmeLinks(
  content: string,
  page: RspressPage,
  linkIndex: PageLinkIndex<RspressPage>,
): string {
  const normalized = rewriteSourceLinks(
    normalizeMarkdownAlertBlocks(content),
    linkIndex,
    (resolution) =>
      `${mountedPageRoute(resolution.page)}${appendSourceLinkSuffix(resolution.reference)}`,
  );
  const lines = normalized.split(/(\r?\n)/);
  let inFence = false;

  const rewritten = lines
    .map((line) => {
      if (/^\r?\n?$/.test(line)) return line;
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = !inFence;
        return line;
      }
      if (inFence) return line;
      if (/^\s*\[\[_TOC_\]\]\s*$/i.test(line)) return "";
      return rewriteProviderLinks(rewriteLinksOutsideInlineCode(line, page), page);
    })
    .join("");
  return rewritten;
}

const fallbackManifestFile = ".darkly-fallback.json";

interface FallbackSource {
  frontmatter: string;
  body: string;
}

function frontmatterBlock(content: string): RegExpMatchArray | null {
  return content.match(/^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/);
}

function createFallbackSource(stagedContent: string, rawContent: string): FallbackSource {
  const stagedFrontmatter = frontmatterBlock(stagedContent)?.[0] ?? "";
  const frontmatter = stagedFrontmatter
    ? `${stagedFrontmatter}${stagedFrontmatter.endsWith("\n") ? "" : "\n"}`
    : "";
  const rawFrontmatter = frontmatterBlock(rawContent)?.[0] ?? "";
  const body = rawFrontmatter ? rawContent.slice(rawFrontmatter.length) : rawContent;
  return { frontmatter, body };
}

function plainMarkdownFallbackPage(source: FallbackSource): string {
  const warning = "> This page could not be rendered as MDX; showing its source as plain Markdown.";
  return `${source.frontmatter}${source.frontmatter ? "\n" : ""}${warning}\n\n${source.body}`;
}

function rawSourceFallbackPage(source: FallbackSource): string {
  const longestBacktickRun = Math.max(
    0,
    ...(source.body.match(/`+/g) ?? []).map((run) => run.length),
  );
  const fence = "`".repeat(Math.max(3, longestBacktickRun + 1));
  const warning = "> This page could not be rendered as MDX; showing its raw source below.";
  const content = `${warning}\n\n${fence}text\n${source.body}${source.body.endsWith("\n") ? "" : "\n"}${fence}\n`;
  return `${source.frontmatter}${source.frontmatter ? "\n" : ""}${content}`;
}

function sanitizeFrontmatter(content: string, filePath: string, audience?: AudienceId): string {
  const block = content.match(/^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!block) return content;
  const newline = block[0].includes("\r\n") ? "\r\n" : "\n";
  let parsedFrontmatter: unknown;
  try {
    parsedFrontmatter = loadFrontMatter(content, filePath, dirname(filePath)).frontmatter;
  } catch {
    return content.replace(block[0], "");
  }

  if (typeof parsedFrontmatter === "string") {
    return content.replace(
      block[0],
      `---${newline}title: ${JSON.stringify(parsedFrontmatter)}${newline}---${newline}`,
    );
  }
  if (parsedFrontmatter && typeof parsedFrontmatter === "object") {
    const metadata = parsedFrontmatter as Record<string, unknown>;
    const kept: string[] = [];
    for (const key of ["title", "description"]) {
      if (metadata[key] !== undefined) {
        kept.push(`${key}: ${JSON.stringify(metadata[key])}`);
      }
    }
    const audienceValue =
      audience ?? (typeof metadata.audience === "string" ? metadata.audience : undefined);
    if (audienceValue !== undefined) {
      kept.push(`audience: ${JSON.stringify(audienceValue)}`);
    }
    if (kept.length === 0) return content.replace(block[0], "");
    return content.replace(block[0], `---${newline}${kept.join(newline)}${newline}---${newline}`);
  }
  return content.replace(block[0], "");
}

function normalizeCodeFenceLanguages(content: string): string {
  const normalizedLanguageNames = content.replace(
    /^(\s*(?:`{3,}|~{3,}))([a-z\d_+-]+)(?=[,{ ]|$)/gim,
    (_match, fence: string, language: string) => {
      const normalized = language.toLowerCase();
      return `${fence}${normalized === "file" || normalized === "ebnf" ? "text" : normalized}`;
    },
  );
  const normalizedMetadata = normalizedLanguageNames.replace(
    /^(\s*(?:`{3,}|~{3,}))[ \t]*\[\[.*$/gm,
    "$1",
  );
  const normalizedFileMetadata = normalizedMetadata.replace(
    /^(\s*(?:`{3,}|~{3,})[^\r\n]*?)\s+file=(?:"[^"]*"|'[^']*'|[^\s]+)/gim,
    "$1",
  );
  const normalizedHighlights = normalizedFileMetadata.replace(
    /^(\s*(?:`{3,}|~{3,}))([a-z\d_+-]+)(\{\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*\})(?=\s|$)/gim,
    "$1$2 $3",
  );
  return normalizedHighlights.replace(
    /^(\s*(?:`{3,}|~{3,}))([a-z\d_+-]+),(?:ignore|no_run|should_panic|compile_fail|edition\d{4})(?=\s|$)/gim,
    "$1$2",
  );
}

export function inferPageTitle(content: string, filePath: string): string {
  const frontmatterTitle = content.match(/^---\s*\r?\n[\s\S]*?^title:\s*["']?(.+?)["']?\s*$/m)?.[1];
  if (frontmatterTitle) return frontmatterTitle;

  const heading = content.match(/^#\s+(.+?)\s*#*\s*$/m)?.[1];
  if (heading) return heading;

  const filename = filePath.split("/").at(-1) ?? "Overview";
  const title = filename.replace(/\.mdx?$/i, "");
  if (title.toLowerCase() === "index") {
    const parent = filePath.split("/").at(-2);
    if (!parent) return "Overview";
    const parentTitle = parent.replaceAll(/[-_]+/g, " ");
    return parentTitle.charAt(0).toUpperCase() + parentTitle.slice(1);
  }
  return title.replaceAll("-", " ");
}

function pageRoute(page: RspressPage): string {
  const route = stagedPath(page)
    .replace(/\.mdx?$/i, "")
    .replace(/\/index$/i, "");
  return route && route !== "index" ? `/${route}/` : "/";
}

function pageItem(page: RspressPage, suffix?: string): SidebarItem {
  return {
    text: suffix ? `${page.title} (${suffix})` : page.title,
    link: pageRoute(page),
    ...(page.audience ? { context: page.audience } : {}),
  };
}

function formatMountSegment(segment: string): string {
  const acronyms = new Map([
    ["api", "API"],
    ["cli", "CLI"],
    ["sdk", "SDK"],
    ["ui", "UI"],
  ]);
  const value = segment.replaceAll(/[-_]+/g, " ").trim();
  if (!value) return segment;
  if (/[A-Z]/.test(value)) return value;
  return value
    .split(/\s+/)
    .map((word) => acronyms.get(word) ?? `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join(" ");
}

function hasMultipleSources(pages: RspressPage[]): boolean {
  const sources = new Set<string>();
  for (const page of pages) {
    if (page.generated) continue;
    sources.add(page.sourceName);
    if (sources.size > 1) return true;
  }
  return false;
}

function createSidebarTree(pages: RspressPage[]): SidebarNode {
  const root: SidebarNode = { name: "", pages: [], children: new Map() };
  const multipleSources = hasMultipleSources(pages);
  for (const page of pages) {
    const mount = safeRelativePath(page.mount);
    let node = root;
    if (multipleSources) {
      const sourceKey = `@source:${page.sourceName}`;
      let sourceRoot = root.children.get(sourceKey);
      if (!sourceRoot) {
        sourceRoot = {
          name: page.sourceLabel ?? page.sourceName,
          label: page.sourceLabel ?? formatMountSegment(page.sourceName),
          sourceRoot: true,
          pages: [],
          children: new Map(),
        };
        root.children.set(sourceKey, sourceRoot);
      }
      node = sourceRoot;
    } else {
      const mountSegments = mount ? mount.split("/") : [];
      for (const segment of mountSegments.slice(0, -1)) {
        const mountKey = `@mount:${segment}`;
        let mountGroup = node.children.get(mountKey);
        if (!mountGroup) {
          mountGroup = {
            name: formatMountSegment(segment),
            pages: [],
            children: new Map(),
          };
          node.children.set(mountKey, mountGroup);
        }
        node = mountGroup;
      }
      if (mount) {
        const sourceKey = `@source:${page.sourceName}:${mount}`;
        let sourceRoot = node.children.get(sourceKey);
        if (!sourceRoot) {
          sourceRoot = {
            name: page.sourceLabel ?? page.sourceName,
            ...(page.sourceLabel ? { label: page.sourceLabel } : {}),
            sourceRoot: true,
            pages: [],
            children: new Map(),
          };
          node.children.set(sourceKey, sourceRoot);
        }
        node = sourceRoot;
      }
    }

    const parts = safeRelativePath(page.relPath).split("/");
    const filename = parts.pop();
    if (!filename) continue;

    for (const part of parts) {
      let child = node.children.get(part);
      if (!child) {
        child = { name: part, pages: [], children: new Map() };
        node.children.set(part, child);
      }
      node = child;
    }

    if (/^(?:index|README)\.mdx?$/i.test(filename)) node.indexPage = page;
    else node.pages.push(page);
  }
  return root;
}

function collectFlattenedPages(node: SidebarNode, breadcrumbs: string[] = []): SidebarItem[] {
  const items = node.pages.map((page) => pageItem(page, breadcrumbs.join(" / ") || undefined));
  for (const child of node.children.values()) {
    const childBreadcrumbs = [...breadcrumbs, child.name];
    if (child.indexPage) {
      items.push(pageItem(child.indexPage, childBreadcrumbs.join(" / ")));
    }
    items.push(...collectFlattenedPages(child, childBreadcrumbs));
  }
  return items;
}

function mergeSidebarNodes(target: SidebarNode, source: SidebarNode): void {
  if (source.indexPage) {
    if (target.indexPage) target.pages.push(source.indexPage);
    else target.indexPage = source.indexPage;
  }
  target.pages.push(...source.pages);
  for (const [name, child] of source.children) {
    const existing = target.children.get(name);
    if (existing) mergeSidebarNodes(existing, child);
    else target.children.set(name, child);
  }
}

function normalizeSidebarTree(
  node: SidebarNode,
  transparentDirs: Set<string>,
  collapseChains: boolean,
): void {
  for (const child of node.children.values()) {
    normalizeSidebarTree(child, transparentDirs, collapseChains);
  }

  for (const [key, child] of Array.from(node.children.entries())) {
    if (!transparentDirs.has(child.name)) continue;
    node.children.delete(key);
    if (child.indexPage) {
      child.name = child.indexPage.title;
      child.transparent = true;
      node.children.set(`@transparent:${key}`, child);
      continue;
    }
    node.pages.push(...child.pages);
    for (const [name, grandchild] of child.children) {
      const existing = node.children.get(name);
      if (existing) mergeSidebarNodes(existing, grandchild);
      else node.children.set(name, grandchild);
    }
  }

  if (
    collapseChains &&
    !node.sourceRoot &&
    !transparentDirs.has(node.name) &&
    !node.indexPage &&
    node.children.size === 1
  ) {
    const child = node.children.values().next().value;
    if (child) {
      node.name = `${node.name} / ${child.name}`;
      if (child.indexPage) node.indexPage = child.indexPage;
      node.pages.push(...child.pages);
      node.children = child.children;
    }
  }
}

function renderSidebarNode(node: SidebarNode, depth: number, maxDepth: number): SidebarItem {
  const items = node.pages.map((page) => pageItem(page));

  if (depth >= maxDepth) {
    for (const child of node.children.values()) {
      if (child.transparent) {
        items.push(renderSidebarNode(child, depth, maxDepth));
        continue;
      }
      if (child.indexPage) {
        items.push(pageItem(child.indexPage, child.name));
      }
      items.push(...collectFlattenedPages(child, [child.name]));
    }
  } else {
    for (const child of node.children.values()) {
      items.push(renderSidebarNode(child, depth + (child.transparent ? 0 : 1), maxDepth));
    }
  }

  const title = node.label ?? node.indexPage?.title ?? node.name.replaceAll("-", " ");
  if (items.length === 0 && node.indexPage) {
    return pageItem({ ...node.indexPage, title });
  }
  if (items.length === 0) return { text: title };

  return {
    text: title,
    ...(node.indexPage ? { link: pageRoute(node.indexPage) } : {}),
    items,
  };
}

export function buildRspressSidebar(
  pages: RspressPage[],
  maxDepth: number,
  options: {
    transparentDirs?: string[];
    collapseChains?: boolean;
    audience?: AudienceViewConfig;
  } = {},
): SidebarItem[] {
  const resolvedPages = options.audience
    ? pages.map((page) => ({
        ...page,
        audience: resolvePageAudience(page, {
          ...(options.audience?.required !== undefined
            ? { required: options.audience.required }
            : {}),
          ...(options.audience?.fallback !== undefined
            ? { fallback: options.audience.fallback }
            : {}),
        }),
      }))
    : pages;
  const root = createSidebarTree(resolvedPages);
  normalizeSidebarTree(
    root,
    new Set(options.transparentDirs ?? []),
    options.collapseChains ?? false,
  );
  const items: SidebarItem[] = [];
  items.push(...root.pages.map((page) => pageItem(page)));
  for (const child of root.children.values()) {
    items.push(renderSidebarNode(child, child.sourceRoot ? 0 : 1, maxDepth));
  }
  return items;
}

function audienceRouteMap(site: RspressSite): Record<string, AudienceId> {
  if (!site.audience) return {};
  const routes: Record<string, AudienceId> = {};
  for (const page of site.pages) {
    routes[pageRoute(page)] = resolvePageAudience(page, {
      ...(site.audience.required !== undefined ? { required: site.audience.required } : {}),
      ...(site.audience.fallback !== undefined ? { fallback: site.audience.fallback } : {}),
    });
  }
  return routes;
}

function rspressConfig(
  site: RspressSite,
  siteDir: string,
  themeRequired: boolean,
  hasMermaid: boolean,
): string {
  const sidebar = buildRspressSidebar(site.pages, site.maxDepth, {
    ...(site.transparentDirs ? { transparentDirs: site.transparentDirs } : {}),
    ...(site.collapseChains !== undefined ? { collapseChains: site.collapseChains } : {}),
    ...(site.audience ? { audience: site.audience } : {}),
  });
  const config = {
    root: "docs",
    title: site.title,
    base: site.base,
    ...(site.outDir ? { outDir: site.outDir } : {}),
    ...(site.outDir ? { builderConfig: { output: { cleanDistPath: true } } } : {}),
    ...(themeRequired
      ? {
          themeDir: join(siteDir, "theme"),
        }
      : {}),
    themeConfig: {
      logoText: scannerDarklyWordmark,
      nav: [{ text: "Audit", link: `/${auditPagePath(site).replace(/\.md$/i, "")}/` }],
      sidebar: {
        "/": hasMultipleSources(site.pages) ? sidebar : [{ text: site.title, items: sidebar }],
      },
    },
    markdown: {
      image: { checkDeadImages: false },
      ...(site.validateLinks === false
        ? {
            link: { checkDeadLinks: false, checkAnchors: false },
          }
        : {}),
    },
  };
  return `import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from ${JSON.stringify(rspressCoreEntry)};
${hasMermaid ? `import mdxMermaid from ${JSON.stringify(mdxMermaidEntry)};\n` : ""}
const config = ${JSON.stringify(config, null, 2)};
${hasMermaid ? "config.markdown.remarkPlugins = [[mdxMermaid]];\n" : ""}config.globalStyles = join(dirname(fileURLToPath(import.meta.url)), "darkly-theme.css");

export default defineConfig(config);
`;
}

function generatedAudienceComponent(): string {
  return `import { useEffect, useState } from "react";
import { useLocation } from "@rspress/core/runtime";

const STORAGE_KEY = "darkly-audience-view";
const ALL = "all";

function normalizeRoute(pathname, base) {
  let route = pathname || "/";
  const normalizedBase = base && base !== "/" ? base.replace(/\\/+$/, "") : "";
  if (normalizedBase && route.startsWith(normalizedBase)) {
    route = route.slice(normalizedBase.length) || "/";
  }
  if (!route.startsWith("/")) route = \`/\${route}\`;
  if (route.length > 1 && !route.endsWith("/")) route += "/";
  return route;
}

export default function DarklyAudience({ tabs = [], routes = {}, base = "/" }) {
  const location = useLocation();
  const pathname = location?.pathname ?? "/";
  const route = normalizeRoute(pathname, base);
  const pageAudience = routes[route];
  const [active, setActive] = useState(ALL);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (stored === ALL || tabs.some((tab) => tab.id === stored)) {
        setActive(stored);
        return;
      }
    } catch {}
    if (pageAudience) setActive(pageAudience);
  }, []);

  useEffect(() => {
    if (!pageAudience) return;
    setActive((current) => (current === ALL ? pageAudience : current));
  }, [pathname]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    try {
      window.localStorage.setItem(STORAGE_KEY, active);
    } catch {}
    const apply = () => {
      document
        .querySelectorAll('[data-darkly-audience-hidden="true"]')
        .forEach((element) => element.removeAttribute("data-darkly-audience-hidden"));
      if (active !== ALL) {
        document.querySelectorAll(".rp-sidebar-item[data-context]").forEach((element) => {
          if (element.getAttribute("data-context") !== active) {
            element.setAttribute("data-darkly-audience-hidden", "true");
          }
        });
        const groups = Array.from(document.querySelectorAll(".rp-sidebar-group")).reverse();
        for (const group of groups) {
          const wrapper = group.nextElementSibling;
          if (!wrapper || !wrapper.querySelector(".rp-sidebar-group__items")) continue;
          const hasVisibleContent = Array.from(wrapper.querySelectorAll(".rp-sidebar-item")).some(
            (item) => item.getAttribute("data-darkly-audience-hidden") !== "true",
          );
          if (hasVisibleContent) continue;
          wrapper.setAttribute("data-darkly-audience-hidden", "true");
          if (group.tagName !== "A" || !group.hasAttribute("href")) {
            group.setAttribute("data-darkly-audience-hidden", "true");
          }
        }
      }
      const sidebar = document.querySelector(".rp-doc-layout__sidebar");
      if (!sidebar) return;
      const visibleItems = Array.from(
        sidebar.querySelectorAll(".rp-sidebar-item:not(.rp-sidebar-group), .rp-sidebar-group[href]"),
      ).filter((element) => element.getAttribute("data-darkly-audience-hidden") !== "true");
      let empty = sidebar.querySelector(".darkly-audience-empty");
      if (active !== ALL && visibleItems.length === 0) {
        if (!empty) {
          empty = document.createElement("div");
          empty.className = "darkly-audience-empty";
          empty.setAttribute("role", "status");
          empty.textContent = "No pages in this view.";
        }
        if (!empty.isConnected) sidebar.appendChild(empty);
        empty.hidden = false;
      } else if (empty) {
        empty.hidden = true;
      }
    };
    apply();
    const sidebar = document.querySelector(".rp-doc-layout__sidebar") || document.body;
    const observer = new MutationObserver(apply);
    observer.observe(sidebar, { childList: true, subtree: true });
    const timer = window.setTimeout(apply, 0);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [active, pathname]);

  if (tabs.length === 0) return null;
  const options = [{ id: ALL, label: "All" }, ...tabs];
  return (
    <div className="darkly-audience" role="group" aria-label="Audience view">
      <span className="darkly-audience__label">View</span>
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          className={
            active === option.id
              ? "darkly-audience__button darkly-audience__button--active"
              : "darkly-audience__button"
          }
          aria-pressed={active === option.id}
          onClick={() => setActive(option.id)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
`;
}

function generatedPageMetaComponent(): string {
  return `import { useState } from "react";
import { useLocation } from "@rspress/core/runtime";

function normalizeRoute(pathname, base) {
  let route = pathname || "/";
  const normalizedBase = base && base !== "/" ? base.replace(/\\/+$/, "") : "";
  if (normalizedBase && route.startsWith(normalizedBase)) {
    route = route.slice(normalizedBase.length) || "/";
  }
  if (!route.startsWith("/")) route = \`/\${route}\`;
  if (route.length > 1 && !route.endsWith("/")) route += "/";
  return route;
}

export default function DarklyPageMeta({ pages = {}, base = "/" }) {
  const location = useLocation();
  const route = normalizeRoute(location?.pathname ?? "/", base);
  const [copied, setCopied] = useState("");
  const meta = pages[route];
  if (!meta) return null;

  const copyAction = async (action) => {
    if (!action.copy || typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(action.copy);
      setCopied(action.id);
      window.setTimeout(
        () => setCopied((current) => (current === action.id ? "" : current)),
        1600,
      );
    } catch {}
  };

  return (
    <div className="darkly-page-meta">
      <details className="darkly-page-meta__details">
        <summary className="darkly-page-meta__summary">
          <span className="darkly-page-meta__label">Metadata</span>
          <span className="darkly-page-meta__path">{meta.path}</span>
          {meta.shortCommit ? (
            <code className="darkly-page-meta__commit" title={meta.commit}>
              {meta.shortCommit}
            </code>
          ) : null}
        </summary>
        <div className="darkly-page-meta__panel">
          <dl className="darkly-page-meta__facts">
            <div className="darkly-page-meta__fact">
              <dt>Source</dt>
              <dd>{meta.source}</dd>
            </div>
            <div className="darkly-page-meta__fact">
              <dt>Path</dt>
              <dd>
                {meta.href ? (
                  <a
                    href={meta.href}
                    target={meta.href.startsWith("https://") ? "_blank" : undefined}
                    rel={meta.href.startsWith("https://") ? "noreferrer" : undefined}
                  >
                    {meta.path}
                  </a>
                ) : (
                  <code>{meta.path}</code>
                )}
              </dd>
            </div>
            {meta.remoteUrl ? (
              <div className="darkly-page-meta__fact">
                <dt>URL</dt>
                <dd>
                  <a href={meta.remoteUrl} target="_blank" rel="noreferrer">
                    {meta.remoteUrl}
                  </a>
                </dd>
              </div>
            ) : null}
            {meta.commit ? (
              <div className="darkly-page-meta__fact">
                <dt>Commit</dt>
                <dd>
                  {meta.commitUrl ? (
                    <a href={meta.commitUrl} target="_blank" rel="noreferrer" title={meta.commit}>
                      <code>{meta.shortCommit}</code>
                    </a>
                  ) : (
                    <code title={meta.commit}>{meta.shortCommit}</code>
                  )}
                </dd>
              </div>
            ) : null}
            {meta.audience ? (
              <div className="darkly-page-meta__fact">
                <dt>Audience</dt>
                <dd>{meta.audience}</dd>
              </div>
            ) : null}
          </dl>
          {meta.actions && meta.actions.length > 0 ? (
            <div className="darkly-page-meta__actions" role="group" aria-label="Document actions">
              {meta.actions.map((action) =>
                action.copy ? (
                  <button
                    key={action.id}
                    type="button"
                    className="darkly-page-meta__action"
                    title={action.copy}
                    onClick={() => void copyAction(action)}
                  >
                    {copied === action.id ? "Copied!" : action.label}
                  </button>
                ) : (
                  <a
                    key={action.id}
                    className="darkly-page-meta__action"
                    href={action.href}
                    target={action.external ? "_blank" : undefined}
                    rel={action.external ? "noreferrer" : undefined}
                  >
                    {action.label}
                  </a>
                )
              )}
            </div>
          ) : null}
        </div>
      </details>
    </div>
  );
}
`;
}

function generatedMissingComponentsModule(missingComponents: string[]): string {
  return `import { createElement } from "react";

function createPlaceholder(name) {
  return function DarklyMissingMdxComponent(props) {
    const children = props?.children;
    const hasChildren = children !== undefined && children !== null && children !== false;
    return createElement(
      "div",
      {
        className: "darkly-missing-mdx-component",
        "data-darkly-missing-component": name,
        role: "note",
      },
      createElement(
        "div",
        { className: "darkly-missing-mdx-component__label" },
        "Missing component: ",
        createElement("code", null, name),
      ),
      hasChildren
        ? createElement("div", { className: "darkly-missing-mdx-component__content" }, children)
        : null,
    );
  };
}

function define(target, key, value) {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}

const missingComponents = {};
for (const name of ${JSON.stringify(missingComponents)}) {
  const parts = name.split(".");
  let target = missingComponents;
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    const prefix = parts.slice(0, index + 1).join(".");
    if (!Object.prototype.hasOwnProperty.call(target, part)) {
      define(target, part, createPlaceholder(prefix));
    }
    if (index === parts.length - 1) break;
    target = target[part];
  }
}

export { missingComponents };
`;
}

function generatedThemeIndex(
  site: RspressSite,
  hasMissingComponents: boolean,
  hasMermaid: boolean,
  pageMetadata: Record<string, RspressPageMetadata>,
): string {
  const hasPageMeta = Object.keys(pageMetadata).length > 0;
  const audienceProps = {
    tabs: site.audience?.tabs ?? [],
    routes: audienceRouteMap(site),
    base: site.base,
  };
  const pageMetaProps = {
    pages: pageMetadata,
    base: site.base,
  };
  const imports = [
    'import { Layout as OriginalLayout } from "@rspress/core/theme-original";',
    ...(site.audience ? ['import DarklyAudience from "../darkly-audience";'] : []),
    ...(hasPageMeta ? ['import DarklyPageMeta from "../darkly-page-meta";'] : []),
    ...(hasMissingComponents
      ? ['import { missingComponents } from "../darkly-missing-components";']
      : []),
    ...(hasMermaid ? [`import { Mermaid } from ${JSON.stringify(mermaidComponentPath)};`] : []),
  ];
  const componentEntries = [
    "...(props.components ?? {})",
    ...(hasMissingComponents ? ["...missingComponents"] : []),
    ...(hasMermaid ? ["mermaid: Mermaid", "Mermaid"] : []),
  ];
  const layoutProps = [
    "      {...props}",
    ...(site.audience ? ["      beforeRightNavItems={<DarklyAudience {...audience} />}"] : []),
    ...(hasPageMeta ? ["      beforeDocContent={<DarklyPageMeta {...pageMeta} />}"] : []),
    ...(hasMissingComponents || hasMermaid
      ? [`      components={{ ${componentEntries.join(", ")} }}`]
      : []),
  ];
  const constants = [
    ...(site.audience ? [`const audience = ${JSON.stringify(audienceProps)};`] : []),
    ...(hasPageMeta ? [`const pageMeta = ${JSON.stringify(pageMetaProps)};`] : []),
  ];
  return `${imports.join("\n")}

export * from "@rspress/core/theme-original";
${constants.length > 0 ? `\n${constants.join("\n")}\n` : ""}
export function Layout(props) {
  return (
    <OriginalLayout
${layoutProps.join("\n")}
    />
  );
}
`;
}

function displaySourceName(name: string): string {
  return name.replaceAll(/[-_]+/g, " ").replace(/\b\w/g, (character) => character.toUpperCase());
}

function stageSiteWithGeneratedHome(site: RspressSite): RspressSite {
  if (!site.remoteSourceNames?.length) return site;
  const relocatedPages = new Map<string, string>();
  const pages = site.pages.map((page) => {
    if (pageRoute(page) !== "/") return page;
    const extension = page.relPath.match(/\.mdx?$/i)?.[0] ?? ".md";
    const name = /^README/i.test(page.relPath) ? "repository-readme" : "repository-index";
    relocatedPages.set(`${page.sourceName}\0${page.relPath}`, `${name}${extension}`);
    return { ...page, relPath: `${name}${extension}` };
  });
  return {
    ...site,
    pages,
    ...(site.assets
      ? {
          assets: site.assets.map((asset) => {
            const pageRelPath = relocatedPages.get(`${asset.sourceName}\0${asset.pageRelPath}`);
            return pageRelPath ? { ...asset, pageRelPath } : asset;
          }),
        }
      : {}),
    ...(site.missingAssets
      ? {
          missingAssets: site.missingAssets.map((missingAsset) => {
            const pageRelPath = relocatedPages.get(
              `${missingAsset.sourceName}\0${missingAsset.pageRelPath}`,
            );
            return pageRelPath ? { ...missingAsset, pageRelPath } : missingAsset;
          }),
        }
      : {}),
  };
}

function auditPagePath(site: RspressSite): string {
  const occupiedRoutes = new Set(site.pages.map(pageRoute));
  let index = 1;
  let path = "darkly-audit-report.md";
  while (occupiedRoutes.has(`/${path.replace(/\.md$/i, "")}/`)) {
    index += 1;
    path = `darkly-audit-report-${index}.md`;
  }
  return path;
}

function markdownCode(value: string): string {
  const delimiter = "`".repeat(
    Math.max(1, ...Array.from(value.matchAll(/`+/g), (match) => match[0].length + 1)),
  );
  return `${delimiter}${value}${delimiter}`;
}

function generatedAuditPage(site: RspressSite): string {
  const findings = site.auditFindings ?? [];
  const counts = {
    error: findings.filter((finding) => finding.severity === "error").length,
    warning: findings.filter((finding) => finding.severity === "warning").length,
    info: findings.filter((finding) => finding.severity === "info").length,
  };
  const lines = [
    "---",
    "title: Audit report",
    "---",
    "",
    "# Audit report",
    "",
    `Scanned ${site.pages.length} documentation page(s). Found ${counts.error} error(s), ${counts.warning} warning(s), and ${counts.info} informational finding(s).`,
    "",
  ];
  if (findings.length === 0) {
    lines.push(
      "No broken links, anchors, local assets, or missing MDX components were detected.",
      "",
    );
  } else {
    lines.push("## Findings", "");
    for (const finding of findings) {
      const location = `${finding.file.source}:${finding.file.relPath}${finding.file.line ? `:${finding.file.line}` : ""}`;
      lines.push(
        `- **${finding.severity.toUpperCase()}** ${markdownCode(finding.rule)} at ${markdownCode(location)}: ${markdownCode(finding.message)}`,
      );
    }
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}

function publicAssetPath(site: RspressSite, asset: RspressAsset): string {
  if (
    !site.pages.some(
      (page) => page.sourceName === asset.sourceName && page.relPath === asset.pageRelPath,
    )
  ) {
    throw new Error(
      `Asset "${asset.relPath}" refers to missing source page "${asset.sourceName}:${asset.pageRelPath}".`,
    );
  }
  const hash = createHash("sha256")
    .update(`${asset.sourceName}\0${asset.pageRelPath}\0${asset.relPath}`)
    .digest("hex")
    .slice(0, 16);
  return `static-assets/${hash}/${basename(asset.relPath)}`;
}

function missingAssetPath(missingAsset: RspressMissingAsset): string {
  const hash = createHash("sha256")
    .update(`${missingAsset.sourceName}\0${missingAsset.pageRelPath}\0${missingAsset.relPath}`)
    .digest("hex")
    .slice(0, 16);
  return `missing-assets/${hash}/${basename(missingAsset.relPath)}`;
}

function assetUrl(site: RspressSite, path: string): string {
  const base = site.base === "/" ? "/" : `${site.base.replace(/\/+$/, "")}/`;
  return `${base}${path}`;
}

function assetUrlForReference(
  site: RspressSite,
  page: RspressPage,
  reference: string,
): string | undefined {
  const path = reference.split(/[?#]/, 1)[0] ?? "";
  const decodedReference = decodeURIComponent(path);
  const normalizedReference = posix.normalize(
    decodedReference.replaceAll("\\", "/").replace(/^\/+/, ""),
  );
  const asset = site.assets?.find(
    (candidate) =>
      candidate.sourceName === page.sourceName &&
      candidate.pageRelPath === page.relPath &&
      posix.normalize(candidate.relPath) === normalizedReference,
  );
  if (!asset) return undefined;
  return assetUrl(site, publicAssetPath(site, asset));
}

function missingAssetUrlForReference(
  site: RspressSite,
  page: RspressPage,
  reference: string,
): string | undefined {
  const path = reference.split(/[?#]/, 1)[0] ?? "";
  const normalizedReference = posix.normalize(
    decodeURIComponent(path).replaceAll("\\", "/").replace(/^\/+/, ""),
  );
  const missingAsset = site.missingAssets?.find(
    (candidate) =>
      candidate.sourceName === page.sourceName &&
      candidate.pageRelPath === page.relPath &&
      posix.normalize(candidate.relPath) === normalizedReference,
  );
  return missingAsset ? assetUrl(site, missingAssetPath(missingAsset)) : undefined;
}

function importedBindings(bindings: string): string[] {
  const normalized = bindings.trim();
  if (!normalized || normalized.startsWith("type ")) return [];

  const names: string[] = [];
  const defaultBinding = normalized.match(/^([$\w]+)(?=\s*(?:,|$))/)?.[1];
  if (defaultBinding) names.push(defaultBinding);

  const namespaceBinding = normalized.match(/\*\s+as\s+([$\w]+)/)?.[1];
  if (namespaceBinding) names.push(namespaceBinding);

  const namedBindings = normalized.match(/\{([^}]*)\}/)?.[1];
  for (const binding of namedBindings?.split(",") ?? []) {
    const [imported, local] = binding
      .trim()
      .replace(/^type\s+/, "")
      .split(/\s+as\s+/);
    if (imported && imported !== "type") names.push(local ?? imported);
  }

  return names;
}

function fallbackImportValue(name: string, source: string): string {
  if (name === "dedent") return "(strings, ...values) => String.raw({ raw: strings }, ...values)";
  const tags: Record<string, string> = {
    Image: "img",
    Link: "a",
    Video: "video",
    Figure: "figure",
  };
  if (source === "next/image") return '"img"';
  if (source === "next/link") return '"a"';
  if (tags[name]) return JSON.stringify(tags[name]);
  return `(() => { const create = (label) => { const fallback = function DarklyFallbackComponent(first, ...rest) { if (Array.isArray(first)) return first.reduce((result, part, index) => result + (rest[index - 1] ?? "") + part, ""); if (typeof first === "string" || typeof first === "number" || typeof first === "boolean") return String(first); if (first && typeof first === "object") { if (first.children !== undefined && first.children !== null && first.children !== false) return first.children; } return label; }; Object.defineProperty(fallback, "toString", { value: () => label }); return new Proxy(fallback, { get(target, property) { if (typeof property !== "string" || property === "$$typeof" || property === "then" || !/^[A-Za-z_$][\\w$]*$/.test(property) || property in target) return Reflect.get(target, property); return create(label + "." + property); } }); }; return create(${JSON.stringify(name)}); })()`;
}

function replaceOutsideCodeFences(content: string, transform: (prose: string) => string): string {
  const parts = content.split(/(\r?\n)/);
  let openFence: string | undefined;
  let prose = "";
  let output = "";
  for (let index = 0; index < parts.length; index += 2) {
    const line = parts[index] ?? "";
    const newline = parts[index + 1] ?? "";
    const marker = line.match(/^\s*(`{3,}|~{3,})/)?.[1];
    if (marker) {
      output += transform(prose);
      prose = "";
      output += `${line}${newline}`;
      if (!openFence) openFence = marker;
      else if (marker[0] === openFence[0] && marker.length >= openFence.length) {
        openFence = undefined;
      }
    } else if (openFence) {
      output += `${line}${newline}`;
    } else {
      prose += `${line}${newline}`;
    }
  }
  return output + transform(prose);
}

function normalizeAssetReferences(
  content: string,
  site: RspressSite,
  page: RspressPage,
  compatibilityImports: Set<string>,
): string {
  const lines = content.split(/(\r?\n)/);
  let openFence: string | undefined;
  const normalizedContent = lines
    .map((line, index) => {
      if (index % 2 === 1) return line;
      const marker = line.match(/^\s*(`{3,}|~{3,})/)?.[1];
      if (marker) {
        if (!openFence) openFence = marker;
        else if (marker[0] === openFence[0] && marker.length >= openFence.length) {
          openFence = undefined;
        }
        return line;
      }
      if (openFence) return line;

      const withMarkdownAssets = line.replace(
        /(!\[[^\]]*\]\(\s*)(<[^>]+>|[^\s)]+)(?=\s|\))/g,
        (match, prefix: string, wrappedReference: string) => {
          const wrapped = wrappedReference.startsWith("<");
          const reference = wrapped ? wrappedReference.slice(1, -1) : wrappedReference;
          const url =
            assetUrlForReference(site, page, reference) ??
            missingAssetUrlForReference(site, page, reference);
          if (url) return `${prefix}${wrapped ? `<${url}>` : url}`;
          if (/\.mdx?(?:[?#]|$)/i.test(reference)) {
            return `${prefix.slice(1)}${wrappedReference}`;
          }
          return match;
        },
      );
      const withHtmlAssets = withMarkdownAssets.replace(
        /(<(?:img|source|video|audio)\b[^>]*?\bsrc\s*=\s*)(["'])(.*?)\2/gi,
        (match, prefix: string, quote: string, reference: string) => {
          const url =
            assetUrlForReference(site, page, reference) ??
            missingAssetUrlForReference(site, page, reference);
          return url ? `${prefix}${quote}${url}${quote}` : match;
        },
      );
      return withHtmlAssets.replace(
        /\brequire\(\s*(["'])(.*?)\1\s*\)(?:\.default)?/g,
        (match, _quote: string, reference: string) => {
          const url =
            assetUrlForReference(site, page, reference) ??
            missingAssetUrlForReference(site, page, reference);
          return url ? JSON.stringify(url) : match;
        },
      );
    })
    .join("");

  return replaceOutsideCodeFences(normalizedContent, (prose) => {
    const withAssetImports = prose.replace(
      /^([ \t]*)import[ \t]+([\s\S]+?)[ \t]+from[ \t]+(["'])([^"']+)\3[ \t]*;?[ \t]*$/gm,
      (match, indent: string, bindings: string, _quote: string, reference: string) => {
        const defaultName = bindings.trim().match(/^([$\w]+)$/)?.[1];
        if (!defaultName) return match;
        const url =
          assetUrlForReference(site, page, reference) ??
          missingAssetUrlForReference(site, page, reference);
        return url ? `${indent}export const ${defaultName} = ${JSON.stringify(url)};` : match;
      },
    );
    return withAssetImports
      .replace(
        /^([ \t]*)import[ \t]+(["'])([^"']+)\2[ \t]*;?[ \t]*$/gm,
        (_match, _indent: string, _quote: string, source: string) => {
          compatibilityImports.add(source);
          return "";
        },
      )
      .replace(
        /^([ \t]*)import[ \t]+([\s\S]+?)[ \t]+from[ \t]+(["'])([^"']+)\3[ \t]*;?[ \t]*$/gm,
        (match, indent: string, bindings: string, _quote: string, source: string) => {
          if (bindings.trim().startsWith("type ")) return "";
          const names = importedBindings(bindings);
          if (names.length === 0) return match;
          compatibilityImports.add(source);
          return names
            .map((name) => `${indent}export const ${name} = ${fallbackImportValue(name, source)};`)
            .join("\n");
        },
      );
  });
}

function generatedLandingPage(site: RspressSite): string {
  const featuredPages = site.pages.slice(0, 6);
  const firstPage = site.pages.find((page) => pageRoute(page) !== "/");
  const remoteSourceNames = [...new Set(site.remoteSourceNames ?? [])];
  const isScannerDarkly = (name: string) =>
    name.toLowerCase().replaceAll(/[^a-z0-9]/g, "") === "scannerdarkly";
  const isBrandedHome = remoteSourceNames.every(isScannerDarkly);
  const sourceName = remoteSourceNames.map(displaySourceName).join(" + ");
  const heroTitle = isBrandedHome ? scannerDarklyWordmark : sourceName.toUpperCase();
  const heroText = isBrandedHome
    ? "Your documentation, brought into focus."
    : `Generated content for ${sourceName}.`;
  const heroTagline = isBrandedHome
    ? "Explore the Markdown already living in your repositories, organized into one clear view."
    : `This documentation view was generated by Scanner Darkly from Markdown in ${sourceName}.`;
  const iconCycle = ["◉", "↗", "▤"];
  const lines = [
    "---",
    `title: ${JSON.stringify(isBrandedHome ? site.title : `${sourceName} · Generated by Scanner Darkly`)}`,
    `description: ${JSON.stringify(isBrandedHome ? `Browse ${site.title} as a navigable documentation site.` : heroText)}`,
    "pageType: home",
    "hero:",
    `  badge: ${JSON.stringify(isBrandedHome ? scannerDarklyWordmark : "GENERATED DOCUMENTATION")}`,
    `  name: ${JSON.stringify(heroTitle)}`,
    `  text: ${JSON.stringify(heroText)}`,
    `  tagline: ${JSON.stringify(heroTagline)}`,
  ];
  if (firstPage) {
    lines.push(
      "  actions:",
      `    - theme: brand`,
      `      text: ${JSON.stringify(isBrandedHome ? "Explore the documentation" : `Explore ${sourceName} docs`)}`,
      `      link: ${JSON.stringify(pageRoute(firstPage))}`,
    );
  }
  if (featuredPages.length > 0) {
    lines.push("features:");
    for (const [index, page] of featuredPages.entries()) {
      lines.push(
        `  - icon: ${JSON.stringify(iconCycle[index % iconCycle.length])}`,
        `    title: ${JSON.stringify(page.title)}`,
        `    details: ${JSON.stringify(`A guide from ${page.sourceName}.`)}`,
        `    link: ${JSON.stringify(pageRoute(page))}`,
      );
    }
  }
  lines.push("---", "");
  return `${lines.join("\n")}\n`;
}

async function readManifest(siteDir: string): Promise<Manifest> {
  try {
    return JSON.parse(await readFile(join(siteDir, ".darkly-manifest.json"), "utf8")) as Manifest;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return { files: [] };
    throw error;
  }
}

async function writeIfChanged(path: string, content: string): Promise<void> {
  try {
    if ((await readFile(path, "utf8")) === content) return;
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content, "utf8");
}

function hasMermaidDiagram(content: string): boolean {
  return /(?:^|\r?\n)[ \t]*(?:`{3,}|~{3,})[ \t]*mermaid(?:[ \t]|\r?(?:\n|$))/.test(content);
}

export async function stageRspress(siteDir: string, site: RspressSite): Promise<void> {
  const stagingSite = stageSiteWithGeneratedHome(site);
  const linkIndex = createPageLinkIndex(stagingSite.pages);
  const compatibilityImports = new Set<string>();
  const missingComponents = [
    ...new Set(
      stagingSite.pages.flatMap((page) =>
        /\.mdx$/i.test(page.relPath)
          ? findMissingMdxComponents(page.content).map((component) => component.name)
          : [],
      ),
    ),
  ].sort();
  const hasMissingComponents = missingComponents.length > 0;
  const hasMermaid = stagingSite.pages.some((page) => hasMermaidDiagram(page.content));
  const pageMetadata = buildPageMetadata(stagingSite);
  const hasPageMeta = Object.keys(pageMetadata).length > 0;
  const themeRequired =
    Boolean(stagingSite.audience) || hasMissingComponents || hasMermaid || hasPageMeta;
  const fallbackPages: Record<string, FallbackSource> = {};
  const hasRootIndexPage = stagingSite.pages.some((page) =>
    /^index\.mdx?$/i.test(stagedPath(page)),
  );
  await mkdir(siteDir, { recursive: true });
  const previous = await readManifest(siteDir);
  const expectedFiles = new Set([
    "DO_NOT_EDIT.md",
    "rspress.config.mjs",
    "darkly-theme.css",
    ".darkly-manifest.json",
    fallbackManifestFile,
    ...(stagingSite.audience ? ["darkly-audience.tsx"] : []),
    ...(hasPageMeta ? ["darkly-page-meta.tsx"] : []),
    ...(hasMissingComponents ? ["darkly-missing-components.tsx"] : []),
    ...(themeRequired ? ["theme/index.tsx"] : []),
    ...stagingSite.pages.map((page) => `docs/${stagedPath(page)}`),
    ...(stagingSite.assets ?? []).map((asset) => `public/${publicAssetPath(stagingSite, asset)}`),
    `docs/${auditPagePath(stagingSite)}`,
    ...(hasRootIndexPage ? [] : ["docs/index.md"]),
  ]);
  const staleFiles = previous.files.filter((file) => !expectedFiles.has(file));

  for (const file of staleFiles) {
    const safePath = safeRelativePath(file);
    if (safePath) await rm(join(siteDir, safePath), { force: true });
  }

  for (const page of stagingSite.pages) {
    const relativePath = `docs/${stagedPath(page)}`;
    const destination = join(siteDir, relativePath);
    const audience = stagingSite.audience
      ? resolvePageAudience(page, {
          ...(stagingSite.audience.required !== undefined
            ? { required: stagingSite.audience.required }
            : {}),
          ...(stagingSite.audience.fallback !== undefined
            ? { fallback: stagingSite.audience.fallback }
            : {}),
        })
      : page.audience;
    const sanitizedContent = sanitizeFrontmatter(page.content, destination, audience);
    fallbackPages[stagedPath(page)] = createFallbackSource(sanitizedContent, page.content);
    const content = normalizeAssetReferences(
      normalizeCodeFenceLanguages(sanitizedContent),
      stagingSite,
      page,
      compatibilityImports,
    );
    await writeIfChanged(destination, rewriteReadmeLinks(content, page, linkIndex));
  }

  if (compatibilityImports.size > 0) {
    console.warn(
      `MDX imports not bundled with the source were replaced with placeholders: ${[...compatibilityImports].sort().join(", ")}`,
    );
  }

  for (const asset of stagingSite.assets ?? []) {
    const relativePath = publicAssetPath(stagingSite, asset);
    const destination = join(siteDir, "public", ...relativePath.split("/"));
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(asset.sourcePath, destination);
  }

  await mkdir(join(siteDir, "docs"), { recursive: true });
  await writeIfChanged(
    join(siteDir, "docs", auditPagePath(stagingSite)),
    generatedAuditPage(stagingSite),
  );
  if (!hasRootIndexPage) {
    await writeIfChanged(join(siteDir, "docs/index.md"), generatedLandingPage(stagingSite));
  }
  await writeIfChanged(join(siteDir, "darkly-theme.css"), darklyThemeCss);
  if (stagingSite.audience) {
    await writeIfChanged(join(siteDir, "darkly-audience.tsx"), generatedAudienceComponent());
  }
  if (hasPageMeta) {
    await writeIfChanged(join(siteDir, "darkly-page-meta.tsx"), generatedPageMetaComponent());
  }
  if (hasMissingComponents) {
    await writeIfChanged(
      join(siteDir, "darkly-missing-components.tsx"),
      generatedMissingComponentsModule(missingComponents),
    );
  }
  if (themeRequired) {
    await writeIfChanged(
      join(siteDir, "theme", "index.tsx"),
      generatedThemeIndex(stagingSite, hasMissingComponents, hasMermaid, pageMetadata),
    );
  }
  await writeIfChanged(
    join(siteDir, "rspress.config.mjs"),
    rspressConfig(stagingSite, siteDir, themeRequired, hasMermaid),
  );
  await writeIfChanged(
    join(siteDir, "DO_NOT_EDIT.md"),
    "This folder is generated by Darkly. Edit the source documentation instead.\n",
  );
  await writeIfChanged(
    join(siteDir, ".darkly-manifest.json"),
    `${JSON.stringify({ files: [...expectedFiles].sort() }, null, 2)}\n`,
  );
  await writeIfChanged(
    join(siteDir, fallbackManifestFile),
    `${JSON.stringify(fallbackPages, null, 2)}\n`,
  );
}

export interface RspressRunOptions {
  port?: number;
  verbose?: boolean;
  onReady?: (localUrl: string) => void;
}

export interface RspressPreviewHandle {
  url: string;
  pid: number;
  wait(): Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  stop(): Promise<void>;
}

async function availablePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolvePromise());
  });
  const address = server.address() as AddressInfo;
  await new Promise<void>((resolvePromise, reject) => {
    server.close((error) => (error ? reject(error) : resolvePromise()));
  });
  return address.port;
}

export async function startRspressPreview(
  siteDir: string,
  basePath = "/",
): Promise<RspressPreviewHandle> {
  const port = await availablePort();
  const origin = `http://127.0.0.1:${port}/`;
  const normalizedBase = basePath.endsWith("/") ? basePath : `${basePath}/`;
  const url = new URL(normalizedBase, origin).toString();
  const child = spawn(
    process.execPath,
    [rspressBin, "preview", "--host", "127.0.0.1", "--port", String(port)],
    { cwd: siteDir, stdio: "ignore" },
  );
  let exitStatus: { code: number | null; signal: NodeJS.Signals | null } | undefined;
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.once("exit", (code, signal) => {
      exitStatus = { code, signal };
      resolve(exitStatus);
    });
  });

  await new Promise<void>((resolvePromise, reject) => {
    let settled = false;
    const timeout = setTimeout(() => {
      fail(new Error("Rspress static preview did not become ready within 15 seconds."));
    }, 15_000);
    const cleanup = () => {
      clearTimeout(timeout);
      child.off("error", fail);
      child.off("exit", onExit);
    };
    const succeed = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolvePromise();
    };
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      child.kill("SIGTERM");
      reject(error);
    };
    const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
      fail(
        new Error(
          `Rspress static preview exited ${signal ? `from signal ${signal}` : `with code ${code}`}.`,
        ),
      );
    };
    const probe = () => {
      if (settled) return;
      const request = httpGet(url, (response) => {
        response.resume();
        succeed();
      });
      request.setTimeout(1000, () => request.destroy());
      request.once("error", () => {
        if (!settled) {
          const retry = setTimeout(probe, 100);
          retry.unref();
        }
      });
    };

    child.once("error", fail);
    child.once("exit", onExit);
    probe();
  });

  if (child.pid === undefined) {
    child.kill("SIGTERM");
    throw new Error("Rspress static preview started without a process ID.");
  }

  return {
    url,
    pid: child.pid,
    wait: () => exited,
    stop: async () => {
      if (!exitStatus) child.kill("SIGTERM");
      await exited;
    },
  };
}

interface RspressRunResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  output: string;
}

function runRspressProcess(
  siteDir: string,
  command: "dev" | "build",
  options: RspressRunOptions,
): Promise<RspressRunResult> {
  return new Promise((resolvePromise, reject) => {
    const args = [rspressBin, command];
    const port = options.port ?? 3000;
    if (command === "dev") args.push("--host", "127.0.0.1", "--port", String(port));
    const showOutput = options.verbose === true;
    const bufferBuildOutput = command === "build" && !showOutput;
    const child = spawn(process.execPath, args, {
      cwd: siteDir,
      stdio: ["inherit", "pipe", "pipe"],
    });
    let closed = false;
    let ready = false;
    let pendingOutput = "";
    let capturedOutput = "";
    let output = "";
    const cleanup = () => {
      process.off("SIGINT", forwardSignal);
      process.off("SIGTERM", forwardSignal);
    };
    const markReady = (localUrl: string) => {
      if (ready) return;
      ready = true;
      options.onReady?.(localUrl);
    };
    const probeServer = (localUrl: string) => {
      if (ready || closed) return;
      const request = httpGet(localUrl, (response) => {
        response.resume();
        markReady(localUrl);
      });
      request.setTimeout(1000, () => request.destroy());
      request.once("error", () => {
        if (!ready && !closed) {
          const retry = setTimeout(() => probeServer(localUrl), 100);
          retry.unref();
        }
      });
    };
    const forwardSignal = (signal: NodeJS.Signals) => {
      child.kill(signal);
    };
    process.once("SIGINT", forwardSignal);
    process.once("SIGTERM", forwardSignal);
    child.stdout?.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      output = `${output}${text}`;
      if (bufferBuildOutput) return;
      if (showOutput) {
        process.stdout.write(text);
      } else {
        capturedOutput = `${capturedOutput}${text}`.slice(-32_768);
      }
      pendingOutput += text;
      const lines = pendingOutput.split(/\r?\n/);
      pendingOutput = lines.pop() ?? "";
      for (const line of lines) {
        const localUrl = line.replace(ansiColorCodes, "").match(/\bLocal:\s+(https?:\/\/\S+)/)?.[1];
        if (command === "dev" && localUrl) probeServer(localUrl);
        if (command === "dev" && !showOutput && /\b(error|failed|fatal|exception)\b/i.test(line)) {
          process.stdout.write(`${line}\n`);
        }
      }
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      output = `${output}${text}`;
      if (bufferBuildOutput) return;
      process.stderr.write(text);
    });
    child.once("error", (error) => {
      closed = true;
      cleanup();
      reject(error);
    });
    child.once("close", (code, signal) => {
      closed = true;
      cleanup();
      resolvePromise({ code, signal, output: output.slice(-131_072) });
    });
  });
}

function routeFromStagedPath(path: string): string {
  const route = path.replace(/\.mdx?$/i, "").replace(/(?:^|\/)index$/i, "");
  return route ? `/${route}/` : "/";
}

function normalizedRoute(route: string): string {
  const normalized = route.replace(/\/+$/, "") || "/";
  return normalized.startsWith("/") ? normalized : `/${normalized}`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function failedFallbackPages(output: string, pageKeys: string[]): string[] {
  const normalizedOutput = output.replaceAll("\\", "/").replace(ansiColorCodes, "");
  const matched = new Set<string>();
  for (const match of normalizedOutput.matchAll(
    /Page\s+["']([^"']+)["']\s+SSG(?:-MD)?\s+rendering failed/gi,
  )) {
    const route = match[1];
    if (!route) continue;
    const expected = normalizedRoute(route);
    for (const key of pageKeys) {
      if (normalizedRoute(routeFromStagedPath(key)) === expected) matched.add(key);
    }
  }
  for (const key of pageKeys) {
    const candidates = [key];
    if (/\.mdx$/i.test(key)) candidates.push(key.replace(/\.mdx$/i, ".md"));
    for (const candidate of candidates) {
      const pattern = new RegExp(
        `(?:^|[\\s"'(/\\\\])docs/${escapeRegExp(candidate)}(?=$|[\\s:)"'\\\\])`,
      );
      if (pattern.test(normalizedOutput)) {
        matched.add(key);
        break;
      }
    }
  }
  return pageKeys.filter((key) => matched.has(key));
}

function isFallbackSource(value: unknown): value is FallbackSource {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const entry = value as Record<string, unknown>;
  return typeof entry.frontmatter === "string" && typeof entry.body === "string";
}

async function readFallbackPages(siteDir: string): Promise<Record<string, FallbackSource>> {
  try {
    const value: unknown = JSON.parse(await readFile(join(siteDir, fallbackManifestFile), "utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value).filter((entry): entry is [string, FallbackSource] =>
        isFallbackSource(entry[1]),
      ),
    );
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return {};
    throw error;
  }
}

async function applyFallbackPage(siteDir: string, key: string, content: string): Promise<void> {
  const docsDir = join(siteDir, "docs");
  const sourceKey = safeRelativePath(key);
  const targetKey = /\.mdx$/i.test(sourceKey) ? sourceKey.replace(/\.mdx$/i, ".md") : sourceKey;
  if (targetKey !== sourceKey) await rm(join(docsDir, sourceKey), { force: true });
  await mkdir(dirname(join(docsDir, targetKey)), { recursive: true });
  await writeFile(join(docsDir, targetKey), content, "utf8");
  const manifestPath = join(siteDir, ".darkly-manifest.json");
  try {
    const manifest: unknown = JSON.parse(await readFile(manifestPath, "utf8"));
    if (
      !manifest ||
      typeof manifest !== "object" ||
      !Array.isArray((manifest as { files?: unknown }).files)
    ) {
      return;
    }
    const files = new Set(
      (manifest as { files: unknown[] }).files.filter(
        (file): file is string => typeof file === "string",
      ),
    );
    files.delete(`docs/${sourceKey}`);
    files.add(`docs/${targetKey}`);
    await writeFile(
      manifestPath,
      `${JSON.stringify({ files: [...files].sort() }, null, 2)}\n`,
      "utf8",
    );
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
}

async function runRspressBuild(siteDir: string, options: RspressRunOptions): Promise<void> {
  const fallbackPages = await readFallbackPages(siteDir);
  const attempts = new Map<string, number>();
  while (true) {
    const result = await runRspressProcess(siteDir, "build", options);
    if (result.code === 0 || result.signal === "SIGINT" || result.signal === "SIGTERM") return;
    if (result.code !== 0) {
      const failedPages = failedFallbackPages(result.output, Object.keys(fallbackPages)).filter(
        (key) => (attempts.get(key) ?? 0) < 2,
      );
      if (failedPages.length > 0) {
        for (const key of failedPages) {
          const attempt = attempts.get(key) ?? 0;
          const source = fallbackPages[key]!;
          await applyFallbackPage(
            siteDir,
            key,
            attempt === 0 ? plainMarkdownFallbackPage(source) : rawSourceFallbackPage(source),
          );
          attempts.set(key, attempt + 1);
        }
        console.warn(
          `Page(s) failed MDX evaluation; rendering fallback instead: ${failedPages.join(", ")}`,
        );
        await rm(join(siteDir, "doc_build"), { recursive: true, force: true });
        await rm(join(siteDir, "node_modules", ".cache"), { recursive: true, force: true });
        await rm(join(siteDir, "node_modules", ".rspress"), { recursive: true, force: true });
        continue;
      }
      if (!options.verbose && result.output) process.stderr.write(result.output);
    }
    throw new Error(
      `Rspress build exited ${result.signal ? `from signal ${result.signal}` : `with code ${result.code}`}.`,
    );
  }
}

export async function runRspress(
  siteDir: string,
  command: "dev" | "build",
  options: RspressRunOptions = {},
): Promise<void> {
  if (command === "build") {
    await runRspressBuild(siteDir, options);
    return;
  }
  const result = await runRspressProcess(siteDir, command, options);
  if (result.code === 0 || result.signal === "SIGINT" || result.signal === "SIGTERM") return;
  if (!options.verbose && result.output) process.stderr.write(result.output);
  throw new Error(
    `Rspress ${command} exited ${result.signal ? `from signal ${result.signal}` : `with code ${result.code}`}.`,
  );
}
