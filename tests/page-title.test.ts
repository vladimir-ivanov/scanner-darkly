import { describe, expect, it } from "vitest";
import { inferPageTitle } from "@darkly/adapters";

describe("page title inference", () => {
  it("uses a parent directory title for index pages without a title or heading", () => {
    expect(
      inferPageTitle("Blog content without a heading.", "src/blog/headless-ui-v1-4/index.mdx"),
    ).toBe("Headless ui v1 4");
  });

  it("uses Overview for an untitled root index page", () => {
    expect(inferPageTitle("Content without a heading.", "index.md")).toBe("Overview");
  });
});
