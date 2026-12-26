import { describe, expect, it } from "vitest";
import { browserCommand } from "../packages/cli/src/open-browser.js";

describe("static site browser command", () => {
  it("opens the generated index URL with the platform's default browser handler", () => {
    const indexPath = "/tmp/site with spaces/index.html";
    const url = "file:///tmp/site%20with%20spaces/index.html";

    expect(browserCommand(indexPath, "darwin")).toEqual({ command: "open", args: [url] });
    expect(browserCommand(indexPath, "linux")).toEqual({ command: "xdg-open", args: [url] });
    expect(browserCommand(indexPath, "win32")).toEqual({
      command: "rundll32.exe",
      args: ["url.dll,FileProtocolHandler", url],
    });
  });
});
