import { frontmatterString, parseFrontmatter } from "./frontmatter.js";
import type { Finding } from "./scan/validate.js";

export const audienceIds = ["consume", "contribute", "guideline"] as const;
export type AudienceId = (typeof audienceIds)[number];

export interface AudienceTab {
  id: AudienceId;
  label: string;
}

export interface AudienceViewConfig {
  tabs: readonly AudienceTab[];
  required?: boolean;
  fallback?: AudienceId;
}

export const defaultAudienceTabs: readonly AudienceTab[] = [
  { id: "consume", label: "Consume" },
  { id: "contribute", label: "Contribute" },
  { id: "guideline", label: "Guidelines" },
];

export interface AudienceDefault {
  match: string;
  audience: AudienceId;
}

export type AudienceOrigin = "frontmatter" | "source-default" | "fallback";

export interface AudienceWarning {
  rule: "audience/missing" | "audience/invalid";
  message: string;
}

export interface AudienceResolution {
  audience: AudienceId;
  origin: AudienceOrigin;
  matchedPattern?: string;
  warning?: AudienceWarning;
}

export interface AudiencePage {
  sourceName: string;
  relPath: string;
  content: string;
  audienceDefaults?: readonly AudienceDefault[];
}

export interface ResolveAudienceOptions {
  required?: boolean;
  fallback?: AudienceId;
}

function escapeRegExp(character: string): string {
  return /[\\^$.*+?()[\]{}|]/.test(character) ? `\\${character}` : character;
}

function expandBraces(pattern: string): string[] {
  const start = pattern.indexOf("{");
  if (start === -1) return [pattern];
  let depth = 0;
  let end = -1;
  for (let index = start; index < pattern.length; index += 1) {
    const character = pattern[index];
    if (character === "{") depth += 1;
    if (character === "}") {
      depth -= 1;
      if (depth === 0) {
        end = index;
        break;
      }
    }
  }
  if (end === -1) return [pattern];
  const prefix = pattern.slice(0, start);
  const suffix = pattern.slice(end + 1);
  const body = pattern.slice(start + 1, end);
  const parts: string[] = [];
  let current = "";
  let braces = 0;
  for (const character of body) {
    if (character === "," && braces === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    if (character === "{") braces += 1;
    if (character === "}") braces -= 1;
    current += character;
  }
  parts.push(current);
  return parts.flatMap((part) => expandBraces(`${prefix}${part}${suffix}`));
}

function globToRegExp(pattern: string): RegExp {
  let source = "^";
  for (let index = 0; index < pattern.length; index += 1) {
    const character = pattern[index] ?? "";
    if (character === "\\") {
      source += "\\";
      continue;
    }
    if (character === "*") {
      if (pattern[index + 1] === "*") {
        index += 1;
        if (pattern[index + 1] === "/") {
          index += 1;
          source += "(?:.*/)?";
        } else {
          source += ".*";
        }
      } else {
        source += "[^/]*";
      }
      continue;
    }
    if (character === "?") {
      source += "[^/]";
      continue;
    }
    if (character === "[") {
      const end = pattern.indexOf("]", index + 1);
      if (end !== -1) {
        let body = pattern.slice(index + 1, end);
        if (body.startsWith("!")) body = `^${body.slice(1)}`;
        source += `[${body.replaceAll("\\", "\\\\")}]`;
        index = end;
        continue;
      }
    }
    source += escapeRegExp(character);
  }
  return new RegExp(`${source}$`);
}

export function matchesAudiencePattern(relPath: string, pattern: string): boolean {
  const normalizedPath = relPath
    .replaceAll("\\", "/")
    .replace(/^(?:\.\/)+/, "")
    .replace(/^\/+/, "");
  const normalizedPattern = pattern
    .trim()
    .replaceAll("\\", "/")
    .replace(/^(?:\.\/)+/, "")
    .replace(/^\/+/, "");
  if (!normalizedPattern) return false;
  return expandBraces(normalizedPattern).some((candidate) =>
    globToRegExp(candidate).test(normalizedPath),
  );
}

function isAudienceId(value: string): value is AudienceId {
  return (audienceIds as readonly string[]).includes(value);
}

export function defaultAudienceLabel(audience: AudienceId): string {
  return defaultAudienceTabs.find((tab) => tab.id === audience)?.label ?? audience;
}

export function resolvePageAudience(
  page: Pick<AudiencePage, "relPath" | "content" | "audienceDefaults"> & {
    audience?: AudienceId;
  },
  options: ResolveAudienceOptions = {},
): AudienceId {
  return page.audience ?? resolveAudience(page, options).audience;
}

export function resolveAudience(
  page: Pick<AudiencePage, "relPath" | "content" | "audienceDefaults">,
  options: ResolveAudienceOptions = {},
): AudienceResolution {
  const fallback = options.fallback ?? "consume";
  const required = options.required ?? true;
  const frontmatter = parseFrontmatter(page.content);
  const rawAudience = frontmatterString(frontmatter, "audience")?.trim();
  if (rawAudience) {
    const normalized = rawAudience.toLowerCase();
    if (isAudienceId(normalized)) {
      return { audience: normalized, origin: "frontmatter" };
    }
    return {
      audience: fallback,
      origin: "fallback",
      warning: {
        rule: "audience/invalid",
        message: `Invalid audience "${rawAudience}" in frontmatter; expected consume, contribute, or guideline.`,
      },
    };
  }
  for (const entry of page.audienceDefaults ?? []) {
    if (matchesAudiencePattern(page.relPath, entry.match)) {
      return {
        audience: entry.audience,
        origin: "source-default",
        matchedPattern: entry.match,
      };
    }
  }
  return {
    audience: fallback,
    origin: "fallback",
    ...(required
      ? {
          warning: {
            rule: "audience/missing",
            message:
              "Missing audience metadata; add an audience frontmatter field or match a source audience_defaults pattern.",
          },
        }
      : {}),
  };
}

function stableAudienceFindingId(
  rule: string,
  sourceName: string,
  relPath: string,
  message: string,
): string {
  let hash = 0;
  for (const character of `${rule}\0${sourceName}\0${relPath}\0${message}`) {
    hash = (hash * 31 + character.codePointAt(0)!) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

export function audienceFinding(
  page: Pick<AudiencePage, "sourceName" | "relPath" | "content">,
  resolution: AudienceResolution,
): Finding | undefined {
  if (!resolution.warning) return undefined;
  let line: number | undefined;
  if (resolution.warning.rule === "audience/invalid") {
    const index = page.content.search(/^audience\s*:/m);
    if (index >= 0) line = page.content.slice(0, index).split(/\r?\n/).length;
  }
  return {
    id: stableAudienceFindingId(
      resolution.warning.rule,
      page.sourceName,
      page.relPath,
      resolution.warning.message,
    ),
    rule: resolution.warning.rule,
    severity: "warning",
    file: {
      source: page.sourceName,
      relPath: page.relPath,
      ...(line !== undefined ? { line } : {}),
    },
    message: resolution.warning.message,
  };
}
