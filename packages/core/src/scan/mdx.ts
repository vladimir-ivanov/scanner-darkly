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
  data?: { estree?: unknown };
}

interface EsTreeNode {
  type?: string;
  name?: string;
  local?: EsTreeNode;
  specifiers?: EsTreeNode[];
  importKind?: string;
  declaration?: EsTreeNode | null;
  declarations?: EsTreeNode[];
  id?: EsTreeNode | null;
  properties?: EsTreeNode[];
  value?: unknown;
  argument?: unknown;
  elements?: Array<unknown>;
  object?: unknown;
  property?: unknown;
  openingElement?: { name?: unknown };
  params?: unknown[];
  param?: unknown;
  init?: unknown;
  left?: unknown;
  body?: unknown;
  cases?: unknown[];
  kind?: string;
  loc?: { start?: { line?: number } };
}

const identifierName = /^[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*$/u;

function blankFrontmatter(content: string): string {
  const match = content.match(/^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!match) return content;
  const newlineCount = match[0].match(/\r?\n/g)?.length ?? 0;
  return `${"\n".repeat(newlineCount)}${content.slice(match[0].length)}`;
}

function collectPatternNames(pattern: unknown, names: Set<string>): void {
  if (!isRecord(pattern)) return;
  const node = pattern as EsTreeNode;
  switch (node.type) {
    case "Identifier":
      if (node.name) names.add(node.name);
      break;
    case "VariableDeclaration":
      for (const declarator of node.declarations ?? []) {
        collectPatternNames(declarator.id, names);
      }
      break;
    case "ObjectPattern":
      for (const property of node.properties ?? []) {
        collectPatternNames(property, names);
      }
      break;
    case "ArrayPattern":
      for (const element of node.elements ?? []) {
        collectPatternNames(element, names);
      }
      break;
    case "Property":
    case "RestElement":
      collectPatternNames(node.value ?? node.argument, names);
      break;
    case "AssignmentPattern":
      collectPatternNames(node.left, names);
      break;
    default:
      break;
  }
}

function collectDeclarationBindings(
  declaration: EsTreeNode | null | undefined,
  names: Set<string>,
): void {
  if (!declaration) return;
  if (declaration.type === "VariableDeclaration") {
    for (const declarator of declaration.declarations ?? []) {
      collectPatternNames(declarator.id, names);
    }
    return;
  }
  if (
    (declaration.type === "FunctionDeclaration" || declaration.type === "ClassDeclaration") &&
    declaration.id?.name
  ) {
    names.add(declaration.id.name);
  }
}

function collectModuleBindings(tree: AstNode): Set<string> {
  const names = new Set<string>();
  const visit = (node: AstNode): void => {
    if (node.type === "mdxjsEsm" && isRecord(node.data?.estree)) {
      const body = (node.data.estree as { body?: unknown[] }).body ?? [];
      for (const statement of body) {
        if (!isRecord(statement)) continue;
        const declaration = statement as EsTreeNode;
        if (declaration.type === "ImportDeclaration" && declaration.importKind !== "type") {
          for (const specifier of declaration.specifiers ?? []) {
            if (specifier.importKind !== "type" && specifier.local?.name) {
              names.add(specifier.local.name);
            }
          }
          continue;
        }
        if (
          declaration.type === "ExportNamedDeclaration" ||
          declaration.type === "ExportDefaultDeclaration"
        ) {
          collectDeclarationBindings(declaration.declaration, names);
          continue;
        }
        if (declaration.type === "VariableDeclaration") {
          collectDeclarationBindings(declaration, names);
          continue;
        }
        if (declaration.type === "FunctionDeclaration" || declaration.type === "ClassDeclaration") {
          if (declaration.id?.name) names.add(declaration.id.name);
        }
      }
    }
    for (const child of node.children ?? []) visit(child);
  };
  visit(tree);
  return names;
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

function jsxElementName(node: unknown): string | undefined {
  if (!isRecord(node)) return undefined;
  const type = node.type;
  if (type === "JSXIdentifier") return typeof node.name === "string" ? node.name : undefined;
  if (type === "JSXMemberExpression") {
    const object = jsxElementName(node.object);
    const property = jsxElementName(node.property);
    return object && property ? `${object}.${property}` : undefined;
  }
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function jsxElementLine(node: Record<string, unknown>, fallbackLine: number): number {
  const loc = node.loc as { start?: { line?: number } } | undefined;
  return loc?.start?.line ?? fallbackLine;
}

function collectBlockBindings(block: unknown, names: Set<string>): void {
  if (!isRecord(block) || !Array.isArray(block.body)) return;
  for (const statement of block.body) {
    if (!isRecord(statement)) continue;
    if (statement.type === "VariableDeclaration") {
      for (const declarator of (statement.declarations as EsTreeNode[] | undefined) ?? []) {
        collectPatternNames(declarator.id, names);
      }
    } else if (statement.type === "FunctionDeclaration" || statement.type === "ClassDeclaration") {
      if (isRecord(statement.id) && typeof statement.id.name === "string") {
        names.add(statement.id.name);
      }
    }
  }
}

function collectVarBindings(value: unknown, names: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) collectVarBindings(item, names);
    return;
  }
  if (!isRecord(value)) return;
  if (
    value.type === "FunctionDeclaration" ||
    value.type === "FunctionExpression" ||
    value.type === "ArrowFunctionExpression"
  ) {
    return;
  }
  if (value.type === "VariableDeclaration" && value.kind === "var") {
    for (const declarator of (value.declarations as EsTreeNode[] | undefined) ?? []) {
      collectPatternNames(declarator.id, names);
    }
  }
  for (const nested of Object.values(value)) collectVarBindings(nested, names);
}

export function findMissingMdxComponents(content: string): MissingMdxComponent[] {
  if (!content.includes("<")) return [];
  let tree: AstNode;
  try {
    tree = unified().use(remarkParse).use(remarkMdx).parse(blankFrontmatter(content)) as AstNode;
  } catch {
    return [];
  }

  const moduleBindings = collectModuleBindings(tree);
  const missing: MissingMdxComponent[] = [];
  const seen = new Set<string>();
  const addMissing = (rawName: string, line: number, scope: Set<string>): void => {
    const name = referencedName(rawName);
    if (!name || scope.has(rootName(name))) return;
    const key = `${name}\0${line}`;
    if (seen.has(key)) return;
    seen.add(key);
    missing.push({ name, line });
  };

  const visitEstree = (value: unknown, scope: Set<string>, fallbackLine: number): void => {
    if (Array.isArray(value)) {
      for (const item of value) visitEstree(item, scope, fallbackLine);
      return;
    }
    if (!isRecord(value)) return;
    const node = value as EsTreeNode;
    if (
      node.type === "FunctionDeclaration" ||
      node.type === "FunctionExpression" ||
      node.type === "ArrowFunctionExpression"
    ) {
      const localScope = new Set(scope);
      if (node.id?.name) localScope.add(node.id.name);
      for (const param of node.params ?? []) collectPatternNames(param, localScope);
      collectVarBindings(node.body, localScope);
      for (const param of node.params ?? []) visitEstree(param, localScope, fallbackLine);
      visitEstree(node.body, localScope, fallbackLine);
      return;
    }
    if (node.type === "BlockStatement" || node.type === "SwitchStatement") {
      const localScope = new Set(scope);
      if (node.type === "BlockStatement") {
        collectBlockBindings(value, localScope);
      } else if (Array.isArray(node.cases)) {
        for (const switchCase of node.cases) {
          if (isRecord(switchCase)) collectBlockBindings(switchCase, localScope);
        }
      }
      for (const nested of Object.values(value)) visitEstree(nested, localScope, fallbackLine);
      return;
    }
    if (
      node.type === "ForStatement" ||
      node.type === "ForInStatement" ||
      node.type === "ForOfStatement"
    ) {
      const localScope = new Set(scope);
      if (node.type === "ForStatement") collectPatternNames(node.init, localScope);
      else collectPatternNames(node.left, localScope);
      for (const nested of Object.values(value)) visitEstree(nested, localScope, fallbackLine);
      return;
    }
    if (node.type === "CatchClause") {
      const localScope = new Set(scope);
      collectPatternNames(node.param, localScope);
      for (const nested of Object.values(value)) visitEstree(nested, localScope, fallbackLine);
      return;
    }
    if (node.type === "JSXElement") {
      const name = jsxElementName(node.openingElement?.name);
      if (name) addMissing(name, jsxElementLine(value, fallbackLine), scope);
    }
    for (const nested of Object.values(value)) visitEstree(nested, scope, fallbackLine);
  };

  const visit = (node: AstNode): void => {
    if (node.type === "mdxJsxFlowElement" || node.type === "mdxJsxTextElement") {
      addMissing(node.name ?? "", node.position?.start?.line ?? 1, moduleBindings);
    }
    if (node.type === "mdxFlowExpression" || node.type === "mdxTextExpression") {
      visitEstree(node.data?.estree, moduleBindings, node.position?.start?.line ?? 1);
    }
    if (node.type === "mdxjsEsm") {
      visitEstree(node.data?.estree, moduleBindings, node.position?.start?.line ?? 1);
    }
    for (const attribute of node.attributes ?? []) {
      visitEstree(attribute, moduleBindings, node.position?.start?.line ?? 1);
    }
    for (const child of node.children ?? []) visit(child);
  };
  visit(tree);
  return missing;
}
