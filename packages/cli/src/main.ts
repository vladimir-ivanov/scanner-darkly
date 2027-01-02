import { ensureSupportedNodeVersion } from "./node-version.js";
import { resolve, dirname, relative, sep, isAbsolute, posix, join } from "node:path";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { watch } from "chokidar";
import { resolveGitMetadata, resolveGitSource, resolveSourceCacheDir } from "./git-source.js";
import picomatch from "picomatch";
import { resolve as resolvePath } from "node:path";
import {
  inferPageTitle,
  renderDiagramMarkdown,
  renderDiagramMdx,
  runMdBook,
  runRspress,
  scannerDarklyWordmark,
  startRspressPreview,
  stageMdBook,
  stageRspress,
  type RspressAsset,
  type RspressMissingAsset,
  type RspressPage,
} from "@darkly/adapters";
import {
  buildImpactModel,
  discoverSources,
  documentationAssetExtensions,
  filterShortReadmes,
  detectArtifacts,
  formatDiscoveredSourcesToml,
  generateContractTopologyGraph,
  generateEntityRelationshipGraph,
  generateLlmExport,
  generateRepositoryGraph,
  generateServiceTopologyGraph,
  generateWorkspaceDependencyGraph,
  loadConfig,
  loadConfigIfExists,
  parseConfig,
  queryImpact,
  resolveAudience,
  scanLocalSource,
  validateScannedPages,
  type AudienceDefault,
  type AudienceViewConfig,
  type DiagramGraph,
  type ImpactNode,
  type LlmExportPage,
  type StructuralArtifact,
  type Finding,
} from "@darkly/core";
import chalk from "chalk";
import { Command } from "commander";
import { openInBrowser } from "./open-browser.js";
import { startSpinner, withSpinner } from "./spinner.js";
import { formatTimingSummary, StageTimer } from "./timings.js";

const program = new Command();
const defaultConfigPath = "darkly.toml";
const localModeConfig = `[[sources]]
name = "local"
path = "."
mount = "/"
`;

async function loadRuntimeConfig(configPath: string) {
  const absoluteConfigPath = resolve(configPath);
  const config = await loadConfigIfExists(absoluteConfigPath);
  return config ?? parseConfig(localModeConfig, absoluteConfigPath);
}

function sourceCacheSettings(config: Awaited<ReturnType<typeof loadConfig>>) {
  const cliOptions = program.opts() as { cache?: boolean; refresh?: boolean };
  return {
    cache: config.cache_sources && cliOptions.cache !== false,
    refresh: config.refresh_sources && cliOptions.refresh !== false,
  };
}

interface SourceOverride {
  url: string;
  ref?: string;
  subdir?: string;
}

function collectOptionValue(value: string, previous: string[]): string[] {
  return [...previous, value];
}

function normalizeExcludePattern(value: string): string {
  const normalized = value.trim().replaceAll("\\", "/");
  if (!normalized || normalized.startsWith("/") || normalized.split("/").includes("..")) {
    throw new Error(`Invalid --exclude path or pattern "${value}". Use a source-relative path.`);
  }
  const trimmed = normalized.replace(/^(?:\.\/)+/, "").replace(/\/+$/, "");
  if (!trimmed || trimmed === ".") {
    throw new Error(`Invalid --exclude path or pattern "${value}".`);
  }
  if (
    ["*", "?", "{", "}", "[", "]", "(", ")", "!", "+", "@"].some((token) => trimmed.includes(token))
  ) {
    return trimmed;
  }
  return trimmed.includes("/") ? `${trimmed}/**` : `**/${trimmed}/**`;
}

const localAssetExtension = new RegExp(`\\.(?:${documentationAssetExtensions.join("|")})$`, "i");

type DiagramGenerator =
  | "workspace-deps"
  | "repo-map"
  | "prisma-erd"
  | "service-topology"
  | "contract-topology";

const contractArtifactKinds = [
  "protobuf-schema",
  "avro-idl",
  "avro-schema",
  "graphql-schema",
  "asyncapi-contract",
  "openapi-contract",
  "kafka-contract",
];

interface SourceArtifacts {
  name: string;
  mount: string;
  artifacts: StructuralArtifact[];
}

function suggestedDiagramGenerators(
  groups: SourceArtifacts[],
  sourceCount: number,
): DiagramGenerator[] {
  const artifacts = groups.flatMap((group) => group.artifacts);
  const generators: DiagramGenerator[] = [];
  if (
    artifacts.some((artifact) =>
      ["workspace-manifest", "pnpm-workspace", "cargo-manifest"].includes(artifact.kind),
    )
  ) {
    generators.push("workspace-deps");
  }
  if (sourceCount > 1) generators.push("repo-map");
  if (
    artifacts.some((artifact) =>
      ["prisma-schema", "sql-schema", "dbml-schema"].includes(artifact.kind),
    )
  ) {
    generators.push("prisma-erd");
  }
  if (artifacts.some((artifact) => contractArtifactKinds.includes(artifact.kind))) {
    generators.push("contract-topology");
  }
  if (artifacts.some((artifact) => artifact.kind === "docker-compose")) {
    generators.push("service-topology");
  }
  return generators;
}

async function promptForDiagramGenerators(
  groups: SourceArtifacts[],
  sourceCount: number,
): Promise<DiagramGenerator[] | undefined> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return undefined;
  const suggestions = suggestedDiagramGenerators(groups, sourceCount);
  if (suggestions.length === 0) return undefined;
  const artifactNames = [
    ...new Set(groups.flatMap((group) => group.artifacts.map((item) => item.relPath))),
  ];
  console.log(`Detected structural artifacts: ${artifactNames.join(", ")}`);
  console.log(`Available diagrams: ${suggestions.join(", ")}`);
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await terminal.question(
      "Generate these diagrams and save them to darkly.toml? (y/N) ",
    );
    return /^y(?:es)?$/i.test(answer.trim()) ? suggestions : undefined;
  } finally {
    terminal.close();
  }
}

async function appendDiagramConfig(configPath: string, enabled: DiagramGenerator[]): Promise<void> {
  let existing: string | undefined;
  try {
    existing = await readFile(configPath, "utf8");
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
  const values = enabled.map((name) => JSON.stringify(name)).join(", ");
  const diagrams = `[diagrams]\nenabled = [${values}]\nmount = "/architecture"\n`;
  const next =
    existing === undefined
      ? `${localModeConfig}\n${diagrams}`
      : `${existing.trimEnd()}\n\n${diagrams}`;
  await mkdir(dirname(configPath), { recursive: true });
  await writeFile(configPath, next, "utf8");
}

function diagramPage(
  title: string,
  relPath: string,
  mount: string,
  graph: DiagramGraph,
  target: "rspress" | "mdbook",
): RspressPage {
  const isRspress = target === "rspress";
  return {
    sourceName: "architecture",
    mount,
    relPath: isRspress ? relPath.replace(/\.md$/, ".mdx") : relPath,
    title,
    content: isRspress ? renderDiagramMdx(title, graph) : renderDiagramMarkdown(title, graph),
    generated: true,
  };
}

function createDiagramPages(
  enabled: DiagramGenerator[],
  mount: string,
  sourceGroups: SourceArtifacts[],
  sourceMetadata: Array<{ name: string; mount: string; url?: string }>,
  pages: RspressPage[],
  target: "rspress" | "mdbook",
): RspressPage[] {
  const generated: RspressPage[] = [];
  if (enabled.includes("workspace-deps")) {
    for (const group of sourceGroups) {
      const relevantArtifacts = group.artifacts.filter((artifact) =>
        ["workspace-manifest", "package-manifest", "pnpm-workspace", "cargo-manifest"].includes(
          artifact.kind,
        ),
      );
      if (relevantArtifacts.length === 0) continue;
      const links = new Map<string, string>();
      for (const page of pages.filter((candidate) => candidate.sourceName === group.name)) {
        if (!/^README\.mdx?$/i.test(page.relPath.split("/").at(-1) ?? "")) continue;
        const packagePath = page.relPath.split("/").slice(0, -1).join("/");
        const route = `/${[page.mount, packagePath].filter(Boolean).join("/")}`.replace(
          /\/+/g,
          "/",
        );
        links.set(packagePath, route.endsWith("/") ? route : `${route}/`);
      }
      const graph = generateWorkspaceDependencyGraph(relevantArtifacts, links);
      if (graph.nodes.length > 0) {
        generated.push(
          diagramPage(
            `${group.name} Workspace Dependencies`,
            `workspace-deps-${group.name.replaceAll(/[^a-zA-Z0-9_-]/g, "-")}.md`,
            mount,
            graph,
            target,
          ),
        );
      }
    }
  }
  if (enabled.includes("repo-map") && sourceMetadata.length > 0) {
    generated.push(
      diagramPage(
        "Repository Ecosystem",
        "repo-map.md",
        mount,
        generateRepositoryGraph(sourceMetadata),
        target,
      ),
    );
  }
  const artifacts = sourceGroups.flatMap((group) => group.artifacts);
  if (enabled.includes("prisma-erd")) {
    const graph = generateEntityRelationshipGraph(artifacts);
    if (graph.nodes.length > 0) {
      generated.push(diagramPage("Data Model", "data-model.md", mount, graph, target));
    }
  }
  if (enabled.includes("contract-topology")) {
    for (const group of sourceGroups) {
      const graph = generateContractTopologyGraph(group.artifacts);
      if (graph.nodes.length > 0) {
        generated.push(
          diagramPage(
            `${group.name} Contract Topology`,
            `contract-topology-${group.name.replaceAll(/[^a-zA-Z0-9_-]/g, "-")}.md`,
            mount,
            graph,
            target,
          ),
        );
      }
    }
  }
  if (enabled.includes("service-topology")) {
    const graph = generateServiceTopologyGraph(artifacts);
    if (graph.nodes.length > 0) {
      generated.push(diagramPage("Service Topology", "service-topology.md", mount, graph, target));
    }
  }
  return generated;
}

interface AssetReference {
  relPath: string;
  line: number;
  rootRelative: boolean;
}

interface RspressAssetCollection {
  assets: RspressAsset[];
  missingAssets: RspressMissingAsset[];
}

function contentOutsideCodeFences(content: string): string {
  let openFence: string | undefined;
  return content
    .split(/\r?\n/)
    .map((line) => {
      const marker = line.match(/^\s*(`{3,}|~{3,})/)?.[1];
      if (marker) {
        if (!openFence) openFence = marker;
        else if (marker[0] === openFence[0] && marker.length >= openFence.length) {
          openFence = undefined;
        }
        return "";
      }
      return openFence ? "" : line;
    })
    .join("\n");
}

function referencedAssets(content: string): AssetReference[] {
  const references: AssetReference[] = [];
  const prose = contentOutsideCodeFences(content);
  const add = (reference: string, index: number) => {
    const rawPath = reference.trim().replaceAll("\\", "/").split(/[?#]/, 1)[0] ?? "";
    const rootRelative = rawPath.startsWith("/") && !rawPath.startsWith("//");
    const path = rawPath.replace(/^\/+/, "");
    if (
      !path ||
      rawPath.startsWith("//") ||
      /^[a-z][a-z\d+.-]*:/i.test(path) ||
      !localAssetExtension.test(path)
    ) {
      return;
    }
    references.push({
      relPath: decodeURIComponent(path),
      line: prose.slice(0, index).split("\n").length,
      rootRelative,
    });
  };

  for (const match of prose.matchAll(/!\[[^\]]*\]\(\s*(?:<([^>]+)>|([^\s)]+))/g)) {
    add(match[1] ?? match[2] ?? "", match.index ?? 0);
  }
  for (const match of prose.matchAll(
    /<(?:img|source|video|audio)\b[^>]*?\bsrc\s*=\s*(["'])(.*?)\1/gi,
  )) {
    add(match[2] ?? "", match.index ?? 0);
  }
  for (const match of prose.matchAll(/^\s*import\b[^\n]*?\bfrom\s*(["'])(.*?)\1/gm)) {
    add(match[2] ?? "", match.index ?? 0);
  }
  for (const match of prose.matchAll(/^\s*import\s*(["'])(.*?)\1/gm)) {
    add(match[2] ?? "", match.index ?? 0);
  }
  for (const match of prose.matchAll(/\brequire\(\s*(["'])(.*?)\1\s*\)/g)) {
    add(match[2] ?? "", match.index ?? 0);
  }
  return references;
}

async function collectRspressAssets(
  sourceRoot: string,
  sourceName: string,
  documents: RspressPage[],
): Promise<RspressAssetCollection> {
  const canonicalRoot = await realpath(sourceRoot);
  const assets: RspressAsset[] = [];
  const missingAssets: RspressMissingAsset[] = [];
  const seen = new Set<string>();

  for (const document of documents) {
    for (const reference of referencedAssets(document.content)) {
      const { relPath } = reference;
      const key = `${sourceName}\0${document.relPath}\0${relPath}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const sourceRelativePath = reference.rootRelative
        ? posix.normalize(relPath)
        : posix.normalize(posix.join(posix.dirname(document.relPath), relPath));
      if (
        sourceRelativePath === ".." ||
        sourceRelativePath.startsWith("../") ||
        posix.isAbsolute(sourceRelativePath)
      ) {
        throw new Error(
          `Asset reference "${relPath}" in "${sourceName}:${document.relPath}" escapes its source directory.`,
        );
      }
      const sourceCandidates = [sourceRelativePath];
      if (relPath.startsWith("@/")) sourceCandidates.push(`src/${relPath.slice(2)}`);
      const normalizedReference = relPath.replaceAll("\\", "/");
      const imagesSegment = normalizedReference.lastIndexOf("images/");
      if (imagesSegment >= 0) {
        const imagePath = normalizedReference.slice(imagesSegment);
        if (!imagePath.split("/").some((segment) => segment === ".." || segment === ".")) {
          sourceCandidates.push(posix.join("public", imagePath));
        }
      }
      if (relPath.startsWith("assets/")) {
        sourceCandidates.push(`src/${relPath}`);
        const contentPrefix = document.relPath.match(/^(.*\/)?src\/content\//)?.[1] ?? "";
        sourceCandidates.push(posix.join(contentPrefix, "src", relPath));
      }
      let sourcePath: string | undefined;
      for (const candidate of sourceCandidates) {
        try {
          sourcePath = await realpath(resolvePath(sourceRoot, ...candidate.split("/")));
          break;
        } catch (error) {
          if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
        }
      }
      if (!sourcePath) {
        missingAssets.push({
          sourceName,
          pageRelPath: document.relPath,
          relPath,
          line: reference.line,
        });
        continue;
      }
      const withinRoot = relative(canonicalRoot, sourcePath);
      if (isAbsolute(withinRoot) || withinRoot === ".." || withinRoot.startsWith(`..${sep}`)) {
        throw new Error(
          `Asset reference "${relPath}" in "${sourceName}:${document.relPath}" resolves outside its source directory.`,
        );
      }
      if (!(await stat(sourcePath)).isFile()) {
        missingAssets.push({
          sourceName,
          pageRelPath: document.relPath,
          relPath,
          line: reference.line,
        });
        continue;
      }
      assets.push({
        sourceName,
        pageRelPath: document.relPath,
        relPath,
        sourcePath,
      });
    }
  }
  return { assets, missingAssets };
}

function sourceNameFromUrl(url: string): string {
  const path = url.startsWith("git@") ? (url.split(":").at(-1) ?? url) : new URL(url).pathname;
  return (
    path
      .split("/")
      .filter(Boolean)
      .at(-1)
      ?.replace(/\.git$/i, "") || "git-source"
  );
}

function missingAssetFinding(asset: RspressMissingAsset): Finding {
  const message = `Missing asset "${asset.relPath}".`;
  const id = createHash("sha256")
    .update(
      `asset/missing\0${asset.sourceName}\0${asset.pageRelPath}\0${asset.line}\0${asset.relPath}`,
    )
    .digest("hex")
    .slice(0, 8);
  return {
    id,
    rule: "asset/missing",
    severity: "warning",
    file: { source: asset.sourceName, relPath: asset.pageRelPath, line: asset.line },
    message,
  };
}

function pathsOverlap(left: string, right: string): boolean {
  const relativePath = relative(resolve(left), resolve(right));
  return (
    relativePath === "" ||
    (!isAbsolute(relativePath) && relativePath !== ".." && !relativePath.startsWith(`..${sep}`))
  );
}

function pathContains(parent: string, child: string): boolean {
  const relativePath = relative(resolve(parent), resolve(child));
  return (
    relativePath === "" ||
    (!isAbsolute(relativePath) && relativePath !== ".." && !relativePath.startsWith(`..${sep}`))
  );
}

async function ensureProjectCacheIgnore(
  cacheDir: string,
  containsUserData: boolean,
): Promise<void> {
  await mkdir(cacheDir, { recursive: true });
  const gitignorePath = join(cacheDir, ".gitignore");
  const contents = containsUserData
    ? `# Scanner Darkly local cache and generated site staging.\n/site/\n/sources/\n`
    : `# Scanner Darkly local cache and generated site staging.\n# Safe to delete; Darkly recreates this directory on the next run.\n*\n`;
  try {
    await writeFile(gitignorePath, contents, { flag: "wx", encoding: "utf8" });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") return;
    throw error;
  }
}

function sourceOverrides(sources: string[], ref: string, subdir: string): SourceOverride[] {
  return sources.map((url) => ({ url, ref, subdir }));
}

function configuredSources(
  config: Awaited<ReturnType<typeof loadConfig>>,
  overrides: SourceOverride[] = [],
  additionalExcludes: string[] = [],
) {
  const defaults = config.sources[0];
  const usedNames = new Set<string>();
  const sources =
    overrides.length > 0
      ? overrides.map((override) => {
          const baseName = sourceNameFromUrl(override.url);
          let name = baseName;
          let suffix = 2;
          while (usedNames.has(name)) {
            name = `${baseName}-${suffix}`;
            suffix += 1;
          }
          usedNames.add(name);
          return {
            name,
            label: undefined,
            url: override.url,
            path: undefined,
            ref: override.ref ?? "HEAD",
            subdir: override.subdir ?? ".",
            mount: overrides.length === 1 ? (defaults?.mount ?? "/") : `/${name}`,
            include: defaults?.include ?? ["**/*.md", "**/*.mdx"],
            exclude: defaults?.exclude ?? [
              "**/node_modules/**",
              "**/target/**",
              "**/test/**",
              "**/tests/**",
              "**/benches/**",
              "**/CHANGELOG*.md",
              "**/vendor/**",
            ],
            audience_defaults: defaults?.audience_defaults ?? [],
          };
        })
      : config.sources;
  if (additionalExcludes.length === 0) return sources;
  const excludePatterns = additionalExcludes.map(normalizeExcludePattern);
  return sources.map((source) => ({
    ...source,
    exclude: [...source.exclude, ...excludePatterns],
  }));
}

interface ExportSourceOptions {
  sources: string[];
  ref: string;
  subdir: string;
  exclude: string[];
  minReadmeWords?: number;
}

async function collectExportPages(
  configPath: string,
  options: ExportSourceOptions,
): Promise<{ config: Awaited<ReturnType<typeof loadConfig>>; pages: LlmExportPage[] }> {
  const { sources, ref, subdir, exclude, minReadmeWords } = options;
  if (sources.length === 0 && (ref !== "HEAD" || subdir !== ".")) {
    throw new Error("--ref and --subdir require --source.");
  }
  const absoluteConfigPath = resolve(configPath);
  const config = await loadRuntimeConfig(absoluteConfigPath);
  const configDirectory = dirname(absoluteConfigPath);
  const selectedSources = configuredSources(config, sourceOverrides(sources, ref, subdir), exclude);
  if (selectedSources.length === 0) {
    throw new Error(`No sources configured in ${absoluteConfigPath}.`);
  }
  const sourceCache = sourceCacheSettings(config);

  const pages: LlmExportPage[] = [];
  for (const configuredSource of selectedSources) {
    if (!configuredSource.url && !configuredSource.path) {
      throw new Error(`Source "${configuredSource.name}" has no repository URL or local path.`);
    }
    let sourceRoot: string;
    if (configuredSource.url) {
      sourceRoot = await resolveGitSource(
        configuredSource.url,
        configuredSource.ref,
        resolveSourceCacheDir(configDirectory, config.source_cache_dir),
        sourceCache.refresh,
        configuredSource.subdir,
        program.opts().nonInteractive === true || process.env.CI === "true",
        {
          include: configuredSource.include,
          exclude: configuredSource.exclude,
          cache: sourceCache.cache,
        },
      );
    } else {
      sourceRoot = resolve(configDirectory, configuredSource.path ?? "");
    }
    const root = resolve(sourceRoot, configuredSource.subdir);
    const rootRelative = relative(resolve(sourceRoot), root);
    if (isAbsolute(rootRelative) || rootRelative === ".." || rootRelative.startsWith(`..${sep}`)) {
      throw new Error(
        `Source "${configuredSource.name}" subdir must stay inside its repository: ${configuredSource.subdir}`,
      );
    }
    const rootInfo = await stat(root);
    if (!rootInfo.isDirectory()) {
      throw new Error(`Source "${configuredSource.name}" is not a directory: ${root}`);
    }
    const scanned = await scanLocalSource(root, configuredSource.include, configuredSource.exclude);
    const documents = filterShortReadmes(scanned, minReadmeWords ?? 0);
    for (const document of documents) {
      pages.push({
        sourceName: configuredSource.name,
        mount: configuredSource.mount,
        relPath: document.relPath,
        title: inferPageTitle(document.content, document.relPath),
        content: document.content,
        ...(configuredSource.url ? { sourceUrl: configuredSource.url } : {}),
      });
    }
  }
  return { config, pages };
}

interface ImpactSourceOptions {
  sources: string[];
  ref: string;
  subdir: string;
  exclude: string[];
}

async function collectImpactModel(configPath: string, options: ImpactSourceOptions) {
  const { sources, ref, subdir, exclude } = options;
  if (sources.length === 0 && (ref !== "HEAD" || subdir !== ".")) {
    throw new Error("--ref and --subdir require --source.");
  }
  const absoluteConfigPath = resolve(configPath);
  const config = await loadRuntimeConfig(absoluteConfigPath);
  const configDirectory = dirname(absoluteConfigPath);
  const selectedSources = configuredSources(config, sourceOverrides(sources, ref, subdir), exclude);
  if (selectedSources.length === 0) {
    throw new Error(`No sources configured in ${absoluteConfigPath}.`);
  }
  const groups = [];
  const documents = [];
  const sourceCache = sourceCacheSettings(config);
  for (const configuredSource of selectedSources) {
    if (!configuredSource.url && !configuredSource.path) {
      throw new Error(`Source "${configuredSource.name}" has no repository URL or local path.`);
    }
    let sourceRoot: string;
    if (configuredSource.url) {
      sourceRoot = await resolveGitSource(
        configuredSource.url,
        configuredSource.ref,
        resolveSourceCacheDir(configDirectory, config.source_cache_dir),
        sourceCache.refresh,
        configuredSource.subdir,
        program.opts().nonInteractive === true || process.env.CI === "true",
        {
          include: configuredSource.include,
          exclude: configuredSource.exclude,
          cache: sourceCache.cache,
        },
      );
    } else {
      sourceRoot = resolve(configDirectory, configuredSource.path ?? "");
    }
    const root = resolve(sourceRoot, configuredSource.subdir);
    const rootRelative = relative(resolve(sourceRoot), root);
    if (isAbsolute(rootRelative) || rootRelative === ".." || rootRelative.startsWith(`..${sep}`)) {
      throw new Error(
        `Source "${configuredSource.name}" subdir must stay inside its repository: ${configuredSource.subdir}`,
      );
    }
    const rootInfo = await stat(root);
    if (!rootInfo.isDirectory()) {
      throw new Error(`Source "${configuredSource.name}" is not a directory: ${root}`);
    }
    groups.push({
      name: configuredSource.name,
      artifacts: await detectArtifacts(root, configuredSource.exclude),
    });
    const scanned = await scanLocalSource(root, configuredSource.include, configuredSource.exclude);
    for (const document of scanned) {
      documents.push({
        sourceName: configuredSource.name,
        mount: configuredSource.mount,
        relPath: document.relPath,
        title: inferPageTitle(document.content, document.relPath),
        content: document.content,
      });
    }
  }
  return buildImpactModel(groups, documents);
}

function impactNodeLabel(node: ImpactNode): string {
  const location = node.path ? `${node.sourceName}:${node.path}` : node.sourceName;
  return `${node.kind} ${node.label} (${location})`;
}

async function readBundledSkill(): Promise<string> {
  const moduleDirectory = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(moduleDirectory, "..", "SKILL.md"),
    resolve(moduleDirectory, "..", "..", "..", "SKILL.md"),
  ];
  for (const candidate of candidates) {
    try {
      return await readFile(candidate, "utf8");
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    }
  }
  throw new Error("Could not locate the bundled SKILL.md file.");
}

function skillInstallTargets(options: { global?: boolean; target?: string }): string[] {
  if (options.target) {
    return [resolve(options.target, "scanner-darkly", "SKILL.md")];
  }
  if (options.global) {
    const home = homedir();
    return [".agents", ".claude", ".cursor", ".gemini", ".copilot"].map((directory) =>
      join(home, directory, "skills", "scanner-darkly", "SKILL.md"),
    );
  }
  return [resolve(process.cwd(), ".agents", "skills", "scanner-darkly", "SKILL.md")];
}

program
  .name("darkly")
  .description("Scan repositories and build a navigable documentation site.")
  .version("0.1.0")
  .configureHelp({
    styleTitle: (text) => chalk.bold.cyan(text),
    styleUsage: (text) => chalk.dim(text),
    styleCommandText: (text) => chalk.green(text),
    styleCommandDescription: (text) => chalk.dim(text),
    styleOptionText: (text) => chalk.yellow(text),
    styleOptionDescription: (text) => chalk.dim(text),
    styleSubcommandText: (text) => chalk.green(text),
    styleSubcommandDescription: (text) => chalk.dim(text),
  })
  .option("--timings", "print a per-stage build timing summary")
  .option("--non-interactive", "disable Git credential prompts")
  .option("--no-cache", "disable the persistent Git source cache")
  .option("--no-refresh", "reuse cached Git branches without fetching updates");

program.addHelpText(
  "before",
  `${chalk.bold.cyan(scannerDarklyWordmark)}\n${chalk.dim("Markdown docs, brought into focus")}\n\n`,
);

async function prepareSite(
  configPath: string,
  sourceOverride: SourceOverride[] = [],
  refreshGitSources = true,
  validateLinksOverride?: boolean,
  minReadmeWords = 0,
  outDir?: string,
  additionalExcludes: string[] = [],
  nonInteractive = program.opts().nonInteractive === true || process.env.CI === "true",
  allowDiagramPrompt = false,
) {
  const timer = new StageTimer(program.opts().timings === true);
  timer.start("configuration");
  const absoluteConfigPath = resolve(configPath);
  const config = await loadRuntimeConfig(absoluteConfigPath);
  const selectedSources = configuredSources(config, sourceOverride, additionalExcludes);
  if (selectedSources.length === 0) {
    throw new Error(`No sources configured in ${absoluteConfigPath}.`);
  }
  timer.end("configuration");

  const configDirectory = dirname(absoluteConfigPath);
  const sourceCache = sourceCacheSettings(config);
  const sources: { root: string; include: string[]; exclude: string[] }[] = [];
  const pages: RspressPage[] = [];
  const assets: RspressAsset[] = [];
  const missingAssets: RspressMissingAsset[] = [];
  const sourceArtifacts: SourceArtifacts[] = [];
  timer.start("source scanning");
  for (const source of selectedSources) {
    if (!source.url && !source.path) {
      throw new Error(`Source "${source.name}" has no repository URL or local path.`);
    }
    let sourceRoot: string;
    if (source.url) {
      try {
        sourceRoot = await resolveGitSource(
          source.url,
          source.ref,
          resolveSourceCacheDir(configDirectory, config.source_cache_dir),
          refreshGitSources && sourceCache.refresh,
          source.subdir,
          nonInteractive,
          {
            include: source.include,
            exclude: source.exclude,
            cache: sourceCache.cache,
          },
        );
      } catch (error) {
        throw new Error(
          `Could not prepare Git source "${source.name}": ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    } else {
      sourceRoot = resolve(configDirectory, source.path ?? "");
    }
    const root = resolve(sourceRoot, source.subdir);
    const rootRelative = relative(resolve(sourceRoot), root);
    if (isAbsolute(rootRelative) || rootRelative === ".." || rootRelative.startsWith(`..${sep}`)) {
      throw new Error(
        `Source "${source.name}" subdir must stay inside its repository: ${source.subdir}`,
      );
    }
    const rootInfo = await stat(root);
    if (!rootInfo.isDirectory()) {
      throw new Error(`Source "${source.name}" is not a directory: ${root}`);
    }
    const scannedDocuments = await scanLocalSource(root, source.include, source.exclude);
    sourceArtifacts.push({
      name: source.name,
      mount: source.mount,
      artifacts: await detectArtifacts(root, source.exclude),
    });
    const documents = filterShortReadmes(scannedDocuments, minReadmeWords);
    if (documents.length !== scannedDocuments.length) {
      console.log(
        `Skipped ${scannedDocuments.length - documents.length} short README page(s) from "${source.name}" (fewer than ${minReadmeWords} words).`,
      );
    }
    sources.push({ root, include: source.include, exclude: source.exclude });
    const audienceDefaults = source.audience_defaults;
    const sourceGit = await resolveGitMetadata(sourceRoot);
    const normalizedSubdir = source.subdir.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "") || ".";
    const canonicalGitRoot = sourceGit.root ? await realpath(sourceGit.root) : undefined;
    const localRoot = source.url ? undefined : (canonicalGitRoot ?? (await realpath(sourceRoot)));
    const sourcePages = await Promise.all(
      documents.map(async (document) => {
        const absolutePath = resolve(root, document.relPath);
        const resolvedPath = await realpath(absolutePath);
        const gitRelativePath = canonicalGitRoot
          ? relative(canonicalGitRoot, resolvedPath)
          : undefined;
        const sourcePath =
          gitRelativePath &&
          !isAbsolute(gitRelativePath) &&
          gitRelativePath !== ".." &&
          !gitRelativePath.startsWith(`..${sep}`)
            ? gitRelativePath.split(sep).join("/")
            : posix.normalize(posix.join(normalizedSubdir, document.relPath));
        return {
          ...document,
          sourceName: source.name,
          ...(source.label ? { sourceLabel: source.label } : {}),
          mount: source.mount,
          title: inferPageTitle(document.content, document.relPath),
          audience: resolveAudience(
            { ...document, audienceDefaults },
            { required: config.audience.required, fallback: config.audience.fallback },
          ).audience,
          audienceDefaults,
          ...(source.url ? { sourceUrl: source.url } : {}),
          sourceRef: source.ref,
          sourceSubdir: source.subdir,
          sourcePath,
          ...(sourceGit.commit ? { sourceCommit: sourceGit.commit } : {}),
          ...(!source.url ? { localPath: resolvedPath, ...(localRoot ? { localRoot } : {}) } : {}),
        };
      }),
    );
    if (config.viewer.target === "rspress") {
      const collectedAssets = await collectRspressAssets(root, source.name, sourcePages);
      assets.push(...collectedAssets.assets);
      missingAssets.push(...collectedAssets.missingAssets);
    }
    pages.push(...sourcePages);
  }
  timer.end("source scanning");

  timer.start("page processing");
  let enabledDiagrams = config.diagrams?.enabled;
  if (
    enabledDiagrams === undefined &&
    allowDiagramPrompt &&
    !nonInteractive &&
    process.stdin.isTTY &&
    process.stdout.isTTY
  ) {
    const selected = await promptForDiagramGenerators(sourceArtifacts, selectedSources.length);
    if (selected !== undefined) {
      enabledDiagrams = selected;
      await appendDiagramConfig(absoluteConfigPath, selected);
    }
  }
  if (enabledDiagrams && enabledDiagrams.length > 0) {
    const sourceMetadata = selectedSources.map((source) => ({
      name: source.name,
      mount: source.mount,
      ...(source.url ? { url: source.url } : {}),
    }));
    pages.push(
      ...createDiagramPages(
        enabledDiagrams,
        config.diagrams?.mount ?? "/architecture",
        sourceArtifacts,
        sourceMetadata,
        pages,
        config.viewer.target,
      ),
    );
  }

  for (const page of pages) {
    if (!page.audience) page.audience = config.audience.fallback;
  }

  pages.sort((left, right) => {
    const leftPath = `${left.mount}/${left.relPath}`;
    const rightPath = `${right.mount}/${right.relPath}`;
    return leftPath < rightPath ? -1 : leftPath > rightPath ? 1 : 0;
  });
  for (let index = 1; index < pages.length; index += 1) {
    const previous = pages[index - 1];
    const current = pages[index];
    if (
      previous &&
      current &&
      previous.mount === current.mount &&
      previous.relPath === current.relPath
    ) {
      throw new Error(
        `Sources "${previous.sourceName}" and "${current.sourceName}" both contain "${current.relPath}" at mount "${current.mount}".`,
      );
    }
  }

  const audience: AudienceViewConfig = {
    tabs: config.audience.tabs,
    required: config.audience.required,
    fallback: config.audience.fallback,
  };

  const localCacheDir = resolve(configDirectory, config.cache_dir);
  const cacheContainsUserData =
    pathContains(localCacheDir, configDirectory) ||
    sources.some((source) => pathContains(localCacheDir, source.root));
  await ensureProjectCacheIgnore(localCacheDir, cacheContainsUserData);
  timer.end("page processing");

  timer.start("viewer staging");
  if (config.viewer.target === "mdbook") {
    const siteDir = resolve(localCacheDir, "site/mdbook");
    await stageMdBook(siteDir, {
      title: config.site.title,
      pages,
      mdBookBinary: config.viewer.mdbook.binary,
      audience,
    });
    timer.end("viewer staging");
    return { config, siteDir, sources, port: config.viewer.rspress.port, timings: timer };
  }

  const siteDir = resolve(localCacheDir, "site/rspress");
  if (outDir) {
    if (
      pathsOverlap(siteDir, outDir) ||
      sources.some((source) => pathsOverlap(source.root, outDir))
    ) {
      throw new Error(
        "--output must not overlap the generated staging site or a source directory.",
      );
    }
    if (pathsOverlap(outDir, absoluteConfigPath)) {
      throw new Error("--output must not contain or overwrite the configuration file.");
    }
  }
  const auditFindings = [
    ...validateScannedPages(
      pages.map((page) => ({
        ...page,
        content: contentOutsideCodeFences(page.content),
        skipAudience: page.generated === true,
      })),
      {
        audience: {
          required: config.audience.required,
          fallback: config.audience.fallback,
        },
      },
    ).filter((finding) => finding.rule !== "asset/missing"),
    ...missingAssets.map(missingAssetFinding),
  ];
  await stageRspress(siteDir, {
    title: config.site.title,
    base: config.site.base,
    maxDepth: config.nav.max_depth,
    remoteSourceNames: selectedSources.flatMap((source) =>
      source.url ? [sourceNameFromUrl(source.url)] : [],
    ),
    transparentDirs: config.nav.transparent,
    collapseChains: config.nav.collapse_chains,
    validateLinks: validateLinksOverride ?? selectedSources.every((source) => !source.url),
    port: config.viewer.rspress.port,
    pages,
    assets,
    missingAssets,
    auditFindings,
    audience,
    ...(outDir ? { outDir } : {}),
  });
  timer.end("viewer staging");
  return { config, siteDir, sources, port: config.viewer.rspress.port, timings: timer };
}

async function startServer(
  configPath: string,
  portOverride?: number,
  sourceOverride: SourceOverride[] = [],
  validateLinksOverride?: boolean,
  minReadmeWords = 0,
  verbose = false,
  additionalExcludes: string[] = [],
): Promise<void> {
  const { siteDir, sources, port } = await prepareSite(
    configPath,
    sourceOverride,
    true,
    validateLinksOverride,
    minReadmeWords,
    undefined,
    additionalExcludes,
    undefined,
    true,
  );
  const portToUse = portOverride ?? port;
  if (!Number.isInteger(portToUse) || portToUse < 1 || portToUse > 65535) {
    throw new Error(`Invalid port "${portToUse}". Choose a value from 1 to 65535.`);
  }

  let pendingSync: NodeJS.Timeout | undefined;
  let syncing = false;
  let syncRequested = false;
  const sync = async () => {
    if (syncing) {
      syncRequested = true;
      return;
    }
    syncing = true;
    try {
      await prepareSite(
        configPath,
        sourceOverride,
        false,
        validateLinksOverride,
        minReadmeWords,
        undefined,
        additionalExcludes,
      );
      console.log("Updated staged documentation.");
    } catch (error) {
      console.error("Could not sync changed documentation:", error);
    } finally {
      syncing = false;
      if (syncRequested) {
        syncRequested = false;
        void sync();
      }
    }
  };

  const watchers = sources.map(({ root, exclude }) => {
    const isExcluded = exclude.map((pattern) => picomatch(pattern));
    const watcher = watch(root, {
      ignoreInitial: true,
      ignored: (path, stats) => {
        const relative = path.slice(root.length).replaceAll("\\", "/").replace(/^\/+/, "");
        const segments = relative.split("/");
        if (
          segments.some((segment) =>
            [".git", "node_modules", ".darkly", ".darkly-cache", "dist", "target"].includes(
              segment,
            ),
          )
        ) {
          return true;
        }
        if (isExcluded.some((match) => match(relative))) return true;
        return (
          stats?.isFile() === true && !/\.mdx?$/i.test(path) && !localAssetExtension.test(path)
        );
      },
    });
    watcher.on("all", (event, path) => {
      if (!["add", "change", "unlink"].includes(event)) return;
      if (!/\.mdx?$/i.test(path) && !localAssetExtension.test(path)) return;
      if (pendingSync) clearTimeout(pendingSync);
      pendingSync = setTimeout(() => void sync(), 150);
    });
    watcher.on("error", (error) => console.error(`Source watcher failed for ${root}:`, error));
    return watcher;
  });

  try {
    await Promise.all(
      watchers.map((watcher) => new Promise<void>((ready) => watcher.once("ready", ready))),
    );
    await prepareSite(
      configPath,
      sourceOverride,
      false,
      validateLinksOverride,
      minReadmeWords,
      undefined,
      additionalExcludes,
    );
    const config = await loadRuntimeConfig(configPath);
    if (config.viewer.target === "mdbook") {
      await runMdBook(siteDir, "serve", config.viewer.mdbook.binary, portToUse);
    } else {
      await runRspress(siteDir, "dev", {
        port: portToUse,
        verbose,
        onReady: (localUrl) => {
          const basePath = config.site.base.endsWith("/")
            ? config.site.base
            : `${config.site.base}/`;
          const url = new URL(basePath, localUrl).toString();
          console.log();
          console.log(chalk.bold.cyan(scannerDarklyWordmark));
          console.log(chalk.dim("Documentation, brought into focus."));
          console.log(`\n  ${chalk.green("➜")} ${chalk.dim("Local")} ${chalk.cyan(url)}\n`);
        },
      });
    }
  } finally {
    if (pendingSync) clearTimeout(pendingSync);
    await Promise.all(watchers.map((watcher) => watcher.close()));
  }
}

program
  .command("init")
  .description("Create a starter darkly.toml configuration")
  .option("-c, --config <file>", "configuration file to create", defaultConfigPath)
  .action(async ({ config: configPath }: { config: string }) => {
    try {
      const absoluteConfigPath = resolve(configPath);
      try {
        await stat(absoluteConfigPath);
        throw new Error(`Configuration already exists: ${absoluteConfigPath}`);
      } catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
      }
      const artifacts = await detectArtifacts(process.cwd(), [
        "**/.git/**",
        "**/.darkly/**",
        "**/.darkly-cache/**",
        "**/node_modules/**",
        "**/dist/**",
        "**/target/**",
        "**/vendor/**",
      ]);
      let enabled: DiagramGenerator[] = [];
      if (
        process.stdin.isTTY &&
        process.stdout.isTTY &&
        process.env.CI !== "true" &&
        program.opts().nonInteractive !== true
      ) {
        enabled =
          (await promptForDiagramGenerators([{ name: "local", mount: "/", artifacts }], 1)) ?? [];
      }
      const valueList = enabled.map((name) => JSON.stringify(name)).join(", ");
      const config = [
        "# Project-local generated staging/cache directory; Darkly adds .gitignore.",
        'cache_dir = ".darkly-cache"',
        "",
        "[site]",
        'title = "Engineering Docs"',
        'base = "/"',
        "",
        "[[sources]]",
        'name = "local"',
        'path = "."',
        'mount = "/"',
        "",
        "[diagrams]",
        `enabled = [${valueList}]`,
        'mount = "/architecture"',
        "",
      ].join("\n");
      await writeFile(absoluteConfigPath, config, { flag: "wx", encoding: "utf8" });
      console.log(`Created ${absoluteConfigPath}`);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  });

program
  .command("skill")
  .description("Manage Scanner Darkly agent skills")
  .command("install")
  .description("Install SKILL.md into project or global agent skill directories")
  .option("--global", "install into global agent skill directories")
  .option("--target <directory>", "install under a custom skills directory")
  .action(async ({ global: globalInstall, target }: { global?: boolean; target?: string }) => {
    try {
      const skill = await readBundledSkill();
      const destinations = skillInstallTargets({
        ...(globalInstall ? { global: globalInstall } : {}),
        ...(target ? { target } : {}),
      });
      for (const destination of destinations) {
        await mkdir(dirname(destination), { recursive: true });
        await writeFile(destination, skill, "utf8");
        console.log(`Installed Scanner Darkly skill at ${destination}`);
      }
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  });

program
  .command("config")
  .description("Inspect project configuration")
  .command("check")
  .description("Validate a darkly.toml file")
  .argument("[file]", "configuration file", "darkly.toml")
  .action(async (file: string) => {
    try {
      await loadConfig(file);
      console.log(`Configuration is valid: ${file}`);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  });

program
  .command("discover")
  .description("Generate reviewable [[sources]] candidates from catalogs or workspace repositories")
  .option("-c, --config <file>", "configuration file", defaultConfigPath)
  .option(
    "--catalog <file>",
    "service catalog file (YAML, JSON, or Backstage catalog) (repeatable)",
    collectOptionValue,
    [],
  )
  .option(
    "--workspace <directory>",
    "workspace folder containing Git repositories (repeatable)",
    collectOptionValue,
    [],
  )
  .option("--mount-prefix <path>", "prefix for suggested mounts", "/")
  .option("--write", "append new candidate sources to the configuration file")
  .option("--json", "emit candidates as JSON")
  .action(
    async ({
      config: configPath,
      catalog,
      workspace,
      mountPrefix,
      write,
      json,
    }: {
      config: string;
      catalog: string[];
      workspace: string[];
      mountPrefix: string;
      write?: boolean;
      json?: boolean;
    }) => {
      try {
        if (catalog.length === 0 && workspace.length === 0) {
          throw new Error("Specify at least one --catalog or --workspace.");
        }
        if (write && json) {
          throw new Error("Use either --write or --json.");
        }
        const absoluteConfigPath = resolve(configPath);
        const configDirectory = dirname(absoluteConfigPath);
        let configText = "";
        let existingConfig: ReturnType<typeof parseConfig> | undefined;
        try {
          configText = await readFile(absoluteConfigPath, "utf8");
          existingConfig = parseConfig(configText, absoluteConfigPath);
        } catch (error) {
          if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) {
            throw error;
          }
        }

        const result = await discoverSources(
          { catalogs: catalog, workspaces: workspace },
          {
            configDirectory,
            mountPrefix,
            ...(existingConfig ? { existing: existingConfig.sources } : {}),
          },
        );
        for (const warning of result.warnings) {
          console.error(`Warning: ${warning}`);
        }
        if (json) {
          console.log(JSON.stringify(result.sources, null, 2));
          return;
        }
        if (result.sources.length === 0) {
          console.log("No new sources discovered.");
          return;
        }

        const block = formatDiscoveredSourcesToml(result.sources);
        if (!write) {
          console.log(block);
          return;
        }
        const separator =
          configText.length === 0
            ? ""
            : configText.endsWith("\n\n")
              ? ""
              : configText.endsWith("\n")
                ? "\n"
                : "\n\n";
        const next = `${configText}${separator}${block}\n`;
        parseConfig(next, absoluteConfigPath);
        await mkdir(configDirectory, { recursive: true });
        await writeFile(absoluteConfigPath, next, "utf8");
        console.log(`Added ${result.sources.length} source(s) to ${absoluteConfigPath}`);
      } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      }
    },
  );

program
  .command("scan")
  .description("Scan and validate documentation without staging or starting a viewer")
  .option("-c, --config <file>", "configuration file", defaultConfigPath)
  .option(
    "--source <url>",
    "Git repository URL to scan instead of configured sources (repeatable)",
    collectOptionValue,
    [],
  )
  .option("--ref <ref>", "Git branch, tag, or commit to scan", "HEAD")
  .option("--subdir <path>", "repository subdirectory to scan", ".")
  .option(
    "--exclude <path-or-glob>",
    "exclude a source directory or glob (repeatable)",
    collectOptionValue,
    [],
  )
  .option("--validate-links", "validate links, anchors, and images")
  .option("--json", "emit findings as JSON")
  .option("--min-readme-words <count>", "omit short README pages", Number)
  .action(
    async ({
      config: configPath,
      source: sources,
      ref,
      subdir,
      exclude,
      validateLinks,
      json,
      minReadmeWords,
    }: {
      config: string;
      source: string[];
      ref: string;
      subdir: string;
      exclude: string[];
      validateLinks?: boolean;
      json?: boolean;
      minReadmeWords?: number;
    }) => {
      try {
        if (sources.length === 0 && (ref !== "HEAD" || subdir !== ".")) {
          throw new Error("--ref and --subdir require --source.");
        }
        const absoluteConfigPath = resolve(configPath);
        const config = await loadRuntimeConfig(absoluteConfigPath);
        const configDirectory = dirname(absoluteConfigPath);
        const selectedSources = configuredSources(
          config,
          sourceOverrides(sources, ref, subdir),
          exclude,
        );
        if (selectedSources.length === 0) {
          throw new Error(`No sources configured in ${absoluteConfigPath}.`);
        }
        const sourceCache = sourceCacheSettings(config);

        const pages: Array<{
          sourceName: string;
          mount: string;
          relPath: string;
          content: string;
          audienceDefaults?: readonly AudienceDefault[];
          sourceUrl?: string;
          sourceRef?: string;
          sourceSubdir?: string;
        }> = [];
        for (const configuredSource of selectedSources) {
          if (!configuredSource.url && !configuredSource.path) {
            throw new Error(
              `Source "${configuredSource.name}" has no repository URL or local path.`,
            );
          }
          let sourceRoot: string;
          if (configuredSource.url) {
            sourceRoot = await resolveGitSource(
              configuredSource.url,
              configuredSource.ref,
              resolveSourceCacheDir(configDirectory, config.source_cache_dir),
              sourceCache.refresh,
              configuredSource.subdir,
              program.opts().nonInteractive === true || process.env.CI === "true",
              {
                include: configuredSource.include,
                exclude: configuredSource.exclude,
                cache: sourceCache.cache,
              },
            );
          } else {
            sourceRoot = resolve(configDirectory, configuredSource.path ?? "");
          }
          const root = resolve(sourceRoot, configuredSource.subdir);
          const rootRelative = relative(resolve(sourceRoot), root);
          if (
            isAbsolute(rootRelative) ||
            rootRelative === ".." ||
            rootRelative.startsWith(`..${sep}`)
          ) {
            throw new Error(
              `Source "${configuredSource.name}" subdir must stay inside its repository: ${configuredSource.subdir}`,
            );
          }
          const scanned = await scanLocalSource(
            root,
            configuredSource.include,
            configuredSource.exclude,
          );
          const documents = filterShortReadmes(scanned, minReadmeWords ?? 0);
          for (const document of documents) {
            pages.push({
              sourceName: configuredSource.name,
              mount: configuredSource.mount,
              relPath: document.relPath,
              content: document.content,
              audienceDefaults: configuredSource.audience_defaults,
              ...(configuredSource.url ? { sourceUrl: configuredSource.url } : {}),
              sourceRef: configuredSource.ref,
              sourceSubdir: configuredSource.subdir,
            });
          }
        }

        const findings: Finding[] =
          (validateLinks ?? selectedSources.every((configuredSource) => !configuredSource.url))
            ? validateScannedPages(pages, {
                audience: {
                  required: config.audience.required,
                  fallback: config.audience.fallback,
                },
              })
            : [];
        if (json) {
          console.log(JSON.stringify(findings, null, 2));
        } else {
          for (const item of findings) {
            const location = `${item.file.relPath}${item.file.line ? `:${item.file.line}` : ""}`;
            console.error(
              `${item.severity.toUpperCase()} ${item.rule} ${location}: ${item.message}`,
            );
          }
          if (findings.length === 0) console.log("No findings.");
        }
        if (findings.some((item) => item.severity === "error")) process.exitCode = 1;
      } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      }
    },
  );

program
  .command("impact")
  .description("Show dependent packages, services, and documentation affected by a change")
  .argument("<target>", "package name, service name, source:name, or source path")
  .option("-c, --config <file>", "configuration file", defaultConfigPath)
  .option(
    "--source <url>",
    "Git repository URL to analyze instead of configured sources (repeatable)",
    collectOptionValue,
    [],
  )
  .option("--ref <ref>", "Git branch, tag, or commit to analyze", "HEAD")
  .option("--subdir <path>", "repository subdirectory to analyze", ".")
  .option(
    "--exclude <path-or-glob>",
    "exclude a source directory or glob (repeatable)",
    collectOptionValue,
    [],
  )
  .option("--json", "emit impact analysis as JSON")
  .action(
    async (
      target: string,
      {
        config: configPath,
        source: sources,
        ref,
        subdir,
        exclude,
        json,
      }: {
        config: string;
        source: string[];
        ref: string;
        subdir: string;
        exclude: string[];
        json?: boolean;
      },
    ) => {
      try {
        const model = await collectImpactModel(configPath, {
          sources,
          ref,
          subdir,
          exclude,
        });
        const result = queryImpact(model, target);
        if (result.targets.length === 0) {
          throw new Error(`No package, service, or source path matches "${target}".`);
        }
        if (json) {
          console.log(JSON.stringify(result, null, 2));
          return;
        }
        const lines = [`Impact for "${target}":`, "", `Targets (${result.targets.length}):`];
        for (const node of result.targets) lines.push(`  - ${impactNodeLabel(node)}`);
        if (result.directDependents.length > 0) {
          lines.push("", `Direct dependents (${result.directDependents.length}):`);
          for (const node of result.directDependents) lines.push(`  - ${impactNodeLabel(node)}`);
        } else {
          lines.push("", "Direct dependents: none");
        }
        if (result.transitiveDependents.length > 0) {
          lines.push("", `Indirect dependents (${result.transitiveDependents.length}):`);
          for (const node of result.transitiveDependents) {
            lines.push(`  - ${impactNodeLabel(node)}`);
          }
        } else {
          lines.push("", "Indirect dependents: none");
        }
        if (result.documents.length > 0) {
          lines.push("", `Documentation to review (${result.documents.length}):`);
          for (const document of result.documents) {
            lines.push(
              `  - ${document.sourceName}:${document.relPath} (${document.route}) [${document.reasons.join(", ")}]`,
            );
          }
        } else {
          lines.push("", "Documentation to review: none");
        }
        console.log(lines.join("\n"));
      } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      }
    },
  );

program
  .command("export")
  .description("Export scanned documentation in deterministic machine-readable formats")
  .option("-c, --config <file>", "configuration file", defaultConfigPath)
  .option("--llm", "write llms.txt and llms-full.txt")
  .option(
    "--source <url>",
    "Git repository URL to export instead of configured sources (repeatable)",
    collectOptionValue,
    [],
  )
  .option("--ref <ref>", "Git branch, tag, or commit to export", "HEAD")
  .option("--subdir <path>", "repository subdirectory to export", ".")
  .option(
    "--exclude <path-or-glob>",
    "exclude a source directory or glob (repeatable)",
    collectOptionValue,
    [],
  )
  .option(
    "--min-readme-words <count>",
    "omit README pages with fewer than this many prose words",
    Number,
  )
  .option("-o, --output <directory>", "directory for exported files", ".")
  .action(
    async ({
      config: configPath,
      llm,
      source: sources,
      ref,
      subdir,
      exclude,
      minReadmeWords,
      output,
    }: {
      config: string;
      llm?: boolean;
      source: string[];
      ref: string;
      subdir: string;
      exclude: string[];
      minReadmeWords?: number;
      output: string;
    }) => {
      try {
        if (!llm) {
          throw new Error("Specify --llm to export llms.txt and llms-full.txt.");
        }
        const { config, pages } = await collectExportPages(configPath, {
          sources,
          ref,
          subdir,
          exclude,
          ...(minReadmeWords !== undefined ? { minReadmeWords } : {}),
        });
        const result = generateLlmExport(pages, { title: config.site.title });
        const outputDirectory = resolve(output);
        await mkdir(outputDirectory, { recursive: true });
        const indexPath = join(outputDirectory, "llms.txt");
        const fullPath = join(outputDirectory, "llms-full.txt");
        await writeFile(indexPath, result.llmsTxt, "utf8");
        await writeFile(fullPath, result.llmsFullTxt, "utf8");
        console.log(`Exported ${pages.length} page(s):`);
        console.log(`  ${indexPath}`);
        console.log(`  ${fullPath}`);
      } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      }
    },
  );

program
  .command("clean")
  .description("Remove generated Darkly cache data")
  .option("-c, --config <file>", "configuration file", defaultConfigPath)
  .option("--sources", "remove cached Git source checkouts instead of the project cache")
  .action(async ({ config: configPath, sources }: { config: string; sources?: boolean }) => {
    try {
      const absoluteConfigPath = resolve(configPath);
      const config = await loadRuntimeConfig(absoluteConfigPath);
      const configDirectory = dirname(absoluteConfigPath);
      const cacheDir = sources
        ? resolveSourceCacheDir(configDirectory, config.source_cache_dir)
        : resolve(configDirectory, config.cache_dir);
      await rm(cacheDir, { recursive: true, force: true });
      console.log(`Removed ${cacheDir}`);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  });

program
  .command("build")
  .description("Stage local or Git Markdown sources and build the Rspress site")
  .option("-c, --config <file>", "configuration file", defaultConfigPath)
  .option("-v, --verbose", "show Rspress build output")
  .option("--no-open", "do not open a remote static build in the browser")
  .option("--output <directory>", "write the static site to this directory")
  .option(
    "--source <url>",
    "Git repository URL to scan instead of configured sources (repeatable)",
    collectOptionValue,
    [],
  )
  .option("--ref <ref>", "Git branch, tag, or commit to scan", "HEAD")
  .option("--subdir <path>", "repository subdirectory to scan", ".")
  .option(
    "--exclude <path-or-glob>",
    "exclude a source directory or glob (repeatable)",
    collectOptionValue,
    [],
  )
  .option("--validate-links", "validate links, anchors, and images in Git source Markdown")
  .option(
    "--min-readme-words <count>",
    "omit README pages with fewer than this many prose words",
    Number,
  )
  .action(
    async ({
      config: configPath,
      verbose,
      open,
      source: sources,
      ref,
      subdir,
      exclude,
      validateLinks,
      minReadmeWords,
      output,
    }: {
      config: string;
      verbose?: boolean;
      open?: boolean;
      source: string[];
      ref: string;
      subdir: string;
      exclude: string[];
      validateLinks?: boolean;
      minReadmeWords?: number;
      output?: string;
    }) => {
      let temporaryOutputDir: string | undefined;
      try {
        if (sources.length === 0 && (ref !== "HEAD" || subdir !== ".")) {
          throw new Error("--ref and --subdir require --source.");
        }
        const sourceOverride = sourceOverrides(sources, ref, subdir);
        const config = await loadRuntimeConfig(configPath);
        if (output && config.viewer.target !== "rspress") {
          throw new Error("--output is currently supported only for Rspress builds.");
        }
        const outputDir =
          output !== undefined
            ? resolve(output)
            : sourceOverride.length > 0 && config.viewer.target === "rspress"
              ? await mkdtemp(join(tmpdir(), "scanner-darkly-"))
              : undefined;
        if (output === undefined) temporaryOutputDir = outputDir;
        const started = Date.now();
        const timingsEnabled = program.opts().timings === true;
        const staticBuildTimer = new StageTimer(timingsEnabled);
        const spinnerEnabled = process.stderr.isTTY && verbose !== true;
        const { siteDir, timings } = await withSpinner(
          "Step 1/2: Scanning and staging documentation",
          () =>
            prepareSite(
              configPath,
              sourceOverride,
              true,
              validateLinks,
              minReadmeWords,
              outputDir,
              exclude,
            ),
          spinnerEnabled,
        );
        if (config.viewer.target === "mdbook") {
          await withSpinner(
            "Step 2/2: Building static site",
            () =>
              staticBuildTimer.measure("mdBook build", () =>
                runMdBook(siteDir, "build", config.viewer.mdbook.binary),
              ),
            spinnerEnabled,
          );
          if (timingsEnabled) {
            console.log(
              formatTimingSummary(
                [...timings.getEntries(), ...staticBuildTimer.getEntries()],
                Date.now() - started,
              ),
            );
          }
        } else {
          await withSpinner(
            "Step 2/2: Building static site",
            () =>
              staticBuildTimer.measure("Rspress build", () =>
                runRspress(siteDir, "build", { verbose: verbose === true }),
              ),
            spinnerEnabled,
          );
          temporaryOutputDir = undefined;
          const staticSiteDir = outputDir ?? resolve(siteDir, "doc_build");
          console.log();
          console.log(chalk.bold.cyan(scannerDarklyWordmark));
          console.log(chalk.dim("Documentation build complete."));
          console.log(`\n  ${chalk.dim("Static site")} ${chalk.cyan(staticSiteDir)}\n`);
          if (timingsEnabled) {
            console.log(
              formatTimingSummary(
                [...timings.getEntries(), ...staticBuildTimer.getEntries()],
                Date.now() - started,
              ),
            );
            console.log();
          }
          if (sourceOverride.length > 0 && open !== false && process.stdout.isTTY) {
            const previewSpinner = startSpinner("Starting static preview");
            try {
              const preview = await startRspressPreview(siteDir, config.site.base);
              previewSpinner.succeed();
              console.log(chalk.dim("Static preview is running."));
              console.log(
                `\n  ${chalk.green("➜")} ${chalk.dim("Local")} ${chalk.cyan(preview.url)}`,
              );
              console.log(
                `  ${chalk.dim("Press Ctrl+C or close this terminal to stop the preview.")}\n`,
              );
              void openInBrowser(preview.url).catch((error: unknown) => {
                console.error(
                  `Could not open the static preview in a browser: ${error instanceof Error ? error.message : String(error)}`,
                );
              });
              const stopSignals: NodeJS.Signals[] = ["SIGINT", "SIGTERM", "SIGHUP"];
              let stopping = false;
              const stopPreview = () => {
                stopping = true;
                void preview.stop();
              };
              for (const signal of stopSignals) process.once(signal, stopPreview);
              try {
                const exit = await preview.wait();
                if (!stopping && exit.code !== 0) {
                  throw new Error(
                    `Static preview exited ${exit.signal ? `from signal ${exit.signal}` : `with code ${exit.code}`}.`,
                  );
                }
                if (stopping) console.log(chalk.dim("\nStatic preview stopped."));
              } finally {
                for (const signal of stopSignals) process.off(signal, stopPreview);
              }
            } catch (error) {
              previewSpinner.fail();
              throw error;
            }
          }
        }
      } catch (error) {
        if (temporaryOutputDir) {
          await rm(temporaryOutputDir, { recursive: true, force: true });
        }
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      }
    },
  );

program
  .command("serve")
  .description("Stage local or Git Markdown sources and serve them with Rspress")
  .option("-c, --config <file>", "configuration file", defaultConfigPath)
  .option("-p, --port <port>", "port to serve on (overrides config)", Number)
  .option("-v, --verbose", "show Rspress development output")
  .option(
    "--source <url>",
    "Git repository URL to scan instead of configured sources (repeatable)",
    collectOptionValue,
    [],
  )
  .option("--ref <ref>", "Git branch, tag, or commit to scan", "HEAD")
  .option("--subdir <path>", "repository subdirectory to scan", ".")
  .option(
    "--exclude <path-or-glob>",
    "exclude a source directory or glob (repeatable)",
    collectOptionValue,
    [],
  )
  .option("--validate-links", "validate links, anchors, and images in Git source Markdown")
  .option(
    "--min-readme-words <count>",
    "omit README pages with fewer than this many prose words",
    Number,
  )
  .action(
    async ({
      config: configPath,
      port,
      verbose,
      source: sources,
      ref,
      subdir,
      exclude,
      validateLinks,
      minReadmeWords,
    }: {
      config: string;
      port?: number;
      verbose?: boolean;
      source: string[];
      ref: string;
      subdir: string;
      exclude: string[];
      validateLinks?: boolean;
      minReadmeWords?: number;
    }) => {
      try {
        if (sources.length === 0 && (ref !== "HEAD" || subdir !== ".")) {
          throw new Error("--ref and --subdir require --source.");
        }
        const sourceOverride = sourceOverrides(sources, ref, subdir);
        await startServer(
          configPath,
          port,
          sourceOverride,
          validateLinks,
          minReadmeWords,
          verbose,
          exclude,
        );
      } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      }
    },
  );

try {
  ensureSupportedNodeVersion();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

await program.parseAsync(process.argv);
