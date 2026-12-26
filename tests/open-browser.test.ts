import { describe, expect, it } from "vitest";
import { browserCommand } from "../packages/cli/src/open-browser.js";

describe("static site browser command", () => {
  it("opens the static preview URL with the platform's default browser handler", () => {
    const url = "http://localhost:4173/";

    expect(browserCommand(url, "darwin")).toEqual({ command: "open", args: [url] });
    expect(browserCommand(url, "linux")).toEqual({ command: "xdg-open", args: [url] });
    expect(browserCommand(url, "win32")).toEqual({
      command: "rundll32.exe",
      args: ["url.dll,FileProtocolHandler", url],
    });
  });
});
