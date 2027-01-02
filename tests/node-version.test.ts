import { describe, expect, it } from "vitest";
import {
  ensureSupportedNodeVersion,
  isSupportedNodeVersion,
  minimumNodeVersion,
  unsupportedNodeVersionMessage,
} from "../packages/cli/src/node-version.js";

describe("Node.js version guard", () => {
  it("accepts Node 22.12 and newer", () => {
    expect(isSupportedNodeVersion("22.12.0")).toBe(true);
    expect(isSupportedNodeVersion("22.19.11")).toBe(true);
    expect(isSupportedNodeVersion("24.0.0")).toBe(true);
  });

  it("rejects older supported-major and older-major versions", () => {
    expect(isSupportedNodeVersion("22.11.0")).toBe(false);
    expect(isSupportedNodeVersion("20.19.0")).toBe(false);
    expect(isSupportedNodeVersion("18.20.4")).toBe(false);
    expect(isSupportedNodeVersion("not-a-version")).toBe(false);
  });

  it("throws an actionable error for unsupported versions", () => {
    expect(() => ensureSupportedNodeVersion("20.19.0")).toThrow(
      unsupportedNodeVersionMessage("20.19.0"),
    );
    expect(minimumNodeVersion).toBe("22.12.0");
  });
});
