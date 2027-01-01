import { load as loadYaml } from "js-yaml";
import type { DiagramGraph, DiagramNode } from "./diagrams.js";
import type { StructuralArtifact } from "./scan/artifacts.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function simpleName(value: string): string {
  const trimmed = value.replace(/^\.+/, "").replace(/["'`]/g, "");
  const parts = trimmed.split(/[.:/]/).filter(Boolean);
  return parts.at(-1) ?? trimmed;
}

function fileBaseName(relPath: string): string {
  const name = relPath.split("/").at(-1) ?? relPath;
  return name.replace(/\.[^.]+$/, "") || "contract";
}

function graphNodeId(value: string): string {
  return `n_${value.replaceAll(/[^a-zA-Z0-9_]/g, "_")}`;
}

function findMatchingBrace(content: string, openIndex: number): number {
  let depth = 0;
  let quote: string | undefined;
  let escaped = false;
  for (let index = openIndex; index < content.length; index += 1) {
    const character = content[index];
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (character === "\\") {
        escaped = true;
      } else if (character === quote) {
        quote = undefined;
      }
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      continue;
    }
    if (character === "{") depth += 1;
    if (character === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

interface BracedBlock {
  name: string;
  body: string;
  keyword?: string;
}

function extractBracedBlocks(content: string, pattern: RegExp, nameGroup = 1): BracedBlock[] {
  const regex = new RegExp(
    pattern.source,
    pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`,
  );
  const blocks: BracedBlock[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(content))) {
    const name = match[nameGroup];
    const keyword = nameGroup > 1 ? match[1] : undefined;
    const openIndex = content.indexOf("{", match.index + match[0].length - 1);
    if (!name || openIndex < 0) continue;
    const closeIndex = findMatchingBrace(content, openIndex);
    if (closeIndex < 0) continue;
    blocks.push({
      name,
      body: content.slice(openIndex + 1, closeIndex),
      ...(keyword ? { keyword } : {}),
    });
  }
  return blocks;
}

interface GraphBuilder {
  graph: DiagramGraph;
  node(rawId: string, label: string, kind: DiagramNode["kind"], path: string): string;
  edge(from: string, to: string, label?: string): void;
}

function createGraphBuilder(): GraphBuilder {
  const graph: DiagramGraph = { nodes: [], edges: [], links: [] };
  const nodeIds = new Map<string, string>();
  const usedIds = new Set<string>();
  const edgeKeys = new Set<string>();
  return {
    graph,
    node(rawId, label, kind, path) {
      const existing = nodeIds.get(rawId);
      if (existing) return existing;
      const baseId = graphNodeId(rawId);
      let id = baseId;
      let suffix = 2;
      while (usedIds.has(id)) {
        id = `${baseId}_${suffix}`;
        suffix += 1;
      }
      usedIds.add(id);
      nodeIds.set(rawId, id);
      graph.nodes.push({ id, label, ...(kind ? { kind } : {}), path });
      return id;
    },
    edge(from, to, label) {
      if (from === to) return;
      const key = `${from}\0${to}\0${label ?? ""}`;
      if (edgeKeys.has(key)) return;
      edgeKeys.add(key);
      graph.edges.push({ from, to, ...(label ? { label } : {}) });
    },
  };
}

function sortGraph(graph: DiagramGraph): DiagramGraph {
  graph.nodes.sort((left, right) =>
    `${left.label}\0${left.id}`.localeCompare(`${right.label}\0${right.id}`),
  );
  graph.edges.sort((left, right) =>
    `${left.from}\0${left.to}\0${left.label ?? ""}`.localeCompare(
      `${right.from}\0${right.to}\0${right.label ?? ""}`,
    ),
  );
  return graph;
}

const primitiveTypeNames = new Set([
  "array",
  "boolean",
  "bytes",
  "date",
  "decimal",
  "double",
  "error",
  "fixed",
  "float",
  "int",
  "local_timestamp",
  "long",
  "map",
  "null",
  "record",
  "string",
  "time",
  "timestamp",
  "union",
  "uuid",
  "void",
]);

function stripComments(content: string): string {
  return content.replaceAll(/\/\*[\s\S]*?\*\//g, "").replaceAll(/\/\/[^\n]*/g, "");
}

function addProtobufGraph(content: string, relPath: string, builder: GraphBuilder): void {
  const cleaned = stripComments(content);
  const typeIds = new Map<string, string>();
  const messages = extractBracedBlocks(cleaned, /\bmessage\s+([A-Za-z_]\w*)\s*\{/);
  const enums = extractBracedBlocks(cleaned, /\benum\s+([A-Za-z_]\w*)\s*\{/);
  for (const block of [...messages, ...enums]) {
    const id = builder.node(`type:${relPath}:${block.name}`, block.name, "type", relPath);
    typeIds.set(block.name, id);
  }
  const ensureType = (rawType: string): string => {
    const name = simpleName(rawType);
    const existing = typeIds.get(name);
    if (existing) return existing;
    const id = builder.node(`type:${relPath}:${name}`, name, "type", relPath);
    typeIds.set(name, id);
    return id;
  };
  for (const block of messages) {
    const from = typeIds.get(block.name);
    if (!from) continue;
    const fieldPattern =
      /^\s*(?:optional|required|repeated)?\s*([A-Za-z_.][\w.]*(?:\s*<[^;=\n]+>)?)\s+([A-Za-z_]\w*)\s*=\s*\d+/gm;
    let field: RegExpExecArray | null;
    while ((field = fieldPattern.exec(block.body))) {
      const typeExpression = field[1];
      const fieldName = field[2];
      if (!typeExpression || !fieldName) continue;
      for (const token of typeExpression.match(/[A-Za-z_][\w.]*/g) ?? []) {
        const target = typeIds.get(simpleName(token));
        if (target) builder.edge(from, target, fieldName);
      }
    }
  }
  const services = extractBracedBlocks(cleaned, /\bservice\s+([A-Za-z_]\w*)\s*\{/);
  for (const block of services) {
    const serviceId = builder.node(
      `service:${relPath}:${block.name}`,
      block.name,
      "service",
      relPath,
    );
    const rpcPattern =
      /\brpc\s+([A-Za-z_]\w*)\s*\(\s*(?:stream\s+)?([.\w]+)\s*\)\s*returns\s*\(\s*(?:stream\s+)?([.\w]+)\s*\)/g;
    let rpc: RegExpExecArray | null;
    while ((rpc = rpcPattern.exec(block.body))) {
      const rpcName = rpc[1];
      const request = rpc[2];
      const response = rpc[3];
      if (!rpcName || !request || !response) continue;
      builder.edge(serviceId, ensureType(request), `${rpcName} request`);
      builder.edge(serviceId, ensureType(response), `${rpcName} response`);
    }
  }
}

function addAvroIdlGraph(content: string, relPath: string, builder: GraphBuilder): void {
  const cleaned = stripComments(content);
  const typeIds = new Map<string, string>();
  const records = extractBracedBlocks(
    cleaned,
    /\b(?:record|error)\s+([A-Za-z_]\w*)\s*(?:\([^)]*\))?\s*\{/,
  );
  const enums = extractBracedBlocks(cleaned, /\benum\s+([A-Za-z_]\w*)\s*\{/);
  const fixedNames = [...cleaned.matchAll(/\bfixed\s+([A-Za-z_]\w*)\s*\(\s*\d+\s*\)\s*;/g)]
    .map((match) => match[1])
    .filter((name): name is string => Boolean(name));
  const registerType = (name: string): string => {
    const existing = typeIds.get(name);
    if (existing) return existing;
    const id = builder.node(`type:${relPath}:${name}`, name, "type", relPath);
    typeIds.set(name, id);
    return id;
  };
  for (const name of [
    ...records.map((block) => block.name),
    ...enums.map((block) => block.name),
    ...fixedNames,
  ]) {
    registerType(name);
  }
  const ensureType = (rawType: string): string | undefined => {
    const name = simpleName(rawType);
    if (!name || primitiveTypeNames.has(name)) return undefined;
    return registerType(name);
  };
  for (const block of records) {
    const from = typeIds.get(block.name);
    if (!from) continue;
    for (const statement of block.body.split(";")) {
      const match = statement.match(/^\s*([^;]+?)\s+([A-Za-z_]\w*)\s*(?:=.*)?$/s);
      if (!match) continue;
      const typeExpression = match[1];
      const fieldName = match[2];
      if (!typeExpression || !fieldName) continue;
      for (const token of typeExpression.match(/[A-Za-z_][\w.]*/g) ?? []) {
        const target = typeIds.get(simpleName(token));
        if (target) builder.edge(from, target, fieldName);
      }
    }
  }
  const protocols = extractBracedBlocks(cleaned, /\bprotocol\s+([A-Za-z_]\w*)\s*\{/);
  for (const protocol of protocols) {
    const serviceId = builder.node(
      `service:${relPath}:${protocol.name}`,
      protocol.name,
      "service",
      relPath,
    );
    const methodPattern =
      /^\s*([A-Za-z_.][\w.<>,\s]*?)\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*(?:throws\s+[^;]+)?;/gm;
    let method: RegExpExecArray | null;
    while ((method = methodPattern.exec(protocol.body))) {
      const returnType = method[1];
      const methodName = method[2];
      const parameters = method[3];
      if (!returnType || !methodName) continue;
      for (const token of returnType.match(/[A-Za-z_][\w.]*/g) ?? []) {
        const target = ensureType(token);
        if (target) builder.edge(serviceId, target, methodName);
      }
      if (parameters) {
        const parameterPattern = /([A-Za-z_.][\w.]*(?:\s*<[^,)]+>)?)\s+([A-Za-z_]\w*)/g;
        let parameter: RegExpExecArray | null;
        while ((parameter = parameterPattern.exec(parameters))) {
          const parameterType = parameter[1];
          if (!parameterType) continue;
          for (const token of parameterType.match(/[A-Za-z_][\w.]*/g) ?? []) {
            const target = ensureType(token);
            if (target) builder.edge(serviceId, target, methodName);
          }
        }
      }
    }
  }
}

function addAvroSchemaGraph(content: string, relPath: string, builder: GraphBuilder): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    try {
      parsed = loadYaml(content);
    } catch {
      return;
    }
  }
  const typeIds = new Map<string, string>();
  const pendingFields: Array<{ name: string; fields: unknown[] }> = [];
  const seenNames = new Set<string>();
  const registerType = (name: string): string => {
    const existing = typeIds.get(name);
    if (existing) return existing;
    const id = builder.node(`type:${relPath}:${name}`, name, "type", relPath);
    typeIds.set(name, id);
    return id;
  };
  const collect = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const item of node) collect(item);
      return;
    }
    if (!isRecord(node)) return;
    const rawName = stringValue(node.name);
    const typeValue = typeof node.type === "string" ? node.type : undefined;
    if (
      rawName &&
      (typeValue === "record" ||
        typeValue === "error" ||
        typeValue === "enum" ||
        typeValue === "fixed" ||
        Array.isArray(node.fields))
    ) {
      const name = simpleName(rawName);
      registerType(name);
      if (Array.isArray(node.fields) && !seenNames.has(name)) {
        seenNames.add(name);
        pendingFields.push({ name, fields: node.fields });
      }
    }
    if (Array.isArray(node.fields)) {
      for (const field of node.fields) {
        if (isRecord(field)) collect(field.type);
      }
    }
    if ("items" in node) collect(node.items);
    if ("values" in node) collect(node.values);
    if (Array.isArray(node.type)) {
      for (const item of node.type) collect(item);
    }
    if (Array.isArray(node.types)) {
      for (const item of node.types) collect(item);
    }
  };
  collect(parsed);
  const resolveRefs = (node: unknown): string[] => {
    if (typeof node === "string") {
      const name = simpleName(node);
      if (!name || primitiveTypeNames.has(name)) return [];
      if (name === "datetime" || name === "duration") return [];
      return [registerType(name)];
    }
    if (Array.isArray(node)) {
      return [...new Set(node.flatMap((item) => resolveRefs(item)))];
    }
    if (!isRecord(node)) return [];
    if (typeof node.type === "string") {
      if (node.type === "array") return resolveRefs(node.items);
      if (node.type === "map") return resolveRefs(node.values);
      if (
        node.type === "record" ||
        node.type === "error" ||
        node.type === "enum" ||
        node.type === "fixed"
      ) {
        const name = stringValue(node.name);
        return name ? [registerType(simpleName(name))] : [];
      }
      return resolveRefs(node.type);
    }
    if (Array.isArray(node.type)) return resolveRefs(node.type);
    return [];
  };
  for (const record of pendingFields) {
    const from = typeIds.get(record.name);
    if (!from) continue;
    for (const field of record.fields) {
      if (!isRecord(field)) continue;
      const fieldName = stringValue(field.name);
      if (!fieldName) continue;
      for (const target of resolveRefs(field.type)) {
        builder.edge(from, target, fieldName);
      }
    }
  }
  const rootRecord = isRecord(parsed) ? parsed : undefined;
  const protocolName = rootRecord ? stringValue(rootRecord.protocol) : undefined;
  const messages = rootRecord && isRecord(rootRecord.messages) ? rootRecord.messages : undefined;
  if (protocolName) {
    const serviceId = builder.node(
      `service:${relPath}:${protocolName}`,
      protocolName,
      "service",
      relPath,
    );
    if (messages) {
      for (const [messageName, messageValue] of Object.entries(messages)) {
        if (!isRecord(messageValue)) continue;
        const requestFields = Array.isArray(messageValue.request) ? messageValue.request : [];
        for (const field of requestFields) {
          if (!isRecord(field)) continue;
          for (const target of resolveRefs(field.type)) {
            builder.edge(serviceId, target, messageName);
          }
        }
        for (const target of resolveRefs(messageValue.response)) {
          builder.edge(serviceId, target, messageName);
        }
      }
    }
  }
}

function addGraphqlGraph(content: string, relPath: string, builder: GraphBuilder): void {
  const cleaned = content
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*#.*$/, ""))
    .join("\n");
  interface GraphqlBlock {
    name: string;
    body: string;
    kind: "type" | "interface" | "input" | "enum" | "union" | "scalar";
  }
  const blocks: GraphqlBlock[] = [];
  for (const block of extractBracedBlocks(
    cleaned,
    /\b(?:extend\s+)?(type|interface|input|enum)\s+([A-Za-z_]\w*)[^{]*\{/,
    2,
  )) {
    const kind = (block.keyword ?? "type") as GraphqlBlock["kind"];
    blocks.push({ name: block.name, body: block.body, kind });
  }
  for (const match of cleaned.matchAll(/\b(?:extend\s+)?scalar\s+([A-Za-z_]\w*)/g)) {
    const name = match[1];
    if (name) blocks.push({ name, body: "", kind: "scalar" });
  }
  for (const match of cleaned.matchAll(/\b(?:extend\s+)?union\s+([A-Za-z_]\w*)\s*=\s*([^\n]+)/g)) {
    const name = match[1];
    const members = match[2];
    if (name) blocks.push({ name, body: members ?? "", kind: "union" });
  }
  const typeIds = new Map<string, string>();
  for (const block of blocks) {
    if (typeIds.has(block.name)) continue;
    typeIds.set(
      block.name,
      builder.node(`type:${relPath}:${block.name}`, block.name, "type", relPath),
    );
  }
  for (const block of blocks) {
    const from = typeIds.get(block.name);
    if (!from) continue;
    if (block.kind === "union") {
      for (const token of block.body.match(/[A-Za-z_]\w*/g) ?? []) {
        const target = typeIds.get(token);
        if (target) builder.edge(from, target);
      }
      continue;
    }
    if (block.kind === "enum" || block.kind === "scalar") continue;
    const fieldPattern = /([A-Za-z_]\w*)\s*(?:\([^()]*\))?\s*:\s*([^\s#=,()]+)/g;
    let field: RegExpExecArray | null;
    while ((field = fieldPattern.exec(block.body))) {
      const fieldName = field[1];
      const typeExpression = field[2];
      if (!fieldName || !typeExpression) continue;
      for (const token of typeExpression.match(/[A-Za-z_]\w*/g) ?? []) {
        const target = typeIds.get(token);
        if (target) builder.edge(from, target, fieldName);
      }
    }
  }
}

function addOpenApiGraph(content: string, relPath: string, builder: GraphBuilder): void {
  let parsed: unknown;
  try {
    parsed = loadYaml(content);
  } catch {
    return;
  }
  if (!isRecord(parsed)) return;
  const info = isRecord(parsed.info) ? parsed.info : {};
  const title = stringValue(info.title) ?? fileBaseName(relPath);
  const serviceId = builder.node(`service:${relPath}:${title}`, title, "service", relPath);
  const paths = isRecord(parsed.paths) ? parsed.paths : {};
  const methods = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];
  for (const path of Object.keys(paths).sort()) {
    const pathItem = paths[path];
    if (!isRecord(pathItem)) continue;
    for (const method of methods) {
      const operation = pathItem[method];
      if (!operation || typeof operation !== "object") continue;
      const operationId = isRecord(operation) ? stringValue(operation.operationId) : undefined;
      const endpointId = builder.node(
        `endpoint:${relPath}:${method}:${path}`,
        `${method.toUpperCase()} ${path}`,
        "endpoint",
        relPath,
      );
      builder.edge(serviceId, endpointId, operationId);
    }
  }
  const servers = Array.isArray(parsed.servers) ? parsed.servers : [];
  for (const server of servers) {
    if (!isRecord(server)) continue;
    const url = stringValue(server.url);
    if (!url) continue;
    const serverId = builder.node(`endpoint:${relPath}:server:${url}`, url, "endpoint", relPath);
    builder.edge(serviceId, serverId, "server");
  }
}

function asyncApiMessageName(message: unknown): string | undefined {
  if (typeof message === "string") return simpleName(message);
  if (!isRecord(message)) return undefined;
  const reference = stringValue(message.$ref);
  if (reference) return simpleName(reference.replace(/^#\/components\/messages\//, ""));
  return stringValue(message.name) ?? stringValue(message.title);
}

function addAsyncApiGraph(content: string, relPath: string, builder: GraphBuilder): void {
  let parsed: unknown;
  try {
    parsed = loadYaml(content);
  } catch {
    return;
  }
  if (!isRecord(parsed)) return;
  const info = isRecord(parsed.info) ? parsed.info : {};
  const title = stringValue(info.title) ?? fileBaseName(relPath);
  const serviceId = builder.node(`service:${relPath}:${title}`, title, "service", relPath);
  const components = isRecord(parsed.components) ? parsed.components : {};
  const componentMessages = isRecord(components.messages) ? components.messages : {};
  const messageIds = new Map<string, string>();
  const ensureMessage = (rawName: string): string => {
    const name = simpleName(rawName);
    const existing = messageIds.get(name);
    if (existing) return existing;
    const id = builder.node(`type:${relPath}:message:${name}`, name, "type", relPath);
    messageIds.set(name, id);
    return id;
  };
  for (const [name, message] of Object.entries(componentMessages)) {
    if (isRecord(message)) {
      const declared = stringValue(message.name) ?? name;
      ensureMessage(declared);
    } else {
      ensureMessage(name);
    }
  }
  const addMessageEdges = (from: string, message: unknown, label: string | undefined): void => {
    const messages = Array.isArray(message) ? message : [message];
    for (const item of messages) {
      const name = asyncApiMessageName(item);
      if (!name) continue;
      builder.edge(from, ensureMessage(name), label);
    }
  };
  const channelIds = new Map<string, string>();
  const channels = isRecord(parsed.channels) ? parsed.channels : {};
  const sortedChannelNames = Object.keys(channels).sort();
  for (const channelName of sortedChannelNames) {
    const channelValue = channels[channelName];
    const address =
      isRecord(channelValue) && stringValue(channelValue.address)
        ? (stringValue(channelValue.address) as string)
        : channelName;
    const channelId = builder.node(
      `topic:${relPath}:channel:${channelName}`,
      address,
      "topic",
      relPath,
    );
    channelIds.set(channelName, channelId);
    if (isRecord(channelValue)) {
      for (const action of ["publish", "subscribe"] as const) {
        const operation = channelValue[action];
        if (!isRecord(operation) && typeof operation !== "object") continue;
        if (operation === undefined || operation === null) continue;
        builder.edge(serviceId, channelId, action);
        if (isRecord(operation)) {
          const operationLabel = stringValue(operation.operationId) ?? action;
          addMessageEdges(channelId, operation.message ?? operation.messages, operationLabel);
        }
      }
    }
  }
  const operations = isRecord(parsed.operations) ? parsed.operations : {};
  for (const operationName of Object.keys(operations).sort()) {
    const operation = operations[operationName];
    if (!isRecord(operation)) continue;
    const action = stringValue(operation.action) ?? "operation";
    const channelReference = isRecord(operation.channel)
      ? (stringValue(operation.channel.$ref) ?? stringValue(operation.channel.name))
      : stringValue(operation.channel);
    const channelKey = channelReference
      ? simpleName(channelReference.replace(/^#\/channels\//, ""))
      : undefined;
    let channelId = channelKey ? channelIds.get(channelKey) : undefined;
    if (!channelId && channelReference) {
      channelId = builder.node(
        `topic:${relPath}:channel:${channelReference}`,
        simpleName(channelReference),
        "topic",
        relPath,
      );
    }
    if (!channelId) continue;
    builder.edge(serviceId, channelId, action);
    const operationLabel = stringValue(operation.operationId) ?? operationName;
    addMessageEdges(channelId, operation.messages ?? operation.message, operationLabel);
  }
  const servers = isRecord(parsed.servers) ? parsed.servers : {};
  for (const serverName of Object.keys(servers).sort()) {
    const server = servers[serverName];
    if (!isRecord(server)) continue;
    const protocol = stringValue(server.protocol) ?? "server";
    const host = stringValue(server.host) ?? stringValue(server.url);
    const serverId = builder.node(
      `endpoint:${relPath}:server:${serverName}`,
      host ? `${serverName} (${protocol}://${host})` : `${serverName} (${protocol})`,
      "endpoint",
      relPath,
    );
    builder.edge(serviceId, serverId, protocol);
    for (const channelId of channelIds.values()) {
      builder.edge(serverId, channelId, protocol);
    }
  }
}

function addKafkaContractGraph(content: string, relPath: string, builder: GraphBuilder): void {
  let parsed: unknown;
  try {
    parsed = loadYaml(content);
  } catch {
    return;
  }
  const root = isRecord(parsed) ? parsed : undefined;
  const kafkaSection = root && isRecord(root.kafka) ? root.kafka : root;
  const serviceName =
    (kafkaSection && isRecord(kafkaSection)
      ? (stringValue(kafkaSection.name) ??
        stringValue(kafkaSection.service) ??
        stringValue(kafkaSection.application) ??
        stringValue(kafkaSection.cluster))
      : undefined) ?? fileBaseName(relPath);
  const serviceId = builder.node(
    `service:${relPath}:${serviceName}`,
    serviceName,
    "service",
    relPath,
  );
  const topics: string[] = [];
  const collectTopics = (value: unknown): void => {
    if (typeof value === "string") {
      topics.push(value);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === "string") topics.push(item);
        else if (isRecord(item)) {
          const name = stringValue(item.name) ?? stringValue(item.topic) ?? stringValue(item.id);
          if (name) topics.push(name);
        }
      }
      return;
    }
    if (isRecord(value)) {
      for (const [key, item] of Object.entries(value)) {
        const nestedName = isRecord(item)
          ? (stringValue(item.name) ?? stringValue(item.topic))
          : undefined;
        topics.push(nestedName ?? key);
      }
    }
  };
  if (kafkaSection && isRecord(kafkaSection)) {
    if ("topics" in kafkaSection) collectTopics(kafkaSection.topics);
    if ("topic" in kafkaSection) collectTopics(kafkaSection.topic);
    if ("channels" in kafkaSection) collectTopics(kafkaSection.channels);
  }
  for (const topic of [...new Set(topics)].sort()) {
    const topicId = builder.node(`topic:${relPath}:${topic}`, topic, "topic", relPath);
    builder.edge(serviceId, topicId, "topic");
  }
  const brokers = kafkaSection && isRecord(kafkaSection) ? kafkaSection.brokers : undefined;
  const brokerList =
    typeof brokers === "string"
      ? [brokers]
      : Array.isArray(brokers)
        ? brokers.filter((broker): broker is string => typeof broker === "string")
        : [];
  for (const broker of brokerList) {
    const brokerId = builder.node(`endpoint:${relPath}:${broker}`, broker, "endpoint", relPath);
    builder.edge(serviceId, brokerId, "broker");
  }
}

export function generateContractTopologyGraph(artifacts: StructuralArtifact[]): DiagramGraph {
  const builder = createGraphBuilder();
  const sortedArtifacts = [...artifacts].sort((left, right) =>
    left.relPath.localeCompare(right.relPath),
  );
  for (const artifact of sortedArtifacts) {
    switch (artifact.kind) {
      case "protobuf-schema":
        addProtobufGraph(artifact.content, artifact.relPath, builder);
        break;
      case "avro-idl":
        addAvroIdlGraph(artifact.content, artifact.relPath, builder);
        break;
      case "avro-schema":
        addAvroSchemaGraph(artifact.content, artifact.relPath, builder);
        break;
      case "graphql-schema":
        addGraphqlGraph(artifact.content, artifact.relPath, builder);
        break;
      case "asyncapi-contract":
        addAsyncApiGraph(artifact.content, artifact.relPath, builder);
        break;
      case "openapi-contract":
        addOpenApiGraph(artifact.content, artifact.relPath, builder);
        break;
      case "kafka-contract":
        addKafkaContractGraph(artifact.content, artifact.relPath, builder);
        break;
      default:
        break;
    }
  }
  return sortGraph(builder.graph);
}
