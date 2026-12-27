import { posix } from "node:path";

export interface LinkablePage {
  sourceName: string;
  mount: string;
  relPath: string;
}

export interface PageLinkIndex<T extends LinkablePage = LinkablePage> {
  readonly pages: Map<string, T>;
  readonly sources: Set<string>;
  readonly sourceNames: string[];
}

export interface SourceLinkReference {
  sourceName: string;
  path: string;
  query?: string;
  anchor?: string;
}

export type SourceLinkResolution<T extends LinkablePage = LinkablePage> =
  | { status: "resolved"; page: T; reference: SourceLinkReference }
  | { status: "unknown-source"; reference: SourceLinkReference }
  | { status: "missing"; reference: SourceLinkReference }
  | {
      status: "invalid";
      reference: SourceLinkReference;
      reason: "invalid-encoding" | "unsafe-path";
    };

export type ResolvedSourceLink<T extends LinkablePage = LinkablePage> = Extract<
  SourceLinkResolution<T>,
  { status: "resolved" }
>;

export function mountedPageRoute(page: Pick<LinkablePage, "mount" | "relPath">): string {
  const mount = page.mount.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
  const relPath = page.relPath.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
  const stagedPath = relPath
    .replace(/(^|\/)README(?=\.mdx?$)/i, "$1index")
    .replace(/\.mdx?$/i, "")
    .replace(/(^|\/)index$/i, "");
  const route = [mount, stagedPath.replace(/^\/+|\/+$/g, "")].filter(Boolean).join("/");
  return route ? `/${route}/` : "/";
}

function pageKey(sourceName: string, relPath: string): string {
  return `${sourceName}\0${relPath}`;
}

export function createPageLinkIndex<T extends LinkablePage>(pages: readonly T[]): PageLinkIndex<T> {
  const indexedPages = new Map<string, T>();
  const sources = new Set<string>();
  for (const page of pages) {
    indexedPages.set(pageKey(page.sourceName, page.relPath), page);
    sources.add(page.sourceName);
  }
  return {
    pages: indexedPages,
    sources,
    sourceNames: [...sources].sort(
      (left, right) => right.length - left.length || left.localeCompare(right),
    ),
  };
}

function decodeUriComponent(value: string): string | undefined {
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}

function normalizeSourcePath(value: string): string | undefined {
  const normalized = posix.normalize(value.replaceAll("\\", "/").replace(/^\/+/, ""));
  if (normalized === ".." || normalized.startsWith("../") || posix.isAbsolute(normalized)) {
    return undefined;
  }
  if (normalized === ".") return "";
  return normalized.replace(/\/+$/, "");
}

function linkPathCandidates(path: string): string[] {
  if (!path) return ["README.md", "README.mdx", "index.md", "index.mdx"];
  if (/\.mdx?$/i.test(path)) return [path];
  if (/\.[a-z\d]+$/i.test(path)) return [path];
  return [
    path,
    `${path}/README.md`,
    `${path}/README.mdx`,
    `${path}.md`,
    `${path}.mdx`,
    `${path}/index.md`,
    `${path}/index.mdx`,
  ];
}

export function resolveSourceLink<T extends LinkablePage>(
  destination: string,
  index: PageLinkIndex<T>,
): SourceLinkResolution<T> | undefined {
  if (!/^source:/i.test(destination)) return undefined;
  const rawTarget = destination.slice("source:".length);
  const hashIndex = rawTarget.indexOf("#");
  const beforeAnchor = hashIndex === -1 ? rawTarget : rawTarget.slice(0, hashIndex);
  const anchor = hashIndex === -1 ? undefined : rawTarget.slice(hashIndex + 1);
  const queryIndex = beforeAnchor.indexOf("?");
  const encodedPath = queryIndex === -1 ? beforeAnchor : beforeAnchor.slice(0, queryIndex);
  const query = queryIndex === -1 ? undefined : beforeAnchor.slice(queryIndex);
  const decodedTarget = decodeUriComponent(encodedPath);
  if (decodedTarget === undefined) {
    return {
      status: "invalid",
      reason: "invalid-encoding",
      reference: { sourceName: "", path: "" },
    };
  }

  const normalizedTarget = decodedTarget.replaceAll("\\", "/").replace(/^\/+/, "");
  const matchedSource = index.sourceNames.find(
    (name) => normalizedTarget === name || normalizedTarget.startsWith(`${name}/`),
  );
  let sourceName: string;
  let pathPart: string;
  if (matchedSource) {
    sourceName = matchedSource;
    pathPart = normalizedTarget.slice(matchedSource.length).replace(/^\/+/, "");
  } else {
    const slashIndex = normalizedTarget.indexOf("/");
    sourceName = slashIndex === -1 ? normalizedTarget : normalizedTarget.slice(0, slashIndex);
    pathPart = slashIndex === -1 ? "" : normalizedTarget.slice(slashIndex + 1);
  }
  if (!sourceName) {
    return {
      status: "invalid",
      reason: "unsafe-path",
      reference: { sourceName: "", path: pathPart },
    };
  }

  const reference: SourceLinkReference = {
    sourceName,
    path: pathPart,
    ...(query !== undefined ? { query } : {}),
    ...(anchor !== undefined ? { anchor } : {}),
  };
  if (!index.sources.has(sourceName)) return { status: "unknown-source", reference };

  const normalizedPath = normalizeSourcePath(pathPart);
  if (normalizedPath === undefined) {
    return { status: "invalid", reason: "unsafe-path", reference };
  }
  for (const candidate of linkPathCandidates(normalizedPath)) {
    const page = index.pages.get(pageKey(sourceName, candidate));
    if (page) return { status: "resolved", page, reference };
  }
  return { status: "missing", reference };
}

function rewriteLine<T extends LinkablePage>(
  line: string,
  index: PageLinkIndex<T>,
  rewrite: (resolution: ResolvedSourceLink<T>) => string | undefined,
): string {
  const fragments = line.split(/(`+[^`]*`+)/g);
  return fragments
    .map((fragment, fragmentIndex) => {
      if (fragmentIndex % 2 === 1) return fragment;
      return fragment.replace(
        /(!?\[[^\]]*\]\(\s*)(<[^>]+>|[^)\s]+)(\s*(?:"[^"]*"|'[^']*')?\s*\))/g,
        (match, prefix: string, destination: string, suffix: string) => {
          if (prefix.startsWith("!")) return match;
          const reference =
            destination.startsWith("<") && destination.endsWith(">")
              ? destination.slice(1, -1)
              : destination;
          const resolution = resolveSourceLink(reference, index);
          if (!resolution || resolution.status !== "resolved") return match;
          const rewritten = rewrite(resolution);
          return rewritten === undefined ? match : `${prefix}${rewritten}${suffix}`;
        },
      );
    })
    .join("");
}

export function rewriteSourceLinks<T extends LinkablePage>(
  content: string,
  linkIndex: PageLinkIndex<T>,
  rewrite: (resolution: ResolvedSourceLink<T>) => string | undefined,
): string {
  const parts = content.split(/(\r?\n)/);
  let openFence: string | undefined;
  return parts
    .map((part, partIndex) => {
      if (partIndex % 2 === 1) return part;
      const marker = part.match(/^\s*(`{3,}|~{3,})/)?.[1];
      if (marker) {
        if (!openFence) openFence = marker;
        else if (marker[0] === openFence[0] && marker.length >= openFence.length) {
          openFence = undefined;
        }
        return part;
      }
      return openFence ? part : rewriteLine(part, linkIndex, rewrite);
    })
    .join("");
}

export function appendSourceLinkSuffix(reference: SourceLinkReference): string {
  return `${reference.query ?? ""}${reference.anchor !== undefined ? `#${reference.anchor}` : ""}`;
}
