import type {
  ArcSegment,
  ArcSegmentMode,
  CloseSegment,
  Construction,
  Geometry,
  ItemResult,
  Rebar,
  RebarPath,
  SegmentKind,
  SegmentSpan,
  SegmentStep,
  StartSegment,
  StraightSegment,
  StraightSegmentMode,
  TangentBendExitMode,
  TangentBendSegment,
  Vec2,
} from './model';
import { distancePointToSegment, sampleChain } from './geometry';
import {
  appendArcSegment,
  appendStraightSegment,
  appendTangentBendSegment,
  closeRebarPath,
  rebarPathToRebar,
  startRebarPath,
} from './rebarSegments';

const SEGMENT_LABELS: Record<SegmentKind, string> = {
  start: '起点',
  straight: '直线段',
  arc: '圆弧段',
  tangentBend: '贴靠圆弧段',
  close: '结束',
};

export function segmentLabel(kind: SegmentKind): string {
  return SEGMENT_LABELS[kind];
}

export function newSegmentId(): string {
  return `seg_${globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2, 12)}`;
}

export function createStartSegment(
  patch?: Partial<Omit<StartSegment, 'id' | 'kind'>>,
): StartSegment {
  return {
    id: newSegmentId(),
    kind: 'start',
    origin: { x: 2000, y: 600 },
    angleDeg: 0,
    diameter: 16,
    bendRadius: 40,
    ...patch,
    ...(patch?.origin ? { origin: { ...patch.origin } } : {}),
  };
}

export function createStraightSegment(
  patch?: Partial<Omit<StraightSegment, 'id' | 'kind'>>,
): StraightSegment {
  return {
    id: newSegmentId(),
    kind: 'straight',
    mode: 'length',
    length: 2000,
    turnAngle: 0,
    target: { x: 0, y: 0 },
    targetX: 0,
    targetY: 0,
    clearance: 40,
    includeSelfRadius: false,
    clearanceMode: 'normal',
    afterHitTangent: 'keep',
    targetItemId: '',
    auxiliary: false,
    ...patch,
    ...(patch?.target ? { target: { ...patch.target } } : {}),
  };
}

export function createArcSegment(
  patch?: Partial<Omit<ArcSegment, 'id' | 'kind'>>,
): ArcSegment {
  return {
    id: newSegmentId(),
    kind: 'arc',
    mode: 'tangent',
    radius: 200,
    sweepAngle: 90,
    side: 'left',
    chord: 1000,
    sagitta: 100,
    midPoint: { x: 0, y: 0 },
    endPoint: { x: 0, y: 0 },
    auxiliary: false,
    ...patch,
    ...(patch?.midPoint ? { midPoint: { ...patch.midPoint } } : {}),
    ...(patch?.endPoint ? { endPoint: { ...patch.endPoint } } : {}),
  };
}

export function createTangentBendSegment(
  patch?: Partial<Omit<TangentBendSegment, 'id' | 'kind'>>,
): TangentBendSegment {
  return {
    id: newSegmentId(),
    kind: 'tangentBend',
    targetItemId: '',
    turnAngle: 0,
    clearance: 0,
    includeSelfRadius: true,
    bendRadius: 0,
    contactLength: 0,
    exitMode: 'symmetric',
    exitAngle: 45,
    tangentSide: 'alongRay',
    auxiliary: false,
    ...patch,
  };
}

export function createCloseSegment(
  patch?: Partial<Omit<CloseSegment, 'id' | 'kind'>>,
): CloseSegment {
  return {
    id: newSegmentId(),
    kind: 'close',
    mode: 'direct',
    ...patch,
  };
}

export function createDefaultSegmentGroup(): SegmentStep[] {
  return [
    createStartSegment(),
    createStraightSegment(),
    createArcSegment(),
    createCloseSegment(),
  ];
}

const toNumber = (value: unknown, fallback: number): number => {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
};

const normalizeStraightMode = (value: unknown): StraightSegmentMode =>
  value === 'toPoint' || value === 'hit' || value === 'alignX' || value === 'alignY'
    ? value
    : 'length';

const normalizeArcMode = (value: unknown): ArcSegmentMode =>
  value === 'chordSagitta' || value === 'threePoint' ? value : 'tangent';

const normalizeExitMode = (value: unknown): TangentBendExitMode =>
  value === 'angle' || value === 'follow' ? value : 'symmetric';

/** 把持久化/导入的原始数据归一化为合法段落数组 */
export function normalizeSegments(raw: unknown): SegmentStep[] {
  if (!Array.isArray(raw)) return [];
  const out: SegmentStep[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const data = entry as Record<string, any>;
    const id = String(data.id ?? '') || newSegmentId();
    if (data.kind === 'start') {
      out.push({
        id,
        kind: 'start',
        origin: {
          x: toNumber(data.origin?.x, 0),
          y: toNumber(data.origin?.y, 0),
        },
        angleDeg: toNumber(data.angleDeg, 0),
        diameter: toNumber(data.diameter, 16),
        bendRadius: toNumber(data.bendRadius, 40),
      });
    } else if (data.kind === 'straight') {
      out.push({
        id,
        kind: 'straight',
        mode: normalizeStraightMode(data.mode),
        length: toNumber(data.length, 1000),
        turnAngle: toNumber(data.turnAngle, 0),
        target: {
          x: toNumber(data.target?.x, 0),
          y: toNumber(data.target?.y, 0),
        },
        targetX: toNumber(data.targetX, 0),
        targetY: toNumber(data.targetY, 0),
        clearance: toNumber(data.clearance, 40),
        includeSelfRadius: Boolean(data.includeSelfRadius),
        clearanceMode: data.clearanceMode === 'alongRay' ? 'alongRay' : 'normal',
        afterHitTangent:
          data.afterHitTangent === 'left' ||
          data.afterHitTangent === 'right' ||
          data.afterHitTangent === 'alongRay'
            ? data.afterHitTangent
            : 'keep',
        targetItemId: String(data.targetItemId ?? ''),
        auxiliary: data.auxiliary === true,
      });
    } else if (data.kind === 'arc') {
      out.push({
        id,
        kind: 'arc',
        mode: normalizeArcMode(data.mode),
        radius: toNumber(data.radius, 200),
        sweepAngle: toNumber(data.sweepAngle, 90),
        side: data.side === 'right' ? 'right' : 'left',
        chord: toNumber(data.chord, 1000),
        sagitta: toNumber(data.sagitta, 100),
        midPoint: {
          x: toNumber(data.midPoint?.x, 0),
          y: toNumber(data.midPoint?.y, 0),
        },
        endPoint: {
          x: toNumber(data.endPoint?.x, 0),
          y: toNumber(data.endPoint?.y, 0),
        },
        auxiliary: data.auxiliary === true,
      });
    } else if (data.kind === 'tangentBend') {
      out.push({
        id,
        kind: 'tangentBend',
        targetItemId: String(data.targetItemId ?? ''),
        turnAngle: toNumber(data.turnAngle, 0),
        clearance: toNumber(data.clearance, 0),
        includeSelfRadius: data.includeSelfRadius !== false,
        bendRadius: toNumber(data.bendRadius, 0),
        contactLength: toNumber(data.contactLength, 0),
        exitMode: normalizeExitMode(data.exitMode),
        exitAngle: toNumber(data.exitAngle, 45),
        tangentSide:
          data.tangentSide === 'left' || data.tangentSide === 'right'
            ? data.tangentSide
            : 'alongRay',
        auxiliary: data.auxiliary === true,
      });
    } else if (data.kind === 'close') {
      out.push({
        id,
        kind: 'close',
        mode: data.mode === 'open' ? 'open' : 'direct',
      });
    }
  }
  return out;
}

export interface SegmentBuildError {
  code: 'S01' | 'S02';
  message: string;
  segmentId?: string;
}

export interface SegmentBuildResult {
  path?: RebarPath;
  rebars?: Rebar[];
  spans: SegmentSpan[];
  error?: SegmentBuildError;
}

export interface SegmentBuildContext {
  construction?: Construction;
  results?: Record<string, ItemResult>;
}

function structuralError(message: string, segmentId?: string): SegmentBuildError {
  return { code: 'S01', message, segmentId };
}

/** 把简化段落顺序拼接成钢筋路径，并记录每一段对应的几何区间 */
export function buildSegments(
  segments: SegmentStep[],
  itemId: string,
  context?: SegmentBuildContext,
): SegmentBuildResult {
  const spans: SegmentSpan[] = [];
  if (!segments.length) {
    return { spans, error: structuralError('至少需要一个起点段落') };
  }
  if (segments[0].kind !== 'start') {
    return {
      spans,
      error: structuralError('第一段必须是起点', segments[0].id),
    };
  }
  const startCount = segments.filter((s) => s.kind === 'start').length;
  if (startCount > 1) {
    const extra = segments.find((s, i) => s.kind === 'start' && i > 0);
    return { spans, error: structuralError('只能有一个起点段落', extra?.id) };
  }
  const closeIndex = segments.findIndex((s) => s.kind === 'close');
  if (closeIndex >= 0 && closeIndex !== segments.length - 1) {
    return {
      spans,
      error: structuralError('结束段必须位于末尾', segments[closeIndex].id),
    };
  }

  const start = segments[0] as StartSegment;
  let path: RebarPath;
  try {
    path = startRebarPath({
      origin: start.origin,
      angleDeg: start.angleDeg,
      diameter: start.diameter,
      bendRadius: start.bendRadius,
    });
  } catch (e) {
    return {
      spans,
      error: {
        code: 'S02',
        message: `第 1 段（起点）：${e instanceof Error ? e.message : String(e)}`,
        segmentId: start.id,
      },
    };
  }

  spans.push({
    segmentId: start.id,
    index: 0,
    kind: 'start',
    start: { x: start.origin.x, y: start.origin.y },
    end: { x: start.origin.x, y: start.origin.y },
    curves: [],
  });

  let error: SegmentBuildError | undefined;
  const resolveGeometry = (targetItemId: string): Geometry[] => {
    if (!targetItemId) {
      if (!context?.construction) throw new Error('缺少构造线，无法确定目标几何');
      return [context.construction];
    }
    const target = context?.results?.[targetItemId];
    if (!target?.rebars?.length) throw new Error('引用的钢筋组尚未生成有效结果');
    if (target.valid === false) throw new Error('引用的钢筋组存在错误，不能作为目标几何');
    return [target.rebars];
  };
  for (let i = 1; i < segments.length; i++) {
    const segment = segments[i];
    const prevEnd: Vec2 = { ...path.endPoint };
    const prevCurveCount = path.curves.length;
    const auxiliary =
      (segment.kind === 'straight' ||
        segment.kind === 'arc' ||
        segment.kind === 'tangentBend') &&
      segment.auxiliary === true;
    // 辅助线只借用当前端点/切向计算自身几何，不写入真实钢筋曲线
    const base: RebarPath = auxiliary ? { ...path, curves: [] } : path;
    let next: RebarPath;
    try {
      if (segment.kind === 'straight') {
        if (segment.mode === 'toPoint') {
          next = appendStraightSegment(base, {
            mode: 'toPoint',
            target: segment.target,
          });
        } else if (segment.mode === 'hit') {
          next = appendStraightSegment(base, {
            mode: 'hit',
            turnAngle: segment.turnAngle,
            geometry: resolveGeometry(segment.targetItemId),
            clearance: segment.clearance,
            includeSelfRadius: segment.includeSelfRadius,
            clearanceMode: segment.clearanceMode,
            afterHitTangent: segment.afterHitTangent,
          });
        } else if (segment.mode === 'alignX') {
          next = appendStraightSegment(base, {
            mode: 'alignX',
            turnAngle: segment.turnAngle,
            targetX: segment.targetX,
          });
        } else if (segment.mode === 'alignY') {
          next = appendStraightSegment(base, {
            mode: 'alignY',
            turnAngle: segment.turnAngle,
            targetY: segment.targetY,
          });
        } else {
          next = appendStraightSegment(base, {
            mode: 'length',
            length: segment.length,
            turnAngle: segment.turnAngle,
          });
        }
      } else if (segment.kind === 'arc') {
        if (segment.mode === 'chordSagitta') {
          next = appendArcSegment(base, {
            mode: 'chordSagitta',
            side: segment.side,
            chord: segment.chord,
            sagitta: segment.sagitta,
          });
        } else if (segment.mode === 'threePoint') {
          next = appendArcSegment(base, {
            mode: 'threePoint',
            side: segment.side,
            midPoint: segment.midPoint,
            endPoint: segment.endPoint,
          });
        } else {
          next = appendArcSegment(base, {
            mode: 'tangent',
            side: segment.side,
            radius: segment.radius,
            sweepAngle: segment.sweepAngle,
          });
        }
      } else if (segment.kind === 'tangentBend') {
        next = appendTangentBendSegment(base, {
          geometry: resolveGeometry(segment.targetItemId),
          turnAngle: segment.turnAngle,
          clearance: segment.clearance,
          includeSelfRadius: segment.includeSelfRadius,
          bendRadius: segment.bendRadius,
          contactLength: segment.contactLength,
          exitMode: segment.exitMode,
          exitAngle: segment.exitMode === 'angle' ? segment.exitAngle : undefined,
          tangentSide: segment.tangentSide,
        }).path;
      } else if (segment.kind === 'close') {
        next =
          segment.mode === 'direct'
            ? closeRebarPath(path, { closeType: 'direct' })
            : path;
      } else {
        throw new Error('起点必须位于第一段');
      }
    } catch (e) {
      error = {
        code: 'S02',
        message: `第 ${i + 1} 段（${SEGMENT_LABELS[segment.kind]}）：${
          e instanceof Error ? e.message : String(e)
        }`,
        segmentId: segment.id,
      };
      break;
    }
    spans.push({
      segmentId: segment.id,
      index: i,
      kind: segment.kind,
      start: prevEnd,
      end: { ...next.endPoint },
      curves: auxiliary ? next.curves : next.curves.slice(prevCurveCount),
      auxiliary: auxiliary || undefined,
    });
    path = auxiliary
      ? { ...path, endPoint: next.endPoint, tangent: next.tangent }
      : next;
  }

  let rebars: Rebar[] | undefined;
  if (path.curves.length) {
    try {
      const rebar = rebarPathToRebar(path, undefined);
      rebars = [{ ...rebar, id: `${itemId}:0`, index: 0 }];
    } catch (e) {
      error = error ?? {
        code: 'S02',
        message: e instanceof Error ? e.message : String(e),
      };
    }
  }

  return { path, rebars, spans, error };
}

/** 返回距离给定世界坐标最近、且在容差内的段落 */
export function segmentAtPoint(
  spans: SegmentSpan[],
  point: Vec2,
  tolerance: number,
): SegmentSpan | undefined {
  let best: SegmentSpan | undefined;
  let bestDistance = Infinity;
  for (const span of spans) {
    let distance = Infinity;
    if (span.kind === 'start') {
      distance = Math.hypot(point.x - span.start.x, point.y - span.start.y);
    } else if (span.curves.length) {
      const points = sampleChain({ curves: span.curves, closed: false });
      for (let i = 0; i + 1 < points.length; i++) {
        distance = Math.min(
          distance,
          distancePointToSegment(point, points[i], points[i + 1]),
        );
      }
    } else {
      distance = distancePointToSegment(point, span.start, span.end);
    }
    if (distance <= tolerance && distance < bestDistance) {
      best = span;
      bestDistance = distance;
    }
  }
  return best;
}
