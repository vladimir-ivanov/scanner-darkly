import type { ScannedDocument } from "./discover.js";

const README_PATH = /(?:^|\/)README\.mdx?$/i;

function countWords(content: string): number {
  const withoutFrontmatter = content.replace(
    /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/,
    "",
  );
  let fence: { character: string; length: number } | undefined;
  const prose = withoutFrontmatter
    .split(/\r?\n/)
    .map((line) => {
      const marker = line.match(/^\s*(`{3,}|~{3,})/);
      if (fence) {
        if (marker && marker[1]?.[0] === fence.character && marker[1].length >= fence.length) {
          fence = undefined;
        }
        return "";
      }
      if (marker?.[1]) {
        fence = { character: marker[1][0] ?? "`", length: marker[1].length };
        return "";
      }
      return line;
    })
    .join("\n")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/(`+)(.*?)\1/g, " ")
    .replace(/^\s*\[[^\]]+\]:\s+\S+.*$/gm, " ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/<[^>]*>/g, " ");

  return prose.match(/[\p{L}\p{N}]+(?:['’_-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
}

export function filterShortReadmes(
  documents: ScannedDocument[],
  minimumWords: number,
): ScannedDocument[] {
  if (!Number.isSafeInteger(minimumWords) || minimumWords < 0) {
    throw new Error(`Minimum README word count must be a non-negative integer: ${minimumWords}`);
  }
  if (minimumWords === 0) return documents;

  return documents.filter(
    (document) =>
      !README_PATH.test(document.relPath) || countWords(document.content) >= minimumWords,
  );
}
