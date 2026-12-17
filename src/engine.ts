import {
  CLOSE_TOL,
  NodeError,
  type Construction,
  type Curve,
  type EvalContext,
  type GraphEdge,
  type GraphNode,
  type Item,
  type ItemMirrorConfig,
  type ItemResult,
  type Issue,
  type LineCurve,
  type Loop,
  type PortDef,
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
  mirrorChain,
  normalizeLoop,
  pointInLoop,
  sameChain,
  sampleChain,
} from './geometry';

interface GraphEvalResult {
  outputsByNode: Record<string, Record<string, any>>;
  outputNodeId?: string;
  activeNodeIds?: string[];
  takenBranches?: Record<string, 'whenTrue' | 'whenFalse'>;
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

function resolveSinglePort(
  node: GraphNode,
  port: PortDef,
  edges: GraphEdge[],
  outputs: Record<string, Record<string, any>>,
  ctx: EvalContext,
): any {
  const incoming = edges.filter(
    (e) => e.target === node.id && e.targetHandle === port.name,
  );
  if (incoming.length) {
    if (port.variadic) {
      return incoming.map((e) => {
        const v = outputs[e.source]?.[e.sourceHandle ?? ''];
        if (v === undefined) throw new NodeError('UPSTREAM', `输入“${port.label}”的上游节点无输出`);
        return v;
      });
    }
    const e = incoming[0];
    const v = outputs[e.source]?.[e.sourceHandle ?? ''];
    if (v === undefined) throw new NodeError('UPSTREAM', `输入“${port.label}”的上游节点无输出`);
    return v;
  }
  if (port.type === 'geometry') {
    return resolveDirectGeometryInputs(node, port, ctx);
  }
  let value = node.data.values?.[port.name];
  if (value === undefined) value = port.default;
  if (port.variadic) {
    if (value === undefined) return [];
    return Array.isArray(value) ? value : [value];
  }
  if (value === undefined) throw new Error(`缺少输入：${port.label}`);
  return value;
}

function resolveInputs(
  node: GraphNode,
  _nodes: GraphNode[],
  edges: GraphEdge[],
  outputs: Record<string, Record<string, any>>,
  ctx: EvalContext,
  onTakenBranch?: (nodeId: string, branch: 'whenTrue' | 'whenFalse') => void,
): Record<string, any> {
  const def = getNodeDef(node.data.kind);
  if (!def) throw new Error(`未知节点类型：${node.data.kind}`);
  const ports = getNodeInputs(def, node);

  if (node.data.kind === 'logic.select') {
    const condPort = ports.find((p) => p.name === 'cond');
    const cond = condPort
      ? Boolean(resolveSinglePort(node, condPort, edges, outputs, ctx))
      : Boolean(node.data.values?.cond ?? false);
    const chosenName: 'whenTrue' | 'whenFalse' = cond ? 'whenTrue' : 'whenFalse';
    onTakenBranch?.(node.id, chosenName);
    const chosenPort = ports.find((p) => p.name === chosenName);
    const chosenVal = chosenPort
      ? resolveSinglePort(node, chosenPort, edges, outputs, ctx)
      : undefined;
    return { cond, [chosenName]: chosenVal };
  }

  const inputs: Record<string, any> = {};
  for (const port of ports) {
    inputs[port.name] = resolveSinglePort(node, port, edges, outputs, ctx);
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
  const takenBranch = new Map<string, 'whenTrue' | 'whenFalse'>();
  const bufferedByNode = new Map<
    string,
    Array<{ severity: Severity; code: string; message: string; nodeId?: string }>
  >();
  const pushBuffered = (
    ownerNodeId: string,
    severity: Severity,
    code: string,
    message: string,
    nodeId?: string,
  ) => {
    const list = bufferedByNode.get(ownerNodeId);
    if (list) list.push({ severity, code, message, nodeId });
    else bufferedByNode.set(ownerNodeId, [{ severity, code, message, nodeId }]);
  };

  for (const node of order) {
    const def = getNodeDef(node.data.kind);
    if (!def) {
      pushBuffered(node.id, 'error', 'G03', `未知节点类型：${node.data.kind}`, node.id);
      continue;
    }
    const nodeCtx: EvalContext = {
      ...ctx,
      issue: (sev, code, msg, nId) => pushBuffered(node.id, sev, code, msg, nId ?? node.id),
    };
    try {
      const inputs = resolveInputs(node, nodes, edges, outputsByNode, nodeCtx, (nid, branch) =>
        takenBranch.set(nid, branch),
      );
      outputsByNode[node.id] = def.evaluate(inputs, node, nodeCtx);
    } catch (e) {
      const code = e instanceof NodeError ? e.code : 'NODE';
      const message = e instanceof Error ? e.message : String(e);
      pushBuffered(node.id, 'error', code, message, node.id);
    }
  }

  let takenActive: Set<string> | undefined;
  if (takenBranch.size > 0) {
    takenActive = new Set<string>();
    const backStack = [outputNode.id];
    while (backStack.length) {
      const id = backStack.pop()!;
      if (takenActive.has(id)) continue;
      takenActive.add(id);
      const branch = takenBranch.get(id);
      for (const e of activeEdges) {
        if (e.target !== id) continue;
        if (branch && e.targetHandle !== 'cond' && e.targetHandle !== branch) continue;
        backStack.push(e.source);
      }
    }
  }

  for (const node of order) {
    if (takenActive && !takenActive.has(node.id)) continue;
    const nodeMsgs = bufferedByNode.get(node.id);
    if (!nodeMsgs) continue;
    for (const m of nodeMsgs) {
      add(m.severity, m.code, m.message, m.nodeId);
    }
  }

  evalDisconnectedPreview(outputsByNode, active);

  return {
    outputsByNode,
    outputNodeId: outputNode.id,
    ...(takenActive ? { activeNodeIds: Array.from(takenActive) } : {}),
    ...(takenBranch.size > 0
      ? { takenBranches: Object.fromEntries(takenBranch.entries()) }
      : {}),
    issues,
  };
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

function resolveItemMirrorAxis(
  mirror: ItemMirrorConfig,
  items: Item[],
  results: Record<string, ItemResult>,
  construction: Construction | undefined,
  add: (severity: Severity, code: string, message: string) => void,
): LineCurve | undefined {
  const box = construction?.outer ? bboxOfLoop(construction.outer) : null;
  if (mirror.axisKind === 'contourCenterX') {
    if (!box) {
      add('error', 'M01', '无法计算外轮廓竖直中心轴：外轮廓无效');
      return undefined;
    }
    const x = (box.minX + box.maxX) / 2;
    const margin = Math.max((box.maxY - box.minY) * 0.25, 400);
    return {
      kind: 'line',
      p0: { x, y: box.minY - margin },
      p1: { x, y: box.maxY + margin },
    };
  }
  if (mirror.axisKind === 'contourCenterY') {
    if (!box) {
      add('error', 'M01', '无法计算外轮廓水平中心轴：外轮廓无效');
      return undefined;
    }
    const y = (box.minY + box.maxY) / 2;
    const margin = Math.max((box.maxX - box.minX) * 0.15, 400);
    return {
      kind: 'line',
      p0: { x: box.minX - margin, y },
      p1: { x: box.maxX + margin, y },
    };
  }
  if (mirror.axisKind === 'guide') {
    const guideId = String(mirror.guideItemId ?? '');
    const guideItem = items.find((i) => i.id === guideId && i.kind === 'guide');
    if (!guideItem) {
      add('error', 'M02', '未选择镜像辅助线，请在右侧镜像设置中选择一条辅助线');
      return undefined;
    }
    const gRes = results[guideItem.id];
    const line = gRes?.guideLine;
    if (!gRes?.valid || !line || dist(line.p0, line.p1) < 1e-6) {
      add('error', 'M02', `镜像辅助线「${guideItem.name}」无效`);
      return undefined;
    }
    return line;
  }
  if (mirror.axisKind === 'customX') {
    const x = Number(mirror.axisValue ?? 0);
    if (!Number.isFinite(x)) {
      add('error', 'M01', '自定义镜像轴 X 坐标无效');
      return undefined;
    }
    const minY = box ? box.minY : 0;
    const maxY = box ? box.maxY : 2400;
    const margin = Math.max((maxY - minY) * 0.25, 400);
    return {
      kind: 'line',
      p0: { x, y: minY - margin },
      p1: { x, y: maxY + margin },
    };
  }
  if (mirror.axisKind === 'customY') {
    const y = Number(mirror.axisValue ?? 0);
    if (!Number.isFinite(y)) {
      add('error', 'M01', '自定义镜像轴 Y 坐标无效');
      return undefined;
    }
    const minX = box ? box.minX : 0;
    const maxX = box ? box.maxX : 12000;
    const margin = Math.max((maxX - minX) * 0.15, 400);
    return {
      kind: 'line',
      p0: { x: minX - margin, y },
      p1: { x: maxX + margin, y },
    };
  }
  return undefined;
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

  const rawRebars = outputs?.result as Rebar[] | undefined;
  let rebars = rawRebars;
  let mirrorAxis: LineCurve | undefined;
  if (rawRebars && item.mirror && item.mirror.mode !== 'off') {
    mirrorAxis = resolveItemMirrorAxis(item.mirror, items, results, construction, add);
    if (mirrorAxis) {
      try {
        const axis = mirrorAxis;
        const mirrored: Rebar[] = rawRebars.map((r, i) => ({
          ...r,
          id: `${r.id}:mirror`,
          chain: mirrorChain(r.chain, axis.p0, axis.p1),
          index: i,
        }));
        rebars =
          item.mirror.mode === 'pair'
            ? [
                ...rawRebars,
                ...mirrored.map((r, i) => ({ ...r, index: rawRebars.length + i })),
              ]
            : mirrored;
      } catch (e) {
        add('error', 'M03', `镜像计算失败：${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
  if (rebars) {
    validateRebars(rebars, construction, add);
  }
  const hasError = issues.some((i) => i.severity === 'error');
  return {
    itemId: item.id,
    rebars,
    ...(mirrorAxis ? { mirrorAxis } : {}),
    ...(graphResult.activeNodeIds ? { activeNodeIds: graphResult.activeNodeIds } : {}),
    ...(graphResult.takenBranches ? { takenBranches: graphResult.takenBranches } : {}),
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
