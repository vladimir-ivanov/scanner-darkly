import { lstat, readFile } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { glob } from "tinyglobby";

const MAX_MARKDOWN_BYTES = 2 * 1024 * 1024;

export interface ScannedDocument {
  relPath: string;
  content: string;
}

export async function scanLocalSource(
  root: string,
  include: string[],
  exclude: string[],
): Promise<ScannedDocument[]> {
  const paths = await glob(include, {
    cwd: root,
    ignore: exclude,
    onlyFiles: true,
    dot: false,
    followSymbolicLinks: false,
  });
  paths.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));

  const documents: ScannedDocument[] = [];
  for (const relPath of paths) {
    if (!/\.mdx?$/i.test(relPath)) continue;
    const absolutePath = resolve(root, relPath);
    const relativePath = relative(resolve(root), absolutePath);
    if (
      relativePath === "" ||
      isAbsolute(relativePath) ||
      relativePath === ".." ||
      relativePath.startsWith(`..${sep}`)
    ) {
      throw new Error(`Discovered path escapes source root: ${relPath}`);
    }

    const info = await lstat(absolutePath);
    if (!info.isFile() || info.isSymbolicLink()) continue;
    if (info.size > MAX_MARKDOWN_BYTES) {
      throw new Error(`Markdown file exceeds 2 MB limit: ${relPath}`);
    }

    documents.push({
      relPath: relPath.split(sep).join("/"),
      content: await readFile(absolutePath, "utf8"),
    });
  }

  return documents;
}
