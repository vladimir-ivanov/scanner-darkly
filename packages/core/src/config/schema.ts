import { z } from "zod";

const audienceSchema = z.enum(["consume", "contribute", "guideline"]);

const sourceSchema = z
  .object({
    name: z.string().min(1),
    label: z.string().min(1).optional(),
    url: z.string().min(1).optional(),
    path: z.string().min(1).optional(),
    ref: z.string().min(1).default("HEAD"),
    subdir: z.string().default("."),
    mount: z.string().default("/"),
    include: z.array(z.string()).default(["**/*.md", "**/*.mdx"]),
    exclude: z
      .array(z.string())
      .default([
        "**/node_modules/**",
        "**/target/**",
        "**/tests/**",
        "**/benches/**",
        "**/CHANGELOG*.md",
        "**/vendor/**",
      ]),
    audience_defaults: z
      .array(
        z
          .object({
            match: z.string().min(1),
            audience: audienceSchema,
          })
          .strict(),
      )
      .default([]),
  })
  .strict()
  .superRefine((source, context) => {
    if (Boolean(source.url) === Boolean(source.path)) {
      context.addIssue({
        code: "custom",
        path: ["url"],
        message: 'Specify exactly one of "url" or "path".',
      });
    }
  });

export const configSchema = z
  .object({
    site: z
      .object({
        title: z.string().min(1).default("Engineering Docs"),
        base: z.string().default("/"),
      })
      .strict()
      .prefault({}),
    viewer: z
      .object({
        target: z.enum(["rspress", "mdbook"]).default("rspress"),
        mdbook: z
          .object({
            binary: z.string().min(1).default("mdbook"),
            audience_as: z.literal("parts").default("parts"),
            mermaid: z.boolean().default(false),
          })
          .strict()
          .prefault({}),
        rspress: z
          .object({
            nav_form: z.enum(["files", "config"]).default("files"),
            port: z.number().int().min(1).max(65535).default(3000),
          })
          .strict()
          .prefault({}),
      })
      .strict()
      .prefault({}),
    sources: z.array(sourceSchema).default([]),
    diagrams: z
      .object({
        enabled: z
          .array(
            z.enum([
              "workspace-deps",
              "repo-map",
              "prisma-erd",
              "service-topology",
              "contract-topology",
            ]),
          )
          .default([]),
        mount: z.string().min(1).default("/architecture"),
      })
      .strict()
      .optional(),
    nav: z
      .object({
        max_depth: z.number().int().min(1).max(8).default(4),
        transparent: z.array(z.string().min(1)).default([]),
        collapse_chains: z.boolean().default(false),
        order_by: z.literal("order-then-title").default("order-then-title"),
      })
      .strict()
      .prefault({}),
    links: z
      .object({
        out_of_scope: z.enum(["rewrite-to-remote", "fail", "leave"]).default("rewrite-to-remote"),
        external: z.enum(["ignore", "check"]).default("ignore"),
        anchors: z.enum(["fail", "warn"]).default("fail"),
      })
      .strict()
      .prefault({}),
    markup: z
      .object({
        html: z.enum(["sanitize", "leave"]).default("sanitize"),
        mdx_files: z
          .enum(["trusted", "sanitize", "reject", "skip", "as-markdown"])
          .default("trusted"),
      })
      .strict()
      .prefault({}),
    audience: z
      .object({
        required: z.boolean().default(true),
        fallback: audienceSchema.default("consume"),
        tabs: z
          .array(
            z
              .object({
                id: audienceSchema,
                label: z.string().min(1),
              })
              .strict(),
          )
          .default([
            { id: "consume", label: "Consume" },
            { id: "contribute", label: "Contribute" },
            { id: "guideline", label: "Guidelines" },
          ]),
      })
      .strict()
      .prefault({}),
    cache_dir: z.string().min(1).default(".darkly-cache"),
    source_cache_dir: z.string().min(1).optional(),
    cache_sources: z.boolean().default(true),
    refresh_sources: z.boolean().default(true),
  })
  .strict()
  .superRefine((config, context) => {
    const sourceNames = new Set<string>();
    for (const [index, source] of config.sources.entries()) {
      if (sourceNames.has(source.name)) {
        context.addIssue({
          code: "custom",
          path: ["sources", index, "name"],
          message: `Duplicate source name "${source.name}".`,
        });
      }
      sourceNames.add(source.name);
    }
  });

export type DarklyConfig = z.infer<typeof configSchema>;
