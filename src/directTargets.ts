import {
  NodeError,
  type Construction,
  type Curve,
  type EvalContext,
  type Geometry,
  type GraphEdge,
  type GraphNode,
  type Item,
  type ItemResult,
  type Loop,
  type PortDef,
  type Rebar,
  type RebarPath,
  type Vec2,
} from './model';
import { getNodeDef, getNodeInputs } from './nodes';
import { isRebarPath, mirrorCurve, mirrorPoint } from './geometry';

export type AllowedTargetKind = 'construction' | 'guide' | 'rebar';

export type ImportPickSlotKind =
  | 'directGeometry'
  | 'refRebarGroup'
  | 'refRebarGroups'
  | 'refGuideLine';

export interface ImportPickSlotDef {
  slotKind: ImportPickSlotKind;
  nodeId: string;
  nodeKind: string;
  nodeLabel: string;
  portName: string;
  portLabel: string;
  variadic: boolean;
  defaultMulti: boolean;
  allowedKinds: AllowedTargetKind[];
  label: string;
  hint?: string;
}

export interface UnconnectedGeometrySlot {
  nodeId: string;
  nodeKind: string;
  nodeLabel: string;
  portName: string;
  portLabel: string;
  variadic: boolean;
  /** Human-readable slot title for pick banners & summaries */
  label: string;
  /** Saved hint names from library editing (e.g. "测试顶筋") */
  hint?: string;
}

export interface EditablePortInfo {
  port: PortDef;
  kind: 'number' | 'boolean' | 'geometry' | 'point' | 'vector';
}

export interface MirrorAxisSegment {
  p0: Vec2;
  p1: Vec2;
}

export interface EditableSegmentGeometry {
  endPoint: Vec2 | null;
  startPoint: Vec2 | null;
  tangent: Vec2 | null;
  segmentCurves: Curve[];
}

export interface EditableSegmentInfo {
  nodeId: string;
  nodeKind: string;
  nodeLabel: string;
  displayLabel: string;
  /** 1-based position in the sorted editable segment list */
  index: number;
  /** Display badge text: user-defined segmentCode when set, otherwise `S${index}` */
  badge: string;
  /** User-defined custom segment code (trimmed), if any */
  customCode?: string;
  endPoint: Vec2 | null;
  startPoint: Vec2 | null;
  tangent: Vec2 | null;
  segmentCurves: Curve[];
  /** 对称成对镜像或节点图多重镜像时，除主副本外的其他镜像副本几何（供画布双侧点选与高亮） */
  extraCopies?: EditableSegmentGeometry[];
  editablePorts: EditablePortInfo[];
  hasError: boolean;
  errorMessage?: string;
}

export function applyMirrorChainToPoint(p: Vec2, axes: MirrorAxisSegment[]): Vec2 {
  let cur: Vec2 = { x: p.x, y: p.y };
  for (const ax of axes) {
    cur = mirrorPoint(cur, ax.p0, ax.p1);
  }
  return cur;
}

export function invertMirrorChainToPoint(p: Vec2, axes: MirrorAxisSegment[]): Vec2 {
  let cur: Vec2 = { x: p.x, y: p.y };
  for (let i = axes.length - 1; i >= 0; i--) {
    cur = mirrorPoint(cur, axes[i].p0, axes[i].p1);
  }
  return cur;
}

export function applyMirrorChainToCurve(c: Curve, axes: MirrorAxisSegment[]): Curve {
  let cur: Curve = c;
  for (const ax of axes) {
    cur = mirrorCurve(cur, ax.p0, ax.p1);
  }
  return cur;
}

export function applyMirrorChainToTangent(t: Vec2, axes: MirrorAxisSegment[]): Vec2 {
  let v: Vec2 = { x: t.x, y: t.y };
  for (const ax of axes) {
    const tip = mirrorPoint({ x: ax.p0.x + v.x, y: ax.p0.y + v.y }, ax.p0, ax.p1);
    v = { x: tip.x - ax.p0.x, y: tip.y - ax.p0.y };
  }
  return v;
}

function mirrorChainKey(axes: MirrorAxisSegment[]): string {
  if (!axes.length) return '';
  return axes
    .map(
      (a) =>
        `${Math.round(a.p0.x * 10)},${Math.round(a.p0.y * 10)}:${Math.round(a.p1.x * 10)},${Math.round(a.p1.y * 10)}`,
    )
    .join('|');
}

function dedupeMirrorChains(chains: MirrorAxisSegment[][]): MirrorAxisSegment[][] {
  const seen = new Set<string>();
  const out: MirrorAxisSegment[][] = [];
  for (const ch of chains) {
    const k = mirrorChainKey(ch);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(ch);
  }
  return out;
}

/**
 * 计算某个节点（控制点 param.point 或段落节点 seg.*）在最终渲染结果中经历的镜像变换链列表。
 * 同时覆盖：
 * 1. 节点图内部的 `rebar.mirror` 节点（按当前活跃/命中分支追踪）；
 * 2. 布筋层的 `item.mirror`（仅镜像 / 对称成对）。
 * 返回数组中的每一项是一条按顺序执行的镜像轴链；空数组 `[]` 表示原位置。
 */
export function getNodeMirrorChains(
  item: Item,
  result: ItemResult | undefined,
  nodeId: string,
): MirrorAxisSegment[][] {
  const { nodes, edges } = item.graph;
  const outputNode = nodes.find((n) => n.data.kind === 'output.rebar');
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const outputsByNode = result?.nodeOutputs ?? {};
  const activeSet = result?.activeNodeIds ? new Set(result.activeNodeIds) : null;

  let graphChains: MirrorAxisSegment[][] = [];

  if (outputNode && (!activeSet || activeSet.has(nodeId))) {
    const hasGraphMirror = nodes.some(
      (n) => n.data.kind === 'rebar.mirror' && (!activeSet || activeSet.has(n.id)),
    );
    if (!hasGraphMirror) {
      graphChains = [[]];
    } else {
      const outEdges = new Map<string, GraphEdge[]>();
      const takenBranches = result?.takenBranches;
      for (const e of edges) {
        if (activeSet && (!activeSet.has(e.source) || !activeSet.has(e.target))) continue;
        const chosenBranch = takenBranches?.[e.target];
        if (chosenBranch && e.targetHandle !== 'cond' && e.targetHandle !== chosenBranch) {
          continue;
        }
        const list = outEdges.get(e.source);
        if (list) list.push(e);
        else outEdges.set(e.source, [e]);
      }

      const collected: MirrorAxisSegment[][] = [];
      const stack: Array<{ id: string; axes: MirrorAxisSegment[]; visited: Set<string> }> = [
        { id: nodeId, axes: [], visited: new Set([nodeId]) },
      ];
      while (stack.length && collected.length < 16) {
        const cur = stack.pop()!;
        if (cur.id === outputNode.id) {
          collected.push(cur.axes);
          continue;
        }
        for (const e of outEdges.get(cur.id) ?? []) {
          if (cur.visited.has(e.target)) continue;
          const targetNode = nodeById.get(e.target);
          if (!targetNode) continue;
          let nextAxes = cur.axes;
          if (targetNode.data.kind === 'rebar.mirror' && e.targetHandle === 'rebars') {
            const rawAx = outputsByNode[targetNode.id]?._mirrorAxis as
              | MirrorAxisSegment
              | undefined;
            if (rawAx?.p0 && rawAx?.p1) {
              nextAxes = [...cur.axes, rawAx];
            }
          }
          const nextVisited = new Set(cur.visited);
          nextVisited.add(e.target);
          stack.push({ id: e.target, axes: nextAxes, visited: nextVisited });
        }
      }
      graphChains = collected.length ? dedupeMirrorChains(collected) : [[]];
    }
  } else {
    graphChains = [[]];
  }

  const layoutAxis =
    item.mirror && item.mirror.mode !== 'off' && result?.mirrorAxis
      ? { p0: result.mirrorAxis.p0, p1: result.mirrorAxis.p1 }
      : null;

  if (!layoutAxis) return graphChains;
  if (item.mirror?.mode === 'only') {
    return dedupeMirrorChains(graphChains.map((ch) => [...ch, layoutAxis]));
  }
  // mode === 'pair'
  return dedupeMirrorChains([
    ...graphChains,
    ...graphChains.map((ch) => [...ch, layoutAxis]),
  ]);
}

export function getSegmentCode(node: GraphNode): string {
  return String(node.data?.props?.segmentCode ?? '').trim();
}

const PURE_NUMBER_RE = /^[+-]?\d+(?:\.\d+)?$/;

export function compareSegmentCodes(a: string, b: string): number {
  const hasA = a.length > 0;
  const hasB = b.length > 0;
  if (hasA && !hasB) return -1;
  if (!hasA && hasB) return 1;
  if (!hasA && !hasB) return 0;
  if (PURE_NUMBER_RE.test(a) && PURE_NUMBER_RE.test(b)) {
    const diff = Number(a) - Number(b);
    if (diff !== 0) return diff;
  }
  return a.localeCompare(b, 'zh-CN', { numeric: true, sensitivity: 'base' });
}

export function formatSegmentNodeWithCode(node: GraphNode): string {
  const code = getSegmentCode(node);
  const label = describeSegmentNodeLabel(node);
  return code ? `[${code}] ${label}` : label;
}

export function getDirectTargetIds(node: GraphNode, portName: string): string[] {
  const map = node.data?.props?.directTargets;
  if (!map || typeof map !== 'object') return [];
  const raw = (map as Record<string, unknown>)[portName];
  if (!Array.isArray(raw)) return [];
  return raw.map((id) => String(id)).filter(Boolean);
}

export function getDirectTargetLabels(node: GraphNode, portName: string): string[] {
  const map = node.data?.props?.directTargetLabels;
  if (!map || typeof map !== 'object') return [];
  const raw = (map as Record<string, unknown>)[portName];
  if (!Array.isArray(raw)) return [];
  return raw.map((s) => String(s).trim()).filter(Boolean);
}

export function isPortConnected(edges: GraphEdge[], nodeId: string, portName: string): boolean {
  return edges.some((e) => e.target === nodeId && e.targetHandle === portName);
}

/**
 * 收集节点上所有「未连线且直接选定了目标几何」的 itemId（去重）。
 */
export function getAllDirectTargetItemIds(node: GraphNode, edges: GraphEdge[]): string[] {
  const def = getNodeDef(node.data.kind);
  if (!def) return [];
  const ids = new Set<string>();
  for (const port of getNodeInputs(def, node)) {
    if (port.type !== 'geometry') continue;
    if (isPortConnected(edges, node.id, port.name)) continue;
    for (const id of getDirectTargetIds(node, port.name)) {
      ids.add(id);
    }
  }
  return Array.from(ids);
}

/**
 * 返回当前对象可选作目标几何的候选对象列表：外轮廓 + 全部参考线/辅助线 + 排在当前对象之前的钢筋组。
 * currentItemId 为空时（例如导入新大样前），全部可见/现有钢筋组都排在即将导入的对象之前，因此全部可选。
 */
export function getCandidateGeometryItems(
  items: Item[],
  currentItemId?: string,
  allowedKinds: AllowedTargetKind[] = ['construction', 'guide', 'rebar'],
): Item[] {
  const allowSet = new Set(allowedKinds);
  const construction = allowSet.has('construction')
    ? items.find((i) => i.kind === 'construction')
    : undefined;
  const guides = allowSet.has('guide') ? items.filter((i) => i.kind === 'guide') : [];
  const currentIndex = currentItemId ? items.findIndex((i) => i.id === currentItemId) : items.length;
  const effectiveIndex = currentIndex < 0 ? items.length : currentIndex;
  const rebars = allowSet.has('rebar')
    ? items.slice(0, effectiveIndex).filter((i) => i.kind === 'rebar')
    : [];
  const out: Item[] = [];
  if (construction) out.push(construction);
  out.push(...guides);
  out.push(...rebars);
  return out;
}

export function formatGeometryTargetOptionLabel(item: Item): string {
  if (item.kind === 'construction') return `[轮廓] ${item.name}`;
  if (item.kind === 'guide') return `[参考线] ${item.name}`;
  return `[钢筋] ${item.name}`;
}

export function formatGeometryTargetShortTag(item: Item): string {
  if (item.kind === 'construction') return '轮廓';
  if (item.kind === 'guide') return '参考线';
  return '钢筋';
}

/**
 * 从输出节点向上游回溯，返回参与最终输出的活跃节点 ID 集合。
 */
export function findActiveNodeIds(
  nodes: GraphNode[],
  edges: GraphEdge[],
  itemKind: 'construction' | 'rebar' | 'guide' = 'rebar',
): Set<string> {
  const outputNode = nodes.find(
    (n) =>
      (itemKind === 'construction' && n.data.kind === 'output.construction') ||
      (itemKind === 'rebar' && n.data.kind === 'output.rebar'),
  );
  if (!outputNode) return new Set(nodes.map((n) => n.id));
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
  return active;
}

/**
 * 按拓扑顺序排列活跃节点（从起笔节点到输出节点）。
 */
export function topoOrderNodes(nodes: GraphNode[], edges: GraphEdge[]): GraphNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const indeg = new Map<string, number>();
  const out = new Map<string, string[]>();
  for (const n of nodes) {
    indeg.set(n.id, 0);
    out.set(n.id, []);
  }
  for (const e of edges) {
    if (!byId.has(e.source) || !byId.has(e.target)) continue;
    out.get(e.source)!.push(e.target);
    indeg.set(e.target, (indeg.get(e.target) ?? 0) + 1);
  }
  const queue = nodes
    .filter((n) => (indeg.get(n.id) ?? 0) === 0)
    .sort((a, b) => (a.position?.x ?? 0) - (b.position?.x ?? 0))
    .map((n) => n.id);
  const order: GraphNode[] = [];
  const visited = new Set<string>();
  while (queue.length) {
    const id = queue.shift()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const node = byId.get(id);
    if (!node) continue;
    order.push(node);
    for (const t of out.get(id) ?? []) {
      const d = (indeg.get(t) ?? 1) - 1;
      indeg.set(t, d);
      if (d === 0) queue.push(t);
    }
  }
  // 兜底把未访问节点补上（环路场景）
  for (const n of nodes) {
    if (!visited.has(n.id)) order.push(n);
  }
  return order;
}

export function describeSegmentNodeLabel(node: GraphNode): string {
  const custom = String(node.data?.props?.label ?? '').trim();
  const def = getNodeDef(node.data.kind);
  const base = def?.label ?? node.data.kind;
  if (custom) return custom;
  if (node.data.kind === 'seg.straight') {
    const mode = String(node.data.props?.mode ?? 'length');
    const modeMap: Record<string, string> = {
      length: '定长',
      toPoint: '到点',
      hit: '撞停',
      alignX: '对齐X',
      alignY: '对齐Y',
    };
    return `${base}（${modeMap[mode] ?? mode}）`;
  }
  if (node.data.kind === 'seg.arc') {
    const mode = String(node.data.props?.mode ?? 'tangent');
    const modeMap: Record<string, string> = {
      tangent: '相切',
      chordSagitta: '弦长矢高',
      threePoint: '三点',
    };
    return `${base}（${modeMap[mode] ?? mode}）`;
  }
  if (node.data.kind === 'seg.crank') {
    const pattern = String(node.data.props?.pattern ?? 'hat');
    return `${base}（${pattern === 'hat' ? '帽形' : '单斜'}）`;
  }
  return base;
}

/**
 * 找出节点图中所有活跃的、且「目标几何（type === 'geometry'）」未连线的槽位。
 * 导入钢筋大样时，若存在这些槽位，会提示用户在画布上先点选对应目标几何。
 */
export function findUnconnectedGeometrySlots(
  nodes: GraphNode[],
  edges: GraphEdge[],
  itemKind: 'construction' | 'rebar' | 'guide' = 'rebar',
): UnconnectedGeometrySlot[] {
  const activeIds = findActiveNodeIds(nodes, edges, itemKind);
  const activeNodes = nodes.filter((n) => activeIds.has(n.id));
  const activeEdges = edges.filter((e) => activeIds.has(e.source) && activeIds.has(e.target));
  const ordered = topoOrderNodes(activeNodes, activeEdges);

  const slots: Array<{ slot: UnconnectedGeometrySlot; code: string; order: number }> = [];
  let seq = 0;
  for (const node of ordered) {
    const def = getNodeDef(node.data.kind);
    if (!def) continue;
    const ports = getNodeInputs(def, node);
    const segCode = node.data.kind.startsWith('seg.') ? getSegmentCode(node) : '';
    for (const port of ports) {
      if (port.type !== 'geometry') continue;
      if (isPortConnected(edges, node.id, port.name)) continue;
      const order = seq++;
      const nodeLabel = formatSegmentNodeWithCode(node);
      const hintLabels = getDirectTargetLabels(node, port.name);
      const hint = hintLabels.length ? hintLabels.join('、') : undefined;
      const label = `${nodeLabel} · ${port.label}`;
      slots.push({
        code: segCode,
        order,
        slot: {
          nodeId: node.id,
          nodeKind: node.data.kind,
          nodeLabel,
          portName: port.name,
          portLabel: port.label,
          variadic: Boolean(port.variadic),
          label,
          hint,
        },
      });
    }
  }
  slots.sort((a, b) => compareSegmentCodes(a.code, b.code) || a.order - b.order);
  return slots.map((entry) => entry.slot);
}

/**
 * 收集导入钢筋大样时需要在图上点选的所有目标槽位（按节点拓扑顺序）：
 * 1. 未连接参考节点的「目标几何」(directGeometry)
 * 2. 活跃的「钢筋组引用」(ref.rebarGroup) /「多重钢筋组引用」(ref.rebarGroups)（当前工程中存在可选钢筋时）
 * 3. 活跃的「辅助线引用」(ref.guideLine)（当前工程中存在辅助线时）
 */
export function findImportPickSlots(
  nodes: GraphNode[],
  edges: GraphEdge[],
  availableItems: Item[],
  itemKind: 'construction' | 'rebar' | 'guide' = 'rebar',
): ImportPickSlotDef[] {
  const activeIds = findActiveNodeIds(nodes, edges, itemKind);
  const activeNodes = nodes.filter((n) => activeIds.has(n.id));
  const activeEdges = edges.filter((e) => activeIds.has(e.source) && activeIds.has(e.target));
  const ordered = topoOrderNodes(activeNodes, activeEdges);

  const hasRebars = availableItems.some((i) => i.kind === 'rebar');
  const hasGuides = availableItems.some((i) => i.kind === 'guide');
  const hasAnyGeometry = availableItems.some(
    (i) => i.kind === 'construction' || i.kind === 'guide' || i.kind === 'rebar',
  );

  const slots: Array<{ slot: ImportPickSlotDef; code: string; order: number }> = [];
  let order = 0;
  for (const node of ordered) {
    const kind = node.data.kind;
    const def = getNodeDef(kind);
    if (!def) continue;

    if (kind === 'ref.rebarGroup') {
      if (!hasRebars) continue;
      const customLabel = String(node.data.props?.label ?? '').trim();
      slots.push({
        code: '',
        order: order++,
        slot: {
          slotKind: 'refRebarGroup',
          nodeId: node.id,
          nodeKind: kind,
          nodeLabel: customLabel || def.label,
          portName: 'targetItemId',
          portLabel: '目标钢筋组',
          variadic: false,
          defaultMulti: false,
          allowedKinds: ['rebar'],
          label: customLabel || def.label,
        },
      });
      continue;
    }

    if (kind === 'ref.rebarGroups') {
      if (!hasRebars) continue;
      const customLabel = String(node.data.props?.label ?? '').trim();
      slots.push({
        code: '',
        order: order++,
        slot: {
          slotKind: 'refRebarGroups',
          nodeId: node.id,
          nodeKind: kind,
          nodeLabel: customLabel || def.label,
          portName: 'targetItemIds',
          portLabel: '目标钢筋组（可多选）',
          variadic: true,
          defaultMulti: true,
          allowedKinds: ['rebar'],
          label: customLabel || def.label,
        },
      });
      continue;
    }

    if (kind === 'ref.guideLine') {
      if (!hasGuides) continue;
      const customLabel = String(node.data.props?.label ?? '').trim();
      slots.push({
        code: '',
        order: order++,
        slot: {
          slotKind: 'refGuideLine',
          nodeId: node.id,
          nodeKind: kind,
          nodeLabel: customLabel || def.label,
          portName: 'targetItemId',
          portLabel: '目标参考线',
          variadic: false,
          defaultMulti: false,
          allowedKinds: ['guide'],
          label: customLabel || def.label,
        },
      });
      continue;
    }

    if (!hasAnyGeometry) continue;
    const ports = getNodeInputs(def, node);
    const segCode = kind.startsWith('seg.') ? getSegmentCode(node) : '';
    for (const port of ports) {
      if (port.type !== 'geometry') continue;
      if (isPortConnected(edges, node.id, port.name)) continue;
      const nodeLabel = formatSegmentNodeWithCode(node);
      const hintLabels = getDirectTargetLabels(node, port.name);
      const hint = hintLabels.length ? hintLabels.join('、') : undefined;
      slots.push({
        code: segCode,
        order: order++,
        slot: {
          slotKind: 'directGeometry',
          nodeId: node.id,
          nodeKind: kind,
          nodeLabel,
          portName: port.name,
          portLabel: port.label,
          variadic: Boolean(port.variadic),
          defaultMulti: false,
          allowedKinds: ['construction', 'guide', 'rebar'],
          label: `${nodeLabel} · ${port.label}`,
          hint,
        },
      });
    }
  }

  slots.sort((a, b) => compareSegmentCodes(a.code, b.code) || a.order - b.order);
  return slots.map((entry) => entry.slot);
}

/**
 * 在引擎求值期间，把未连线的 geometry 端口上直接选择的 targetIds 解析为对应的 Geometry 对象。
 */
export function resolveDirectGeometryInputs(
  node: GraphNode,
  port: PortDef,
  ctx: EvalContext,
): Geometry | Geometry[] {
  const rawIds = getDirectTargetIds(node, port.name);
  if (!rawIds.length) {
    throw new NodeError(
      'G06',
      `「${port.label}」未连线且未选择目标几何（可直接选择轮廓、钢筋或参考线）`,
    );
  }

  const currentIndex = ctx.items.findIndex((i) => i.id === ctx.item.id);
  const constructionItem = ctx.items.find((i) => i.kind === 'construction');
  const resolved: Geometry[] = [];

  for (const rawId of rawIds) {
    const targetItem =
      ctx.items.find((i) => i.id === rawId) ??
      (rawId === 'construction' ? constructionItem : undefined);
    if (!targetItem) {
      throw new NodeError('G06', `「${port.label}」选择的目标几何不存在，请重新选择`);
    }

    if (targetItem.kind === 'construction') {
      if (!ctx.construction) {
        throw new NodeError('G06', '目标外轮廓尚未生成或无效');
      }
      const cover = Math.max(
        0,
        Number(ctx.construction.cover ?? ctx.construction.outer.cover ?? 40),
      );
      const outer: Loop = { ...ctx.construction.outer, cover };
      const constructionVal: Construction = { ...ctx.construction, outer, cover };
      resolved.push(constructionVal);
      continue;
    }

    if (targetItem.kind === 'guide') {
      const res = ctx.results[targetItem.id];
      if (!res || !res.guideLine || !res.valid) {
        throw new NodeError('G06', `目标参考线「${targetItem.name}」无效`);
      }
      resolved.push(res.guideLine);
      continue;
    }

    if (targetItem.kind === 'rebar') {
      const targetIndex = ctx.items.findIndex((i) => i.id === targetItem.id);
      if (currentIndex >= 0 && targetIndex >= currentIndex) {
        throw new NodeError('G07', `目标钢筋「${targetItem.name}」必须排在当前钢筋组之前`);
      }
      const res = ctx.results[targetItem.id];
      if (!res || !res.rebars) {
        throw new NodeError('G06', `目标钢筋「${targetItem.name}」尚未生成有效结果`);
      }
      if (!res.valid) {
        throw new NodeError('G06', `目标钢筋「${targetItem.name}」存在错误，不能作为目标几何`);
      }
      resolved.push(res.rebars);
      continue;
    }
  }

  if (!resolved.length) {
    throw new NodeError('G06', `「${port.label}」未解析到有效目标几何`);
  }

  return port.variadic ? resolved : resolved[0];
}

const EDITABLE_PORT_TYPES = new Set(['number', 'boolean', 'geometry', 'point', 'vector']);

/**
 * 列出单个段落节点上所有「未连接上游节点且可直接编辑」的端口。
 */
export function getEditableUnconnectedPorts(
  node: GraphNode,
  edges: GraphEdge[],
): EditablePortInfo[] {
  const def = getNodeDef(node.data.kind);
  if (!def) return [];
  const ports = getNodeInputs(def, node);
  const out: EditablePortInfo[] = [];
  for (const port of ports) {
    if (!EDITABLE_PORT_TYPES.has(port.type)) continue;
    if (isPortConnected(edges, node.id, port.name)) continue;
    // point / vector 端口若没有默认值且不是 seg.start 的起点/方向，一般依赖外部点节点，暂跳过无默认值的
    if ((port.type === 'point' || port.type === 'vector') && port.default === undefined) {
      continue;
    }
    out.push({
      port,
      kind: port.type as EditablePortInfo['kind'],
    });
  }
  return out;
}

const APPEND_SEGMENT_KINDS = new Set([
  'seg.straight',
  'seg.crank',
  'seg.arc',
  'seg.detour',
  'seg.followEdge',
  'seg.tangentBend',
]);

/**
 * 提取某根钢筋组中所有通过「钢筋段落（seg.*）」构成且包含未连线可编辑参数的段落信息，
 * 包含每个段落的起点、端点、切向及本段新增曲线，供画布端点选点与参数编辑使用。
 */
export function extractEditableSegments(
  item: Item,
  result: ItemResult | undefined,
): EditableSegmentInfo[] {
  if (item.kind !== 'rebar' || item.simpleRebar) return [];
  const { nodes, edges } = item.graph;
  const staticActiveIds = findActiveNodeIds(nodes, edges, 'rebar');
  const activeIds = result?.activeNodeIds
    ? new Set(result.activeNodeIds.filter((id) => staticActiveIds.has(id)))
    : staticActiveIds;
  const activeNodes = nodes.filter((n) => activeIds.has(n.id));
  const activeEdges = edges.filter((e) => activeIds.has(e.source) && activeIds.has(e.target));
  const ordered = topoOrderNodes(activeNodes, activeEdges);

  const outputsByNode = result?.nodeOutputs ?? {};
  const issues = result?.issues ?? [];
  const rawList: Array<{
    topoOrder: number;
    customCode: string;
    item: Omit<EditableSegmentInfo, 'index' | 'badge'>;
  }> = [];

  let topoOrder = 0;
  for (const node of ordered) {
    if (!node.data.kind.startsWith('seg.')) continue;
    const editablePorts = getEditableUnconnectedPorts(node, edges);
    if (!editablePorts.length) continue;

    const customCode = getSegmentCode(node);
    const def = getNodeDef(node.data.kind);
    const out = outputsByNode[node.id];
    const curPath: RebarPath | undefined = isRebarPath(out?.path) ? out.path : undefined;

    let prevPath: RebarPath | undefined;
    const pathEdge = edges.find((e) => e.target === node.id && e.targetHandle === 'path');
    if (pathEdge) {
      const prevVal = outputsByNode[pathEdge.source]?.[pathEdge.sourceHandle ?? ''];
      if (isRebarPath(prevVal)) prevPath = prevVal;
    }

    let segmentCurves: Curve[] = [];
    if (curPath && APPEND_SEGMENT_KINDS.has(node.data.kind) && prevPath) {
      if (prevPath.curves.length === 0) {
        segmentCurves = curPath.curves;
      } else if (curPath.curves.length > prevPath.curves.length) {
        segmentCurves = curPath.curves.slice(prevPath.curves.length);
      } else if (curPath.curves.length > 0) {
        segmentCurves = curPath.curves.slice(Math.max(0, prevPath.curves.length - 1));
      }
    } else if (curPath && node.data.kind === 'seg.stirrup') {
      segmentCurves = curPath.curves;
    } else if (curPath && (node.data.kind === 'seg.hook' || node.data.kind === 'seg.close')) {
      segmentCurves = curPath.curves;
    }

    const baseStart: Vec2 | null = prevPath?.endPoint ?? null;
    const baseEnd: Vec2 | null =
      curPath?.endPoint ?? (out?.endPoint as Vec2 | undefined) ?? baseStart;
    const baseTangent: Vec2 | null =
      curPath?.tangent ?? (out?.tangent as Vec2 | undefined) ?? null;

    const mirrorChains = getNodeMirrorChains(item, result, node.id);
    const buildCopy = (axes: MirrorAxisSegment[]): EditableSegmentGeometry => {
      if (!axes.length) {
        return {
          segmentCurves,
          startPoint: baseStart,
          endPoint: baseEnd,
          tangent: baseTangent,
        };
      }
      try {
        return {
          segmentCurves: segmentCurves.map((c) => applyMirrorChainToCurve(c, axes)),
          startPoint: baseStart ? applyMirrorChainToPoint(baseStart, axes) : null,
          endPoint: baseEnd ? applyMirrorChainToPoint(baseEnd, axes) : null,
          tangent: baseTangent ? applyMirrorChainToTangent(baseTangent, axes) : null,
        };
      } catch {
        return {
          segmentCurves,
          startPoint: baseStart,
          endPoint: baseEnd,
          tangent: baseTangent,
        };
      }
    };

    const copies = mirrorChains.map(buildCopy);
    const primaryCopy = copies[0] ?? {
      segmentCurves,
      startPoint: baseStart,
      endPoint: baseEnd,
      tangent: baseTangent,
    };
    const extraCopies = copies.length > 1 ? copies.slice(1) : undefined;

    const err = issues.find((i) => i.nodeId === node.id && i.severity === 'error');
    rawList.push({
      topoOrder: topoOrder++,
      customCode,
      item: {
        nodeId: node.id,
        nodeKind: node.data.kind,
        nodeLabel: def?.label ?? node.data.kind,
        displayLabel: describeSegmentNodeLabel(node),
        ...(customCode ? { customCode } : {}),
        endPoint: primaryCopy.endPoint,
        startPoint: primaryCopy.startPoint,
        tangent: primaryCopy.tangent,
        segmentCurves: primaryCopy.segmentCurves,
        ...(extraCopies ? { extraCopies } : {}),
        editablePorts,
        hasError: Boolean(err),
        errorMessage: err?.message,
      },
    });
  }

  rawList.sort(
    (a, b) => compareSegmentCodes(a.customCode, b.customCode) || a.topoOrder - b.topoOrder,
  );

  return rawList.map((entry, idx) => {
    const index = idx + 1;
    return {
      ...entry.item,
      index,
      badge: entry.customCode || `S${index}`,
    };
  });
}

/**
 * 格式化某段落的简短参数摘要，显示在画布端点标签或列表副标题中。
 */
export function summarizeSegmentParams(
  node: GraphNode,
  editablePorts: EditablePortInfo[],
  items: Item[],
): string {
  const parts: string[] = [];
  for (const { port, kind } of editablePorts) {
    if (kind === 'number') {
      const val = Number(node.data.values?.[port.name] ?? port.default ?? 0);
      const shortName = port.label.replace(/\(.*\)/, '').trim();
      const suffix = port.name.toLowerCase().includes('angle') ? '°' : '';
      parts.push(`${shortName} ${Number.isFinite(val) ? val : 0}${suffix}`);
    } else if (kind === 'geometry') {
      const ids = getDirectTargetIds(node, port.name);
      const names = ids
        .map((id) => items.find((i) => i.id === id)?.name)
        .filter((n): n is string => Boolean(n));
      parts.push(names.length ? `→ ${names.join('+')}` : '未选目标');
    }
  }
  return parts.slice(0, 3).join(' · ');
}
