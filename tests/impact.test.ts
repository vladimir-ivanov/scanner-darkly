import { describe, expect, it } from "vitest";
import {
  buildImpactModel,
  parseFrontmatter,
  queryImpact,
  type ImpactDocumentInput,
  type ImpactSource,
} from "../packages/core/src/index.js";

function document(
  relPath: string,
  content: string,
  overrides: Partial<ImpactDocumentInput> = {},
): ImpactDocumentInput {
  return {
    sourceName: "repo",
    mount: "/repo",
    relPath,
    title: relPath,
    content,
    ...overrides,
  };
}

const sources: ImpactSource[] = [
  {
    name: "repo",
    artifacts: [
      {
        kind: "workspace-manifest",
        relPath: "package.json",
        content: '{"name":"root","workspaces":["packages/*"]}',
      },
      {
        kind: "package-manifest",
        relPath: "packages/core/package.json",
        content: '{"name":"@demo/core"}',
      },
      {
        kind: "package-manifest",
        relPath: "packages/api/package.json",
        content: '{"name":"@demo/api","dependencies":{"@demo/core":"workspace:*"}}',
      },
      {
        kind: "package-manifest",
        relPath: "packages/web/package.json",
        content: '{"name":"@demo/web","dependencies":{"@demo/api":"workspace:*"}}',
      },
      {
        kind: "docker-compose",
        relPath: "deploy/docker-compose.yml",
        content: `services:
  payments:
    image: payments
  api:
    image: api
    depends_on:
      - payments
  worker:
    image: worker
    depends_on:
      api:
        condition: service_started
`,
      },
    ],
  },
];

const documents: ImpactDocumentInput[] = [
  document("packages/core/README.md", "# Core\n"),
  document("packages/api/README.md", "# API\n"),
  document("packages/web/README.md", "# Web\n"),
  document(
    "docs/guide.md",
    "---\ntitle: Guide\npackages:\n  - @demo/core\nservices: [api]\n---\n\n# Guide\n",
  ),
  document(
    "docs/api.md",
    '---\npackages: ["@demo/core"]\nservices:\n  - payments\n---\n\n# API ops\n',
  ),
];

describe("change impact", () => {
  it("parses frontmatter lists and scalars for impact metadata", () => {
    const frontmatter = parseFrontmatter(
      '---\ntitle: Guide\npackages:\n  - "@demo/core"\n  - \'@demo/api\'\nservices: [payments, "worker"]\n---\n',
    );
    expect(frontmatter).toEqual({
      title: "Guide",
      packages: ["@demo/core", "@demo/api"],
      services: ["payments", "worker"],
    });
  });

  it("finds transitive package dependents and their linked documentation", () => {
    const model = buildImpactModel(sources, documents);
    const result = queryImpact(model, "@demo/core");

    expect(result.targets.map((node) => node.name)).toEqual(["@demo/core"]);
    expect(result.directDependents.map((node) => node.name)).toEqual(["@demo/api"]);
    expect(result.transitiveDependents.map((node) => node.name)).toEqual(["@demo/web"]);
    expect(result.documents.map((item) => item.relPath)).toEqual([
      "docs/api.md",
      "docs/guide.md",
      "packages/api/README.md",
      "packages/core/README.md",
      "packages/web/README.md",
    ]);
    const guide = result.documents.find((item) => item.relPath === "docs/guide.md");
    expect(guide?.reasons).toEqual(["metadata"]);
    const coreReadme = result.documents.find((item) => item.relPath === "packages/core/README.md");
    expect(coreReadme?.reasons).toEqual(["package-readme"]);
  });

  it("resolves service impact and source paths", () => {
    const model = buildImpactModel(sources, documents);
    const payments = queryImpact(model, "payments");
    expect(payments.targets.map((node) => `${node.kind}:${node.name}`)).toEqual([
      "service:payments",
    ]);
    expect(payments.directDependents.map((node) => node.name)).toEqual(["api"]);
    expect(payments.transitiveDependents.map((node) => node.name)).toEqual(["worker"]);

    const byPath = queryImpact(model, "packages/core/src/index.ts");
    expect(byPath.targets.map((node) => node.id)).toEqual(["package:repo:@demo/core"]);
  });

  it("uses same-source metadata matches when names collide and tolerates cycles", () => {
    const model = buildImpactModel(
      [
        {
          name: "first",
          artifacts: [
            {
              kind: "package-manifest",
              relPath: "packages/a/package.json",
              content: '{"name":"@demo/a","dependencies":{"@demo/b":"workspace:*"}}',
            },
            {
              kind: "package-manifest",
              relPath: "packages/b/package.json",
              content: '{"name":"@demo/b","dependencies":{"@demo/a":"workspace:*"}}',
            },
          ],
        },
        {
          name: "second",
          artifacts: [
            {
              kind: "package-manifest",
              relPath: "packages/a/package.json",
              content: '{"name":"@demo/a","dependencies":{"@demo/b":"workspace:*"}}',
            },
            {
              kind: "package-manifest",
              relPath: "packages/b/package.json",
              content: '{"name":"@demo/b"}',
            },
          ],
        },
      ],
      [
        document("docs/guide.md", "---\npackages: [@demo/a]\n---\n", {
          sourceName: "second",
          mount: "/second",
        }),
      ],
    );

    const result = queryImpact(model, "@demo/b");
    expect(result.targets.map((node) => node.id)).toEqual([
      "package:first:@demo/b",
      "package:second:@demo/b",
    ]);
    expect(result.directDependents.map((node) => node.id)).toEqual([
      "package:first:@demo/a",
      "package:second:@demo/a",
    ]);
    expect(result.transitiveDependents).toEqual([]);
    expect(result.documents.map((item) => `${item.sourceName}:${item.relPath}`)).toEqual([
      "second:docs/guide.md",
    ]);

    const scoped = queryImpact(model, "second:@demo/b");
    expect(scoped.directDependents.map((node) => node.id)).toEqual(["package:second:@demo/a"]);
  });
});
