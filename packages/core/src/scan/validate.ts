import { posix, relative, sep } from "node:path";
import {
  audienceFinding,
  resolveAudience,
  type AudienceDefault,
  type AudienceId,
} from "../audience.js";
import { createPageLinkIndex, resolveSourceLink } from "../links.js";
import { findMissingMdxComponents } from "./mdx.js";

export interface Finding {
  id: string;
  rule: string;
  severity: "error" | "warning" | "info";
  file: { source: string; relPath: string; line?: number };
  message: string;
}

export interface ValidationOptions {
  audience?: {
    required?: boolean;
    fallback?: AudienceId;
  };
}

export interface ValidationPage {
  sourceName: string;
  mount: string;
  relPath: string;
  content: string;
  audienceDefaults?: readonly AudienceDefault[];
  skipAudience?: boolean;
}

function headingSlug(text: string): string {
  return text
    .replace(/<[^>]*>/g, "")
    .replace(/[`*_~]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{Emoji_Presentation}\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");
}

function lineNumber(content: string, index: number): number {
  return content.slice(0, index).split(/\r?\n/).length;
}

function stableFindingId(
  rule: string,
  source: string,
  relPath: string,
  line: number | undefined,
  detail: string,
): string {
  let hash = 0;
  for (const character of `${rule}\0${source}\0${relPath}\0${line ?? ""}\0${detail}`) {
    hash = (hash * 31 + character.codePointAt(0)!) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function finding(
  rule: string,
  page: ValidationPage,
  line: number,
  message: string,
  severity: Finding["severity"] = "error",
): Finding {
  return {
    id: stableFindingId(rule, page.sourceName, page.relPath, line, message),
    rule,
    severity,
    file: { source: page.sourceName, relPath: page.relPath, line },
    message,
  };
}

export function validateScannedPages(
  pages: ValidationPage[],
  options: ValidationOptions = {},
): Finding[] {
  const findings: Finding[] = [];
  const exactKeys = new Map(pages.map((page) => [`${page.sourceName}\0${page.relPath}`, page]));
  const linkIndex = createPageLinkIndex(pages);
  const routes = new Map<string, string>();

  for (const page of pages) {
    const relDirectory = posix.dirname(page.relPath);
    const isIndex = /^(?:README|index)\.mdx?$/i.test(posix.basename(page.relPath));
    const route = posix.join(
      page.mount.replaceAll("\\", "/").replace(/^\/|\/$/g, ""),
      isIndex ? relDirectory : relDirectory,
      isIndex ? "" : posix.basename(page.relPath).replace(/\.mdx?$/i, ""),
    );
    routes.set(`${page.sourceName}\0${page.relPath}`, `/${route.replace(/^\/+/, "")}/`);
  }

  for (const page of pages) {
    const slugCounts = new Map<string, number>();
    for (const match of page.content.matchAll(/^#{1,6}\s+(.+?)\s*#*\s*$/gm)) {
      const index = match.index ?? 0;
      const base = headingSlug(match[1] ?? "");
      if (!base) continue;
      const seen = slugCounts.get(base) ?? 0;
      slugCounts.set(base, seen + 1);
      void lineNumber(page.content, index);
    }

    for (const match of page.content.matchAll(
      /(!?\[[^\]]*\])\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g,
    )) {
      const rawDestination = match[2] ?? "";
      if (!rawDestination) continue;
      const sourceLink = match[0].startsWith("!")
        ? undefined
        : resolveSourceLink(rawDestination, linkIndex);
      if (sourceLink) {
        const line = lineNumber(page.content, match.index ?? 0);
        if (sourceLink.status === "invalid") {
          findings.push(
            finding(
              "link/broken",
              page,
              line,
              `Invalid cross-source link "${rawDestination}"${
                sourceLink.reason === "unsafe-path" ? ": path escapes its source." : "."
              }`,
            ),
          );
        } else if (sourceLink.status === "unknown-source") {
          findings.push(
            finding(
              "link/broken",
              page,
              line,
              `Broken cross-source link "${rawDestination}": unknown source "${sourceLink.reference.sourceName}".`,
            ),
          );
        } else if (sourceLink.status === "missing") {
          findings.push(
            finding("link/broken", page, line, `Broken cross-source link "${rawDestination}".`),
          );
        } else if (sourceLink.reference.anchor) {
          const anchor = sourceLink.reference.anchor;
          const targetAnchors = new Set<string>();
          const seen = new Map<string, number>();
          for (const heading of sourceLink.page.content.matchAll(/^#{1,6}\s+(.+?)\s*#*\s*$/gm)) {
            const base = headingSlug(heading[1] ?? "");
            if (!base) continue;
            const duplicate = seen.get(base) ?? 0;
            seen.set(base, duplicate + 1);
            targetAnchors.add(duplicate === 0 ? base : `${base}-${duplicate + 1}`);
          }
          if (!targetAnchors.has(headingSlug(anchor))) {
            findings.push(
              finding(
                "anchor/missing",
                page,
                line,
                `Missing anchor "#${anchor}" in "${sourceLink.page.sourceName}:${sourceLink.page.relPath}".`,
              ),
            );
          }
        }
        continue;
      }
      if (/^[a-z][a-z\d+.-]*:/i.test(rawDestination) || rawDestination.startsWith("//")) {
        continue;
      }
      const [pathPart, ...anchorParts] = rawDestination.split("#");
      const anchor = anchorParts.join("#");
      const index = match.index ?? 0;
      const line = lineNumber(page.content, index);

      if (rawDestination.startsWith("#")) {
        const targetSlug = headingSlug(anchor);
        const headingSlugs = new Set<string>();
        const seen = new Map<string, number>();
        for (const heading of page.content.matchAll(/^#{1,6}\s+(.+?)\s*#*\s*$/gm)) {
          const base = headingSlug(heading[1] ?? "");
          if (!base) continue;
          const duplicate = seen.get(base) ?? 0;
          seen.set(base, duplicate + 1);
          headingSlugs.add(duplicate === 0 ? base : `${base}-${duplicate + 1}`);
        }
        if (!headingSlugs.has(targetSlug)) {
          findings.push(finding("anchor/missing", page, line, `Missing anchor "#${anchor}".`));
        }
        continue;
      }

      if (!pathPart) continue;
      const rootRelativePath = pathPart.startsWith("/");
      const resolved = rootRelativePath
        ? posix.normalize(pathPart.replace(/^\/+/, ""))
        : posix.normalize(posix.join(posix.dirname(page.relPath), pathPart));
      if (resolved === ".." || resolved.startsWith("../")) continue;

      const withMarkdownExtension = /\.[a-z\d]+$/i.test(resolved) ? resolved : `${resolved}.md`;
      const candidates = [
        resolved,
        resolved.replace(/\/$/, "/README.md"),
        withMarkdownExtension,
        resolved.replace(/\/$/, "/index.md"),
      ];
      const target = candidates.find((candidate) =>
        exactKeys.has(`${page.sourceName}\0${candidate}`),
      );

      if (/\.mdx?$/i.test(pathPart) || !pathPart.includes(".")) {
        if (!target) {
          if (rootRelativePath) continue;
          findings.push(finding("link/broken", page, line, `Broken link "${rawDestination}".`));
        } else if (anchor) {
          const targetPage = exactKeys.get(`${page.sourceName}\0${target}`);
          if (targetPage) {
            const targetAnchors = new Set<string>();
            const seen = new Map<string, number>();
            for (const heading of targetPage.content.matchAll(/^#{1,6}\s+(.+?)\s*#*\s*$/gm)) {
              const base = headingSlug(heading[1] ?? "");
              if (!base) continue;
              const duplicate = seen.get(base) ?? 0;
              seen.set(base, duplicate + 1);
              targetAnchors.add(duplicate === 0 ? base : `${base}-${duplicate + 1}`);
            }
            if (!targetAnchors.has(headingSlug(anchor))) {
              findings.push(
                finding(
                  "anchor/missing",
                  page,
                  line,
                  `Missing anchor "#${anchor}" in "${target}".`,
                ),
              );
            }
          }
        }
      } else if (/^!?\[[^\]]*\]\(/.test(match[0]) && match[0].startsWith("!")) {
        if (!target) {
          findings.push(finding("asset/missing", page, line, `Missing asset "${pathPart}".`));
        }
      }
    }

    if (/\.mdx$/i.test(page.relPath)) {
      for (const missing of findMissingMdxComponents(page.content)) {
        findings.push(
          finding(
            "mdx/missing-component",
            page,
            missing.line,
            `Missing MDX component "${missing.name}"; rendered a placeholder instead.`,
            "warning",
          ),
        );
      }
    }
  }

  if (options.audience) {
    for (const page of pages) {
      if (page.skipAudience) continue;
      const resolution = resolveAudience(page, options.audience);
      const finding = audienceFinding(page, resolution);
      if (finding) findings.push(finding);
    }
  }

  void relative;
  void sep;
  void routes;
  return findings;
}
