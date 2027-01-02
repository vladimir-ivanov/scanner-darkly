export const minimumNodeVersion = "22.12.0";

export function isSupportedNodeVersion(version: string = process.versions.node): boolean {
  const match = version.trim().match(/^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/);
  if (!match) return false;
  const [major, minor] = [Number(match[1]), Number(match[2])];
  return major > 22 || (major === 22 && minor >= 12);
}

export function unsupportedNodeVersionMessage(version: string = process.versions.node): string {
  return `Scanner Darkly requires Node.js ${minimumNodeVersion} or newer. You are using Node.js ${version}. Please upgrade Node and try again.`;
}

export function ensureSupportedNodeVersion(version: string = process.versions.node): void {
  if (!isSupportedNodeVersion(version)) {
    throw new Error(unsupportedNodeVersionMessage(version));
  }
}
