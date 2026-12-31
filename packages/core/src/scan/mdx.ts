import remarkMdx from "remark-mdx";
import remarkParse from "remark-parse";
import { unified } from "unified";

export interface MissingMdxComponent {
  name: string;
  line: number;
}

interface AstNode {
  type?: string;
  name?: string | null;
  position?: { start?: { line?: number; column?: number } };
  children?: AstNode[];
  attributes?: AstNode[];
  value?: unknown;
  data?: { estree?: { body?: EstreeNode[] } };
}

interface EsTreeNode {
  type?: string;
  name?: string;
  object?: EsTreeNode;
  property?: EsTreeNode;
  openingElement?: { name?: EsTreeNode };
  loc?: { start?: { line?: number } };
}

interface EstreeNode {
  type: string;
  name?: string;
  local?: EstreeNode;
  specifiers?: EstreeNode[];
  importKind?: string;
  declaration?: EstreeNode | null;
  declarations?: EstreeNode[];
  id?: EstreeNode | null;
  properties?: EstreeNode[];
  value?: EstreeNode;
  argument?: EstreeNode;
  elements?: Array<EstreeNode | null>;
  left?: EstreeNode;
}

const identifierName = /^[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*$/u;

function blankFrontmatter(content: string): string {
  const match = content.match(/^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!match) return content;
  const newlineCount = match[0].match(/\r?\n/g)?.length ?? 0;
  return `${"\n".repeat(newlineCount)}${content.slice(match[0].length)}`;
}

function collectPatternNames(pattern: EstreeNode | null | undefined, names: Set<string>): void {
  if (!pattern) return;
  switch (pattern.type) {
    case "Identifier":
      if (pattern.name) names.add(pattern.name);
      break;
    case "ObjectPattern":
      for (const property of pattern.properties ?? []) {
        collectPatternNames(property, names);
      }
      break;
    case "ArrayPattern":
      for (const element of pattern.elements ?? []) {
        collectPatternNames(element, names);
      }
      break;
    case "Property":
    case "RestElement":
      collectPatternNames(pattern.value ?? pattern.argument, names);
      break;
    case "AssignmentPattern":
      collectPatternNames(pattern.left, names);
      break;
    default:
      break;
  }
}

function collectBindings(tree: AstNode, names: Set<string>): void {
  const visit = (node: AstNode): void => {
    if (node.type === "mdxjsEsm") {
      for (const statement of node.data?.estree?.body ?? []) {
        if (statement.type === "ImportDeclaration" && statement.importKind !== "type") {
          for (const specifier of statement.specifiers ?? []) {
            if (specifier.importKind !== "type" && specifier.local?.name) {
              names.add(specifier.local.name);
            }
          }
          continue;
        }
        if (
          statement.type === "ExportNamedDeclaration" ||
          statement.type === "ExportDefaultDeclaration"
        ) {
          const declaration = statement.declaration;
          if (!declaration) continue;
          if (declaration.type === "VariableDeclaration") {
            for (const declarator of declaration.declarations ?? []) {
              collectPatternNames(declarator.id, names);
            }
          } else if (
            (declaration.type === "FunctionDeclaration" ||
              declaration.type === "ClassDeclaration") &&
            declaration.id?.name
          ) {
            names.add(declaration.id.name);
          }
        }
      }
    }
    for (const child of node.children ?? []) visit(child);
  };
  visit(tree);
}

function referencedName(name: string): string | undefined {
  if (name.includes(":")) return undefined;
  if (name.includes(".")) {
    const root = name.split(".")[0] ?? "";
    return identifierName.test(root) ? name : undefined;
  }
  return identifierName.test(name) && !/^[a-z]/.test(name) && name !== "MDXLayout"
    ? name
    : undefined;
}

function rootName(name: string): string {
  return name.split(".")[0] ?? name;
}

function jsxElementName(node: EsTreeNode | undefined): string | undefined {
  if (!node) return undefined;
  if (node.type === "JSXIdentifier") return node.name;
  if (node.type === "JSXMemberExpression") {
    const object = jsxElementName(node.object);
    const property = jsxElementName(node.property);
    return object && property ? `${object}.${property}` : undefined;
  }
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function findMissingMdxComponents(content: string): MissingMdxComponent[] {
  if (!content.includes("<")) return [];
  let tree: AstNode;
  try {
    tree = unified().use(remarkParse).use(remarkMdx).parse(blankFrontmatter(content)) as AstNode;
  } catch {
    return [];
  }

  const bound = new Set<string>();
  collectBindings(tree, bound);
  const missing: MissingMdxComponent[] = [];
  const seen = new Set<string>();
  const addMissing = (rawName: string, line: number): void => {
    const name = referencedName(rawName);
    if (!name || bound.has(rootName(name))) return;
    const key = `${name}\0${line}`;
    if (seen.has(key)) return;
    seen.add(key);
    missing.push({ name, line });
  };

  const visitEstree = (value: unknown, fallbackLine: number): void => {
    if (Array.isArray(value)) {
      for (const item of value) visitEstree(item, fallbackLine);
      return;
    }
    if (!isRecord(value)) return;
    const node = value as EsTreeNode;
    if (node.type === "JSXElement") {
      const name = jsxElementName(node.openingElement?.name);
      if (name) addMissing(name, node.loc?.start?.line ?? fallbackLine);
    }
    for (const nested of Object.values(value)) visitEstree(nested, fallbackLine);
  };

  const visit = (node: AstNode): void => {
    if (node.type === "mdxJsxFlowElement" || node.type === "mdxJsxTextElement") {
      addMissing(node.name ?? "", node.position?.start?.line ?? 1);
    }
    if (node.type === "mdxFlowExpression" || node.type === "mdxTextExpression") {
      visitEstree(node.data?.estree, node.position?.start?.line ?? 1);
    }
    for (const attribute of node.attributes ?? []) {
      visitEstree(attribute, node.position?.start?.line ?? 1);
    }
    for (const child of node.children ?? []) visit(child);
  };
  visit(tree);
  return missing;
}
