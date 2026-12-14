import { evaluateAll } from './engine';
import { dist, normalizeLoop, sampleChain } from './geometry';
import type { Construction, GraphNode, Issue, Item, ItemResult, Loop, Rebar, Vec2 } from './model';
import { parseSpacingSpec } from './rebarSegments';
import type {
  CapBeamEntity,
  CapBeamEvaluation,
  CapBeamParams,
  CapBeamProject,
  EvaluatedSkeleton,
  EvaluatedStirrup,
  EvaluatedStirrupInstance,
  PlacementConfig,
  PlacementResult,
} from './capbeamModel';

export function validateCapBeamParams(p: CapBeamParams): string | null {
  if (!Number.isFinite(p.length) || p.length <= 0) return '盖梁长度必须大于 0';
  if (!Number.isFinite(p.height) || p.height <= 0) return '盖梁高度必须大于 0';
  if (!Number.isFinite(p.width) || p.width <= 0) return '盖梁宽度必须大于 0';
  if (!Number.isFinite(p.chamferWidth) || p.chamferWidth < 0) return '倒角宽度不能为负数';
  if (!Number.isFinite(p.chamferHeight) || p.chamferHeight < 0) return '倒角高度不能为负数';
  if (p.cover !== undefined && (!Number.isFinite(p.cover) || p.cover < 0)) {
    return '保护层厚度不能为负数';
  }
  if (p.chamferWidth > 0 && p.chamferWidth * 2 >= p.length) {
    return '两侧倒角宽度之和必须小于盖梁长度';
  }
  if (p.chamferHeight > 0 && p.chamferHeight >= p.height) {
    return '倒角高度必须小于盖梁高度';
  }
  if ((p.chamferWidth > 0) !== (p.chamferHeight > 0)) {
    return '倒角宽度与倒角高度需同时大于 0，或同时为 0（矩形）';
  }
  return null;
}

function makeLineLoop(pts: Vec2[], cover?: number): Loop {
  const curves = pts.map((p0, i) => ({
    kind: 'line' as const,
    p0,
    p1: pts[(i + 1) % pts.length],
  }));
  const normalized = normalizeLoop({ curves });
  return cover !== undefined ? { ...normalized, cover: Math.max(0, cover) } : normalized;
}

export function buildCapBeamElevationLoop(p: CapBeamParams): Loop {
  const L = p.length;
  const H = p.height;
  const cw = p.chamferWidth;
  const ch = p.chamferHeight;
  const cover = Math.max(0, Number(p.cover ?? 40));
  if (cw > 1e-6 && ch > 1e-6) {
    return makeLineLoop(
      [
        { x: cw, y: 0 },
        { x: L - cw, y: 0 },
        { x: L, y: ch },
        { x: L, y: H },
        { x: 0, y: H },
        { x: 0, y: ch },
      ],
      cover,
    );
  }
  return makeLineLoop(
    [
      { x: 0, y: 0 },
      { x: L, y: 0 },
      { x: L, y: H },
      { x: 0, y: H },
    ],
    cover,
  );
}

export function capBeamBottomYAt(p: CapBeamParams, x: number): number {
  const clampedX = Math.max(0, Math.min(p.length, x));
  const cw = p.chamferWidth;
  const ch = p.chamferHeight;
  if (cw <= 1e-6 || ch <= 1e-6) return 0;
  if (clampedX < cw) {
    return ch * (1 - clampedX / cw);
  }
  if (clampedX > p.length - cw) {
    return ch * (1 - (p.length - clampedX) / cw);
  }
  return 0;
}

export function buildCapBeamSectionLoop(p: CapBeamParams, x: number): Loop {
  const y0 = capBeamBottomYAt(p, x);
  const y1 = p.height;
  const W = p.width;
  const cover = Math.max(0, Number(p.cover ?? 40));
  return makeLineLoop(
    [
      { x: 0, y: y0 },
      { x: W, y: y0 },
      { x: W, y: y1 },
      { x: 0, y: y1 },
    ],
    cover,
  );
}

function makeParamNode(
  key: string,
  label: string,
  value: number,
  x: number,
  y: number,
): GraphNode {
  return {
    id: `cap_param_${key}`,
    type: 'nodeCard',
    position: { x, y },
    data: {
      kind: 'param.number',
      props: {
        key,
        label,
        value: Number(value.toFixed(4)),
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

export function makeCapBeamElevationConstructionItem(p: CapBeamParams): Item {
  const cover = Math.max(0, Number(p.cover ?? 40));
  const nodes: GraphNode[] = [
    makeParamNode('cap_length', '盖梁长度', p.length, 80, 60),
    makeParamNode('cap_height', '盖梁高度', p.height, 80, 180),
    makeParamNode('cap_chamfer_w', '倒角宽度', p.chamferWidth, 80, 300),
    makeParamNode('cap_chamfer_h', '倒角高度', p.chamferHeight, 80, 420),
    makeParamNode('cap_width', '盖梁宽度', p.width, 80, 540),
    makeParamNode('cover', '保护层厚度', cover, 80, 660),
  ];
  return {
    id: 'construction',
    kind: 'construction',
    name: '盖梁立面轮廓',
    color: '#60a5fa',
    visible: true,
    graph: { nodes, edges: [] },
  };
}

export function makeCapBeamSectionConstructionItem(p: CapBeamParams, sectionX: number): Item {
  const clampedX = Math.max(0, Math.min(p.length, sectionX));
  const yBottom = capBeamBottomYAt(p, clampedX);
  const secHeight = Math.max(1, p.height - yBottom);
  const cover = Math.max(0, Number(p.cover ?? 40));
  const nodes: GraphNode[] = [
    makeParamNode('cap_length', '盖梁长度', p.length, 80, 60),
    makeParamNode('cap_height', '盖梁高度', p.height, 80, 170),
    makeParamNode('cap_chamfer_w', '倒角宽度', p.chamferWidth, 80, 280),
    makeParamNode('cap_chamfer_h', '倒角高度', p.chamferHeight, 80, 390),
    makeParamNode('cap_width', '盖梁宽度', p.width, 80, 500),
    makeParamNode('cover', '保护层厚度', cover, 80, 610),
    makeParamNode('section_height', '当前截面高度', secHeight, 340, 60),
    makeParamNode('section_bottom', '当前截面底标高', yBottom, 340, 170),
    makeParamNode('section_x', '截面位置 X', clampedX, 340, 280),
  ];
  return {
    id: 'construction',
    kind: 'construction',
    name: '盖梁截面轮廓',
    color: '#60a5fa',
    visible: true,
    graph: { nodes, edges: [] },
  };
}

export function resolvePlacementPositions(
  config: PlacementConfig,
  span: number,
): PlacementResult {
  if (!Number.isFinite(span) || span <= 0) {
    return { positions: [], outOfRange: [], error: '布置跨度无效' };
  }
  const round = (v: number) => Number(v.toFixed(3));
  let raw: number[] = [];
  let actualSpacing: number | undefined;
  let actualEndMargin: number | undefined;

  try {
    if (config.mode === 'uniformCount') {
      const count = Math.floor(config.count);
      const sMargin = Number(config.startMargin ?? 0);
      const eMargin = Number(config.endMargin ?? 0);
      if (!Number.isFinite(count) || count < 1) {
        return { positions: [], outOfRange: [], error: '布置数量至少为 1' };
      }
      if (!Number.isFinite(sMargin) || !Number.isFinite(eMargin) || sMargin < 0 || eMargin < 0) {
        return { positions: [], outOfRange: [], error: '端距不能为负数' };
      }
      if (count === 1) {
        const pos = sMargin === eMargin ? span / 2 : sMargin;
        raw = [pos];
      } else {
        const usable = span - sMargin - eMargin;
        if (usable <= 1e-6) {
          return { positions: [], outOfRange: [], error: '起止端距之和大于等于跨度，无法均布' };
        }
        const step = usable / (count - 1);
        actualSpacing = round(step);
        for (let i = 0; i < count; i++) {
          raw.push(sMargin + step * i);
        }
      }
    } else if (config.mode === 'uniformSpacing') {
      const sMargin = Number(config.startMargin ?? 0);
      const eMargin = Number(config.endMargin ?? 0);
      const spacing = Number(config.spacing ?? 100);
      if (!Number.isFinite(spacing) || spacing <= 0) {
        return { positions: [], outOfRange: [], error: '间距必须大于 0' };
      }
      if (!Number.isFinite(sMargin) || !Number.isFinite(eMargin) || sMargin < 0 || eMargin < 0) {
        return { positions: [], outOfRange: [], error: '端距不能为负数' };
      }
      const usable = span - sMargin - eMargin;
      if (usable < -1e-6) {
        return { positions: [], outOfRange: [], error: '起止端距之和大于跨度' };
      }
      const count = Math.floor((usable + 1e-6) / spacing) + 1;
      const usedSpan = (count - 1) * spacing;
      const remainder = Math.max(0, usable - usedSpan);
      const startPos = config.centerRemainder ? sMargin + remainder / 2 : sMargin;
      for (let i = 0; i < count; i++) {
        raw.push(startPos + i * spacing);
      }
      actualSpacing = round(spacing);
      actualEndMargin = round(span - raw[raw.length - 1]);
    } else if (config.mode === 'segmented') {
      const startOffset = Number(config.startOffset ?? 0);
      if (!Number.isFinite(startOffset) || startOffset < 0) {
        return { positions: [], outOfRange: [], error: '起始端距不能为负数' };
      }
      const rel = parseSpacingSpec(config.spec, config.symmetric);
      raw = rel.map((r) => startOffset + r);
      if (raw.length) {
        actualEndMargin = round(span - raw[raw.length - 1]);
      }
    } else {
      const tokens = String(config.explicitText ?? '')
        .split(/[\s,;，；\n\r]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      if (!tokens.length) {
        return { positions: [], outOfRange: [], error: '请填写至少一个布置坐标' };
      }
      for (const tok of tokens) {
        const val = Number(tok);
        if (!Number.isFinite(val)) {
          return { positions: [], outOfRange: [], error: `坐标「${tok}」不是有效数字` };
        }
        raw.push(val);
        if (config.mirrorExplicit) {
          raw.push(span - val);
        }
      }
    }
  } catch (e) {
    return {
      positions: [],
      outOfRange: [],
      error: e instanceof Error ? e.message : String(e),
    };
  }

  const sorted = raw.map(round).sort((a, b) => a - b);
  const positions: number[] = [];
  for (const pos of sorted) {
    if (!positions.length || Math.abs(pos - positions[positions.length - 1]) > 0.1) {
      positions.push(pos);
    }
  }
  const outOfRange = positions.filter((pos) => pos < -1e-3 || pos > span + 1e-3);
  return { positions, outOfRange, actualSpacing, actualEndMargin };
}

export interface RebarSectionCutPoint {
  y: number;
  diameter: number;
  rebarId: string;
}

export function intersectRebarsAtX(rebars: Rebar[], cutX: number): RebarSectionCutPoint[] {
  const hits: RebarSectionCutPoint[] = [];
  for (const r of rebars) {
    const pts = sampleChain(r.chain);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (dist(a, b) < 1e-7) continue;
      const minX = Math.min(a.x, b.x);
      const maxX = Math.max(a.x, b.x);
      if (cutX < minX - 1e-4 || cutX > maxX + 1e-4) continue;
      const dx = b.x - a.x;
      if (Math.abs(dx) < 1e-4) {
        // 竖直段与切面重合时取中点高度示意
        hits.push({ y: (a.y + b.y) / 2, diameter: r.diameter, rebarId: r.id });
      } else {
        const t = Math.max(0, Math.min(1, (cutX - a.x) / dx));
        const y = a.y + (b.y - a.y) * t;
        hits.push({ y, diameter: r.diameter, rebarId: r.id });
      }
    }
  }
  // 同一钢筋组在同一点去重（0.5 mm 容差）
  const deduped: RebarSectionCutPoint[] = [];
  for (const h of hits.sort((a, b) => a.y - b.y)) {
    const dup = deduped.find(
      (d) => Math.abs(d.y - h.y) < 0.5 && Math.abs(d.diameter - h.diameter) < 0.1,
    );
    if (!dup) deduped.push(h);
  }
  return deduped;
}

function collectEntityIssues(
  entity: CapBeamEntity,
  results: Record<string, ItemResult>,
  placement: PlacementResult,
): Issue[] {
  const issues: Issue[] = [];
  if (placement.error) {
    issues.push({
      id: `${entity.id}:placement:err`,
      severity: 'error',
      code: 'P01',
      message: placement.error,
      itemId: entity.id,
    });
  }
  if (placement.outOfRange.length) {
    issues.push({
      id: `${entity.id}:placement:range`,
      severity: 'warning',
      code: 'P02',
      message: `有 ${placement.outOfRange.length} 个布置位置超出范围（${placement.outOfRange.slice(0, 3).join(', ')} mm）`,
      itemId: entity.id,
    });
  }
  for (const item of entity.rebarGroups) {
    const res = results[item.id];
    if (res?.issues?.length) {
      issues.push(...res.issues);
    }
  }
  return issues;
}

function usesSectionXParam(entity: CapBeamEntity): boolean {
  return entity.rebarGroups.some((item) =>
    item.graph.nodes.some(
      (n) => n.data.kind === 'ref.param' && n.data.props?.paramKey === 'section_x',
    ),
  );
}

export function evaluateCapBeamEntity(
  entity: CapBeamEntity,
  params: CapBeamParams,
  sectionX: number,
  elevationConstruction: Construction,
  sectionConstruction: Construction,
): EvaluatedSkeleton | EvaluatedStirrup {
  if (entity.kind === 'skeleton') {
    const constructionItem = makeCapBeamElevationConstructionItem(params);
    const items = [constructionItem, ...entity.rebarGroups];
    const results = evaluateAll(items, elevationConstruction);
    const rebars: Rebar[] = [];
    for (const g of entity.rebarGroups) {
      if (!g.visible) continue;
      const list = results[g.id]?.rebars;
      if (list?.length) rebars.push(...list);
    }
    const placement = resolvePlacementPositions(entity.placement, params.width);
    const issues = collectEntityIssues(entity, results, placement);
    const hasError = issues.some((i) => i.severity === 'error');
    return {
      entity,
      constructionItem,
      results,
      rebars,
      placement,
      issues,
      valid: !hasError,
    };
  }

  const placement = resolvePlacementPositions(entity.placement, params.length);
  const clampedSectionX = Math.max(0, Math.min(params.length, sectionX));
  const previewConstructionItem = makeCapBeamSectionConstructionItem(params, clampedSectionX);
  const previewResults = evaluateAll(
    [previewConstructionItem, ...entity.rebarGroups],
    sectionConstruction,
  );
  const previewRebars: Rebar[] = [];
  for (const g of entity.rebarGroups) {
    if (!g.visible) continue;
    const list = previewResults[g.id]?.rebars;
    if (list?.length) previewRebars.push(...list);
  }

  const canCacheByBottom = !usesSectionXParam(entity);
  const cache = new Map<
    number,
    { rebars: Rebar[]; issues: Issue[]; valid: boolean; secHeight: number }
  >();
  const instances: EvaluatedStirrupInstance[] = [];
  const allIssues: Issue[] = collectEntityIssues(entity, previewResults, placement);

  for (const x of placement.positions) {
    const outOfRange = x < -1e-3 || x > params.length + 1e-3;
    const clampedX = Math.max(0, Math.min(params.length, x));
    const yBottom = capBeamBottomYAt(params, clampedX);
    const cacheKey = Math.round(yBottom * 100);
    let cached = canCacheByBottom ? cache.get(cacheKey) : undefined;
    if (!cached) {
      const cItem = makeCapBeamSectionConstructionItem(params, clampedX);
      const loop = buildCapBeamSectionLoop(params, clampedX);
      const res = evaluateAll([cItem, ...entity.rebarGroups], {
        outer: loop,
        cover: Math.max(0, Number(params.cover ?? 40)),
      });
      const rebars: Rebar[] = [];
      const instIssues: Issue[] = [];
      for (const g of entity.rebarGroups) {
        const r = res[g.id];
        if (r?.issues?.length) instIssues.push(...r.issues);
        if (g.visible && r?.rebars?.length) rebars.push(...r.rebars);
      }
      const valid = !instIssues.some((i) => i.severity === 'error');
      cached = {
        rebars,
        issues: instIssues,
        valid,
        secHeight: params.height - yBottom,
      };
      if (canCacheByBottom) cache.set(cacheKey, cached);
    }
    instances.push({
      x,
      yBottom,
      sectionHeight: cached.secHeight,
      rebars: cached.rebars,
      issues: cached.issues,
      valid: cached.valid,
      outOfRange,
    });
  }

  // 若某些实例（如斜底段最矮处）出现而跨中预览未出现的错误，补充汇总
  const seenKeys = new Set(allIssues.map((i) => `${i.code}:${i.message}`));
  for (const inst of instances) {
    if (inst.valid) continue;
    for (const iss of inst.issues) {
      const k = `${iss.code}:${iss.message}`;
      if (!seenKeys.has(k)) {
        seenKeys.add(k);
        allIssues.push({
          ...iss,
          id: `${iss.id}@${inst.x}`,
          message: `[X=${inst.x.toFixed(0)}mm] ${iss.message}`,
        });
      }
    }
  }

  return {
    entity,
    placement,
    instances,
    previewX: clampedSectionX,
    previewConstructionItem,
    previewResults,
    previewRebars,
    issues: allIssues,
    valid: !allIssues.some((i) => i.severity === 'error'),
  };
}

export function evaluateCapBeamProject(project: CapBeamProject): CapBeamEvaluation {
  const paramsError = validateCapBeamParams(project.params);
  if (paramsError) {
    return {
      paramsError,
      elevationConstruction: null,
      sectionConstruction: null,
      sectionYBottom: 0,
      sectionHeight: project.params.height,
      skeletons: [],
      stirrups: [],
      stats: {
        skeletonCount: project.skeletons.length,
        skeletonSlices: 0,
        stirrupCount: project.stirrups.length,
        stirrupSlices: 0,
        totalRebarCount: 0,
        totalLengthMm: 0,
        errors: 1,
        warnings: 0,
      },
    };
  }

  const cover = Math.max(0, Number(project.params.cover ?? 40));
  const elevationConstruction: Construction = {
    outer: buildCapBeamElevationLoop(project.params),
    cover,
  };
  const clampedSectionX = Math.max(0, Math.min(project.params.length, project.sectionX));
  const sectionYBottom = capBeamBottomYAt(project.params, clampedSectionX);
  const sectionConstruction: Construction = {
    outer: buildCapBeamSectionLoop(project.params, clampedSectionX),
    cover,
  };

  const skeletons = project.skeletons.map(
    (s) =>
      evaluateCapBeamEntity(
        s,
        project.params,
        clampedSectionX,
        elevationConstruction,
        sectionConstruction,
      ) as EvaluatedSkeleton,
  );
  const stirrups = project.stirrups.map(
    (st) =>
      evaluateCapBeamEntity(
        st,
        project.params,
        clampedSectionX,
        elevationConstruction,
        sectionConstruction,
      ) as EvaluatedStirrup,
  );

  let skeletonSlices = 0;
  let stirrupSlices = 0;
  let totalRebarCount = 0;
  let totalLengthMm = 0;
  let errors = 0;
  let warnings = 0;

  const chainLen = (r: Rebar) =>
    r.chain.curves.reduce(
      (s, c) => s + (c.kind === 'line' ? dist(c.p0, c.p1) : Math.abs(c.sweep) * c.radius),
      0,
    );

  for (const sk of skeletons) {
    const slices = sk.placement.positions.length;
    skeletonSlices += slices;
    const perSliceLen = sk.rebars.reduce((s, r) => s + chainLen(r), 0);
    totalRebarCount += sk.rebars.length * slices;
    totalLengthMm += perSliceLen * slices;
    for (const iss of sk.issues) {
      if (iss.severity === 'error') errors++;
      else warnings++;
    }
  }

  for (const st of stirrups) {
    stirrupSlices += st.instances.length;
    for (const inst of st.instances) {
      totalRebarCount += inst.rebars.length;
      totalLengthMm += inst.rebars.reduce((s, r) => s + chainLen(r), 0);
    }
    for (const iss of st.issues) {
      if (iss.severity === 'error') errors++;
      else warnings++;
    }
  }

  return {
    paramsError: null,
    elevationConstruction,
    sectionConstruction,
    sectionYBottom,
    sectionHeight: project.params.height - sectionYBottom,
    skeletons,
    stirrups,
    stats: {
      skeletonCount: skeletons.length,
      skeletonSlices,
      stirrupCount: stirrups.length,
      stirrupSlices,
      totalRebarCount,
      totalLengthMm,
      errors,
      warnings,
    },
  };
}
