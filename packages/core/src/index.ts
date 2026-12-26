export { ConfigError, loadConfig, parseConfig } from "./config/load.js";
export { configSchema, type DarklyConfig } from "./config/schema.js";
export { scanLocalSource, type ScannedDocument } from "./scan/discover.js";
export { filterShortReadmes } from "./scan/readme-filter.js";
export {
  ArtifactDetector,
  detectArtifacts,
  type ArtifactKind,
  type StructuralArtifact,
} from "./scan/artifacts.js";
export {
  generateEntityRelationshipGraph,
  generateRepositoryGraph,
  generateServiceTopologyGraph,
  generateWorkspaceDependencyGraph,
  type DiagramEdge,
  type DiagramGraph,
  type DiagramLink,
  type DiagramNode,
  type DiagramSource,
} from "./diagrams.js";
export { validateScannedPages, type Finding, type ValidationPage } from "./scan/validate.js";
