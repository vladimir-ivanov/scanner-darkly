import { posix } from "node:path";
import { generateServiceTopologyGraph, generateWorkspaceDependencyGraph } from "./diagrams.js";
import { frontmatterList, parseFrontmatter } from "./frontmatter.js";
import { mountedPageRoute } from "./links.js";
import type { StructuralArtifact } from "./scan/artifacts.js";

export type ImpactNodeKind = "package" | "service";
export type ImpactAssociationReason = "package-readme" | "metadata";

export interface ImpactNode {
  id: string;
  kind: ImpactNodeKind;
  name: string;
  label: string;
  sourceName: string;
  path: string;
}

export interface ImpactEdge {
  from: string;
  to: string;
}

export interface ImpactDocumentInput {
  sourceName: string;
  mount: string;
  relPath: string;
  title: string;
  content: string;
}

export interface ImpactDocumentReference {
  sourceName: string;
  mount: string;
  relPath: string;
  title: string;
  route: string;
}

export interface ImpactAssociation {
  nodeId: string;
  document: ImpactDocumentReference;
  reasons: ImpactAssociationReason[];
}

export interface ImpactSource {
  name: string;
  artifacts: StructuralArtifact[];
}

export interface ImpactModel {
  nodes: ImpactNode[];
  edges: ImpactEdge[];
  documents: ImpactDocumentReference[];
  associations: ImpactAssociation[];
}

export interface ImpactDocumentMatch extends ImpactDocumentReference {
  reasons: ImpactAssociationReason[];
  relatedNodeIds: string[];
}

export interface ImpactQueryResult {
  query: string;
  targets: ImpactNode[];
  directDependents: ImpactNode[];
  transitiveDependents: ImpactNode[];
  documents: ImpactDocumentMatch[];
}

function impactNodeId(kind: ImpactNodeKind, sourceName: string, name: string): string {
  return `${kind}:${sourceName}:${name}`;
}

function documentKey(document: Pick<ImpactDocumentReference, "sourceName" | "relPath">): string {
  return `${document.sourceName}\0${document.relPath}`;
}

function normalizeDirectory(relPath: string): string {
  const directory = posix.dirname(relPath);
  return directory === "." ? "" : directory;
}

function isReadme(relPath: string): boolean {
  return /^readme\.mdx?$/i.test(posix.basename(relPath));
}

function sortedUnique(values: Iterable<string>): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}

function addGraphNodes(
  sourceName: string,
  graph: ReturnType<typeof generateWorkspaceDependencyGraph>,
  kind: ImpactNodeKind,
  nodes: ImpactNode[],
  edges: ImpactEdge[],
): void {
  const graphIds = new Map<string, string>();
  for (const graphNode of graph.nodes) {
    const name = graphNode.name ?? graphNode.label;
    if (!name) continue;
    const id = impactNodeId(kind, sourceName, name);
    graphIds.set(graphNode.id, id);
    nodes.push({
      id,
      kind,
      name,
      label: graphNode.label,
      sourceName,
      path: graphNode.path ?? "",
    });
  }
  for (const edge of graph.edges) {
    const from = graphIds.get(edge.from);
    const to = graphIds.get(edge.to);
    if (from && to) edges.push({ from, to });
  }
}

function taggedNodes(
  nodes: readonly ImpactNode[],
  kind: ImpactNodeKind,
  tag: string,
  documentSource: string,
): ImpactNode[] {
  const normalized = tag.trim();
  if (!normalized) return [];
  const matches = nodes.filter(
    (node) =>
      node.kind === kind &&
      (node.id === normalized ||
        node.name === normalized ||
        `${node.sourceName}:${node.name}` === normalized),
  );
  const sameSource = matches.filter((node) => node.sourceName === documentSource);
  return sameSource.length > 0 ? sameSource : matches;
}

export function buildImpactModel(
  sources: readonly ImpactSource[],
  documents: readonly ImpactDocumentInput[],
): ImpactModel {
  const nodes: ImpactNode[] = [];
  const edges: ImpactEdge[] = [];
  for (const source of sources) {
    addGraphNodes(
      source.name,
      generateWorkspaceDependencyGraph(source.artifacts),
      "package",
      nodes,
      edges,
    );
    addGraphNodes(
      source.name,
      generateServiceTopologyGraph(source.artifacts),
      "service",
      nodes,
      edges,
    );
  }
  nodes.sort((left, right) =>
    `${left.sourceName}\0${left.kind}\0${left.name}`.localeCompare(
      `${right.sourceName}\0${right.kind}\0${right.name}`,
    ),
  );
  const uniqueEdges = new Map<string, ImpactEdge>();
  for (const edge of edges) uniqueEdges.set(`${edge.from}\0${edge.to}`, edge);
  const sortedEdges = [...uniqueEdges.values()].sort((left, right) =>
    `${left.from}\0${left.to}`.localeCompare(`${right.from}\0${right.to}`),
  );

  const normalizedDocuments: Array<ImpactDocumentInput & { reference: ImpactDocumentReference }> =
    [];
  for (const document of documents) {
    normalizedDocuments.push({
      ...document,
      reference: {
        sourceName: document.sourceName,
        mount: document.mount,
        relPath: document.relPath,
        title: document.title,
        route: mountedPageRoute(document),
      },
    });
  }
  normalizedDocuments.sort((left, right) =>
    `${left.sourceName}\0${left.relPath}`.localeCompare(`${right.sourceName}\0${right.relPath}`),
  );

  const associationMap = new Map<
    string,
    { nodeId: string; document: ImpactDocumentReference; reasons: Set<ImpactAssociationReason> }
  >();
  const associate = (
    node: ImpactNode,
    document: ImpactDocumentReference,
    reason: ImpactAssociationReason,
  ): void => {
    const key = `${node.id}\0${documentKey(document)}`;
    const existing = associationMap.get(key);
    if (existing) {
      existing.reasons.add(reason);
      return;
    }
    associationMap.set(key, {
      nodeId: node.id,
      document,
      reasons: new Set([reason]),
    });
  };

  for (const node of nodes) {
    if (node.kind !== "package") continue;
    for (const document of normalizedDocuments) {
      if (document.sourceName !== node.sourceName) continue;
      if (!isReadme(document.relPath)) continue;
      if (normalizeDirectory(document.relPath) !== node.path) continue;
      associate(node, document.reference, "package-readme");
    }
  }

  for (const document of normalizedDocuments) {
    const frontmatter = parseFrontmatter(document.content);
    const packageTags = frontmatterList(frontmatter, "packages");
    const serviceTags = frontmatterList(frontmatter, "services");
    for (const kind of ["package", "service"] as const) {
      const tags = kind === "package" ? packageTags : serviceTags;
      for (const tag of tags) {
        for (const node of taggedNodes(nodes, kind, tag, document.sourceName)) {
          associate(node, document.reference, "metadata");
        }
      }
    }
  }

  const associations: ImpactAssociation[] = [...associationMap.values()]
    .map(({ nodeId, document, reasons }) => ({
      nodeId,
      document,
      reasons: sortedUnique(reasons) as ImpactAssociationReason[],
    }))
    .sort((left, right) =>
      `${documentKey(left.document)}\0${left.nodeId}`.localeCompare(
        `${documentKey(right.document)}\0${right.nodeId}`,
      ),
    );

  return {
    nodes,
    edges: sortedEdges,
    documents: normalizedDocuments.map(({ reference }) => reference),
    associations,
  };
}

function matchTargets(model: ImpactModel, query: string): ImpactNode[] {
  const normalized = query.trim();
  if (!normalized) return [];
  const directMatches = model.nodes.filter(
    (node) =>
      node.id === normalized ||
      node.name === normalized ||
      `${node.sourceName}:${node.name}` === normalized ||
      `${node.kind}:${node.name}` === normalized,
  );
  if (directMatches.length > 0) return directMatches;

  let sourceName: string | undefined;
  let pathQuery = normalized.replaceAll("\\", "/").replace(/^(?:\.\/)+/, "");
  for (const node of model.nodes) {
    const prefix = `${node.sourceName}:`;
    if (pathQuery.startsWith(prefix) && pathQuery.length > prefix.length) {
      sourceName = node.sourceName;
      pathQuery = pathQuery.slice(prefix.length).replace(/^\/+/, "");
      break;
    }
  }
  pathQuery = pathQuery.replace(/\/+$/, "");
  if (!pathQuery) return [];
  const pathMatches = model.nodes.filter(
    (node) =>
      node.kind === "package" &&
      (!sourceName || node.sourceName === sourceName) &&
      node.path.length > 0 &&
      (pathQuery === node.path || pathQuery.startsWith(`${node.path}/`)),
  );
  const longestPath = Math.max(0, ...pathMatches.map((node) => node.path.length));
  return pathMatches.filter((node) => node.path.length === longestPath);
}

export function queryImpact(model: ImpactModel, query: string): ImpactQueryResult {
  const targets = matchTargets(model, query);
  if (targets.length === 0) {
    return {
      query,
      targets: [],
      directDependents: [],
      transitiveDependents: [],
      documents: [],
    };
  }

  const dependents = new Map<string, Set<string>>();
  for (const edge of model.edges) {
    const existing = dependents.get(edge.to) ?? new Set<string>();
    existing.add(edge.from);
    dependents.set(edge.to, existing);
  }

  const distances = new Map<string, number>();
  const queue: string[] = [];
  for (const target of targets) {
    distances.set(target.id, 0);
    queue.push(target.id);
  }
  for (let index = 0; index < queue.length; index += 1) {
    const current = queue[index];
    if (current === undefined) continue;
    const distance = distances.get(current) ?? 0;
    for (const dependent of dependents.get(current) ?? []) {
      if (distances.has(dependent)) continue;
      distances.set(dependent, distance + 1);
      queue.push(dependent);
    }
  }

  const directDependents: ImpactNode[] = [];
  const transitiveDependents: ImpactNode[] = [];
  for (const node of model.nodes) {
    const distance = distances.get(node.id);
    if (distance === 1) directDependents.push(node);
    else if (distance !== undefined && distance > 1) transitiveDependents.push(node);
  }

  const documentMatches = new Map<
    string,
    {
      document: ImpactDocumentReference;
      reasons: Set<ImpactAssociationReason>;
      relatedNodeIds: Set<string>;
    }
  >();
  for (const association of model.associations) {
    if (!distances.has(association.nodeId)) continue;
    const key = documentKey(association.document);
    const existing = documentMatches.get(key);
    if (existing) {
      for (const reason of association.reasons) existing.reasons.add(reason);
      existing.relatedNodeIds.add(association.nodeId);
      continue;
    }
    documentMatches.set(key, {
      document: association.document,
      reasons: new Set(association.reasons),
      relatedNodeIds: new Set([association.nodeId]),
    });
  }
  const documents: ImpactDocumentMatch[] = [...documentMatches.values()]
    .map(({ document, reasons, relatedNodeIds }) => ({
      ...document,
      reasons: sortedUnique(reasons) as ImpactAssociationReason[],
      relatedNodeIds: sortedUnique(relatedNodeIds),
    }))
    .sort((left, right) =>
      `${left.sourceName}\0${left.relPath}`.localeCompare(`${right.sourceName}\0${right.relPath}`),
    );

  return {
    query,
    targets,
    directDependents,
    transitiveDependents,
    documents,
  };
}
