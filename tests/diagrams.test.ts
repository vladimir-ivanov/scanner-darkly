import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  detectArtifacts,
  generateContractTopologyGraph,
  generateEntityRelationshipGraph,
  generateRepositoryGraph,
  generateServiceTopologyGraph,
  generateWorkspaceDependencyGraph,
} from "../packages/core/src/index.js";
import {
  renderDiagramMarkdown,
  renderDiagramMdx,
  stageRspress,
} from "../packages/adapters/src/index.js";

describe("structural artifacts and diagrams", () => {
  it("detects structural manifests and excludes ignored files", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-artifacts-"));
    try {
      await mkdir(join(root, "packages", "core"), { recursive: true });
      await mkdir(join(root, "ignored"), { recursive: true });
      await mkdir(join(root, "dist"), { recursive: true });
      await writeFile(
        join(root, "package.json"),
        JSON.stringify({ name: "root", workspaces: ["packages/*"] }),
      );
      await writeFile(join(root, "packages", "core", "package.json"), '{"name":"@demo/core"}');
      await writeFile(join(root, "ignored", "schema.prisma"), "model Ignored {\n id Int\n}");
      await writeFile(join(root, "dist", "package.json"), JSON.stringify({ name: "built-output" }));

      const artifacts = await detectArtifacts(root, ["ignored/**"]);
      expect(artifacts.map(({ kind, relPath }) => [kind, relPath])).toEqual([
        ["workspace-manifest", "package.json"],
        ["package-manifest", "packages/core/package.json"],
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("generates internal workspace dependencies and clickable README links", () => {
    const graph = generateWorkspaceDependencyGraph(
      [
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
          relPath: "packages/cli/package.json",
          content: '{"name":"@demo/cli","dependencies":{"@demo/core":"workspace:*"}}',
        },
      ],
      new Map([
        ["packages/core", "/packages/core/"],
        ["packages/cli", "/packages/cli/"],
      ]),
    );

    expect(graph.nodes.map(({ label }) => label)).toEqual(["@demo/cli", "@demo/core"]);
    expect(graph.edges).toHaveLength(1);
    expect(graph.links).toContainEqual({
      nodeId: "n__demo_core",
      url: "/packages/core/",
      title: "Open @demo/core README",
    });
    expect(renderDiagramMarkdown("Workspace", graph)).toContain(
      'click n__demo_core "/packages/core/"',
    );
  });

  it("generates entity relationships from Prisma and SQL schemas", () => {
    const graph = generateEntityRelationshipGraph([
      {
        kind: "prisma-schema",
        relPath: "schema.prisma",
        content: `model User {
 id Int @id
 posts Post[]
}
model Post {
 id Int @id
 author User @relation(fields: [authorId], references: [id])
}
model audit_log {
 id Int @id
 user User?
}`,
      },
      {
        kind: "sql-schema",
        relPath: "schema.sql",
        content: `CREATE TABLE public.account (id INT PRIMARY KEY);
CREATE TABLE "public"."invoice" (account_id INT REFERENCES "public"."account"(id));
CREATE TABLE public.payment (id INT PRIMARY KEY);
ALTER TABLE ONLY public.invoice
  ADD CONSTRAINT invoice_payment_fk FOREIGN KEY (payment_id) REFERENCES public.payment(id);`,
      },
    ]);

    expect(graph.nodes.map(({ label }) => label).sort()).toEqual([
      "Post",
      "User",
      "account",
      "audit_log",
      "invoice",
      "payment",
    ]);
    expect(graph.edges).toHaveLength(5);
  });

  it("generates service and repository maps in the shared graph format", () => {
    const graph = generateServiceTopologyGraph([
      {
        kind: "docker-compose",
        relPath: "docker-compose.yml",
        content: `services:
  api:
    depends_on:
      - db
    ports:
      - "8080:80"
  db:
    image: postgres
`,
      },
    ]);
    expect(graph.nodes.map(({ label }) => label)).toEqual(["api (8080:80)", "db"]);
    expect(graph.edges).toHaveLength(1);

    const repositories = generateRepositoryGraph([
      { name: "docs", mount: "/docs" },
      { name: "api", mount: "/api" },
    ]);
    expect(repositories.nodes.map(({ label }) => label)).toEqual(["docs (/docs)", "api (/api)"]);
    expect(repositories.links.map(({ url }) => url)).toEqual(["/docs", "/api"]);
  });

  it("handles pnpm and Cargo workspace dependencies", () => {
    const graph = generateWorkspaceDependencyGraph([
      {
        kind: "pnpm-workspace",
        relPath: "pnpm-workspace.yaml",
        content: "packages:\n  - packages/*\n",
      },
      {
        kind: "package-manifest",
        relPath: "packages/core/package.json",
        content: '{"name":"@demo/core"}',
      },
      {
        kind: "package-manifest",
        relPath: "packages/web/package.json",
        content: '{"name":"@demo/web","devDependencies":{"@demo/core":"workspace:*"}}',
      },
      {
        kind: "cargo-manifest",
        relPath: "Cargo.toml",
        content: '[workspace]\nmembers = ["crates/*"]\n',
      },
      {
        kind: "cargo-manifest",
        relPath: "crates/app/Cargo.toml",
        content: '[package]\nname = "demo-app"\n[dependencies]\ndemo-core = { path = "../core" }\n',
      },
      {
        kind: "cargo-manifest",
        relPath: "crates/core/Cargo.toml",
        content: '[package]\nname = "demo-core"\n',
      },
    ]);

    expect(graph.nodes.map(({ label }) => label).sort()).toEqual([
      "@demo/core",
      "@demo/web",
      "demo-app",
      "demo-core",
    ]);
    expect(graph.edges).toHaveLength(2);
  });

  it("parses inline compose lists and mapping depends_on entries", () => {
    const graph = generateServiceTopologyGraph([
      {
        kind: "docker-compose",
        relPath: "docker-compose.yml",
        content: `services:
  api:
    image: app
    ports: ["8080:80", "127.0.0.1:8443:443"] # public ports
    depends_on: [db, cache] # start order
  db:
    image: postgres
  cache:
    image: redis
    depends_on:
      db:
        condition: service_healthy
`,
      },
    ]);

    expect(graph.nodes.map(({ label }) => label)).toEqual([
      "api (8080:80, 8443:443)",
      "cache",
      "db",
    ]);
    expect(graph.edges).toHaveLength(3);
  });

  it("respects workspace globs, root prefixes, and negations", () => {
    const graph = generateWorkspaceDependencyGraph([
      {
        kind: "workspace-manifest",
        relPath: "frontend/package.json",
        content: '{"name":"root","workspaces":["packages/*","!packages/ignored"]}',
      },
      {
        kind: "package-manifest",
        relPath: "frontend/packages/core/package.json",
        content: '{"name":"@demo/core"}',
      },
      {
        kind: "package-manifest",
        relPath: "frontend/packages/app/package.json",
        content: '{"name":"@demo/app","dependencies":{"@demo/core":"workspace:*"}}',
      },
      {
        kind: "package-manifest",
        relPath: "frontend/packages/ignored/package.json",
        content: '{"name":"@demo/ignored"}',
      },
      {
        kind: "package-manifest",
        relPath: "frontend/packages/core/fixtures/package.json",
        content: '{"name":"@demo/fixture"}',
      },
    ]);

    expect(graph.nodes.map(({ label }) => label)).toEqual(["@demo/app", "@demo/core"]);
    expect(graph.edges).toEqual([{ from: "n__demo_app", to: "n__demo_core" }]);
  });

  it("renders MDX diagrams as linked React SVG and stages them", async () => {
    const graph = generateWorkspaceDependencyGraph(
      [
        {
          kind: "workspace-manifest",
          relPath: "package.json",
          content: '{"name":"root","workspaces":["packages/*"]}',
        },
        {
          kind: "package-manifest",
          relPath: "packages/core/package.json",
          content: '{"name":"@demo/<core>"}',
        },
        {
          kind: "package-manifest",
          relPath: "packages/cli/package.json",
          content: '{"name":"@demo/cli","dependencies":{"@demo/<core>":"workspace:*"}}',
        },
      ],
      new Map([["packages/core", "/packages/core/"]]),
    );
    const mdx = renderDiagramMdx("Workspace & Dependencies", graph);

    expect(mdx).toContain("# Workspace & Dependencies");
    expect(mdx).toContain("<svg");
    expect(mdx).toContain('href="/packages/core/"');
    expect(mdx).toContain("@demo/&lt;core&gt;");
    expect(mdx).toContain("markerEnd");

    const siteDir = await mkdtemp(join(tmpdir(), "darkly-diagram-mdx-"));
    try {
      await stageRspress(siteDir, {
        title: "Demo Docs",
        base: "/",
        maxDepth: 4,
        port: 3000,
        pages: [
          {
            sourceName: "architecture",
            mount: "/architecture",
            relPath: "workspace-deps.md",
            title: "Workspace Dependencies",
            content: mdx,
          },
        ],
      });

      const staged = await readFile(join(siteDir, "docs/architecture/workspace-deps.md"), "utf8");
      expect(staged).toContain("<svg");
      expect(staged).toContain("Workspace & Dependencies");
    } finally {
      await rm(siteDir, { recursive: true, force: true });
    }
  });

  it("detects contract schemas and metadata files", async () => {
    const root = await mkdtemp(join(tmpdir(), "darkly-contract-artifacts-"));
    try {
      await mkdir(join(root, "contracts"), { recursive: true });
      await writeFile(join(root, "contracts", "orders.proto"), 'syntax = "proto3";\n');
      await writeFile(join(root, "contracts", "events.avdl"), "protocol Events {}\n");
      await writeFile(join(root, "contracts", "event.avsc"), '{"type":"record","name":"Event"}\n');
      await writeFile(join(root, "contracts", "orders.graphql"), "type Query { order: String }\n");
      await writeFile(join(root, "contracts", "asyncapi.yaml"), "asyncapi: 2.6.0\n");
      await writeFile(join(root, "contracts", "openapi.yaml"), "openapi: 3.1.0\n");
      await writeFile(
        join(root, "contracts", "kafka-topics.yaml"),
        "topics:\n  - orders.created\n",
      );
      await writeFile(join(root, "schema.dbml"), "Table users { id int }\n");

      const artifacts = await detectArtifacts(root);
      expect(artifacts.map(({ kind, relPath }) => [kind, relPath])).toEqual([
        ["asyncapi-contract", "contracts/asyncapi.yaml"],
        ["avro-schema", "contracts/event.avsc"],
        ["avro-idl", "contracts/events.avdl"],
        ["kafka-contract", "contracts/kafka-topics.yaml"],
        ["openapi-contract", "contracts/openapi.yaml"],
        ["graphql-schema", "contracts/orders.graphql"],
        ["protobuf-schema", "contracts/orders.proto"],
        ["dbml-schema", "schema.dbml"],
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("generates contract topology graphs for API and event contracts", () => {
    const graph = generateContractTopologyGraph([
      {
        kind: "protobuf-schema",
        relPath: "contracts/orders.proto",
        content: `syntax = "proto3";
package orders;
message OrderRequest { string id = 1; }
message OrderReply { OrderRequest order = 1; }
service Orders {
  rpc GetOrder (OrderRequest) returns (OrderReply);
}`,
      },
      {
        kind: "avro-idl",
        relPath: "contracts/events.avdl",
        content: `protocol Messages {
  record Event { string id; }
  record Envelope { Event event; array<Event> history; }
  Envelope wrap(Event input);
}`,
      },
      {
        kind: "avro-schema",
        relPath: "contracts/user.avsc",
        content: JSON.stringify([
          {
            type: "record",
            name: "User",
            fields: [{ name: "friend", type: "Friend" }],
          },
          { type: "record", name: "Friend", fields: [{ name: "id", type: "string" }] },
        ]),
      },
      {
        kind: "graphql-schema",
        relPath: "contracts/orders.graphql",
        content: `type Order { id: ID! customer: Customer }
type Customer { id: ID! orders: [Order!]! }
type Query { order(id: ID!): Order }`,
      },
      {
        kind: "asyncapi-contract",
        relPath: "contracts/asyncapi.yaml",
        content: `asyncapi: 2.6.0
info:
  title: Orders Events
  version: 1.0.0
servers:
  production:
    protocol: kafka
    host: kafka.example.com
channels:
  orders/created:
    publish:
      operationId: publishOrderCreated
      message:
        $ref: '#/components/messages/OrderCreated'
components:
  messages:
    OrderCreated:
      name: OrderCreated
`,
      },
      {
        kind: "openapi-contract",
        relPath: "contracts/openapi.yaml",
        content: `openapi: 3.1.0
info:
  title: Orders API
  version: 1.0.0
paths:
  /orders:
    get:
      operationId: listOrders
`,
      },
      {
        kind: "kafka-contract",
        relPath: "contracts/kafka-topics.yaml",
        content: `name: Orders Service
brokers:
  - kafka://broker:9092
topics:
  - orders.created
  - name: orders.cancelled
`,
      },
    ]);

    const labels = graph.nodes.map(({ label }) => label);
    expect(labels).toEqual(
      expect.arrayContaining([
        "Orders",
        "OrderRequest",
        "OrderReply",
        "Messages",
        "Event",
        "Envelope",
        "User",
        "Friend",
        "Order",
        "Customer",
        "Query",
        "orders/created",
        "OrderCreated",
        "production (kafka://kafka.example.com)",
        "Orders API",
        "GET /orders",
        "Orders Service",
        "orders.created",
        "orders.cancelled",
        "kafka://broker:9092",
      ]),
    );
    const nodeId = (label: string) => graph.nodes.find((node) => node.label === label)?.id;
    const hasEdge = (from: string, to: string, label?: string) =>
      graph.edges.some(
        (edge) =>
          edge.from === nodeId(from) &&
          edge.to === nodeId(to) &&
          (label === undefined || edge.label === label),
      );
    expect(hasEdge("Orders", "OrderRequest", "GetOrder request")).toBe(true);
    expect(hasEdge("Orders", "OrderReply", "GetOrder response")).toBe(true);
    expect(hasEdge("OrderReply", "OrderRequest", "order")).toBe(true);
    expect(hasEdge("Envelope", "Event", "event")).toBe(true);
    expect(hasEdge("Messages", "Envelope", "wrap")).toBe(true);
    expect(hasEdge("User", "Friend", "friend")).toBe(true);
    expect(hasEdge("Order", "Customer", "customer")).toBe(true);
    expect(hasEdge("Query", "Order", "order")).toBe(true);
    expect(hasEdge("Orders Events", "orders/created", "publish")).toBe(true);
    expect(hasEdge("orders/created", "OrderCreated", "publishOrderCreated")).toBe(true);
    expect(hasEdge("Orders Events", "production (kafka://kafka.example.com)", "kafka")).toBe(true);
    expect(hasEdge("Orders API", "GET /orders", "listOrders")).toBe(true);
    expect(hasEdge("Orders Service", "orders.created", "topic")).toBe(true);
    expect(hasEdge("Orders Service", "kafka://broker:9092", "broker")).toBe(true);
    expect(renderDiagramMarkdown("Contracts", graph)).toContain("```mermaid");
  });

  it("generates entity relationships from DBML schemas", () => {
    const graph = generateEntityRelationshipGraph([
      {
        kind: "dbml-schema",
        relPath: "schema.dbml",
        content: `Table users {
  id int [pk]
}

Table orders {
  id int [pk]
  user_id int [ref: > users.id]
}

Ref: orders.id > users.id
`,
      },
    ]);
    expect(graph.nodes.map(({ label }) => label).sort()).toEqual(["orders", "users"]);
    expect(graph.edges).toEqual([{ from: "n_table_orders", to: "n_table_users" }]);
  });
});
