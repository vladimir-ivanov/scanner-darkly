export { ConfigError, loadConfig, loadConfigIfExists, parseConfig } from "./config/load.js";
export { configSchema, type DarklyConfig } from "./config/schema.js";
export {
  discoverSources,
  formatDiscoveredSourcesToml,
  type DiscoveredSource,
  type DiscoveryExistingSource,
  type DiscoveryInput,
  type DiscoveryOptions,
  type DiscoveryResult,
} from "./discovery.js";
export { scanLocalSource, type ScannedDocument } from "./scan/discover.js";
export { filterShortReadmes } from "./scan/readme-filter.js";
export {
  ArtifactDetector,
  artifactPatterns,
  detectArtifacts,
  documentationAssetExtensions,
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
export { generateContractTopologyGraph } from "./contracts.js";
export {
  generateLlmExport,
  mountedPagePath,
  orderLlmExportPages,
  summarizeMarkdown,
  type LlmExportOptions,
  type LlmExportPage,
  type LlmExportResult,
} from "./export/llm.js";
export {
  appendSourceLinkSuffix,
  createPageLinkIndex,
  mountedPageRoute,
  resolveSourceLink,
  rewriteSourceLinks,
  type LinkablePage,
  type PageLinkIndex,
  type ResolvedSourceLink,
  type SourceLinkReference,
  type SourceLinkResolution,
} from "./links.js";
export {
  validateScannedPages,
  type Finding,
  type ValidationOptions,
  type ValidationPage,
} from "./scan/validate.js";
export { findMissingMdxComponents, type MissingMdxComponent } from "./scan/mdx.js";

export {
  buildImpactModel,
  queryImpact,
  type ImpactAssociation,
  type ImpactAssociationReason,
  type ImpactDocumentInput,
  type ImpactDocumentMatch,
  type ImpactDocumentReference,
  type ImpactEdge,
  type ImpactModel,
  type ImpactNode,
  type ImpactNodeKind,
  type ImpactQueryResult,
  type ImpactSource,
} from "./impact.js";
export {
  frontmatterList,
  frontmatterString,
  parseFrontmatter,
  type FrontmatterValue,
  type ParsedFrontmatter,
} from "./frontmatter.js";

export {
  audienceFinding,
  audienceIds,
  defaultAudienceLabel,
  defaultAudienceTabs,
  matchesAudiencePattern,
  resolveAudience,
  resolvePageAudience,
  type AudienceDefault,
  type AudienceId,
  type AudienceOrigin,
  type AudiencePage,
  type AudienceResolution,
  type AudienceTab,
  type AudienceViewConfig,
  type AudienceWarning,
  type ResolveAudienceOptions,
} from "./audience.js";
