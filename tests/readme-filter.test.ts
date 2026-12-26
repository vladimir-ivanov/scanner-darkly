import { describe, expect, it } from "vitest";
import { filterShortReadmes } from "../packages/core/src/scan/readme-filter.js";

describe("short README filtering", () => {
  it("omits only README pages below the prose-word threshold", () => {
    const documents = [
      {
        relPath: "crates/biome_yaml_syntax/README.md",
        content:
          "SyntaxKind and common rowan definitions for biome_yaml_parser. Follow the documentation.",
      },
      { relPath: "crates/biome_yaml_syntax/guide.md", content: "A short regular page." },
      {
        relPath: "crates/biome_yaml_parser/README.MDX",
        content:
          "# YAML parser\n\nA useful guide with enough words to keep this page in the navigation.",
      },
    ];

    expect(filterShortReadmes(documents, 11).map(({ relPath }) => relPath)).toEqual([
      "crates/biome_yaml_syntax/guide.md",
      "crates/biome_yaml_parser/README.MDX",
    ]);
  });

  it("does not count frontmatter, fenced code, inline code, or link URLs", () => {
    const documents = [
      {
        relPath: "README.md",
        content: [
          "---",
          "title: A frontmatter title",
          "---",
          "",
          "Useful [documentation](https://example.com/a-long-url) here, and `syntax marker`.",
          "",
          "```ts",
          "const a lotOfWords = 'inside code';",
          "```",
        ].join("\n"),
      },
    ];

    expect(filterShortReadmes(documents, 5)).toEqual([]);
    expect(filterShortReadmes(documents, 4)).toEqual(documents);
  });

  it("keeps all README pages when the threshold is zero", () => {
    const documents = [{ relPath: "README.md", content: "Short." }];
    expect(filterShortReadmes(documents, 0)).toBe(documents);
  });

  it("rejects negative and fractional thresholds", () => {
    const documents = [{ relPath: "README.md", content: "Short." }];
    expect(() => filterShortReadmes(documents, -1)).toThrow("non-negative integer");
    expect(() => filterShortReadmes(documents, 1.5)).toThrow("non-negative integer");
  });
});
