import { readFile } from "node:fs/promises";
import { parse } from "smol-toml";
import { configSchema, type DarklyConfig } from "./schema.js";

export class ConfigError extends Error {
  constructor(
    message: string,
    readonly filePath: string,
  ) {
    super(`${filePath}: ${message}`);
    this.name = "ConfigError";
  }
}

export function parseConfig(text: string, filePath = "darkly.toml"): DarklyConfig {
  let value: unknown;
  try {
    value = parse(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ConfigError(`invalid TOML: ${message}`, filePath);
  }

  const result = configSchema.safeParse(value);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => {
      const path = issue.code === "unrecognized_keys" ? [...issue.path, ...issue.keys] : issue.path;
      const key = path.length > 0 ? path.join(".") : "configuration";
      return `"${key}": ${issue.message}`;
    });
    throw new ConfigError(`invalid configuration (${issues.join("; ")})`, filePath);
  }

  return result.data;
}

export async function loadConfigIfExists(filePath: string): Promise<DarklyConfig | undefined> {
  let text: string;
  try {
    text = await readFile(filePath, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    const message = error instanceof Error ? error.message : String(error);
    throw new ConfigError(`could not read config: ${message}`, filePath);
  }

  return parseConfig(text, filePath);
}

export async function loadConfig(filePath: string): Promise<DarklyConfig> {
  let text: string;
  try {
    text = await readFile(filePath, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ConfigError(`could not read config: ${message}`, filePath);
  }

  return parseConfig(text, filePath);
}
