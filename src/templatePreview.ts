import { evaluateAll } from './engine';
import { bboxOfPoints } from './geometry';
import type {
  Curve,
  GraphEdge,
  GraphNode,
  Item,
  ItemResult,
  Vec2,
} from './model';
import { exposedParamNodesFor, getNodeDef, getNodeInputs } from './nodes';
import {
  findUnconnectedGeometrySlots,
  getDirectTargetIds,
  getDirectTargetLabels,
  isPortConnected,
  type ImportPickSlotKind,
} from './directTargets';
import {
  fetchTemplate,
  type TemplateMeta,
  type TemplateParamSummary,
  type TemplatePreview,
  type TemplateRefSummary,
} from './templates';

const round2 = (n: number) => Math.round(n * 100) / 100;

function roundCurve(c: Curve): Curve {
  if (c.kind === 'line') {
    return {
      kind: 'line',
      p0: { x: round2(c.p0.x), y: round2(c.p0.y) },
      p1: { x: round2(c.p1.x), y: round2(c.p1.y) },
    };
  }
  return {
    kind: 'arc',
    center: { x: round2(c.center.x), y: round2(c.center.y) },
    radius: round2(c.radius),
    start: Math.round(c.start * 1e5) / 1e5,
    sweep: Math.round(c.sweep * 1e5) / 1e5,
  };
}

const DERIVED_CONTOUR_KEYS = new Set([
  'cap_length',
  'cap_height',
  'cap_width',
  'cover',
  'section_height',
  'section_bottom',
]);

function makeDerivedParamNode(
  key: string,
  label: string,
  value: number,
  y: number,
): GraphNode {
  return {
    id: `contour_param_${key}`,
    type: 'nodeCard',
    position: { x: 80, y },
    data: {
      kind: 'param.number',
      props: {
        key,
        label,
        value: round2(value),
        unit: 'mm',
        min: 0,
        max: 100000,
        step: 1,
        exposed: true,
      },
      values: {},
      itemId: 'construction',
    },
  };
}

export function buildSimpleContourParamNodes(
  vertices: Vec2[],
  existingNodes: GraphNode[] = [],
  cover?: number,
): GraphNode[] {
  const box = (vertices.length ? bboxOfPoints(vertices) : null) ?? {
    minX: 0,
    minY: 0,
    maxX: 0,
    maxY: 0,
  };
  const width = Math.max(0, box.maxX - box.minX);
  const height = Math.max(0, box.maxY - box.minY);
  const existingWidthNode = existingNodes.find(
    (n) => n.data?.kind === 'param.number' && n.data?.props?.key === 'cap_width',
  );
  const capWidth = existingWidthNode ? Number(existingWidthNode.data.props.value ?? 2400) : 2400;
  const existingCoverNode = existingNodes.find(
    (n) => n.data?.kind === 'param.number' && n.data?.props?.key === 'cover',
  );
  const resolvedCover = Math.max(
    0,
    Number(
      cover !== undefined
        ? cover
        : existingCoverNode
          ? existingCoverNode.data.props.value ?? 40
          : 40,
    ),
  );

  const derived: GraphNode[] = [
    makeDerivedParamNode('cap_length', '轮廓宽度', width, 60),
    makeDerivedParamNode('cap_height', '轮廓高度', height, 170),
    makeDerivedParamNode('cap_width', '截面宽度', capWidth, 280),
    makeDerivedParamNode('cover', '保护层厚度', resolvedCover, 390),
    makeDerivedParamNode('section_height', '当前截面高度', height, 500),
    makeDerivedParamNode('section_bottom', '底标高', box.minY, 610),
  ];

  const preserved = existingNodes.filter(
    (n) =>
      n.data?.kind === 'param.number' &&
      !DERIVED_CONTOUR_KEYS.has(String(n.data?.props?.key ?? '')),
  );

  return [...derived, ...preserved];
}

export function extractExposedParams(nodes: GraphNode[]): TemplateParamSummary[] {
  const out: TemplateParamSummary[] = [];
  for (const n of nodes) {
    const kind = n.data?.kind;
    const props = n.data?.props ?? {};
    if (kind === 'param.number' && props.exposed !== false) {
      out.push({
        kind: 'number',
        key: String(props.key ?? ''),
        label: String(props.label ?? props.key ?? '参数'),
        value: Number(props.value ?? 0),
        unit: String(props.unit ?? 'mm'),
      });
    } else if (kind === 'param.point' && props.exposed !== false) {
      out.push({
        kind: 'point',
        key: String(props.key ?? ''),
        label: String(props.label ?? props.key ?? '控制点'),
        x: Number(props.x ?? 0),
        y: Number(props.y ?? 0),
        unit: String(props.unit ?? 'mm'),
      });
    } else if (kind === 'param.boolean' && props.exposed !== false) {
      out.push({
        kind: 'boolean',
        key: String(props.key ?? ''),
        label: String(props.label ?? props.key ?? '开关'),
        value: Boolean(props.value),
      });
    }
  }
  return out;
}

export function extractRefSummary(
  nodes: GraphNode[],
  edges: GraphEdge[] = [],
): TemplateRefSummary[] {
  const out: TemplateRefSummary[] = [];
  for (const n of nodes) {
    const kind = String(n.data?.kind ?? '');
    if (!kind.startsWith('ref.')) continue;
    const customLabel = String(n.data?.props?.label ?? '').trim();
    let label = customLabel;
    if (!label) {
      if (kind === 'ref.construction') label = '依赖外轮廓';
      else if (kind === 'ref.guideLine') label = '引用辅助线';
      else if (kind === 'ref.rebarGroup') label = '引用前序钢筋组';
      else if (kind === 'ref.rebarGroups') label = '引用多个钢筋组';
      else if (kind === 'ref.param') label = '引用前序参数';
      else if (kind === 'ref.point') label = '引用前序控制点';
      else label = kind;
    }
    out.push({ kind, label });
  }
  for (const slot of findUnconnectedGeometrySlots(nodes, edges, 'rebar')) {
    out.push({
      kind: 'direct.geometry',
      label: slot.hint ? `图选目标：${slot.nodeLabel}（${slot.hint}）` : `图选目标：${slot.nodeLabel}`,
    });
  }
  return out;
}

export function buildPreviewFromEvaluation(
  items: Item[],
  results: Record<string, ItemResult>,
  detailItemId: string,
): TemplatePreview | undefined {
  const detailRebars = results[detailItemId]?.rebars ?? [];
  if (!detailRebars.length) return undefined;

  const constructionItem = items.find((i) => i.kind === 'construction');
  const construction = constructionItem ? results[constructionItem.id]?.construction : undefined;

  const detailIdx = items.findIndex((i) => i.id === detailItemId);
  const earlierRebars = (detailIdx >= 0 ? items.slice(0, detailIdx) : items)
    .filter((i) => i.kind === 'rebar' && i.id !== detailItemId && i.visible)
    .flatMap((i) => results[i.id]?.rebars ?? []);

  return {
    rebars: detailRebars.slice(0, 60).map((r) => ({
      curves: r.chain.curves.map(roundCurve),
      closed: Boolean(r.chain.closed),
      diameter: Number(r.diameter) || 16,
    })),
    contour: construction?.outer?.curves?.map(roundCurve),
    refRebars: earlierRebars.slice(0, 24).map((r) => ({
      curves: r.chain.curves.map(roundCurve),
      closed: Boolean(r.chain.closed),
    })),
  };
}

export function autoBindGraphRefs(
  graph: { nodes: GraphNode[]; edges: GraphEdge[] },
  availableItems: Item[],
  targetItemIdForNodes?: string,
  options?: { autoBindDirectTargets?: boolean },
): { graph: { nodes: GraphNode[]; edges: GraphEdge[] }; unboundCount: number } {
  const autoBindDirectTargets = options?.autoBindDirectTargets ?? true;
  const constructionItem = availableItems.find((i) => i.kind === 'construction');
  const rebarItems = availableItems.filter((i) => i.kind === 'rebar');
  const guideItems = availableItems.filter((i) => i.kind === 'guide');
  const firstRebar = rebarItems[0];
  const lastRebar = rebarItems[rebarItems.length - 1];
  const topCandidate = rebarItems.find((i) => /顶|上/.test(i.name)) ?? firstRebar;
  const bottomCandidate = rebarItems.find((i) => /底|下/.test(i.name)) ?? lastRebar;
  const hoopCandidate = rebarItems.find((i) => /箍|环|框/.test(i.name));

  const rebarGroupRefCount = graph.nodes.filter((n) => n.data?.kind === 'ref.rebarGroup').length;
  let seqIndex = 0;
  let guideSeqIndex = 0;
  let directSeqIndex = 0;
  let unboundCount = 0;

  const nodes = graph.nodes.map((n) => {
    const kind = n.data?.kind;
    const props = { ...(n.data?.props ?? {}) };
    const values = { ...(n.data?.values ?? {}) };
    const itemId = targetItemIdForNodes ?? n.data.itemId;

    if (kind === 'ref.guideLine') {
      const curId = String(props.targetItemId ?? '');
      const valid = guideItems.some((i) => i.id === curId);
      if (!valid) {
        const label = String(props.label ?? '').trim();
        const chosen =
          (label ? guideItems.find((g) => g.name.includes(label) || label.includes(g.name)) : undefined) ??
          (guideItems.length ? guideItems[guideSeqIndex % guideItems.length] : undefined);
        guideSeqIndex++;
        if (chosen) {
          props.targetItemId = chosen.id;
        } else {
          props.targetItemId = '';
          unboundCount++;
        }
      }
    } else if (kind === 'ref.rebarGroup') {
      const curId = String(props.targetItemId ?? '');
      const valid = rebarItems.some((i) => i.id === curId);
      if (!valid) {
        const label = String(props.label ?? '');
        let chosen: Item | undefined;
        if (/顶|上/.test(label)) chosen = topCandidate;
        else if (/底|下/.test(label)) chosen = bottomCandidate;
        else if (rebarGroupRefCount === 1 && hoopCandidate) chosen = hoopCandidate;
        else if (rebarItems.length) chosen = rebarItems[seqIndex % rebarItems.length];
        seqIndex++;
        if (chosen) {
          props.targetItemId = chosen.id;
        } else {
          props.targetItemId = '';
          unboundCount++;
        }
      }
    } else if (kind === 'ref.rebarGroups') {
      const rawIds = Array.isArray(props.targetItemIds)
        ? props.targetItemIds.map((id: unknown) => String(id))
        : [];
      const validIds = rawIds.filter((id) => rebarItems.some((i) => i.id === id));
      if (!validIds.length && rebarItems.length) {
        const label = String(props.label ?? '');
        if (/底|下/.test(label) && bottomCandidate) {
          props.targetItemIds = [bottomCandidate.id];
        } else {
          props.targetItemIds = rebarItems.map((i) => i.id);
        }
      } else {
        props.targetItemIds = validIds;
        if (!validIds.length) unboundCount++;
      }
    } else if (kind === 'ref.param' || kind === 'ref.point') {
      const paramType = kind === 'ref.param' ? 'number' : 'point';
      const curId = String(props.targetItemId ?? '');
      const curKey = String(props.paramKey ?? '');
      let target = availableItems.find((i) => i.id === curId);
      if (!target && kind === 'ref.param') {
        target =
          availableItems.find(
            (i) =>
              i.kind === 'construction' &&
              exposedParamNodesFor(i.graph.nodes, 'number').some(
                (p) => String(p.data.props.key ?? '') === curKey,
              ),
          ) ?? availableItems.find((i) => i.kind === 'construction');
      }
      if (!target) {
        props.targetItemId = '';
        props.paramKey = '';
        unboundCount++;
      } else {
        props.targetItemId = target.id;
        const candidates = exposedParamNodesFor(target.graph.nodes, paramType);
        const hasKey = candidates.some((p) => String(p.data.props.key ?? '') === curKey);
        if (!hasKey) {
          if (candidates.length === 1) {
            props.paramKey = String(candidates[0].data.props.key ?? '');
          } else {
            props.paramKey = '';
            unboundCount++;
          }
        }
      }
    }

    // 处理未连线的直接目标几何端口（仅在 autoBindDirectTargets 开启时做智能回绑，用于大样库加载与缩略图预览）
    const def = getNodeDef(kind);
    if (autoBindDirectTargets && def) {
      const ports = getNodeInputs(def, n);
      const geomPorts = ports.filter(
        (p) => p.type === 'geometry' && !isPortConnected(graph.edges, n.id, p.name),
      );
      if (geomPorts.length) {
        const nextDirectTargets: Record<string, string[]> = {
          ...(props.directTargets && typeof props.directTargets === 'object'
            ? (props.directTargets as Record<string, string[]>)
            : {}),
        };
        for (const gp of geomPorts) {
          const rawIds = getDirectTargetIds(n, gp.name);
          const validIds = rawIds.filter((id) =>
            availableItems.some(
              (item) => item.id === id || (id === 'construction' && item.kind === 'construction'),
            ),
          );
          if (validIds.length) {
            nextDirectTargets[gp.name] = validIds.map((id) =>
              id === 'construction' && constructionItem ? constructionItem.id : id,
            );
            continue;
          }
          const hints = getDirectTargetLabels(n, gp.name);
          const hintText = hints.join(' ');
          let chosen: Item | undefined;
          if (/轮廓|构造/.test(hintText) || rawIds.includes('construction')) {
            chosen = constructionItem;
          } else if (/辅助线|参考线/.test(hintText) && guideItems.length) {
            chosen =
              guideItems.find((g) => hints.some((h) => g.name.includes(h) || h.includes(g.name))) ??
              guideItems[0];
          } else if (/顶|上/.test(hintText)) {
            chosen = topCandidate ?? constructionItem;
          } else if (/底|下/.test(hintText)) {
            chosen = bottomCandidate ?? constructionItem;
          } else if (rebarItems.length) {
            chosen = rebarItems[directSeqIndex % rebarItems.length];
            directSeqIndex++;
          } else {
            chosen = constructionItem ?? guideItems[0];
          }
          if (chosen) {
            nextDirectTargets[gp.name] = [chosen.id];
          } else {
            nextDirectTargets[gp.name] = [];
            unboundCount++;
          }
        }
        props.directTargets = nextDirectTargets;
      }
    }

    return {
      ...n,
      type: 'nodeCard',
      data: {
        kind,
        props,
        values,
        itemId,
      },
    };
  });

  return {
    graph: {
      nodes,
      edges: graph.edges.map((e) => ({ ...e })),
    },
    unboundCount,
  };
}

function buildSyntheticSandbox(): {
  constructionItem: Item;
  topItem: Item;
  bottomItem: Item;
  hoopItem: Item;
} {
  const contourVerts: Vec2[] = [
    { x: 1200, y: 0 },
    { x: 10800, y: 0 },
    { x: 12000, y: 800 },
    { x: 12000, y: 2200 },
    { x: 0, y: 2200 },
    { x: 0, y: 800 },
  ];
  const constructionItem: Item = {
    id: 'construction',
    kind: 'construction',
    name: '测试外轮廓',
    visible: true,
    simpleContour: { vertices: contourVerts },
    graph: { nodes: buildSimpleContourParamNodes(contourVerts), edges: [] },
  };
  const topItem: Item = {
    id: 'test_top',
    kind: 'rebar',
    name: '顶筋参考',
    visible: true,
    simpleRebar: {
      vertices: [
        { x: 100, y: 2130 },
        { x: 11900, y: 2130 },
      ],
      diameter: 20,
    },
    graph: { nodes: [], edges: [] },
  };
  const bottomItem: Item = {
    id: 'test_bottom',
    kind: 'rebar',
    name: '底筋参考',
    visible: true,
    simpleRebar: {
      vertices: [
        { x: 100, y: 860 },
        { x: 1250, y: 70 },
        { x: 10750, y: 70 },
        { x: 11900, y: 860 },
      ],
      diameter: 20,
    },
    graph: { nodes: [], edges: [] },
  };
  const hoopItem: Item = {
    id: 'test_hoop',
    kind: 'rebar',
    name: '闭合箍筋参考',
    visible: true,
    simpleRebar: {
      vertices: [
        { x: 1250, y: 70 },
        { x: 10750, y: 70 },
        { x: 11930, y: 830 },
        { x: 11930, y: 2130 },
        { x: 70, y: 2130 },
        { x: 70, y: 830 },
      ],
      diameter: 16,
      closed: true,
    },
    graph: { nodes: [], edges: [] },
  };
  return { constructionItem, topItem, bottomItem, hoopItem };
}

export function evaluateSyntheticPreview(graph: {
  nodes: GraphNode[];
  edges: GraphEdge[];
}): TemplatePreview | null {
  const { constructionItem, topItem, bottomItem, hoopItem } = buildSyntheticSandbox();
  const detailId = 'preview_detail';

  const runWithRefs = (refList: Item[], forceHoopForSingle = false): TemplatePreview | undefined => {
    const available = [constructionItem, ...refList];
    const bound = autoBindGraphRefs(graph, available, detailId);
    if (forceHoopForSingle) {
      bound.graph.nodes = bound.graph.nodes.map((n) => {
        if (n.data.kind === 'ref.rebarGroup') {
          return {
            ...n,
            data: { ...n.data, props: { ...n.data.props, targetItemId: hoopItem.id } },
          };
        }
        return n;
      });
    }
    const detailItem: Item = {
      id: detailId,
      kind: 'rebar',
      name: '预览',
      visible: true,
      graph: bound.graph,
    };
    const allItems = [...available, detailItem];
    const results = evaluateAll(allItems);
    return buildPreviewFromEvaluation(allItems, results, detailId);
  };

  // 首轮：使用 顶筋 + 底筋（贴合大多数主筋/斜筋模板）
  const first = runWithRefs([topItem, bottomItem]);
  if (first?.rebars?.length) return first;

  // 二次尝试：纳入闭合环筋并把 ref.rebarGroup 指向闭合外框参考筋（贴合双侧斜筋/弯筋等依赖闭合框的模板）
  const second = runWithRefs([hoopItem, topItem, bottomItem], true);
  if (second?.rebars?.length) return second;

  return null;
}

export function evaluateImportPreview(
  template: { graph: { nodes: GraphNode[]; edges: GraphEdge[] }; diameter?: number },
  slotBindings: Array<{
    slotKind: ImportPickSlotKind;
    nodeId: string;
    portName: string;
    selectedIds: string[];
  }>,
  existingItems: Item[],
  overrideConstruction?: { outer: { curves: Curve[]; cover?: number }; cover?: number },
): Array<{ curves: Curve[]; closed: boolean; diameter: number }> {
  try {
    if (slotBindings.some((s) => !s.selectedIds.length)) return [];
    const previewId = '__import_preview__';
    const bound = autoBindGraphRefs(template.graph, existingItems, previewId, {
      autoBindDirectTargets: false,
    });
    const nodes = bound.graph.nodes.map((n) => {
      const matching = slotBindings.filter((s) => s.nodeId === n.id);
      if (!matching.length) return n;
      const nextProps: Record<string, any> = { ...(n.data.props ?? {}) };
      for (const s of matching) {
        if (s.slotKind === 'directGeometry') {
          const prevDirect =
            nextProps.directTargets && typeof nextProps.directTargets === 'object'
              ? (nextProps.directTargets as Record<string, string[]>)
              : {};
          nextProps.directTargets = { ...prevDirect, [s.portName]: s.selectedIds };
        } else if (s.slotKind === 'refRebarGroup' || s.slotKind === 'refGuideLine') {
          nextProps.targetItemId = s.selectedIds[0] ?? '';
        } else if (s.slotKind === 'refRebarGroups') {
          nextProps.targetItemIds = s.selectedIds;
        }
      }
      return {
        ...n,
        data: {
          ...n.data,
          props: nextProps,
        },
      };
    });
    const previewItem: Item = {
      id: previewId,
      kind: 'rebar',
      name: '预览',
      diameter: Number(template.diameter) > 0 ? Number(template.diameter) : undefined,
      visible: true,
      graph: { nodes, edges: bound.graph.edges },
    };
    const results = evaluateAll([...existingItems, previewItem], overrideConstruction);
    const rebars = results[previewId]?.rebars ?? [];
    return rebars.map((r) => ({
      curves: r.chain.curves,
      closed: Boolean(r.chain.closed),
      diameter: r.diameter,
    }));
  } catch {
    return [];
  }
}

const previewCache = new Map<string, TemplatePreview | null>();
const inflightCache = new Map<string, Promise<TemplatePreview | null>>();

export async function getOrComputePreview(meta: TemplateMeta): Promise<TemplatePreview | null> {
  if (meta.preview?.rebars?.length) return meta.preview;
  const cacheKey = `${meta.id}:${meta.updatedAt}`;
  if (previewCache.has(cacheKey)) return previewCache.get(cacheKey) ?? null;
  const existing = inflightCache.get(cacheKey);
  if (existing) return existing;

  const task = (async () => {
    try {
      const detail = await fetchTemplate(meta.id);
      const preview = detail.preview?.rebars?.length
        ? detail.preview
        : evaluateSyntheticPreview(detail.graph);
      previewCache.set(cacheKey, preview);
      return preview;
    } catch {
      return null;
    } finally {
      inflightCache.delete(cacheKey);
    }
  })();

  inflightCache.set(cacheKey, task);
  return task;
}
