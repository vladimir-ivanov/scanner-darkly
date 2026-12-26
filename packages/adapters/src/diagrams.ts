import type { DiagramGraph, DiagramNode } from "@darkly/core";

function mermaidText(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}

export function renderDiagramMarkdown(title: string, graph: DiagramGraph): string {
  const lines = [`# ${title}`, "", "```mermaid", "graph TD"];
  for (const node of graph.nodes) {
    lines.push(`  ${node.id}["${mermaidText(node.label)}"]`);
  }
  for (const edge of graph.edges) {
    lines.push(
      edge.label
        ? `  ${edge.from} -->|${mermaidText(edge.label)}| ${edge.to}`
        : `  ${edge.from} --> ${edge.to}`,
    );
  }
  for (const link of graph.links) {
    lines.push(
      `  click ${link.nodeId} ${JSON.stringify(link.url)}${link.title ? ` ${JSON.stringify(link.title)}` : ""}`,
    );
  }
  lines.push("```", "");
  return `${lines.join("\n")}\n`;
}

function jsxText(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("{", "&#123;")
    .replaceAll("}", "&#125;")
    .replaceAll(/\r?\n/g, " ");
}

function jsxAttribute(value: string): string {
  return JSON.stringify(value);
}

interface NodeBox {
  node: DiagramNode;
  x: number;
  y: number;
  width: number;
  height: number;
}

function layoutNodes(graph: DiagramGraph): { boxes: NodeBox[]; width: number; height: number } {
  const count = graph.nodes.length;
  const columns = count <= 1 ? 1 : count <= 4 ? 2 : 3;
  const rows = Math.ceil(count / columns);
  const width = 220;
  const height = 72;
  const columnGap = 96;
  const rowGap = 72;
  const padding = 32;
  const canvasWidth = Math.max(320, padding * 2 + columns * width + (columns - 1) * columnGap);
  const canvasHeight = padding * 2 + rows * height + (rows - 1) * rowGap;
  const boxes = graph.nodes.map((node, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    return {
      node,
      x: padding + column * (width + columnGap),
      y: padding + row * (height + rowGap),
      width,
      height,
    };
  });
  return { boxes, width: canvasWidth, height: canvasHeight };
}

function edgePoints(
  source: NodeBox,
  target: NodeBox,
): { x1: number; y1: number; x2: number; y2: number } {
  const sourceX = source.x + source.width / 2;
  const sourceY = source.y + source.height / 2;
  const targetX = target.x + target.width / 2;
  const targetY = target.y + target.height / 2;
  const dx = targetX - sourceX;
  const dy = targetY - sourceY;
  if (dx === 0 && dy === 0) {
    return { x1: sourceX, y1: sourceY, x2: targetX, y2: targetY };
  }
  const sourceScale = Math.min(
    Math.abs(dx) < 0.001 ? Number.POSITIVE_INFINITY : source.width / 2 / Math.abs(dx),
    Math.abs(dy) < 0.001 ? Number.POSITIVE_INFINITY : source.height / 2 / Math.abs(dy),
  );
  const targetScale = Math.min(
    Math.abs(dx) < 0.001 ? Number.POSITIVE_INFINITY : target.width / 2 / Math.abs(dx),
    Math.abs(dy) < 0.001 ? Number.POSITIVE_INFINITY : target.height / 2 / Math.abs(dy),
  );
  const offset = 3;
  const sourceGap = sourceScale + offset / Math.hypot(dx, dy);
  const targetGap = targetScale + offset / Math.hypot(dx, dy);
  return {
    x1: sourceX + dx * sourceGap,
    y1: sourceY + dy * sourceGap,
    x2: targetX - dx * targetGap,
    y2: targetY - dy * targetGap,
  };
}

export function renderDiagramMdx(title: string, graph: DiagramGraph): string {
  if (graph.nodes.length === 0) {
    return `# ${title}\n\nNo diagram data was found.\n`;
  }
  const { boxes, width, height } = layoutNodes(graph);
  const boxesById = new Map(boxes.map((box) => [box.node.id, box]));
  const linksByNode = new Map<string, DiagramGraph["links"][number]>();
  for (const link of graph.links) {
    if (!linksByNode.has(link.nodeId)) linksByNode.set(link.nodeId, link);
  }
  const lines = [
    `# ${title}`,
    "",
    `<figure style={{ margin: "24px 0", overflowX: "auto" }}>`,
    `  <svg role="img" aria-label=${jsxAttribute(`Architecture diagram: ${title}`)} viewBox="0 0 ${width} ${height}" style={{ width: "100%", maxWidth: "100%", height: "auto" }} xmlns="http://www.w3.org/2000/svg">`,
    `    <defs>`,
    `      <marker id="darkly-arrow" markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto">`,
    `        <path d="M0,0 L0,6 L9,3 z" fill="var(--rp-c-brand, #087e8b)" />`,
    `      </marker>`,
    `    </defs>`,
  ];
  if (graph.edges.length > 0) {
    lines.push(
      `    <g fill="none" stroke="var(--rp-c-brand, #087e8b)" strokeWidth="2" markerEnd="url(#darkly-arrow)">`,
    );
    for (const edge of graph.edges) {
      const source = boxesById.get(edge.from);
      const target = boxesById.get(edge.to);
      if (!source || !target) continue;
      const { x1, y1, x2, y2 } = edgePoints(source, target);
      const label = edge.label ? ` aria-label=${jsxAttribute(edge.label)}` : "";
      lines.push(
        `      <line x1={${Math.round(x1 * 100) / 100}} y1={${Math.round(y1 * 100) / 100}} x2={${Math.round(x2 * 100) / 100}} y2={${Math.round(y2 * 100) / 100}}${label} />`,
      );
    }
    lines.push(`    </g>`);
  }
  lines.push(`    <g>`);
  for (const box of boxes) {
    const link = linksByNode.get(box.node.id);
    const centerX = box.x + box.width / 2;
    const centerY = box.y + box.height / 2;
    const nodeLines = [
      `      <g>`,
      `        <title>${jsxText(link?.title ?? box.node.label)}</title>`,
      `        <rect x={${box.x}} y={${box.y}} width={${box.width}} height={${box.height}} rx="12" fill="var(--rp-c-bg-soft, #ffffff)" stroke="var(--rp-c-brand, #087e8b)" strokeWidth="2" />`,
      `        <text x={${centerX}} y={${centerY}} textAnchor="middle" dominantBaseline="middle" fill="var(--rp-c-text-1, #1f2937)" fontFamily="system-ui, sans-serif" fontSize="14" fontWeight="600">${jsxText(box.node.label)}</text>`,
      `      </g>`,
    ];
    if (link) {
      lines.push(`      <a href=${jsxAttribute(link.url)}>`, ...nodeLines, `      </a>`);
    } else {
      lines.push(...nodeLines);
    }
  }
  lines.push(`    </g>`, `  </svg>`, `</figure>`, "");
  return `${lines.join("\n")}\n`;
}
