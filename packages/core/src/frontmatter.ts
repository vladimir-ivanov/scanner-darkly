export type FrontmatterValue = string | string[];
export type ParsedFrontmatter = Record<string, FrontmatterValue>;

function stripInlineComment(value: string): string {
  if (value.startsWith('"') || value.startsWith("'")) return value;
  return value.replace(/\s+#.*$/, "").trim();
}

function unquoteScalar(raw: string): string {
  const value = stripInlineComment(raw.trim());
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    try {
      return JSON.parse(value) as string;
    } catch {
      return value.slice(1, -1);
    }
  }
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replaceAll("''", "'");
  }
  return value;
}

function splitInlineList(raw: string): string[] {
  const values: string[] = [];
  let current = "";
  let quote: string | undefined;
  let escaped = false;
  for (const character of raw) {
    if (escaped) {
      current += character;
      escaped = false;
      continue;
    }
    if (character === "\\" && quote === '"') {
      current += character;
      escaped = true;
      continue;
    }
    if (quote) {
      current += character;
      if (character === quote) quote = undefined;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      current += character;
      continue;
    }
    if (character === ",") {
      const value = unquoteScalar(current);
      if (value) values.push(value);
      current = "";
      continue;
    }
    current += character;
  }
  const value = unquoteScalar(current);
  if (value) values.push(value);
  return values;
}

export function parseFrontmatter(content: string): ParsedFrontmatter {
  const block = content.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!block) return {};
  const result: ParsedFrontmatter = {};
  let listKey: string | undefined;
  for (const line of (block[1] ?? "").split(/\r?\n/)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const keyMatch = line.match(/^([A-Za-z\d_-]+):(?:\s*(.*))?$/);
    if (keyMatch) {
      const key = keyMatch[1];
      if (!key) continue;
      const rest = (keyMatch[2] ?? "").trim();
      listKey = undefined;
      if (!rest) {
        result[key] = [];
        listKey = key;
      } else if (rest.startsWith("[") && rest.endsWith("]")) {
        result[key] = splitInlineList(rest.slice(1, -1));
      } else {
        result[key] = unquoteScalar(rest);
      }
      continue;
    }
    const listMatch = line.match(/^\s*-\s+(.*)$/);
    if (!listMatch || !listKey) continue;
    const value = unquoteScalar(listMatch[1] ?? "");
    const list = result[listKey];
    if (value && Array.isArray(list)) list.push(value);
  }
  return result;
}

export function frontmatterString(frontmatter: ParsedFrontmatter, key: string): string | undefined {
  const value = frontmatter[key];
  return typeof value === "string" ? value : undefined;
}

export function frontmatterList(frontmatter: ParsedFrontmatter, key: string): string[] {
  const value = frontmatter[key];
  if (Array.isArray(value)) return value;
  return typeof value === "string" && value.trim() ? [value.trim()] : [];
}
