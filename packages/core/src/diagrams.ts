import type { StructuralArtifact } from "./scan/artifacts.js";

export interface DiagramNode {
  id: string;
  label: string;
  kind?: "package" | "service" | "type" | "topic" | "endpoint" | "contract";
  name?: string;
  path?: string;
}

export interface DiagramEdge {
  from: string;
  to: string;
  label?: string;
}

export interface DiagramLink {
  nodeId: string;
  url: string;
  title?: string;
}

export interface DiagramGraph {
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  links: DiagramLink[];
}

export interface DiagramSource {
  name: string;
  mount: string;
  url?: string;
}

function emptyGraph(): DiagramGraph {
  return { nodes: [], edges: [], links: [] };
}

function graphNodeId(value: string): string {
  return `n_${value.replaceAll(/[^a-zA-Z0-9_]/g, "_")}`;
}

function workspacePatternWithRoot(root: string, pattern: string): string {
  const negated = pattern.startsWith("!");
  const value = negated ? pattern.slice(1) : pattern;
  return `${negated ? "!" : ""}${root ? `${root}/` : ""}${value}`;
}

function workspacePatterns(artifacts: StructuralArtifact[]): string[] {
  const patterns: string[] = [];
  for (const artifact of artifacts) {
    if (artifact.kind === "workspace-manifest") {
      try {
        const manifest = JSON.parse(artifact.content) as {
          workspaces?: string[] | { packages?: string[] };
        };
        const workspaces = Array.isArray(manifest.workspaces)
          ? manifest.workspaces
          : manifest.workspaces?.packages;
        if (workspaces) {
          const root = artifact.relPath.split("/").slice(0, -1).join("/");
          patterns.push(...workspaces.map((pattern) => workspacePatternWithRoot(root, pattern)));
        }
      } catch {
        continue;
      }
    }
    if (artifact.kind === "pnpm-workspace") {
      const root = artifact.relPath.split("/").slice(0, -1).join("/");
      const matches = artifact.content.matchAll(/^\s*-\s*["']?([^"'\r\n]+)["']?\s*$/gm);
      for (const [, pattern] of matches) {
        if (pattern) patterns.push(workspacePatternWithRoot(root, pattern));
      }
    }
    if (artifact.kind === "cargo-manifest" && /^\[workspace\]/m.test(artifact.content)) {
      const root = artifact.relPath.split("/").slice(0, -1).join("/");
      const members = artifact.content.match(/members\s*=\s*\[([\s\S]*?)\]/m)?.[1] ?? "";
      for (const [, member] of members.matchAll(/"([^"]+)"/g)) {
        if (member) patterns.push(workspacePatternWithRoot(root, member));
      }
    }
  }
  return patterns;
}

function workspacePatternRegex(pattern: string): RegExp {
  const segments = pattern.split("/");
  let source = "^";
  for (const [index, segment] of segments.entries()) {
    const last = index === segments.length - 1;
    if (segment === "**") {
      source += last ? ".*" : "(?:.*/)?";
    } else {
      source += segment
        .split("*")
        .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
        .join("[^/]*");
      if (!last) source += "/";
    }
  }
  return new RegExp(`${source}$`);
}

function pathMatchesWorkspace(path: string, patterns: string[]): boolean {
  if (patterns.length === 0) return true;
  const packageDir = path.split("/").slice(0, -1).join("/");
  let matched = false;
  for (const pattern of patterns) {
    const normalized = pattern
      .replaceAll("\\", "/")
      .replace(/^(?:\.\/)+/, "")
      .replace(/\/+$/, "");
    const negated = normalized.startsWith("!");
    const candidate = (negated ? normalized.slice(1) : normalized).replace(/^(?:\.\/)+/, "");
    if (!candidate) continue;
    const matches =
      candidate === "." ? packageDir === "" : workspacePatternRegex(candidate).test(packageDir);
    if (matches) matched = !negated;
  }
  return matched;
}

function packageName(content: string, kind: StructuralArtifact["kind"]): string | undefined {
  if (kind === "workspace-manifest" || kind === "package-manifest") {
    try {
      const manifest = JSON.parse(content) as { name?: unknown };
      return typeof manifest.name === "string" ? manifest.name : undefined;
    } catch {
      return undefined;
    }
  }
  return content.match(/^\s*name\s*=\s*"([^"]+)"/m)?.[1];
}

function packageDependencies(content: string, kind: StructuralArtifact["kind"]): string[] {
  if (kind === "workspace-manifest" || kind === "package-manifest") {
    try {
      const manifest = JSON.parse(content) as Record<string, Record<string, unknown> | undefined>;
      return [
        ...new Set(
          ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"].flatMap(
            (key) =>
              Object.keys(manifest[key] && typeof manifest[key] === "object" ? manifest[key] : {}),
          ),
        ),
      ];
    } catch {
      return [];
    }
  }
  const dependencies: string[] = [];
  let inDependencies = false;
  for (const line of content.split(/\r?\n/)) {
    if (/^\[[^\]]+\]/.test(line)) {
      inDependencies = /^\[(?:workspace\.)?(?:dependencies|dev-dependencies)\]/.test(line);
    } else if (inDependencies) {
      const dependency = line.match(/^\s*([A-Za-z0-9_-]+)\s*=/)?.[1];
      if (dependency) dependencies.push(dependency);
    }
  }
  return dependencies;
}

export function generateWorkspaceDependencyGraph(
  artifacts: StructuralArtifact[],
  packageReadmeLinks: Map<string, string> = new Map(),
): DiagramGraph {
  const patterns = workspacePatterns(artifacts);
  const manifests = artifacts.filter(
    (artifact) =>
      (artifact.kind === "workspace-manifest" ||
        artifact.kind === "package-manifest" ||
        artifact.kind === "cargo-manifest") &&
      pathMatchesWorkspace(artifact.relPath, patterns),
  );
  const packages = manifests
    .map((artifact) => ({
      artifact,
      name: packageName(artifact.content, artifact.kind),
    }))
    .filter((item): item is typeof item & { name: string } => Boolean(item.name));
  const byName = new Map(packages.map((item) => [item.name, item]));
  const graph = emptyGraph();

  for (const item of packages) {
    const id = graphNodeId(item.name);
    const packagePath = item.artifact.relPath.split("/").slice(0, -1).join("/");
    graph.nodes.push({
      id,
      label: item.name,
      kind: "package",
      name: item.name,
      path: packagePath,
    });
    const link = packageReadmeLinks.get(item.artifact.relPath.split("/").slice(0, -1).join("/"));
    if (link) graph.links.push({ nodeId: id, url: link, title: `Open ${item.name} README` });
    for (const dependency of packageDependencies(item.artifact.content, item.artifact.kind)) {
      const target = byName.get(dependency);
      if (target) graph.edges.push({ from: id, to: graphNodeId(dependency) });
    }
  }
  graph.nodes.sort((left, right) => left.label.localeCompare(right.label));
  graph.edges.sort((left, right) =>
    `${left.from}:${left.to}`.localeCompare(`${right.from}:${right.to}`),
  );
  return graph;
}

export function generateRepositoryGraph(sources: DiagramSource[]): DiagramGraph {
  const graph = emptyGraph();
  for (const source of sources) {
    const id = graphNodeId(`source_${source.name}`);
    graph.nodes.push({ id, label: `${source.name} (${source.mount})` });
    graph.links.push({ nodeId: id, url: source.mount, title: `Browse ${source.name}` });
  }
  return graph;
}

function sqlTableName(identifier: string): string {
  return (
    identifier
      .replaceAll(/["'`[\]]/g, "")
      .split(".")
      .map((part) => part.trim())
      .filter(Boolean)
      .at(-1) ?? identifier.trim()
  );
}

function addSqlRelationships(
  table: string,
  body: string,
  tables: Set<string>,
  relationships: Array<{ from: string; to: string; label?: string }>,
): void {
  tables.add(table);
  for (const [, referenced] of body.matchAll(/\breferences\s+([\w.$"'`[\]]+)/gi)) {
    if (!referenced) continue;
    relationships.push({ from: table, to: sqlTableName(referenced) });
  }
}

export function generateEntityRelationshipGraph(artifacts: StructuralArtifact[]): DiagramGraph {
  const graph = emptyGraph();
  const tables = new Set<string>();
  const relationships: Array<{ from: string; to: string; label?: string }> = [];

  for (const artifact of artifacts) {
    if (artifact.kind === "prisma-schema") {
      const models = [
        ...artifact.content.matchAll(/^\s*model\s+([A-Za-z_]\w*)\s*\{([\s\S]*?)^\s*\}/gm),
      ];
      const modelNames = new Set(
        models.map((match) => match[1]).filter((name): name is string => Boolean(name)),
      );
      for (const model of modelNames) tables.add(model);
      for (const [, modelName, body] of models) {
        if (!modelName || !body) continue;
        for (const [, , target] of body.matchAll(
          /^\s*(\w+)\s+([A-Za-z_]\w*)(?:\[\]|\?)?(?:\s|$)/gm,
        )) {
          if (target && modelNames.has(target)) relationships.push({ from: modelName, to: target });
        }
      }
    }
    if (artifact.kind === "sql-schema") {
      for (const [, rawTable, body] of artifact.content.matchAll(
        /create\s+table\s+(?:if\s+not\s+exists\s+)?([\w.$"'`[\]]+)\s*\(([\s\S]*?)\)\s*;/gi,
      )) {
        if (!rawTable || !body) continue;
        addSqlRelationships(sqlTableName(rawTable), body, tables, relationships);
      }
      for (const [, rawTable, body] of artifact.content.matchAll(
        /alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?([\w.$"'`[\]]+)\s+([\s\S]*?);/gi,
      )) {
        if (!rawTable || !body) continue;
        addSqlRelationships(sqlTableName(rawTable), body, tables, relationships);
      }
    }
    if (artifact.kind === "dbml-schema") {
      for (const match of artifact.content.matchAll(
        /\btable\s+(?:([A-Za-z_]\w*)\.)?["`]?([A-Za-z_][\w-]*)["`]?(?:\s+as\s+[A-Za-z_]\w*)?\s*\{([\s\S]*?)^\s*\}/gim,
      )) {
        const table = match[2];
        const body = match[3];
        if (!table || !body) continue;
        tables.add(table);
        for (const reference of body.matchAll(
          /\bref\s*:\s*[<>-]+\s*["`]?([A-Za-z_][\w-]*)["`]?\.[A-Za-z_]\w*/gi,
        )) {
          const target = reference[1];
          if (target) relationships.push({ from: table, to: target });
        }
      }
      for (const match of artifact.content.matchAll(
        /^\s*ref(?:\s+\w+)?\s*:\s*["`]?([A-Za-z_][\w-]*)["`]?\.[A-Za-z_]\w*\s*[<>-]+\s*["`]?([A-Za-z_][\w-]*)["`]?\.[A-Za-z_]\w*/gim,
      )) {
        const from = match[1];
        const to = match[2];
        if (from && to) relationships.push({ from, to });
      }
    }
  }

  for (const table of [...tables].sort()) {
    graph.nodes.push({ id: graphNodeId(`table_${table}`), label: table });
  }
  const edgeKeys = new Set<string>();
  graph.edges = relationships
    .filter(({ from, to }) => tables.has(from) && tables.has(to))
    .map(({ from, to }) => ({
      from: graphNodeId(`table_${from}`),
      to: graphNodeId(`table_${to}`),
    }))
    .filter((edge) => {
      const key = `${edge.from}:${edge.to}`;
      if (edgeKeys.has(key)) return false;
      edgeKeys.add(key);
      return true;
    })
    .sort((left, right) => `${left.from}:${left.to}`.localeCompare(`${right.from}:${right.to}`));
  return graph;
}

function inlineYamlList(value: string): string[] {
  const trimmed = value.trim();
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) return [];
  return trimmed
    .slice(1, -1)
    .split(",")
    .map((item) => item.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);
}

function yamlScalar(value: string): string {
  return value
    .replace(/\s+#.*$/, "")
    .trim()
    .replace(/^["']|["']$/g, "");
}

function composePort(value: string): string | undefined {
  const cleaned = yamlScalar(value).replace(/\/\w+$/, "");
  const mapped = cleaned.match(/^(?:[^:]+:)?(\d+:\d+)$/)?.[1];
  if (mapped) return mapped;
  return /^\d+$/.test(cleaned) ? cleaned : undefined;
}

export function generateServiceTopologyGraph(artifacts: StructuralArtifact[]): DiagramGraph {
  const graph = emptyGraph();
  const services = new Map<string, { dependsOn: Set<string>; ports: string[]; path: string }>();
  for (const artifact of artifacts.filter((item) => item.kind === "docker-compose")) {
    const composePath = artifact.relPath.split("/").slice(0, -1).join("/");
    let inServices = false;
    let serviceIndent: number | undefined;
    let propertyIndent: number | undefined;
    let itemIndent: number | undefined;
    let current: string | undefined;
    let property: string | undefined;
    for (const line of artifact.content.split(/\r?\n/)) {
      const text = line.trim();
      if (!text || text.startsWith("#")) continue;
      const indent = line.length - line.trimStart().length;
      if (!inServices) {
        if (indent === 0 && /^services:\s*(?:#.*)?$/.test(text)) inServices = true;
        continue;
      }
      if (indent === 0) {
        inServices = false;
        continue;
      }
      if (serviceIndent === undefined) serviceIndent = indent;
      if (indent === serviceIndent) {
        const name = text.match(/^["']?([\w.-]+)["']?:\s*(?:#.*)?$/)?.[1];
        if (name) {
          current = name;
          if (!services.has(name)) {
            services.set(name, { dependsOn: new Set(), ports: [], path: composePath });
          }
          property = undefined;
          propertyIndent = undefined;
          itemIndent = undefined;
        }
        continue;
      }
      if (indent < serviceIndent || !current) continue;
      const service = services.get(current);
      if (!service) continue;
      if (propertyIndent === undefined || indent <= propertyIndent) {
        if (text.startsWith("-")) continue;
        const propertyMatch = text.match(/^["']?([\w.-]+)["']?:\s*(.*)$/);
        if (!propertyMatch) continue;
        property = propertyMatch[1];
        propertyIndent = indent;
        itemIndent = undefined;
        const value = (propertyMatch[2] ?? "").replace(/\s+#.*$/, "").trim();
        if (property === "depends_on" && value.startsWith("[")) {
          for (const dependency of inlineYamlList(value)) service.dependsOn.add(dependency);
        }
        if (property === "ports" && value.startsWith("[")) {
          for (const rawPort of inlineYamlList(value)) {
            const port = composePort(rawPort);
            if (port && !service.ports.includes(port)) service.ports.push(port);
          }
        }
        continue;
      }
      if (indent <= propertyIndent) continue;
      if (property === "depends_on") {
        if (text.startsWith("-")) {
          const dependency = yamlScalar(text.replace(/^-\s*/, ""));
          if (dependency) service.dependsOn.add(dependency);
        } else if (itemIndent === undefined || indent === itemIndent) {
          itemIndent ??= indent;
          if (indent === itemIndent) {
            const dependency = text.match(/^["']?([\w.-]+)["']?\s*:/)?.[1];
            if (dependency) service.dependsOn.add(dependency);
          }
        }
      }
      if (property === "ports" && text.startsWith("-")) {
        const port = composePort(text.replace(/^-\s*/, ""));
        if (port && !service.ports.includes(port)) service.ports.push(port);
      }
    }
  }
  for (const [name, service] of services) {
    const id = graphNodeId(`service_${name}`);
    graph.nodes.push({
      id,
      label: service.ports.length > 0 ? `${name} (${service.ports.join(", ")})` : name,
      kind: "service",
      name,
      path: service.path,
    });
    for (const dependency of service.dependsOn) {
      if (services.has(dependency)) {
        graph.edges.push({ from: id, to: graphNodeId(`service_${dependency}`) });
      }
    }
  }
  graph.nodes.sort((left, right) => left.label.localeCompare(right.label));
  graph.edges.sort((left, right) =>
    `${left.from}:${left.to}`.localeCompare(`${right.from}:${right.to}`),
  );
  return graph;
}
