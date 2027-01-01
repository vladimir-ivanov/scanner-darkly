import { lstat, readFile, readdir, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { loadAll } from "js-yaml";

export interface DiscoveredSource {
  name: string;
  label?: string;
  url?: string;
  path?: string;
  ref?: string;
  subdir?: string;
  mount: string;
}

export interface DiscoveryExistingSource {
  name?: string | undefined;
  url?: string | undefined;
  path?: string | undefined;
  ref?: string | undefined;
  subdir?: string | undefined;
  mount?: string | undefined;
}

export interface DiscoveryInput {
  catalogs?: readonly string[];
  workspaces?: readonly string[];
}

export interface DiscoveryOptions {
  configDirectory?: string;
  mountPrefix?: string;
  existing?: readonly DiscoveryExistingSource[];
}

export interface DiscoveryResult {
  sources: DiscoveredSource[];
  warnings: string[];
}

interface RawCandidate {
  origin: string;
  name?: string;
  label?: string;
  url?: string;
  path?: string;
  ref?: string;
  subdir?: string;
  mount?: string;
}

interface CatalogContext {
  filePath: string;
  configDirectory: string;
  warnings: string[];
}

interface RepositoryLocation {
  url?: string;
  path?: string;
  ref?: string;
  subdir?: string;
}

const workspaceIgnoredDirectories = new Set([
  ".git",
  ".darkly",
  ".darkly-cache",
  "node_modules",
  "dist",
  "target",
  "vendor",
]);
const maxWorkspaceDepth = 4;

const acronyms = new Map([
  ["api", "API"],
  ["cli", "CLI"],
  ["db", "DB"],
  ["ml", "ML"],
  ["sdk", "SDK"],
  ["ui", "UI"],
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function firstString(record: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = stringValue(record[key]);
    if (value !== undefined) return value;
  }
  return undefined;
}

function displayLabel(value: string): string {
  const words = value
    .replace(/\.git$/i, "")
    .split(/[-_\s]+/)
    .filter(Boolean);
  if (words.length === 0) return value;
  return words
    .map(
      (word) =>
        acronyms.get(word.toLowerCase()) ??
        `${word.charAt(0).toUpperCase()}${word.slice(1).toLowerCase()}`,
    )
    .join(" ");
}

function slugifyName(value: string): string {
  return value
    .replace(/\.git$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[-_.]+|[-_.]+$/g, "")
    .replace(/-+/g, "-");
}

function suggestFolderName(folderName: string): string {
  let base = folderName.replace(/\.git$/i, "");
  let previous = "";
  while (base !== previous) {
    previous = base;
    base = base.replace(/[-_.\s]+(?:service|local|workspace)$/i, "");
  }
  const candidate = slugifyName(base);
  if (candidate) return candidate;
  return slugifyName(folderName) || "source";
}

function normalizeMountPath(value: string): string {
  const normalized = value.trim().replaceAll("\\", "/");
  const segments = normalized.split("/").filter(Boolean);
  if (segments.some((segment) => segment === "." || segment === "..")) {
    throw new Error(`Invalid mount path "${value}".`);
  }
  return segments.length > 0 ? `/${segments.join("/")}` : "/";
}

function suggestedMount(prefix: string | undefined, name: string): string {
  const normalizedPrefix = normalizeMountPath(prefix ?? "/");
  return normalizedPrefix === "/" ? `/${name}` : `${normalizedPrefix}/${name}`;
}

function normalizeSubdir(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const normalized = value
    .trim()
    .replaceAll("\\", "/")
    .replace(/^(?:\.\/)+/, "")
    .replace(/\/+$/, "");
  if (!normalized || normalized === ".") return undefined;
  if (
    normalized.startsWith("/") ||
    normalized.split("/").some((segment) => segment === "." || segment === "..")
  ) {
    throw new Error(`Invalid subdirectory "${value}".`);
  }
  return normalized;
}

function toPosixPath(path: string): string {
  return path.split(sep).join("/");
}

function sourcePathFromAbsolute(absolutePath: string, configDirectory: string): string {
  const relativePath = toPosixPath(relative(configDirectory, absolutePath));
  return relativePath || ".";
}

function decodePathSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function parseHttpLocation(value: string): RepositoryLocation {
  const parsed = new URL(value);
  const pathnameLower = parsed.pathname.toLowerCase();
  if (pathnameLower.includes("/_git/")) {
    const markerIndex = parsed.pathname.toLowerCase().indexOf("/_git/");
    const repositoryPath = parsed.pathname.slice(0, markerIndex + "/_git/".length);
    const remainder = parsed.pathname.slice(markerIndex + "/_git/".length).split("/")[0];
    if (remainder) parsed.pathname = `${repositoryPath}${remainder}`;
    parsed.searchParams.delete("path");
    parsed.searchParams.delete("version");
    parsed.search = "";
    parsed.hash = "";
    return { url: parsed.toString().replace(/\/+$/, "") };
  }

  const segments = parsed.pathname.split("/").filter(Boolean);
  const markerIndex = segments.findIndex((segment) => segment === "tree" || segment === "blob");
  if (markerIndex > 0) {
    const marker = segments[markerIndex];
    const repositoryEnd = segments[markerIndex - 1] === "-" ? markerIndex - 1 : markerIndex;
    if (repositoryEnd > 0 && marker) {
      const repositoryPath = segments.slice(0, repositoryEnd).join("/");
      const rawRef = segments[markerIndex + 1];
      const ref = rawRef ? decodePathSegment(rawRef) : undefined;
      const remainder = segments
        .slice(markerIndex + 2)
        .map(decodePathSegment)
        .join("/");
      parsed.pathname = `/${repositoryPath.replace(/\.git$/i, "")}`;
      parsed.search = "";
      parsed.hash = "";
      let subdir: string | undefined;
      if (marker === "tree") {
        subdir = remainder || undefined;
      } else if (marker === "blob" && remainder.includes("/")) {
        subdir = remainder.slice(0, remainder.lastIndexOf("/")) || undefined;
      }
      return {
        url: parsed.toString().replace(/\/+$/, ""),
        ...(ref ? { ref } : {}),
        ...(subdir ? { subdir } : {}),
      };
    }
  }

  if (parsed.hostname.toLowerCase().includes("bitbucket") && segments[2] === "src") {
    const repositoryPath = segments.slice(0, 2).join("/");
    const ref = segments[3] ? decodePathSegment(segments[3]) : undefined;
    const subdir = segments.slice(4).map(decodePathSegment).join("/");
    parsed.pathname = `/${repositoryPath.replace(/\.git$/i, "")}`;
    parsed.search = "";
    parsed.hash = "";
    return {
      url: parsed.toString().replace(/\/+$/, ""),
      ...(ref ? { ref } : {}),
      ...(subdir ? { subdir } : {}),
    };
  }

  parsed.pathname = parsed.pathname.replace(/\.git$/i, "").replace(/\/+$/, "");
  parsed.search = "";
  parsed.hash = "";
  return { url: parsed.toString().replace(/\/+$/, "") };
}

function parseAzureLocation(value: string): RepositoryLocation | undefined {
  const parsed = new URL(value);
  if (!parsed.pathname.toLowerCase().includes("/_git/")) return undefined;
  const markerIndex = parsed.pathname.toLowerCase().indexOf("/_git/");
  const repositoryPath = parsed.pathname.slice(0, markerIndex + "/_git/".length);
  const remainder = parsed.pathname.slice(markerIndex + "/_git/".length).split("/")[0];
  if (!remainder) return undefined;
  const rawPath = parsed.searchParams.get("path") ?? "";
  const rawVersion = parsed.searchParams.get("version") ?? "";
  const subdir = rawPath.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "") || undefined;
  const ref = rawVersion.replace(/^[A-Z]{2}/, "") || undefined;
  parsed.pathname = `${repositoryPath}${remainder.replace(/\.git$/i, "")}`;
  parsed.search = "";
  parsed.hash = "";
  return {
    url: parsed.toString().replace(/\/+$/, ""),
    ...(ref ? { ref } : {}),
    ...(subdir ? { subdir } : {}),
  };
}

function parseRepositoryLocation(location: string, baseDirectory: string): RepositoryLocation {
  let value = location.trim();
  if (value.startsWith("url:")) value = value.slice("url:".length).trim();
  else if (value.startsWith("file:")) value = value.slice("file:".length).trim();

  if (/^git@[^/:]+:.+/.test(value)) {
    return { url: value.replace(/\/+$/, "").replace(/\.git$/i, "") };
  }
  if (value.startsWith("file://")) {
    return { path: fileURLToPath(value) };
  }
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(value)) {
    const parsed = new URL(value);
    if (["http:", "https:"].includes(parsed.protocol)) {
      const azure = parseAzureLocation(value);
      if (azure) return azure;
      return parseHttpLocation(value);
    }
    return { url: value.replace(/\/+$/, "").replace(/\.git$/i, "") };
  }
  if (/^(?:https?:\/\/|ssh:\/\/)/i.test(value)) {
    return { url: value.replace(/\/+$/, "").replace(/\.git$/i, "") };
  }
  return { path: isAbsolute(value) ? value : resolve(baseDirectory, value) };
}

function parseCatalogLocation(
  location: string,
  context: CatalogContext,
  description: string,
): RepositoryLocation | undefined {
  try {
    return parseRepositoryLocation(location, dirname(context.filePath));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    context.warnings.push(
      `${context.filePath}: skipped ${description} with invalid location "${location}": ${message}`,
    );
    return undefined;
  }
}

function parseBackstageEntity(
  entity: Record<string, unknown>,
  context: CatalogContext,
): RawCandidate[] {
  const kind = stringValue(entity.kind)?.toLowerCase();
  const metadata = isRecord(entity.metadata) ? entity.metadata : undefined;
  if (!kind || !metadata) return [];
  const annotations = isRecord(metadata.annotations) ? metadata.annotations : undefined;
  const location =
    (annotations
      ? firstString(annotations, [
          "backstage.io/source-location",
          "backstage.io/managed-by-location",
        ])
      : undefined) ?? undefined;
  if (!location) {
    if (["component", "api", "system", "resource"].includes(kind)) {
      context.warnings.push(
        `${context.filePath}: skipped ${kind} "${stringValue(metadata.name) ?? "unnamed"}" without a source location.`,
      );
    }
    return [];
  }

  const locationValue = parseCatalogLocation(
    location,
    context,
    `${kind} "${stringValue(metadata.name) ?? "unnamed"}"`,
  );
  if (!locationValue) return [];
  const spec = isRecord(entity.spec) ? entity.spec : undefined;
  const profile = spec && isRecord(spec.profile) ? spec.profile : undefined;
  const explicitLabel =
    stringValue(metadata.title) ?? (profile ? stringValue(profile.displayName) : undefined);
  const explicitName = stringValue(metadata.name);
  const fallbackName =
    locationValue.url !== undefined
      ? basename(locationValue.url.replace(/\/+$/, ""))
      : locationValue.path !== undefined
        ? basename(locationValue.path)
        : undefined;
  const name = explicitName ?? fallbackName;

  return [
    {
      origin: context.filePath,
      ...(name ? { name } : {}),
      ...(explicitLabel ? { label: explicitLabel } : {}),
      ...(locationValue.url !== undefined ? { url: locationValue.url } : {}),
      ...(locationValue.path !== undefined
        ? { path: sourcePathFromAbsolute(locationValue.path, context.configDirectory) }
        : {}),
      ...(locationValue.ref !== undefined ? { ref: locationValue.ref } : {}),
      ...(locationValue.subdir !== undefined ? { subdir: locationValue.subdir } : {}),
    },
  ];
}

function parseSimpleLocationEntry(
  location: string,
  context: CatalogContext,
  description: string,
  name?: string,
): RawCandidate[] {
  const parsed = parseCatalogLocation(location, context, description);
  if (!parsed) return [];
  return [
    {
      origin: context.filePath,
      ...(name ? { name } : {}),
      ...(parsed.url !== undefined ? { url: parsed.url } : {}),
      ...(parsed.path !== undefined
        ? { path: sourcePathFromAbsolute(parsed.path, context.configDirectory) }
        : {}),
      ...(parsed.ref !== undefined ? { ref: parsed.ref } : {}),
      ...(parsed.subdir !== undefined ? { subdir: parsed.subdir } : {}),
    },
  ];
}

function parseSimpleEntry(
  entry: Record<string, unknown>,
  context: CatalogContext,
  description: string,
  fallbackName?: string,
): RawCandidate[] {
  const rawUrl = firstString(entry, [
    "url",
    "repo",
    "repository",
    "repository_url",
    "repositoryUrl",
    "git",
  ]);
  const rawPath = firstString(entry, ["path", "local", "local_path", "localPath"]);
  if (Boolean(rawUrl) === Boolean(rawPath)) {
    context.warnings.push(
      `${context.filePath}: ${description} must specify exactly one of url or path.`,
    );
    return [];
  }

  const parsedLocation = rawUrl ? parseCatalogLocation(rawUrl, context, description) : undefined;
  if (rawUrl && !parsedLocation) return [];
  const parsedPath = rawPath
    ? isAbsolute(rawPath)
      ? rawPath
      : resolve(dirname(context.filePath), rawPath)
    : parsedLocation?.path;
  const explicitName = firstString(entry, ["name", "id"]) ?? fallbackName;
  const explicitLabel = firstString(entry, ["label", "display_name", "displayName", "title"]);
  const explicitRef = firstString(entry, ["ref", "branch"]);
  const explicitSubdir = firstString(entry, [
    "subdir",
    "subdirectory",
    "docs",
    "docs_dir",
    "docsDir",
  ]);
  const mount = firstString(entry, ["mount", "mount_path", "mountPath"]);
  const ref = explicitRef ?? parsedLocation?.ref;
  const subdir = explicitSubdir ?? parsedLocation?.subdir;

  return [
    {
      origin: context.filePath,
      ...(explicitName ? { name: explicitName } : {}),
      ...(explicitLabel ? { label: explicitLabel } : {}),
      ...(parsedLocation?.url !== undefined ? { url: parsedLocation.url } : {}),
      ...(parsedPath !== undefined
        ? { path: sourcePathFromAbsolute(parsedPath, context.configDirectory) }
        : {}),
      ...(ref ? { ref } : {}),
      ...(subdir ? { subdir } : {}),
      ...(mount ? { mount } : {}),
    },
  ];
}

function parseSimpleEntries(
  value: readonly unknown[] | Record<string, unknown>,
  context: CatalogContext,
  key: string,
): RawCandidate[] {
  if (Array.isArray(value)) {
    return value.flatMap((entry, index) => {
      const description = `${key} entry ${index + 1}`;
      if (typeof entry === "string") {
        return parseSimpleLocationEntry(entry, context, description);
      }
      if (!isRecord(entry)) {
        context.warnings.push(`${context.filePath}: skipped non-object ${description}.`);
        return [];
      }
      return parseSimpleEntry(entry, context, description);
    });
  }
  return Object.entries(value).flatMap(([name, entry]) => {
    const description = `${key} "${name}"`;
    if (typeof entry === "string") {
      return parseSimpleLocationEntry(entry, context, description, name);
    }
    if (!isRecord(entry)) {
      context.warnings.push(`${context.filePath}: skipped non-object ${description}.`);
      return [];
    }
    return parseSimpleEntry(entry, context, description, name);
  });
}

function parseCatalogDocument(document: unknown, context: CatalogContext): RawCandidate[] {
  if (Array.isArray(document)) {
    return parseSimpleEntries(document, context, "catalog");
  }
  if (!isRecord(document)) return [];
  if (stringValue(document.apiVersion) && stringValue(document.kind)) {
    return parseBackstageEntity(document, context);
  }

  const listKeys = [
    "services",
    "sources",
    "repositories",
    "repos",
    "projects",
    "components",
    "packages",
    "entries",
  ] as const;
  let foundList = false;
  const candidates: RawCandidate[] = [];
  for (const key of listKeys) {
    const value = document[key];
    if (Array.isArray(value)) {
      foundList = true;
      candidates.push(...parseSimpleEntries(value, context, key));
    } else if (isRecord(value)) {
      foundList = true;
      candidates.push(...parseSimpleEntries(value, context, key));
    }
  }
  if (foundList) return candidates;
  if (firstString(document, ["url", "repo", "repository", "repository_url", "path"])) {
    return parseSimpleEntry(document, context, "source entry");
  }
  context.warnings.push(
    `${context.filePath}: no services, sources, repositories, repos, projects, components, packages, or entries list found.`,
  );
  return [];
}

async function readCatalog(filePath: string, context: CatalogContext): Promise<RawCandidate[]> {
  const content = await readFile(filePath, "utf8");
  let documents: unknown[];
  try {
    documents = loadAll(content);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${filePath}: invalid YAML or JSON: ${message}`);
  }
  return documents.flatMap((document) => parseCatalogDocument(document, context));
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
    throw error;
  }
}

async function findWorkspaceRepositories(directory: string, depth: number): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const repositories: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith(".") || workspaceIgnoredDirectories.has(entry.name)) continue;
    const candidate = join(directory, entry.name);
    if (await pathExists(join(candidate, ".git"))) {
      repositories.push(candidate);
    } else if (depth < maxWorkspaceDepth) {
      repositories.push(...(await findWorkspaceRepositories(candidate, depth + 1)));
    }
  }
  return repositories;
}

async function discoverWorkspaceRepositories(directory: string): Promise<string[]> {
  const info = await stat(directory);
  if (!info.isDirectory()) {
    throw new Error(`Workspace path is not a directory: ${directory}`);
  }
  if (await pathExists(join(directory, ".git"))) return [directory];

  const repositories = await findWorkspaceRepositories(directory, 0);
  repositories.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
  return repositories;
}

function workspaceCandidate(repositoryPath: string, configDirectory: string): RawCandidate {
  const folderName = basename(repositoryPath);
  const name = suggestFolderName(folderName);
  return {
    origin: repositoryPath,
    name,
    label: displayLabel(name),
    path: sourcePathFromAbsolute(repositoryPath, configDirectory),
  };
}

function normalizeUrlKey(url: string): string {
  const trimmed = url
    .trim()
    .replace(/\/+$/, "")
    .replace(/\.git$/i, "");
  try {
    const parsed = new URL(trimmed);
    parsed.hash = "";
    parsed.search = "";
    parsed.pathname = parsed.pathname.replace(/\.git$/i, "").replace(/\/+$/, "");
    return parsed.toString().replace(/\/+$/, "").toLowerCase();
  } catch {
    return trimmed.toLowerCase();
  }
}

function sourceLocationKey(
  source: DiscoveryExistingSource,
  configDirectory: string,
): string | undefined {
  const subdir = normalizeSubdirKey(source.subdir);
  const ref = normalizeRefKey(source.ref);
  if (source.url) return `url:${normalizeUrlKey(source.url)}|${subdir}|${ref}`;
  if (source.path) {
    return `path:${resolve(configDirectory, source.path)}|${subdir}|${ref}`;
  }
  return undefined;
}

function normalizeRefKey(ref: string | undefined): string {
  const normalized = ref?.trim();
  return normalized && normalized !== "HEAD" ? normalized : "HEAD";
}

function normalizeSubdirKey(subdir: string | undefined): string {
  if (!subdir) return ".";
  const normalized = subdir
    .trim()
    .replaceAll("\\", "/")
    .replace(/^\.\/+/, "")
    .replace(/\/+$/, "");
  return normalized || ".";
}

function uniqueName(baseName: string, usedNames: Set<string>): string {
  const base = slugifyName(baseName) || "source";
  let name = base;
  let suffix = 2;
  while (usedNames.has(name)) {
    name = `${base}-${suffix}`;
    suffix += 1;
  }
  usedNames.add(name);
  return name;
}

function uniqueMount(baseMount: string, usedMounts: Set<string>): string {
  if (!usedMounts.has(baseMount)) return baseMount;
  let suffix = 2;
  let mount = `${baseMount}-${suffix}`;
  while (usedMounts.has(mount)) {
    suffix += 1;
    mount = `${baseMount}-${suffix}`;
  }
  return mount;
}

function tryNormalizeMountPath(value: string): string | undefined {
  try {
    return normalizeMountPath(value);
  } catch {
    return undefined;
  }
}

function nameFromLocation(source: { url?: string; path?: string }): string | undefined {
  if (source.url) {
    const trimmed = source.url.replace(/\/+$/, "").replace(/\.git$/i, "");
    const last = trimmed.split(/[/:]/).filter(Boolean).at(-1);
    if (last) return suggestFolderName(last);
  }
  if (source.path) return suggestFolderName(basename(source.path));
  return undefined;
}

export async function discoverSources(
  input: DiscoveryInput,
  options: DiscoveryOptions = {},
): Promise<DiscoveryResult> {
  const configDirectory = resolve(options.configDirectory ?? ".");
  const mountPrefix = options.mountPrefix ?? "/";
  normalizeMountPath(mountPrefix);

  const warnings: string[] = [];
  const rawCandidates: RawCandidate[] = [];

  for (const catalog of input.catalogs ?? []) {
    const filePath = resolve(catalog);
    rawCandidates.push(...(await readCatalog(filePath, { filePath, configDirectory, warnings })));
  }

  for (const workspace of input.workspaces ?? []) {
    const directory = resolve(workspace);
    const repositories = await discoverWorkspaceRepositories(directory);
    if (repositories.length === 0) {
      warnings.push(`${workspace}: no Git repositories found.`);
      continue;
    }
    for (const repository of repositories) {
      rawCandidates.push(workspaceCandidate(repository, configDirectory));
    }
  }

  const usedNames = new Set<string>();
  const usedMounts = new Set<string>();
  const seenLocations = new Set<string>();
  for (const existing of options.existing ?? []) {
    if (existing.name) usedNames.add(existing.name);
    if (existing.mount) {
      const mount = tryNormalizeMountPath(existing.mount);
      if (mount) usedMounts.add(mount);
    }
    const key = sourceLocationKey(existing, configDirectory);
    if (key) seenLocations.add(key);
  }

  const sources: DiscoveredSource[] = [];
  for (const raw of rawCandidates) {
    try {
      const locationKey = sourceLocationKey(raw, configDirectory);
      if (locationKey && seenLocations.has(locationKey)) continue;
      if (Boolean(raw.url) === Boolean(raw.path)) {
        warnings.push(`${raw.origin}: skipped source with invalid location.`);
        continue;
      }
      const rawName = raw.name ?? nameFromLocation(raw);
      if (!rawName) {
        warnings.push(`${raw.origin}: skipped source without a name or location.`);
        continue;
      }
      const normalizedSubdir = normalizeSubdir(raw.subdir);
      const ref = raw.ref && raw.ref !== "HEAD" ? raw.ref : undefined;
      const requestedMount = raw.mount ? normalizeMountPath(raw.mount) : undefined;
      if (requestedMount && usedMounts.has(requestedMount)) {
        warnings.push(
          `${raw.origin}: skipped source "${rawName}" with duplicate mount "${requestedMount}".`,
        );
        continue;
      }
      const name = uniqueName(rawName, usedNames);
      const label = raw.label?.trim() || displayLabel(name);
      const mount = requestedMount ?? uniqueMount(suggestedMount(mountPrefix, name), usedMounts);
      if (locationKey) seenLocations.add(locationKey);
      usedMounts.add(mount);
      const source: DiscoveredSource = {
        name,
        mount,
        ...(label !== name ? { label } : {}),
        ...(raw.url !== undefined ? { url: raw.url } : {}),
        ...(raw.path !== undefined ? { path: raw.path } : {}),
        ...(ref !== undefined ? { ref } : {}),
        ...(normalizedSubdir !== undefined ? { subdir: normalizedSubdir } : {}),
      };
      sources.push(source);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      warnings.push(`${raw.origin}: skipped source: ${message}`);
    }
  }

  return { sources, warnings };
}

export function formatDiscoveredSourcesToml(sources: readonly DiscoveredSource[]): string {
  return sources
    .map((source) => {
      const lines = ["[[sources]]", `name = ${JSON.stringify(source.name)}`];
      if (source.label !== undefined) lines.push(`label = ${JSON.stringify(source.label)}`);
      if (source.url !== undefined) lines.push(`url = ${JSON.stringify(source.url)}`);
      if (source.path !== undefined) lines.push(`path = ${JSON.stringify(source.path)}`);
      if (source.ref !== undefined) lines.push(`ref = ${JSON.stringify(source.ref)}`);
      if (source.subdir !== undefined) lines.push(`subdir = ${JSON.stringify(source.subdir)}`);
      lines.push(`mount = ${JSON.stringify(source.mount)}`);
      return lines.join("\n");
    })
    .join("\n\n");
}
