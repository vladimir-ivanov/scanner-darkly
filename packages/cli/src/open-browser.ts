import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";

export function browserCommand(indexPath: string, platform = process.platform) {
  const url = pathToFileURL(indexPath).href;
  if (platform === "darwin") return { command: "open", args: [url] };
  if (platform === "win32") {
    return { command: "rundll32.exe", args: ["url.dll,FileProtocolHandler", url] };
  }
  return { command: "xdg-open", args: [url] };
}

export function openInBrowser(indexPath: string): Promise<void> {
  const { command, args } = browserCommand(indexPath);
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: "ignore" });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}
