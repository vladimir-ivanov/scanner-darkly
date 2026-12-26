import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { glob } from "tinyglobby";

export type ArtifactKind =
  | "package-manifest"
  | "workspace-manifest"
  | "pnpm-workspace"
  | "cargo-manifest"
  | "go-module"
  | "prisma-schema"
  | "sql-schema"
  | "drizzle-config"
  | "docker-compose";

export interface StructuralArtifact {
  kind: ArtifactKind;
  relPath: string;
  content: string;
}

const artifactPatterns = [
  "**/package.json",
  "**/pnpm-workspace.yaml",
  "**/Cargo.toml",
  "**/go.mod",
  "**/schema.prisma",
  "**/*.sql",
  "**/drizzle.config.*",
  "**/docker-compose.yml",
  "**/docker-compose.yaml",
];

function kindForPath(path: string, content: string): ArtifactKind | undefined {
  const name = path.split("/").at(-1)?.toLowerCase();
  if (name === "package.json") {
    try {
      const manifest: unknown = JSON.parse(content);
      if (
        manifest &&
        typeof manifest === "object" &&
        "workspaces" in manifest &&
        (Array.isArray(manifest.workspaces) ||
          (manifest.workspaces &&
            typeof manifest.workspaces === "object" &&
            "packages" in manifest.workspaces))
      ) {
        return "workspace-manifest";
      }
      if (manifest && typeof manifest === "object") return "package-manifest";
    } catch {
      return undefined;
    }
    return "package-manifest";
  }
  if (name === "pnpm-workspace.yaml") return "pnpm-workspace";
  if (name === "cargo.toml") return "cargo-manifest";
  if (name === "go.mod") return "go-module";
  if (name === "schema.prisma") return "prisma-schema";
  if (name?.endsWith(".sql")) return "sql-schema";
  if (name?.startsWith("drizzle.config.")) return "drizzle-config";
  if (name === "docker-compose.yml" || name === "docker-compose.yaml") return "docker-compose";
  return undefined;
}

const artifactDefaultExcludes = [
  "**/.git/**",
  "**/.darkly/**",
  "**/node_modules/**",
  "**/dist/**",
  "**/target/**",
  "**/vendor/**",
];

export class ArtifactDetector {
  async detect(root: string, exclude: string[] = []): Promise<StructuralArtifact[]> {
    const paths = await glob(artifactPatterns, {
      cwd: root,
      ignore: [...artifactDefaultExcludes, ...exclude],
      onlyFiles: true,
      dot: false,
      followSymbolicLinks: false,
    });
    paths.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));

    const artifacts: StructuralArtifact[] = [];
    for (const relPath of paths) {
      const normalizedPath = relPath.replaceAll("\\", "/");
      const content = await readFile(resolve(root, ...relPath.split("/")), "utf8");
      const kind = kindForPath(normalizedPath, content);
      if (kind) artifacts.push({ kind, relPath: normalizedPath, content });
    }
    return artifacts;
  }
}

export async function detectArtifacts(
  root: string,
  exclude: string[] = [],
): Promise<StructuralArtifact[]> {
  return new ArtifactDetector().detect(root, exclude);
}
