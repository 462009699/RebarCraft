import {
  CLOSE_TOL,
  NodeError,
  type Construction,
  type Curve,
  type EvalContext,
  type GraphEdge,
  type GraphNode,
  type Item,
  type ItemResult,
  type Issue,
  type Loop,
  type Rebar,
  type Severity,
} from './model';
import { getNodeDef, getNodeInputs } from './nodes';
import { resolveDirectGeometryInputs } from './directTargets';
import {
  arcCount,
  bboxOfLoop,
  dist,
  isChainContinuous,
  isLoopClosed,
  loopArea,
  loopSelfIntersects,
  normalizeLoop,
  pointInLoop,
  sameChain,
  sampleChain,
} from './geometry';

interface GraphEvalResult {
  outputsByNode: Record<string, Record<string, any>>;
  outputNodeId?: string;
  issues: Issue[];
}

function topoSort(nodes: GraphNode[], edges: GraphEdge[]): { order: GraphNode[]; cyclic: boolean } {
  const nodeIds = new Set(nodes.map((n) => n.id));
  const indeg = new Map<string, number>();
  const out = new Map<string, string[]>();
  for (const n of nodes) {
    indeg.set(n.id, 0);
    out.set(n.id, []);
  }
  for (const e of edges) {
    if (!nodeIds.has(e.source) || !nodeIds.has(e.target)) continue;
    out.get(e.source)!.push(e.target);
    indeg.set(e.target, (indeg.get(e.target) ?? 0) + 1);
  }
  const queue = nodes.filter((n) => (indeg.get(n.id) ?? 0) === 0).map((n) => n.id);
  const order: GraphNode[] = [];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  while (queue.length) {
    const id = queue.shift()!;
    const node = byId.get(id);
    if (!node) continue;
    order.push(node);
    for (const t of out.get(id) ?? []) {
      const d = (indeg.get(t) ?? 1) - 1;
      indeg.set(t, d);
      if (d === 0) queue.push(t);
    }
  }
  return { order, cyclic: order.length !== nodes.length };
}

function resolveInputs(
  node: GraphNode,
  nodes: GraphNode[],
  edges: GraphEdge[],
  outputs: Record<string, Record<string, any>>,
  ctx: EvalContext,
): Record<string, any> {
  const def = getNodeDef(node.data.kind);
  if (!def) throw new Error(`未知节点类型：${node.data.kind}`);
  const inputs: Record<string, any> = {};
  for (const port of getNodeInputs(def, node)) {
    const incoming = edges.filter(
      (e) => e.target === node.id && e.targetHandle === port.name,
    );
    if (incoming.length) {
      if (port.variadic) {
        const values = incoming.map((e) => {
          const v = outputs[e.source]?.[e.sourceHandle ?? ''];
          if (v === undefined) throw new NodeError('UPSTREAM', `输入“${port.label}”的上游节点无输出`);
          return v;
        });
        inputs[port.name] = values;
      } else {
        const e = incoming[0];
        const v = outputs[e.source]?.[e.sourceHandle ?? ''];
        if (v === undefined) throw new NodeError('UPSTREAM', `输入“${port.label}”的上游节点无输出`);
        inputs[port.name] = v;
      }
      continue;
    }
    if (port.type === 'geometry') {
      inputs[port.name] = resolveDirectGeometryInputs(node, port, ctx);
      continue;
    }
    let value = node.data.values?.[port.name];
    if (value === undefined) value = port.default;
    if (port.variadic) {
      if (value === undefined) inputs[port.name] = [];
      else inputs[port.name] = Array.isArray(value) ? value : [value];
    } else {
      if (value === undefined) throw new Error(`缺少输入：${port.label}`);
      inputs[port.name] = value;
    }
  }
  return inputs;
}

function evaluateGraph(
  item: Item,
  ctx: EvalContext,
  issue: (severity: Severity, code: string, message: string, nodeId?: string) => void,
): GraphEvalResult {
  const { nodes, edges } = item.graph;
  const issues: Issue[] = [];
  const add = (severity: Severity, code: string, message: string, nodeId?: string) => {
    issue(severity, code, message, nodeId);
    issues.push({
      id: `${item.id}:${nodeId ?? 'root'}:${code}:${issues.length}`,
      severity,
      code,
      message,
      itemId: item.id,
      nodeId,
    });
  };

  const outputNodes = nodes.filter(
    (n) =>
      (item.kind === 'construction' && n.data.kind === 'output.construction') ||
      (item.kind === 'rebar' && n.data.kind === 'output.rebar'),
  );

  // 辅助求值未连接到输出节点的草稿/中间节点，仅供预览窗高亮，不污染错误列表
  const evalDisconnectedPreview = (
    baseOutputs: Record<string, Record<string, any>>,
    activeSet: Set<string>,
  ) => {
    const restNodes = nodes.filter((n) => !activeSet.has(n.id));
    if (!restNodes.length) return;
    const restIds = new Set(restNodes.map((n) => n.id));
    const restEdges = edges.filter((e) => restIds.has(e.source) && restIds.has(e.target));
    const { order: restOrder } = topoSort(restNodes, restEdges);
    const silentCtx: EvalContext = { ...ctx, issue: () => {} };
    for (const node of restOrder) {
      const def = getNodeDef(node.data.kind);
      if (!def) continue;
      try {
        const inputs = resolveInputs(node, nodes, edges, baseOutputs, silentCtx);
        baseOutputs[node.id] = def.evaluate(inputs, node, silentCtx);
      } catch {
        // 未连接节点的求值失败静默跳过，避免干扰正式校验
      }
    }
  };

  if (!outputNodes.length) {
    add('error', 'G01', '缺少输出节点', undefined);
    const previewOutputs: Record<string, Record<string, any>> = {};
    evalDisconnectedPreview(previewOutputs, new Set());
    return { outputsByNode: previewOutputs, issues };
  }
  if (outputNodes.length > 1) {
    add('warning', 'G01', '存在多个输出节点，只使用第一个', outputNodes[0].id);
  }
  const outputNode = outputNodes[0];

  const active = new Set<string>();
  const stack = [outputNode.id];
  while (stack.length) {
    const id = stack.pop()!;
    if (active.has(id)) continue;
    active.add(id);
    for (const e of edges) {
      if (e.target === id) stack.push(e.source);
    }
  }
  const activeNodes = nodes.filter((n) => active.has(n.id));
  const activeEdges = edges.filter(
    (e) => active.has(e.source) && active.has(e.target),
  );
  const disconnected = nodes.filter((n) => !active.has(n.id));
  if (disconnected.length) {
    add('warning', 'G05', `有 ${disconnected.length} 个节点未参与输出`, undefined);
  }

  const { order, cyclic } = topoSort(activeNodes, activeEdges);
  if (cyclic) add('error', 'G02', '节点图存在循环', undefined);

  const outputsByNode: Record<string, Record<string, any>> = {};
  for (const node of order) {
    const def = getNodeDef(node.data.kind);
    if (!def) {
      add('error', 'G03', `未知节点类型：${node.data.kind}`, node.id);
      continue;
    }
    try {
      const inputs = resolveInputs(node, nodes, edges, outputsByNode, ctx);
      outputsByNode[node.id] = def.evaluate(inputs, node, ctx);
    } catch (e) {
      const code = e instanceof NodeError ? e.code : 'NODE';
      const message = e instanceof Error ? e.message : String(e);
      add('error', code, message, node.id);
    }
  }

  evalDisconnectedPreview(outputsByNode, active);

  return { outputsByNode, outputNodeId: outputNode.id, issues };
}

function validateConstruction(
  construction: Construction,
  itemId: string,
  add: (severity: Severity, code: string, message: string, nodeId?: string) => void,
) {
  const outer = construction.outer;
  if (!outer.curves.length) {
    add('error', 'C01', '外轮廓为空');
    return;
  }
  if (!isLoopClosed(outer, 0.05)) add('error', 'C01', '外轮廓未闭合');
  if (arcCount(outer) > 1) add('error', 'C02', '外轮廓最多允许 1 段圆弧');
  if (loopSelfIntersects(outer)) add('error', 'C03', '外轮廓存在自交');
  for (const c of outer.curves) {
    if (c.kind === 'line' && Math.hypot(c.p1.x - c.p0.x, c.p1.y - c.p0.y) < 1e-6) {
      add('error', 'C04', '存在零长度边');
    }
    if (c.kind === 'arc' && (c.radius <= 1e-6 || Math.abs(c.sweep) < 1e-9)) {
      add('error', 'C07', '圆弧半径或扫掠角无效');
    }
  }
  if (Math.abs(loopArea(outer)) <= 1e-6) add('error', 'C01', '外轮廓面积为零');
  void itemId;
}

function validateRebars(
  rebars: Rebar[],
  construction: Construction | undefined,
  add: (
    severity: Severity,
    code: string,
    message: string,
    nodeId?: string,
    rebarId?: string,
  ) => void,
) {
  let duplicate = false;
  for (let i = 0; i < rebars.length; i++) {
    const r = rebars[i];
    if (!(r.diameter > 0)) add('error', 'R02', `第 ${i + 1} 根钢筋直径无效`, r.sourceNodeId);
    if (!isChainContinuous(r.chain, 0.05)) {
      add('error', 'R01', `第 ${i + 1} 根钢筋路径不连续`, r.sourceNodeId);
    }
    if (construction) {
      const pts = sampleChain(r.chain);
      const outside = pts.some((p) => !pointInLoop(p, construction.outer, 1.0));
      if (outside) {
        add('error', 'R03', `第 ${i + 1} 根钢筋超出构造线外轮廓`, r.sourceNodeId, r.id);
      }
    }
    for (let j = i + 1; j < rebars.length; j++) {
      if (rebars[j].diameter === r.diameter && sameChain(r.chain, rebars[j].chain)) {
        duplicate = true;
      }
    }
  }
  if (duplicate) add('warning', 'R06', '存在重复/完全重叠的钢筋');
}

export function resolveItemDiameter(item: Item): number {
  const explicit = Number(item.diameter);
  if (Number.isFinite(explicit) && explicit > 0) return explicit;
  const simpleD = Number(item.simpleRebar?.diameter);
  if (Number.isFinite(simpleD) && simpleD > 0) return simpleD;
  for (const n of item.graph?.nodes ?? []) {
    const d = Number(n.data?.values?.diameter);
    if (Number.isFinite(d) && d > 0) return d;
  }
  return 16;
}

function evaluateItem(
  item: Item,
  items: Item[],
  results: Record<string, ItemResult>,
): ItemResult {
  const issues: Issue[] = [];
  const add = (
    severity: Severity,
    code: string,
    message: string,
    nodeId?: string,
    rebarId?: string,
  ) => {
    issues.push({
      id: `${item.id}:${nodeId ?? 'root'}:${code}:${issues.length}`,
      severity,
      code,
      message,
      itemId: item.id,
      nodeId,
      rebarId,
    });
  };
  const constructionItem = items.find((i) => i.kind === 'construction');
  const constructionResult = constructionItem ? results[constructionItem.id] : undefined;
  const construction =
    constructionResult?.valid && constructionResult.construction
      ? constructionResult.construction
      : undefined;

  if (item.kind === 'construction' && item.simpleContour) {
    const verts = item.simpleContour.vertices;
    if (verts.length < 3) {
      add('error', 'C01', '外轮廓至少需要 3 个顶点');
      return {
        itemId: item.id,
        issues,
        valid: false,
        evaluated: true,
      };
    }
    const curves: Curve[] = verts.map((p0, i) => ({
      kind: 'line',
      p0: { x: p0.x, y: p0.y },
      p1: { x: verts[(i + 1) % verts.length].x, y: verts[(i + 1) % verts.length].y },
    }));
    const rawLoop: Loop = { curves };
    const normalized = Math.abs(loopArea(rawLoop)) > 1e-6 ? normalizeLoop(rawLoop) : rawLoop;
    const cover = Math.max(0, Number(item.simpleContour.cover ?? 40));
    const outer: Loop = { ...normalized, cover };
    const c: Construction = { outer, cover };
    validateConstruction(c, item.id, add);
    const hasError = issues.some((i) => i.severity === 'error');
    return {
      itemId: item.id,
      construction: c,
      issues,
      valid: !hasError,
      evaluated: true,
    };
  }

  if (item.kind === 'guide' && item.guideLine) {
    const mode = item.guideLine.mode ?? 'segment';
    const box = construction?.outer ? bboxOfLoop(construction.outer) : null;
    if (mode === 'horizontal') {
      const y = Number.isFinite(item.guideLine.value)
        ? Number(item.guideLine.value)
        : item.guideLine.p0.y;
      const minX = box ? box.minX : Math.min(item.guideLine.p0.x, item.guideLine.p1.x, 0);
      const maxX = box ? box.maxX : Math.max(item.guideLine.p0.x, item.guideLine.p1.x, 12000);
      const margin = Math.max((maxX - minX) * 0.25, 1000);
      return {
        itemId: item.id,
        guideLine: {
          kind: 'line',
          p0: { x: minX - margin, y },
          p1: { x: maxX + margin, y },
        },
        issues,
        valid: true,
        evaluated: true,
      };
    }
    if (mode === 'vertical') {
      const x = Number.isFinite(item.guideLine.value)
        ? Number(item.guideLine.value)
        : item.guideLine.p0.x;
      const minY = box ? box.minY : Math.min(item.guideLine.p0.y, item.guideLine.p1.y, 0);
      const maxY = box ? box.maxY : Math.max(item.guideLine.p0.y, item.guideLine.p1.y, 2400);
      const margin = Math.max((maxY - minY) * 0.4, 1000);
      return {
        itemId: item.id,
        guideLine: {
          kind: 'line',
          p0: { x, y: minY - margin },
          p1: { x, y: maxY + margin },
        },
        issues,
        valid: true,
        evaluated: true,
      };
    }
    const { p0, p1 } = item.guideLine;
    if (dist(p0, p1) < 1e-6) {
      add('error', 'G10', '辅助线两端点重合（长度为零）');
      return {
        itemId: item.id,
        issues,
        valid: false,
        evaluated: true,
      };
    }
    return {
      itemId: item.id,
      guideLine: {
        kind: 'line',
        p0: { x: p0.x, y: p0.y },
        p1: { x: p1.x, y: p1.y },
      },
      issues,
      valid: true,
      evaluated: true,
    };
  }

  if (item.kind === 'rebar' && item.simpleRebar) {
    const { vertices, diameter, closed } = item.simpleRebar;
    if (vertices.length < 2) {
      add('error', 'R01', '测试钢筋至少需要 2 个顶点');
      return {
        itemId: item.id,
        issues,
        valid: false,
        evaluated: true,
      };
    }
    const isClosed = Boolean(closed && vertices.length >= 3);
    const curves: Curve[] = [];
    for (let i = 0; i < vertices.length - 1; i++) {
      curves.push({
        kind: 'line',
        p0: { x: vertices[i].x, y: vertices[i].y },
        p1: { x: vertices[i + 1].x, y: vertices[i + 1].y },
      });
    }
    if (isClosed) {
      curves.push({
        kind: 'line',
        p0: { x: vertices[vertices.length - 1].x, y: vertices[vertices.length - 1].y },
        p1: { x: vertices[0].x, y: vertices[0].y },
      });
    }
    const rebar: Rebar = {
      id: `${item.id}:0`,
      chain: { curves, closed: isClosed },
      diameter: resolveItemDiameter(item),
      index: 0,
    };
    if (!(rebar.diameter > 0)) {
      add('error', 'R02', '测试钢筋直径必须大于 0');
    }
    for (const c of curves) {
      if (c.kind === 'line' && dist(c.p0, c.p1) < 1e-6) {
        add('error', 'R01', '测试钢筋存在零长度线段');
        break;
      }
    }
    if (construction) {
      const pts = sampleChain(rebar.chain);
      const outside = pts.some((p) => !pointInLoop(p, construction.outer, 1.0));
      if (outside) {
        add('warning', 'R03', '测试钢筋超出构造线外轮廓', undefined, rebar.id);
      }
    }
    const hasError = issues.some((i) => i.severity === 'error');
    return {
      itemId: item.id,
      rebars: [rebar],
      issues,
      valid: !hasError,
      evaluated: true,
    };
  }

  const itemDiameter = resolveItemDiameter(item);
  const ctx: EvalContext = {
    item,
    items,
    results,
    construction,
    diameter: itemDiameter,
    issue: add,
  };

  const graphResult = evaluateGraph(item, ctx, add);
  const outputs = graphResult.outputNodeId
    ? graphResult.outputsByNode[graphResult.outputNodeId]
    : undefined;

  if (item.kind === 'construction') {
    const c = outputs?.construction as Construction | undefined;
    if (c) validateConstruction(c, item.id, add);
    const hasError = issues.some((i) => i.severity === 'error');
    return {
      itemId: item.id,
      construction: c,
      nodeOutputs: graphResult.outputsByNode,
      issues,
      valid: Boolean(c) && !hasError,
      evaluated: true,
    };
  }

  const rebars = outputs?.result as Rebar[] | undefined;
  if (rebars) {
    validateRebars(rebars, construction, add);
  }
  const hasError = issues.some((i) => i.severity === 'error');
  return {
    itemId: item.id,
    rebars,
    nodeOutputs: graphResult.outputsByNode,
    issues,
    valid: Boolean(rebars) && !hasError,
    evaluated: true,
  };
}

export function evaluateAll(
  items: Item[],
  overrideConstruction?: Construction,
): Record<string, ItemResult> {
  const results: Record<string, ItemResult> = {};
  const construction = items.find((i) => i.kind === 'construction');
  if (construction) {
    if (overrideConstruction) {
      const issues: Issue[] = [];
      const add = (
        severity: Severity,
        code: string,
        message: string,
        nodeId?: string,
        rebarId?: string,
      ) => {
        issues.push({
          id: `${construction.id}:${nodeId ?? 'root'}:${code}:${issues.length}`,
          severity,
          code,
          message,
          itemId: construction.id,
          nodeId,
          rebarId,
        });
      };
      const cover = Math.max(
        0,
        Number(overrideConstruction.cover ?? overrideConstruction.outer.cover ?? 40),
      );
      const syncedOverride: Construction = {
        outer: { ...overrideConstruction.outer, cover },
        cover,
      };
      validateConstruction(syncedOverride, construction.id, add);
      const hasError = issues.some((i) => i.severity === 'error');
      results[construction.id] = {
        itemId: construction.id,
        construction: syncedOverride,
        issues,
        valid: !hasError,
        evaluated: true,
      };
    } else {
      results[construction.id] = evaluateItem(construction, items, results);
    }
  }
  for (const item of items) {
    if (item.kind !== 'guide') continue;
    results[item.id] = evaluateItem(item, items, results);
  }
  for (const item of items) {
    if (item.kind !== 'rebar') continue;
    results[item.id] = evaluateItem(item, items, results);
  }
  return results;
}

export function issuesForItem(results: Record<string, ItemResult>, itemId: string): Issue[] {
  return results[itemId]?.issues ?? [];
}

export function nodeIssue(
  results: Record<string, ItemResult>,
  itemId: string,
  nodeId: string,
): Issue | undefined {
  return (results[itemId]?.issues ?? []).find(
    (i) => i.nodeId === nodeId && i.severity === 'error',
  );
}

export function totalIssueCounts(results: Record<string, ItemResult>) {
  let errors = 0;
  let warnings = 0;
  for (const r of Object.values(results)) {
    for (const i of r.issues) {
      if (i.severity === 'error') errors++;
      else warnings++;
    }
  }
  return { errors, warnings };
}

export { CLOSE_TOL };
