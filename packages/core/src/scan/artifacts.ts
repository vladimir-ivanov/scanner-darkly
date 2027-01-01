import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { load as loadYaml } from "js-yaml";
import { glob } from "tinyglobby";

export type ArtifactKind =
  | "package-manifest"
  | "workspace-manifest"
  | "pnpm-workspace"
  | "cargo-manifest"
  | "go-module"
  | "prisma-schema"
  | "sql-schema"
  | "dbml-schema"
  | "drizzle-config"
  | "docker-compose"
  | "protobuf-schema"
  | "avro-idl"
  | "avro-schema"
  | "graphql-schema"
  | "asyncapi-contract"
  | "openapi-contract"
  | "kafka-contract";

export interface StructuralArtifact {
  kind: ArtifactKind;
  relPath: string;
  content: string;
}

export const documentationAssetExtensions = [
  "avif",
  "bmp",
  "gif",
  "jpeg",
  "jpg",
  "png",
  "svg",
  "webp",
  "ico",
  "pdf",
  "mp4",
  "webm",
  "mp3",
  "ogg",
  "wav",
  "woff2",
  "woff",
  "ttf",
  "otf",
];

const structuredContractNames = ["asyncapi", "openapi", "swagger", "kafka", "contract"];
const structuredContractPatterns = ["yaml", "yml", "json"].flatMap((extension) => [
  ...structuredContractNames.map((prefix) => `**/*${prefix}*.${extension}`),
  `**/contracts/**/*.${extension}`,
  `**/contract/**/*.${extension}`,
]);

export const artifactPatterns = [
  "**/package.json",
  "**/pnpm-workspace.yaml",
  "**/Cargo.toml",
  "**/go.mod",
  "**/schema.prisma",
  "**/*.sql",
  "**/*.ddl",
  "**/*.dbml",
  "**/drizzle.config.*",
  "**/docker-compose.yml",
  "**/docker-compose.yaml",
  "**/*.proto",
  "**/*.avdl",
  "**/*.avsc",
  "**/*.avpr",
  "**/*.graphql",
  "**/*.gql",
  ...structuredContractPatterns,
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function structuredDocumentKind(content: string): ArtifactKind | undefined {
  try {
    const document: unknown = loadYaml(content);
    if (!isRecord(document)) return undefined;
    if (typeof document.asyncapi === "string") return "asyncapi-contract";
    if (typeof document.openapi === "string" || typeof document.swagger === "string") {
      return "openapi-contract";
    }
    if (
      "kafka" in document ||
      "topics" in document ||
      "brokers" in document ||
      (isRecord(document.contract) &&
        ("topics" in document.contract || "messages" in document.contract))
    ) {
      return "kafka-contract";
    }
  } catch {
    return undefined;
  }
  return undefined;
}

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
  if (name?.endsWith(".sql") || name?.endsWith(".ddl")) return "sql-schema";
  if (name?.endsWith(".dbml")) return "dbml-schema";
  if (name?.startsWith("drizzle.config.")) return "drizzle-config";
  if (name === "docker-compose.yml" || name === "docker-compose.yaml") return "docker-compose";
  if (name?.endsWith(".proto")) return "protobuf-schema";
  if (name?.endsWith(".avdl")) return "avro-idl";
  if (name?.endsWith(".avsc") || name?.endsWith(".avpr")) return "avro-schema";
  if (name?.endsWith(".graphql") || name?.endsWith(".gql")) return "graphql-schema";
  if (name?.endsWith(".yaml") || name?.endsWith(".yml") || name?.endsWith(".json")) {
    return structuredDocumentKind(content);
  }
  return undefined;
}

const artifactDefaultExcludes = [
  "**/.git/**",
  "**/.darkly/**",
  "**/.darkly-cache/**",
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
