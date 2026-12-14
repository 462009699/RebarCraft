import {
  CLOSE_TOL,
  type ArcCurve,
  type Chain,
  type Curve,
  type Geometry,
  type LineCurve,
  type Loop,
  type RayClearanceMode,
  type RayTangentSide,
  type Rebar,
  type RebarPath,
  type Vec2,
} from './model';
import {
  add,
  arcFrom3Points,
  arcPoint,
  curveEnd,
  curveLength,
  curveStart,
  dist,
  len,
  lineLineIntersection,
  loopArea,
  mirrorCurve,
  mul,
  normAngle,
  normalizeLoop,
  offsetLoop,
  rayProjectTargets,
  reverseCurve,
  reverseLoop,
  sub,
  translateChain,
} from './geometry';

const TAU = Math.PI * 2;
const DEG2RAD = Math.PI / 180;

export function unitVec(v: Vec2, label = '方向'): Vec2 {
  const l = len(v);
  if (l < 1e-9) throw new Error(`${label}向量长度为零`);
  return { x: v.x / l, y: v.y / l };
}

export function rotateDeg(v: Vec2, deg: number): Vec2 {
  const rad = deg * DEG2RAD;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
}

export function perpVec(u: Vec2, sign: 1 | -1): Vec2 {
  return { x: -u.y * sign, y: u.x * sign };
}

export function curveStartTangent(c: Curve): Vec2 {
  if (c.kind === 'line') return unitVec(sub(c.p1, c.p0), '直线');
  const ang = c.start + (c.sweep >= 0 ? Math.PI / 2 : -Math.PI / 2);
  return { x: Math.cos(ang), y: Math.sin(ang) };
}

export function curveEndTangent(c: Curve): Vec2 {
  if (c.kind === 'line') return unitVec(sub(c.p1, c.p0), '直线');
  const ang = c.start + c.sweep + (c.sweep >= 0 ? Math.PI / 2 : -Math.PI / 2);
  return { x: Math.cos(ang), y: Math.sin(ang) };
}

export function rebarPathToChain(path: RebarPath): Chain {
  return {
    curves: path.curves,
    closed: path.closed,
  };
}

export function rebarPathToRebar(path: RebarPath, sourceNodeId?: string): Rebar {
  if (!path.curves.length) {
    throw new Error('钢筋路径为空，请先拼接至少一段直线或圆弧');
  }
  if (!(path.diameter > 0)) {
    throw new Error('钢筋直径必须大于 0');
  }
  return {
    id: '',
    chain: rebarPathToChain(path),
    diameter: path.diameter,
    sourceNodeId,
  };
}

/**
 * 尝试在两条首尾相接的直线之间插入相切弯折圆弧。
 * 若夹角过小/接近180°或线段太短，自动收缩半径或保留尖角，保证几何连续且不翻转。
 */
function filletLinePair(
  prev: LineCurve,
  next: LineCurve,
  bendRadius: number,
): Curve[] {
  const l1 = dist(prev.p0, prev.p1);
  const l2 = dist(next.p0, next.p1);
  if (bendRadius <= 1e-4 || l1 < 1e-5 || l2 < 1e-5) {
    return [prev, next];
  }
  const u1 = { x: (prev.p1.x - prev.p0.x) / l1, y: (prev.p1.y - prev.p0.y) / l1 };
  const u2 = { x: (next.p1.x - next.p0.x) / l2, y: (next.p1.y - next.p0.y) / l2 };
  const dot = Math.max(-1, Math.min(1, u1.x * u2.x + u1.y * u2.y));
  const cross = u1.x * u2.y - u1.y * u2.x;
  const alpha = Math.acos(dot);
  if (alpha < 1e-3 || alpha > Math.PI - 1e-3) {
    return [prev, next];
  }
  const halfTan = Math.tan(alpha / 2);
  const rawT = bendRadius * halfTan;
  const maxT = Math.min(l1, l2) * 0.45;
  const tEff = Math.min(rawT, maxT);
  const rEff = tEff / halfTan;
  if (tEff < 1e-4 || rEff < 1e-4) {
    return [prev, next];
  }

  const corner = prev.p1;
  const a = sub(corner, mul(u1, tEff));
  const b = add(corner, mul(u2, tEff));
  const sgn: 1 | -1 = cross >= 0 ? 1 : -1;
  const center = add(a, mul(perpVec(u1, sgn), rEff));
  const start = Math.atan2(a.y - center.y, a.x - center.x);
  const arc: ArcCurve = {
    kind: 'arc',
    center,
    radius: rEff,
    start,
    sweep: sgn * alpha,
  };

  const out: Curve[] = [];
  if (dist(prev.p0, a) > 1e-5) out.push({ kind: 'line', p0: prev.p0, p1: a });
  out.push(arc);
  if (dist(b, next.p1) > 1e-5) out.push({ kind: 'line', p0: b, p1: next.p1 });
  return out;
}

/**
 * 向曲线列末尾追加一段直线，若前一段也是直线且 bendRadius > 0 则自动弯折倒圆。
 */
export function appendLineWithFillet(
  curves: Curve[],
  p0: Vec2,
  p1: Vec2,
  bendRadius: number,
): Curve[] {
  if (dist(p0, p1) < 1e-5) return [...curves];
  const nextLine: LineCurve = { kind: 'line', p0, p1 };
  const result = curves.slice();
  const last = result[result.length - 1];
  if (last && last.kind === 'line' && dist(last.p1, p0) <= 0.05 && bendRadius > 1e-4) {
    result.pop();
    result.push(...filletLinePair(last, nextLine, bendRadius));
  } else {
    result.push(nextLine);
  }
  return result;
}

/**
 * 对开放曲线序列的内部直线折角做弯折倒圆。
 */
function filletOpenCurves(curves: Curve[], bendRadius: number): Curve[] {
  if (bendRadius <= 1e-4 || curves.length < 2) return [...curves];
  let out: Curve[] = [curves[0]];
  for (let i = 1; i < curves.length; i++) {
    const c = curves[i];
    if (c.kind === 'line') {
      out = appendLineWithFillet(out, c.p0, c.p1, bendRadius);
    } else {
      out.push(c);
    }
  }
  return out;
}

/**
 * 对闭合曲线环的所有直线-直线折角（含首尾闭合角）做弯折倒圆。
 */
function filletClosedCurves(curves: Curve[], bendRadius: number): Curve[] {
  if (bendRadius <= 1e-4 || curves.length < 2) return [...curves];
  const n = curves.length;
  const trimStart = new Array<number>(n).fill(0);
  const trimEnd = new Array<number>(n).fill(0);
  const cornerArcs = new Array<ArcCurve | null>(n).fill(null);

  for (let i = 0; i < n; i++) {
    const prev = curves[(i - 1 + n) % n];
    const next = curves[i];
    if (prev.kind !== 'line' || next.kind !== 'line') continue;
    if (dist(prev.p1, next.p0) > 0.05) continue;
    const l1 = dist(prev.p0, prev.p1);
    const l2 = dist(next.p0, next.p1);
    if (l1 < 1e-5 || l2 < 1e-5) continue;
    const u1 = { x: (prev.p1.x - prev.p0.x) / l1, y: (prev.p1.y - prev.p0.y) / l1 };
    const u2 = { x: (next.p1.x - next.p0.x) / l2, y: (next.p1.y - next.p0.y) / l2 };
    const dot = Math.max(-1, Math.min(1, u1.x * u2.x + u1.y * u2.y));
    const cross = u1.x * u2.y - u1.y * u2.x;
    const alpha = Math.acos(dot);
    if (alpha < 1e-3 || alpha > Math.PI - 1e-3) continue;
    const halfTan = Math.tan(alpha / 2);
    const tEff = Math.min(bendRadius * halfTan, l1 * 0.45, l2 * 0.45);
    const rEff = tEff / halfTan;
    if (tEff < 1e-4 || rEff < 1e-4) continue;
    const corner = prev.p1;
    const a = sub(corner, mul(u1, tEff));
    const sgn: 1 | -1 = cross >= 0 ? 1 : -1;
    const center = add(a, mul(perpVec(u1, sgn), rEff));
    const start = Math.atan2(a.y - center.y, a.x - center.x);
    trimEnd[(i - 1 + n) % n] = tEff;
    trimStart[i] = tEff;
    cornerArcs[i] = {
      kind: 'arc',
      center,
      radius: rEff,
      start,
      sweep: sgn * alpha,
    };
  }

  const out: Curve[] = [];
  for (let i = 0; i < n; i++) {
    const arc = cornerArcs[i];
    if (arc) out.push(arc);
    const c = curves[i];
    if (c.kind === 'line') {
      const l = dist(c.p0, c.p1);
      const u = { x: (c.p1.x - c.p0.x) / l, y: (c.p1.y - c.p0.y) / l };
      const p0 = add(c.p0, mul(u, trimStart[i]));
      const p1 = sub(c.p1, mul(u, trimEnd[i]));
      if (dist(p0, p1) > 1e-5) out.push({ kind: 'line', p0, p1 });
    } else {
      out.push(c);
    }
  }
  return out;
}

/** 1. 路径起点 */
export function startRebarPath(options: {
  origin: Vec2;
  angleDeg?: number;
  direction?: Vec2;
  diameter: number;
  bendRadius: number;
}): RebarPath {
  const { origin, angleDeg = 0, direction, diameter, bendRadius } = options;
  if (!(diameter > 0)) throw new Error('钢筋直径必须大于 0');
  if (bendRadius < 0) throw new Error('弯弧半径不能为负数');
  const tangent = direction
    ? unitVec(direction, '初始方向')
    : { x: Math.cos(angleDeg * DEG2RAD), y: Math.sin(angleDeg * DEG2RAD) };
  return {
    kind: 'rebarPath',
    curves: [],
    endPoint: { x: origin.x, y: origin.y },
    tangent,
    diameter,
    bendRadius,
    closed: false,
  };
}

/** 2. 直线段 */
export type StraightMode = 'length' | 'toPoint' | 'hit' | 'alignX' | 'alignY';
export type AfterHitTangentMode = 'keep' | RayTangentSide;

export function appendStraightSegment(
  path: RebarPath,
  options: {
    mode: StraightMode;
    turnAngle?: number;
    length?: number;
    target?: Vec2;
    geometry?: Geometry[];
    clearance?: number;
    includeSelfRadius?: boolean;
    includeTargetRadius?: boolean;
    includeContourCover?: boolean;
    clearanceMode?: RayClearanceMode;
    afterHitTangent?: AfterHitTangentMode;
    targetX?: number;
    targetY?: number;
  },
): RebarPath {
  if (path.closed) throw new Error('路径已闭合，无法继续拼接直线段');
  const p0 = path.endPoint;
  const dir = rotateDeg(path.tangent, options.turnAngle ?? 0);
  let p1: Vec2;
  let overrideTangent: Vec2 | null = null;

  if (options.mode === 'length') {
    const l = options.length ?? 0;
    if (l <= 1e-5) throw new Error('直线段长度必须大于 0');
    p1 = add(p0, mul(dir, l));
  } else if (options.mode === 'toPoint') {
    if (!options.target) throw new Error('缺少目标点输入');
    p1 = options.target;
    if (dist(p0, p1) < 1e-5) throw new Error('目标点与当前末端重合，直线长度为零');
  } else if (options.mode === 'hit') {
    const targets = options.geometry ?? [];
    if (!targets.length) throw new Error('撞停模式缺少目标几何体输入');
    const baseClearance = options.clearance ?? 0;
    const afterMode = options.afterHitTangent ?? 'keep';
    const hit = rayProjectTargets(p0, dir, targets, {
      clearance: Math.max(0, baseClearance),
      selfRadius: options.includeSelfRadius ? path.diameter / 2 : 0,
      includeTargetRebarRadius: Boolean(options.includeTargetRadius),
      includeContourCover: Boolean(options.includeContourCover),
      clearanceMode: options.clearanceMode ?? 'normal',
      tangentSide: afterMode === 'keep' ? 'alongRay' : afterMode,
    });
    if (hit.distance < 1e-5) throw new Error('当前末端已贴合目标退距位置，直线长度为零');
    p1 = hit.point;
    if (afterMode !== 'keep') {
      overrideTangent = unitVec(hit.tangent, '目标切向');
    }
  } else if (options.mode === 'alignX') {
    const tx = options.targetX ?? 0;
    if (Math.abs(dir.x) < 1e-7) throw new Error('当前方向为竖直，无法对齐到目标 X');
    const t = (tx - p0.x) / dir.x;
    if (t <= 1e-5) throw new Error('目标 X 位于当前前进方向的反方向或重合');
    p1 = add(p0, mul(dir, t));
  } else {
    const ty = options.targetY ?? 0;
    if (Math.abs(dir.y) < 1e-7) throw new Error('当前方向为水平，无法对齐到目标 Y');
    const t = (ty - p0.y) / dir.y;
    if (t <= 1e-5) throw new Error('目标 Y 位于当前前进方向的反方向或重合');
    p1 = add(p0, mul(dir, t));
  }

  const curves = appendLineWithFillet(path.curves, p0, p1, path.bendRadius);
  const newTangent = overrideTangent ?? unitVec(sub(p1, p0), '直线段');
  return {
    ...path,
    curves,
    endPoint: p1,
    tangent: newTangent,
  };
}

/** 3. 弯起段 */
export type CrankPattern = 'hat' | 'single';
export type TurnSide = 'left' | 'right';

export function appendCrankSegment(
  path: RebarPath,
  options: {
    pattern: CrankPattern;
    side: TurnSide;
    angleDeg: number;
    height: number;
    topLength: number;
  },
): RebarPath {
  if (path.closed) throw new Error('路径已闭合，无法继续拼接弯起段');
  const { pattern, side, angleDeg, height, topLength } = options;
  if (angleDeg <= 1 || angleDeg >= 89) throw new Error('弯起角需在 1° ~ 89° 之间');
  if (height <= 1e-5) throw new Error('抬升高度必须大于 0');
  if (topLength < -1e-6) throw new Error('顶平段长度不能为负数');

  const T = unitVec(path.tangent, '路径切向');
  const sgn: 1 | -1 = side === 'left' ? 1 : -1;
  const N = perpVec(T, sgn);
  const dx = height / Math.tan(angleDeg * DEG2RAD);

  let curves = path.curves.slice();
  let cur = path.endPoint;
  let endTangent = T;

  const p1 = add(add(cur, mul(T, dx)), mul(N, height));
  curves = appendLineWithFillet(curves, cur, p1, path.bendRadius);
  endTangent = unitVec(sub(p1, cur), '斜上段');
  cur = p1;

  if (topLength > 1e-5) {
    const p2 = add(cur, mul(T, topLength));
    curves = appendLineWithFillet(curves, cur, p2, path.bendRadius);
    endTangent = T;
    cur = p2;
  }

  if (pattern === 'hat') {
    const p3 = add(add(cur, mul(T, dx)), mul(N, -height));
    curves = appendLineWithFillet(curves, cur, p3, path.bendRadius);
    cur = p3;
    // 帽形弯起结束后默认恢复原前进切向，便于直接接下平段
    endTangent = T;
  }

  return {
    ...path,
    curves,
    endPoint: cur,
    tangent: endTangent,
  };
}

/** 4. 圆弧段 */
export type ArcSegmentMode = 'tangent' | 'chordSagitta' | 'threePoint';

export function appendArcSegment(
  path: RebarPath,
  options: {
    mode: ArcSegmentMode;
    side: TurnSide;
    radius?: number;
    sweepAngle?: number;
    chord?: number;
    sagitta?: number;
    midPoint?: Vec2;
    endPoint?: Vec2;
  },
): RebarPath {
  if (path.closed) throw new Error('路径已闭合，无法继续拼接圆弧段');
  const p0 = path.endPoint;
  const T = unitVec(path.tangent, '路径切向');
  const sgn: 1 | -1 = options.side === 'left' ? 1 : -1;
  const N = perpVec(T, sgn);

  let arc: ArcCurve;

  if (options.mode === 'tangent') {
    const r = options.radius ?? 0;
    const deg = options.sweepAngle ?? 0;
    if (r <= 1e-5) throw new Error('圆弧半径必须大于 0');
    if (deg <= 1e-4 || deg >= 360) throw new Error('圆心角需在 0° ~ 360° 之间');
    const center = add(p0, mul(N, r));
    const start = Math.atan2(p0.y - center.y, p0.x - center.x);
    arc = {
      kind: 'arc',
      center,
      radius: r,
      start,
      sweep: sgn * deg * DEG2RAD,
    };
  } else if (options.mode === 'chordSagitta') {
    const chord = options.chord ?? 0;
    const sagitta = options.sagitta ?? 0;
    if (chord <= 1e-5) throw new Error('弦长必须大于 0');
    if (Math.abs(sagitta) <= 1e-5) throw new Error('矢高不能为 0');
    const p2 = add(p0, mul(T, chord));
    const midChord = add(p0, mul(T, chord / 2));
    const p1 = add(midChord, mul(N, sagitta));
    arc = arcFrom3Points(p0, p1, p2);
  } else {
    if (!options.midPoint || !options.endPoint) {
      throw new Error('三点圆弧缺少弧上点或终点');
    }
    arc = arcFrom3Points(p0, options.midPoint, options.endPoint);
  }

  return {
    ...path,
    curves: [...path.curves, arc],
    endPoint: arcPoint(arc, 1),
    tangent: curveEndTangent(arc),
  };
}

/** 5. 标准弯钩 */
export type HookType = '90' | '135' | '180';
export type HookPosition = 'end' | 'start' | 'both';

function defaultHookTailLength(hookType: HookType, diameter: number): number {
  if (hookType === '90') return Math.max(5 * diameter, 60);
  if (hookType === '135') return Math.max(10 * diameter, 75);
  return Math.max(3 * diameter, 50);
}

export function buildStandardHookCurves(
  point: Vec2,
  tangent: Vec2,
  turnSign: 1 | -1,
  angleDeg: number,
  radius: number,
  tailLength: number,
): { curves: Curve[]; endPoint: Vec2; tangent: Vec2 } {
  const T = unitVec(tangent, '弯钩切向');
  const N = perpVec(T, turnSign);
  const center = add(point, mul(N, radius));
  const start = Math.atan2(point.y - center.y, point.x - center.x);
  const sweep = turnSign * angleDeg * DEG2RAD;
  const arc: ArcCurve = { kind: 'arc', center, radius, start, sweep };
  const pArcEnd = arcPoint(arc, 1);
  const endTangent = rotateDeg(T, turnSign * angleDeg);
  const curves: Curve[] = [arc];
  let endPoint = pArcEnd;
  if (tailLength > 1e-4) {
    const pTail = add(pArcEnd, mul(endTangent, tailLength));
    curves.push({ kind: 'line', p0: pArcEnd, p1: pTail });
    endPoint = pTail;
  }
  return { curves, endPoint, tangent: endTangent };
}

export function applyStandardHook(
  path: RebarPath,
  options: {
    hookType: HookType;
    position: HookPosition;
    side: TurnSide;
    straightLength: number;
    hookRadius: number;
  },
): RebarPath {
  if (path.closed) throw new Error('已闭合的路径不能直接加端部弯钩');
  if (!path.curves.length) throw new Error('路径为空，请先添加直线段或圆弧段后再加弯钩');

  const deg = Number(options.hookType);
  const tailLen =
    options.straightLength > 1e-4
      ? options.straightLength
      : defaultHookTailLength(options.hookType, path.diameter);
  const r =
    options.hookRadius > 1e-4
      ? options.hookRadius
      : path.bendRadius > 1e-4
        ? path.bendRadius
        : Math.max(2.5 * path.diameter, 25);
  const sgn: 1 | -1 = options.side === 'left' ? 1 : -1;

  let curves = path.curves.slice();
  let endPoint = path.endPoint;
  let tangent = path.tangent;

  if (options.position === 'start' || options.position === 'both') {
    const first = curves[0];
    const pStart = curveStart(first);
    const tStart = curveStartTangent(first);
    const tBack = { x: -tStart.x, y: -tStart.y };
    const backSign: 1 | -1 = sgn === 1 ? -1 : 1;
    const startHook = buildStandardHookCurves(pStart, tBack, backSign, deg, r, tailLen);
    const prepended = [...startHook.curves].reverse().map(reverseCurve);
    curves = [...prepended, ...curves];
  }

  if (options.position === 'end' || options.position === 'both') {
    const last = curves[curves.length - 1];
    const pEnd = curveEnd(last);
    const tEnd = curveEndTangent(last);
    const endHook = buildStandardHookCurves(pEnd, tEnd, sgn, deg, r, tailLen);
    curves = [...curves, ...endHook.curves];
    endPoint = endHook.endPoint;
    tangent = endHook.tangent;
  }

  return {
    ...path,
    curves,
    endPoint,
    tangent,
  };
}

/** 6. 对称补全 */
export type MirrorAxisMode = 'vertical' | 'horizontal' | 'twoPoints';
export type MirrorJoinAt = 'start' | 'end';

function joinCurveLists(
  first: Curve[],
  second: Curve[],
  bendRadius: number,
): Curve[] {
  if (!first.length) return [...second];
  if (!second.length) return [...first];
  const endA = curveEnd(first[first.length - 1]);
  const startB = curveStart(second[0]);
  let combined = first.slice();
  if (dist(endA, startB) > 0.05) {
    combined = appendLineWithFillet(combined, endA, startB, bendRadius);
  }
  const firstOfSecond = second[0];
  if (firstOfSecond.kind === 'line') {
    combined = appendLineWithFillet(combined, firstOfSecond.p0, firstOfSecond.p1, bendRadius);
    combined.push(...second.slice(1));
  } else {
    combined.push(...second);
  }
  return combined;
}

export function mirrorCompletePath(
  path: RebarPath,
  options: {
    axisMode: MirrorAxisMode;
    joinAt: MirrorJoinAt;
    axisX?: number;
    axisY?: number;
    axisP0?: Vec2;
    axisP1?: Vec2;
  },
): RebarPath {
  if (!path.curves.length) throw new Error('路径为空，无法对称补全');
  let a: Vec2;
  let b: Vec2;
  if (options.axisMode === 'vertical') {
    const x = options.axisX ?? 0;
    a = { x, y: 0 };
    b = { x, y: 1000 };
  } else if (options.axisMode === 'horizontal') {
    const y = options.axisY ?? 0;
    a = { x: 0, y };
    b = { x: 1000, y };
  } else {
    if (!options.axisP0 || !options.axisP1) throw new Error('缺少对称轴起点或终点');
    if (dist(options.axisP0, options.axisP1) < 1e-6) throw new Error('对称轴长度为零');
    a = options.axisP0;
    b = options.axisP1;
  }

  const mirrored = path.curves.map((c) => mirrorCurve(c, a, b));
  const mirroredReversed = [...mirrored].reverse().map(reverseCurve);

  const combined =
    options.joinAt === 'start'
      ? joinCurveLists(mirroredReversed, path.curves, path.bendRadius)
      : joinCurveLists(path.curves, mirroredReversed, path.bendRadius);

  const last = combined[combined.length - 1];
  return {
    ...path,
    curves: combined,
    endPoint: curveEnd(last),
    tangent: curveEndTangent(last),
    closed: false,
  };
}

/** 7. 闭合收口 */
export type CloseType = 'direct' | 'hook135' | 'crossOverlap' | 'arc';

export function closeRebarPath(
  path: RebarPath,
  options: {
    closeType: CloseType;
    hookLength?: number;
    hookSide?: 'inward' | 'outward';
    overlapLength?: number;
  },
): RebarPath {
  if (!path.curves.length) throw new Error('路径为空，无法闭合收口');
  const firstStart = curveStart(path.curves[0]);
  const lastEnd = curveEnd(path.curves[path.curves.length - 1]);

  if (options.closeType === 'direct') {
    let curves = path.curves.slice();
    if (dist(lastEnd, firstStart) > CLOSE_TOL) {
      curves = appendLineWithFillet(curves, lastEnd, firstStart, path.bendRadius);
    }
    // 对首尾闭合角同样做倒圆处理
    if (path.bendRadius > 1e-4 && curves.length >= 2) {
      const first = curves[0];
      const last = curves[curves.length - 1];
      if (first.kind === 'line' && last.kind === 'line' && dist(last.p1, first.p0) <= 0.05) {
        const corner = filletLinePair(last, first, path.bendRadius);
        const middle = curves.slice(1, curves.length - 1);
        // corner = [trimmedLast?, arc, trimmedFirst?]
        const trimmedFirst = corner[corner.length - 1];
        const rest = corner.slice(0, corner.length - 1);
        curves = [trimmedFirst, ...middle, ...rest];
      }
    }
    const finalLast = curves[curves.length - 1];
    return {
      ...path,
      curves,
      endPoint: curveEnd(finalLast),
      tangent: curveEndTangent(finalLast),
      closed: true,
    };
  }

  if (options.closeType === 'hook135') {
    let curves = path.curves.slice();
    if (dist(lastEnd, firstStart) > CLOSE_TOL) {
      curves = appendLineWithFillet(curves, lastEnd, firstStart, path.bendRadius);
    }
    const area = loopArea({ curves });
    const inwardSign: 1 | -1 = area >= 0 ? 1 : -1;
    const turnSign: 1 | -1 = options.hookSide === 'outward' ? (inwardSign === 1 ? -1 : 1) : inwardSign;

    const hookLen =
      (options.hookLength ?? 0) > 1e-4
        ? options.hookLength!
        : defaultHookTailLength('135', path.diameter);
    const desiredR =
      path.bendRadius > 1e-4 ? path.bendRadius : Math.max(2.5 * path.diameter, 25);

    const first = curves[0];
    const last = curves[curves.length - 1];

    // 标准箍筋内弯双 135° 弯钩：先将接缝角点的两条邻边按内切弯弧半径 R 退让，
    // 两条边共用同一个角部内切圆弧绕过角点并向核心内侧平行伸出两道 135° 平直段（不鼓出轮廓外）
    if (
      options.hookSide !== 'outward' &&
      curves.length >= 2 &&
      first.kind === 'line' &&
      last.kind === 'line' &&
      dist(last.p1, first.p0) <= 0.05
    ) {
      const lIn = dist(last.p0, last.p1);
      const lOut = dist(first.p0, first.p1);
      if (lIn > 1e-4 && lOut > 1e-4) {
        const uIn = { x: (last.p1.x - last.p0.x) / lIn, y: (last.p1.y - last.p0.y) / lIn };
        const uOut = { x: (first.p1.x - first.p0.x) / lOut, y: (first.p1.y - first.p0.y) / lOut };
        const dot = Math.max(-1, Math.min(1, uIn.x * uOut.x + uIn.y * uOut.y));
        const crossVal = uIn.x * uOut.y - uIn.y * uOut.x;
        const alpha = Math.acos(dot);

        if (alpha > 1e-3 && alpha < Math.PI - 1e-3) {
          const halfTan = Math.tan(alpha / 2);
          const tEff = Math.min(desiredR * halfTan, lIn * 0.45, lOut * 0.45);
          const rEff = tEff / halfTan;
          if (tEff > 1e-4 && rEff > 1e-4) {
            const corner = last.p1;
            const pIn = sub(corner, mul(uIn, tEff));
            const pOut = add(corner, mul(uOut, tEff));
            const sgn: 1 | -1 = crossVal >= 0 ? 1 : -1;
            const center = add(pIn, mul(perpVec(uIn, sgn), rEff));

            // 绕角圆心角 = 90° + alpha/2（直角时恰为 135°，斜角/梯形角点两道平直段依然严格平行且沿角平分线指向内部）
            const wrapRad = Math.PI / 2 + alpha / 2;
            const angIn = Math.atan2(pIn.y - center.y, pIn.x - center.x);
            const angOut = Math.atan2(pOut.y - center.y, pOut.x - center.x);

            // 尾端弯钩：从 pIn 沿 sgn 绕过角部共弧 pOut 再继续弯进内部，切向伸出直段
            const endArc: ArcCurve = {
              kind: 'arc',
              center,
              radius: rEff,
              start: angIn,
              sweep: sgn * wrapRad,
            };
            const hEnd = arcPoint(endArc, 1);
            const tEndHook = curveEndTangent(endArc);
            const pEndTip = add(hEnd, mul(tEndHook, hookLen));
            const endHookCurves: Curve[] = [endArc];
            if (hookLen > 1e-4) {
              endHookCurves.push({ kind: 'line', p0: hEnd, p1: pEndTip });
            }

            // 首端弯钩：从内部直段切入角圆弧，沿 sgn 绕过 pIn 到达 pOut 后顺接首边
            const startArc: ArcCurve = {
              kind: 'arc',
              center,
              radius: rEff,
              start: angOut - sgn * wrapRad,
              sweep: sgn * wrapRad,
            };
            const hStart = arcPoint(startArc, 0);
            const tStartIn = curveStartTangent(startArc);
            const pStartTip = sub(hStart, mul(tStartIn, hookLen));
            const startHookCurves: Curve[] = [];
            if (hookLen > 1e-4) {
              startHookCurves.push({ kind: 'line', p0: pStartTip, p1: hStart });
            }
            startHookCurves.push(startArc);

            const trimmedFirst: Curve[] =
              dist(pOut, first.p1) > 1e-5 ? [{ kind: 'line', p0: pOut, p1: first.p1 }] : [];
            const trimmedLast: Curve[] =
              dist(last.p0, pIn) > 1e-5 ? [{ kind: 'line', p0: last.p0, p1: pIn }] : [];
            const middle = curves.slice(1, curves.length - 1);
            const finalCurves = [
              ...startHookCurves,
              ...trimmedFirst,
              ...middle,
              ...trimmedLast,
              ...endHookCurves,
            ];
            return {
              ...path,
              curves: finalCurves,
              endPoint: hookLen > 1e-4 ? pEndTip : hEnd,
              tangent: tEndHook,
              closed: false,
            };
          }
        }
      }
    }

    // 外弯模式或角点邻边为圆弧时的回退逻辑
    const pSeam = curveStart(first);
    const tFirst = curveStartTangent(first);
    const tLast = curveEndTangent(last);

    const startHook = buildStandardHookCurves(
      pSeam,
      { x: -tFirst.x, y: -tFirst.y },
      turnSign === 1 ? -1 : 1,
      135,
      desiredR,
      hookLen,
    );
    const endHook = buildStandardHookCurves(pSeam, tLast, turnSign, 135, desiredR, hookLen);

    const prepended = [...startHook.curves].reverse().map(reverseCurve);
    const finalCurves = [...prepended, ...curves, ...endHook.curves];
    return {
      ...path,
      curves: finalCurves,
      endPoint: endHook.endPoint,
      tangent: endHook.tangent,
      closed: false,
    };
  }

  if (options.closeType === 'crossOverlap') {
    const overlap = Math.max(10, options.overlapLength ?? 100);
    const curves = path.curves.slice();
    const first = curves[0];
    const last = curves[curves.length - 1];

    if (first.kind === 'line' && last.kind === 'line') {
      const xPt = lineLineIntersection(first.p0, first.p1, last.p0, last.p1);
      const uFirst = unitVec(sub(first.p1, first.p0), '首段');
      const uLast = unitVec(sub(last.p1, last.p0), '末段');
      const validIntersection =
        xPt &&
        dist(xPt, first.p0) < 1e5 &&
        (first.p1.x - xPt.x) * uFirst.x + (first.p1.y - xPt.y) * uFirst.y > 1e-4 &&
        (xPt.x - last.p0.x) * uLast.x + (xPt.y - last.p0.y) * uLast.y > 1e-4;

      if (validIntersection && xPt) {
        const newStart = sub(xPt, mul(uFirst, overlap));
        const newEnd = add(xPt, mul(uLast, overlap));
        curves[0] = { kind: 'line', p0: newStart, p1: first.p1 };
        curves[curves.length - 1] = { kind: 'line', p0: last.p0, p1: newEnd };
        return {
          ...path,
          curves,
          endPoint: newEnd,
          tangent: uLast,
          closed: false,
        };
      }
    }

    // 若首尾平行或为圆弧，先封闭再沿首尾切向各延伸 overlap
    const tFirst = curveStartTangent(first);
    const tLast = curveEndTangent(last);
    const closedCurves =
      dist(lastEnd, firstStart) > CLOSE_TOL
        ? [...curves, { kind: 'line' as const, p0: lastEnd, p1: firstStart }]
        : curves;
    const pPre = sub(firstStart, mul(tFirst, overlap));
    const pPost = add(curveEnd(closedCurves[closedCurves.length - 1]), mul(tLast, overlap));
    const outCurves: Curve[] = [
      { kind: 'line', p0: pPre, p1: firstStart },
      ...closedCurves,
      { kind: 'line', p0: curveEnd(closedCurves[closedCurves.length - 1]), p1: pPost },
    ];
    return {
      ...path,
      curves: outCurves,
      endPoint: pPost,
      tangent: tLast,
      closed: false,
    };
  }

  // closeType === 'arc'：用与末端相切的圆弧封闭回起点（跑道形 / 圆弧封口）
  if (dist(lastEnd, firstStart) <= CLOSE_TOL) {
    return { ...path, closed: true };
  }
  const T = unitVec(path.tangent, '末端切向');
  const NLeft = perpVec(T, 1);
  const D = sub(firstStart, lastEnd);
  const dDotN = D.x * NLeft.x + D.y * NLeft.y;
  if (Math.abs(dDotN) < 1e-6) {
    throw new Error('起点与末端切向共线，无法用相切圆弧封闭');
  }
  const d2 = D.x * D.x + D.y * D.y;
  const s = d2 / (2 * dDotN);
  const radius = Math.abs(s);
  const center = add(lastEnd, mul(NLeft, s));
  const startAng = Math.atan2(lastEnd.y - center.y, lastEnd.x - center.x);
  const endAng = Math.atan2(firstStart.y - center.y, firstStart.x - center.x);
  let sweep: number;
  if (s > 0) {
    // 逆时针（左转）
    const ccw = normAngle(endAng - startAng);
    sweep = ccw < 1e-6 ? TAU : ccw;
  } else {
    // 顺时针（右转）
    const cw = normAngle(startAng - endAng);
    sweep = cw < 1e-6 ? -TAU : -cw;
  }
  const arc: ArcCurve = { kind: 'arc', center, radius, start: startAng, sweep };
  const curves = [...path.curves, arc];
  return {
    ...path,
    curves,
    endPoint: firstStart,
    tangent: curveEndTangent(arc),
    closed: true,
  };
}

/** 8. 轮廓箍筋（快捷节点） */
export type StirrupJointType =
  | 'closed'
  | 'hook135'
  | 'openTopOut'
  | 'openBottomIn'
  | 'crossOverlap';

function edgeMidY(c: Curve): number {
  if (c.kind === 'line') return (c.p0.y + c.p1.y) / 2;
  return arcPoint(c, 0.5).y;
}

export function buildStirrupFromLoop(options: {
  contour: Loop;
  cover: number;
  diameter: number;
  bendRadius: number;
  jointType: StirrupJointType;
  hookLength: number;
  cornerIndex: number;
  sourceNodeId?: string;
}): { path: RebarPath; rebar: Rebar } {
  const { contour, cover, diameter, bendRadius, jointType, hookLength, cornerIndex, sourceNodeId } =
    options;
  if (!(diameter > 0)) throw new Error('箍筋直径必须大于 0');
  if (cover < 0) throw new Error('保护层偏移不能为负数');
  if (bendRadius < 0) throw new Error('弯折圆角不能为负数');

  const norm = normalizeLoop(contour);
  const inner = cover > 1e-6 ? offsetLoop(norm, cover) : norm;
  const n = inner.curves.length;
  if (!n) throw new Error('轮廓为空');

  const shift = Math.floor(cornerIndex);
  const rotateList = (startIdx: number) => {
    const k = ((startIdx % n) + n) % n;
    return [...inner.curves.slice(k), ...inner.curves.slice(0, k)];
  };

  let path: RebarPath;

  if (jointType === 'closed') {
    const rotated = rotateList(shift);
    const curves = filletClosedCurves(rotated, bendRadius);
    const last = curves[curves.length - 1];
    path = {
      kind: 'rebarPath',
      curves,
      endPoint: curveEnd(last),
      tangent: curveEndTangent(last),
      diameter,
      bendRadius,
      closed: true,
    };
  } else if (jointType === 'hook135' || jointType === 'crossOverlap') {
    const rotated = rotateList(shift);
    const filleted = filletOpenCurves(rotated, bendRadius);
    const last = filleted[filleted.length - 1];
    const basePath: RebarPath = {
      kind: 'rebarPath',
      curves: filleted,
      endPoint: curveEnd(last),
      tangent: curveEndTangent(last),
      diameter,
      bendRadius,
      closed: false,
    };
    path = closeRebarPath(basePath, {
      closeType: jointType === 'hook135' ? 'hook135' : 'crossOverlap',
      hookLength,
      hookSide: 'inward',
      overlapLength: hookLength,
    });
  } else if (jointType === 'openTopOut') {
    if (n < 2) throw new Error('顶部开口箍至少需要 2 条轮廓边');
    let topIdx = 0;
    for (let i = 1; i < n; i++) {
      if (edgeMidY(inner.curves[i]) > edgeMidY(inner.curves[topIdx])) topIdx = i;
    }
    const openEdgeIdx = ((topIdx + shift) % n + n) % n;
    // 移除开口边，保留其余连续边
    const openCurves = [
      ...inner.curves.slice(openEdgeIdx + 1),
      ...inner.curves.slice(0, openEdgeIdx),
    ];
    const footLen = Math.max(10, hookLength > 1e-4 ? hookLength : 5 * diameter);
    const first = openCurves[0];
    const last = openCurves[openCurves.length - 1];
    const pStart = curveStart(first);
    const tStart = curveStartTangent(first);
    const pEnd = curveEnd(last);
    const tEnd = curveEndTangent(last);
    // inner 是逆时针，向右（-1）即为向外
    const startFootDir = perpVec({ x: -tStart.x, y: -tStart.y }, 1);
    const endFootDir = perpVec(tEnd, -1);
    const withFeet: Curve[] = [
      { kind: 'line', p0: add(pStart, mul(startFootDir, footLen)), p1: pStart },
      ...openCurves,
      { kind: 'line', p0: pEnd, p1: add(pEnd, mul(endFootDir, footLen)) },
    ];
    const filleted = filletOpenCurves(withFeet, bendRadius);
    const finalLast = filleted[filleted.length - 1];
    path = {
      kind: 'rebarPath',
      curves: filleted,
      endPoint: curveEnd(finalLast),
      tangent: curveEndTangent(finalLast),
      diameter,
      bendRadius,
      closed: false,
    };
  } else {
    // openBottomIn：底边开口对折留缝
    if (n < 2) throw new Error('底部对口箍至少需要 2 条轮廓边');
    let botIdx = 0;
    for (let i = 1; i < n; i++) {
      if (edgeMidY(inner.curves[i]) < edgeMidY(inner.curves[botIdx])) botIdx = i;
    }
    const openEdgeIdx = ((botIdx + shift) % n + n) % n;
    const openEdge = inner.curves[openEdgeIdx];
    const restCurves = [
      ...inner.curves.slice(openEdgeIdx + 1),
      ...inner.curves.slice(0, openEdgeIdx),
    ];
    const edgeLen = curveLength(openEdge);
    const desiredFoot = hookLength > 1e-4 ? hookLength : edgeLen * 0.35;
    const footLen = Math.min(desiredFoot, edgeLen * 0.45);
    const pA = curveStart(openEdge);
    const pB = curveEnd(openEdge);
    const uEdge = unitVec(sub(pB, pA), '开口边');
    const withInwardFeet: Curve[] = [
      { kind: 'line', p0: sub(pB, mul(uEdge, footLen)), p1: pB },
      ...restCurves,
      { kind: 'line', p0: pA, p1: add(pA, mul(uEdge, footLen)) },
    ];
    const filleted = filletOpenCurves(withInwardFeet, bendRadius);
    const finalLast = filleted[filleted.length - 1];
    path = {
      kind: 'rebarPath',
      curves: filleted,
      endPoint: curveEnd(finalLast),
      tangent: curveEndTangent(finalLast),
      diameter,
      bendRadius,
      closed: false,
    };
  }

  return {
    path,
    rebar: rebarPathToRebar(path, sourceNodeId),
  };
}

/* ==================== 第二批段落节点几何实现 ==================== */

/** 在单条曲线（直线或圆弧）上按弧长 s 取点与切向 */
function pointAndTangentAtArcLen(c: Curve, s: number): { point: Vec2; tangent: Vec2 } {
  const total = curveLength(c);
  const t = total > 1e-9 ? Math.max(0, Math.min(1, s / total)) : 0;
  if (c.kind === 'line') {
    return {
      point: {
        x: c.p0.x + (c.p1.x - c.p0.x) * t,
        y: c.p0.y + (c.p1.y - c.p0.y) * t,
      },
      tangent: unitVec(sub(c.p1, c.p0), '边'),
    };
  }
  const ang = c.start + c.sweep * t;
  const point = {
    x: c.center.x + c.radius * Math.cos(ang),
    y: c.center.y + c.radius * Math.sin(ang),
  };
  const tangAng = ang + (c.sweep >= 0 ? Math.PI / 2 : -Math.PI / 2);
  return {
    point,
    tangent: { x: Math.cos(tangAng), y: Math.sin(tangAng) },
  };
}

/** 截取曲线从弧长 s0 到 s1 的子曲线 */
function subCurveByArcLen(c: Curve, s0: number, s1: number): Curve | null {
  const total = curveLength(c);
  if (total < 1e-7) return null;
  const a = Math.max(0, Math.min(total, s0));
  const b = Math.max(0, Math.min(total, s1));
  if (b - a <= 1e-5) return null;
  const t0 = a / total;
  const t1 = b / total;
  if (c.kind === 'line') {
    return {
      kind: 'line',
      p0: { x: c.p0.x + (c.p1.x - c.p0.x) * t0, y: c.p0.y + (c.p1.y - c.p0.y) * t0 },
      p1: { x: c.p0.x + (c.p1.x - c.p0.x) * t1, y: c.p0.y + (c.p1.y - c.p0.y) * t1 },
    };
  }
  return {
    kind: 'arc',
    center: c.center,
    radius: c.radius,
    start: c.start + c.sweep * t0,
    sweep: c.sweep * (t1 - t0),
  };
}

/** 求点在单条曲线上的最近投影点及其弧长位置 */
function closestPointOnCurve(p: Vec2, c: Curve): { point: Vec2; s: number; distance: number } {
  const total = curveLength(c);
  if (c.kind === 'line') {
    const ab = sub(c.p1, c.p0);
    const l2 = ab.x * ab.x + ab.y * ab.y;
    if (l2 < 1e-12) return { point: c.p0, s: 0, distance: dist(p, c.p0) };
    const t = Math.max(0, Math.min(1, ((p.x - c.p0.x) * ab.x + (p.y - c.p0.y) * ab.y) / l2));
    const proj = { x: c.p0.x + ab.x * t, y: c.p0.y + ab.y * t };
    return { point: proj, s: t * total, distance: dist(p, proj) };
  }
  const ang = Math.atan2(p.y - c.center.y, p.x - c.center.x);
  const sweepAbs = Math.abs(c.sweep);
  const rel = c.sweep >= 0 ? normAngle(ang - c.start) : normAngle(c.start - ang);
  if (rel <= sweepAbs + 1e-7) {
    const t = sweepAbs > 1e-9 ? Math.min(1, rel / sweepAbs) : 0;
    const proj = arcPoint(c, t);
    return { point: proj, s: t * total, distance: dist(p, proj) };
  }
  const p0 = arcPoint(c, 0);
  const p1 = arcPoint(c, 1);
  const d0 = dist(p, p0);
  const d1 = dist(p, p1);
  return d0 <= d1
    ? { point: p0, s: 0, distance: d0 }
    : { point: p1, s: total, distance: d1 };
}

function closestPointOnLoop(
  p: Vec2,
  loop: Loop,
): { edgeIndex: number; s: number; point: Vec2; distance: number } {
  let best = { edgeIndex: 0, s: 0, point: curveStart(loop.curves[0]), distance: Infinity };
  for (let i = 0; i < loop.curves.length; i++) {
    const hit = closestPointOnCurve(p, loop.curves[i]);
    if (hit.distance < best.distance) {
      best = { edgeIndex: i, s: hit.s, point: hit.point, distance: hit.distance };
    }
  }
  return best;
}

/** 9. 贴边起笔 */
export type EdgeDirection = 'ccw' | 'cw';
export type EdgeOffsetMode = 'distance' | 'ratio';

export function startRebarPathOnEdge(options: {
  contour: Loop;
  cover: number;
  edgeIndex: number;
  direction: EdgeDirection;
  offsetMode: EdgeOffsetMode;
  startOffset: number;
  diameter: number;
  bendRadius: number;
}): { path: RebarPath; endPoint: Vec2; tangent: Vec2 } {
  const { contour, cover, edgeIndex, direction, offsetMode, startOffset, diameter, bendRadius } =
    options;
  if (!(diameter > 0)) throw new Error('钢筋直径必须大于 0');
  if (cover < 0) throw new Error('保护层内偏移不能为负数');
  if (bendRadius < 0) throw new Error('弯弧半径不能为负数');

  const norm = normalizeLoop(contour);
  const target = cover > 1e-6 ? offsetLoop(norm, cover) : norm;
  const n = target.curves.length;
  if (!n) throw new Error('轮廓为空');

  const idx = ((Math.floor(edgeIndex) % n) + n) % n;
  const rawEdge = target.curves[idx];
  const edge = direction === 'cw' ? reverseCurve(rawEdge) : rawEdge;
  const edgeLen = curveLength(edge);
  if (edgeLen < 1e-6) throw new Error('所选轮廓边长度为零');

  let s: number;
  if (offsetMode === 'ratio') {
    if (startOffset < -1e-6 || startOffset > 1 + 1e-6) {
      throw new Error('起笔比例需在 0 ~ 1 之间');
    }
    s = Math.max(0, Math.min(1, startOffset)) * edgeLen;
  } else {
    if (startOffset < -1e-6) throw new Error('距起端距离不能为负数');
    if (startOffset > edgeLen + 1e-4) {
      throw new Error(`距起端距离(${startOffset.toFixed(1)})超过该边长度(${edgeLen.toFixed(1)})`);
    }
    s = Math.min(edgeLen, Math.max(0, startOffset));
  }

  const { point, tangent } = pointAndTangentAtArcLen(edge, s);
  const path: RebarPath = {
    kind: 'rebarPath',
    curves: [],
    endPoint: point,
    tangent,
    diameter,
    bendRadius,
    closed: false,
  };
  return { path, endPoint: point, tangent };
}

/** 10. 沿轮廓贴边段 */
export type FollowStopMode = 'edges' | 'distance' | 'toPoint';

export function followContourEdge(
  path: RebarPath,
  options: {
    contour: Loop;
    cover: number;
    direction: EdgeDirection;
    stopMode: FollowStopMode;
    edgeCount?: number;
    endTrim?: number;
    distance?: number;
    target?: Vec2;
  },
): RebarPath {
  if (path.closed) throw new Error('路径已闭合，无法继续沿轮廓贴边');
  if (options.cover < 0) throw new Error('保护层内偏移不能为负数');

  const norm = normalizeLoop(options.contour);
  const offseted = options.cover > 1e-6 ? offsetLoop(norm, options.cover) : norm;
  const walkLoop = options.direction === 'cw' ? reverseLoop(offseted) : offseted;
  const n = walkLoop.curves.length;
  if (!n) throw new Error('轮廓为空');

  const hit = closestPointOnLoop(path.endPoint, walkLoop);
  let curves = path.curves.slice();
  if (dist(path.endPoint, hit.point) > 0.05) {
    curves = appendLineWithFillet(curves, path.endPoint, hit.point, path.bendRadius);
  }

  let edgeIdx = hit.edgeIndex;
  let localS = hit.s;
  const firstEdgeLen = curveLength(walkLoop.curves[edgeIdx]);
  // 若起算点已在该边末尾，自动切到下一条边起点
  if (localS >= firstEdgeLen - 1e-3) {
    edgeIdx = (edgeIdx + 1) % n;
    localS = 0;
  }

  const walked: Curve[] = [];

  if (options.stopMode === 'edges') {
    const count = Math.floor(options.edgeCount ?? 1);
    if (count < 1) throw new Error('走过边数至少为 1');
    const trim = Math.max(0, options.endTrim ?? 0);
    for (let step = 0; step < count; step++) {
      const c = walkLoop.curves[(edgeIdx + step) % n];
      const lenC = curveLength(c);
      const s0 = step === 0 ? localS : 0;
      const s1 = step === count - 1 ? lenC - trim : lenC;
      if (s1 < s0 - 1e-4) {
        throw new Error('末边退距大于该边剩余长度');
      }
      const subC = subCurveByArcLen(c, s0, s1);
      if (subC) walked.push(subC);
    }
  } else {
    let targetDist: number;
    if (options.stopMode === 'distance') {
      targetDist = options.distance ?? 0;
      if (targetDist <= 1e-5) throw new Error('沿边长度必须大于 0');
    } else {
      if (!options.target) throw new Error('缺少目标点输入');
      const endHit = closestPointOnLoop(options.target, walkLoop);
      // 计算沿轮廓正向从 (edgeIdx, localS) 到 (endHit.edgeIndex, endHit.s) 的弧长
      if (endHit.edgeIndex === edgeIdx && endHit.s > localS + 1e-4) {
        targetDist = endHit.s - localS;
      } else {
        let acc = curveLength(walkLoop.curves[edgeIdx]) - localS;
        let idx = (edgeIdx + 1) % n;
        let guard = 0;
        while (idx !== endHit.edgeIndex && guard <= n) {
          acc += curveLength(walkLoop.curves[idx]);
          idx = (idx + 1) % n;
          guard++;
        }
        acc += endHit.s;
        targetDist = acc;
      }
      if (targetDist <= 1e-4) throw new Error('目标点与当前位置重合，无法沿边前进');
    }

    let rem = targetDist;
    let curEdge = edgeIdx;
    let curS = localS;
    let guard = 0;
    const maxSteps = n * 4 + 8;
    while (rem > 1e-5 && guard < maxSteps) {
      const c = walkLoop.curves[curEdge];
      const lenC = curveLength(c);
      const avail = lenC - curS;
      const take = Math.min(rem, avail);
      const subC = subCurveByArcLen(c, curS, curS + take);
      if (subC) walked.push(subC);
      rem -= take;
      curEdge = (curEdge + 1) % n;
      curS = 0;
      guard++;
    }
  }

  if (!walked.length) throw new Error('沿轮廓未生成有效段落');

  for (const seg of walked) {
    if (seg.kind === 'line') {
      curves = appendLineWithFillet(curves, seg.p0, seg.p1, path.bendRadius);
    } else {
      curves.push(seg);
    }
  }

  const last = curves[curves.length - 1];
  return {
    ...path,
    curves,
    endPoint: curveEnd(last),
    tangent: curveEndTangent(last),
  };
}

/** 11. 避让凹槽段 */
export type DetourShape = 'trapezoid' | 'arc';

/** 生成两段相切 S 形圆弧，从 p0 沿 T 前进 dx 且沿 N 偏移 dy，两端均与 T 相切 */
function buildSTransitionArcs(
  p0: Vec2,
  T: Vec2,
  N: Vec2,
  dx: number,
  dy: number,
  turnSign: 1 | -1,
): { arcs: ArcCurve[]; endPoint: Vec2 } {
  const absDy = Math.abs(dy);
  const sgn: 1 | -1 = dy >= 0 ? turnSign : (turnSign === 1 ? -1 : 1);
  const theta = 2 * Math.atan2(absDy, dx);
  const r = (dx * dx + absDy * absDy) / (4 * absDy);
  const nDir = dy >= 0 ? N : { x: -N.x, y: -N.y };

  // 第一段圆弧：从 p0 处与 T 相切，圆心在 p0 + nDir * r，扫掠 sgn * theta
  const c1 = add(p0, mul(nDir, r));
  const start1 = Math.atan2(p0.y - c1.y, p0.x - c1.x);
  const arc1: ArcCurve = { kind: 'arc', center: c1, radius: r, start: start1, sweep: sgn * theta };

  // 第二段圆弧：从拐点 pMid 反弯回到与 T 平行的目标高度
  const pMid = arcPoint(arc1, 1);
  const pEnd = add(add(p0, mul(T, dx)), mul(N, dy));
  const c2 = sub(pEnd, mul(nDir, r));
  const start2 = Math.atan2(pMid.y - c2.y, pMid.x - c2.x);
  const arc2: ArcCurve = { kind: 'arc', center: c2, radius: r, start: start2, sweep: -sgn * theta };

  return { arcs: [arc1, arc2], endPoint: pEnd };
}

export function appendDetourSegment(
  path: RebarPath,
  options: {
    shape: DetourShape;
    side: TurnSide;
    width: number;
    depth: number;
    angleDeg?: number;
    leadIn?: number;
  },
): RebarPath {
  if (path.closed) throw new Error('路径已闭合，无法继续拼接避让凹槽');
  const { shape, side, width, depth, angleDeg = 45, leadIn = 0 } = options;
  if (width <= 1e-4) throw new Error('避让总宽必须大于 0');
  if (depth <= 1e-4) throw new Error('侧移深度必须大于 0');
  if (leadIn < -1e-6) throw new Error('前导直段不能为负数');

  const T = unitVec(path.tangent, '路径切向');
  const sgn: 1 | -1 = side === 'left' ? 1 : -1;
  const N = perpVec(T, sgn);

  let curves = path.curves.slice();
  let cur = path.endPoint;

  if (leadIn > 1e-5) {
    const pLead = add(cur, mul(T, leadIn));
    curves = appendLineWithFillet(curves, cur, pLead, path.bendRadius);
    cur = pLead;
  }

  if (shape === 'trapezoid') {
    if (angleDeg <= 5 || angleDeg >= 89.5) throw new Error('过渡斜角需在 5° ~ 89.5° 之间');
    const dx = depth / Math.tan(angleDeg * DEG2RAD);
    const flat = width - 2 * dx;
    if (flat < -1e-4) {
      throw new Error('避让总宽不足以容纳两侧斜坡，请增大避让总宽或增大过渡斜角');
    }
    const p1 = add(add(cur, mul(T, dx)), mul(N, depth));
    curves = appendLineWithFillet(curves, cur, p1, path.bendRadius);
    cur = p1;

    if (flat > 1e-4) {
      const p2 = add(cur, mul(T, flat));
      curves = appendLineWithFillet(curves, cur, p2, path.bendRadius);
      cur = p2;
    }

    const p3 = add(add(cur, mul(T, dx)), mul(N, -depth));
    curves = appendLineWithFillet(curves, cur, p3, path.bendRadius);
    cur = p3;
  } else {
    // 平滑 S 形双切圆弧凹槽（两端与原直线 G1 相切）
    const dx = Math.min(width / 2, Math.max(depth, width * 0.3));
    const flat = width - 2 * dx;
    const enter = buildSTransitionArcs(cur, T, N, dx, depth, sgn);
    curves.push(...enter.arcs);
    cur = enter.endPoint;

    if (flat > 1e-4) {
      const pFlatEnd = add(cur, mul(T, flat));
      curves.push({ kind: 'line', p0: cur, p1: pFlatEnd });
      cur = pFlatEnd;
    }

    const exit = buildSTransitionArcs(cur, T, N, dx, -depth, sgn);
    curves.push(...exit.arcs);
    cur = exit.endPoint;
  }

  return {
    ...path,
    curves,
    endPoint: cur,
    tangent: T,
  };
}

/** 12. 偏移嵌套阵列（逐层法向偏移 + 弯弧自动收尖 + 逐层端缩） */
function trimChainCurves(curves: Curve[], trimStart: number, trimEnd: number): Curve[] {
  let out = curves.slice();
  if (trimStart > 1e-5) {
    let rem = trimStart;
    while (out.length && rem > 1e-5) {
      const len0 = curveLength(out[0]);
      if (rem >= len0 - 1e-5) {
        rem -= len0;
        out.shift();
      } else {
        const subC = subCurveByArcLen(out[0], rem, len0);
        if (subC) out[0] = subC;
        else out.shift();
        rem = 0;
      }
    }
  }
  if (trimEnd > 1e-5) {
    let rem = trimEnd;
    while (out.length && rem > 1e-5) {
      const lastIdx = out.length - 1;
      const lenLast = curveLength(out[lastIdx]);
      if (rem >= lenLast - 1e-5) {
        rem -= lenLast;
        out.pop();
      } else {
        const subC = subCurveByArcLen(out[lastIdx], 0, lenLast - rem);
        if (subC) out[lastIdx] = subC;
        else out.pop();
        rem = 0;
      }
    }
  }
  return out;
}

/**
 * 对开放或闭合的钢筋链沿法向偏移距离 d（正=左侧法向，负=右侧法向）。
 * 相切倒圆弧偏移后半径保留为同心弧；若向内偏移导致小弯弧半径收缩至 <= 0，自动退化为相邻直线的精确斜接交点。
 */
export function offsetChainByNormal(chain: Chain, d: number): Chain {
  if (Math.abs(d) < 1e-7) {
    return { curves: chain.curves.slice(), closed: chain.closed };
  }
  if (!chain.curves.length) throw new Error('钢筋路径为空，无法偏移');

  interface OffsetEntry {
    orig: Curve;
    off: Curve;
  }

  const kept: OffsetEntry[] = [];
  for (const c of chain.curves) {
    if (c.kind === 'line') {
      const l = dist(c.p0, c.p1);
      if (l < 1e-6) continue;
      const u = { x: (c.p1.x - c.p0.x) / l, y: (c.p1.y - c.p0.y) / l };
      const nLeft = { x: -u.y, y: u.x };
      kept.push({
        orig: c,
        off: {
          kind: 'line',
          p0: add(c.p0, mul(nLeft, d)),
          p1: add(c.p1, mul(nLeft, d)),
        },
      });
    } else {
      // 逆时针弧左侧朝向圆心（r - d），顺时针弧左侧背离圆心（r + d）
      const nextR = c.sweep >= 0 ? c.radius - d : c.radius + d;
      if (nextR > 1e-3) {
        kept.push({ orig: c, off: { ...c, radius: nextR } });
      }
      // nextR <= 1e-3 时小弯弧被收尖，跳过，交由两侧直线斜接求交
    }
  }

  if (!kept.length) {
    throw new Error('偏移距离过大，钢筋路径已完全收缩');
  }

  // 逐对修剪相邻偏移边；若中间短边因向内偏移而反转消失，则剔除后重新求交衔接
  const connectAll = (entries: OffsetEntry[]) => {
    const connectPair = (a: OffsetEntry, b: OffsetEntry) => {
      const endA = curveEnd(a.off);
      const startB = curveStart(b.off);
      if (dist(endA, startB) <= 0.05) return;

      if (a.off.kind === 'line' && b.off.kind === 'line') {
        const x = lineLineIntersection(a.off.p0, a.off.p1, b.off.p0, b.off.p1);
        const refPt = curveEnd(a.orig);
        if (x && dist(x, refPt) < Math.max(Math.abs(d) * 25, 5000)) {
          a.off = { kind: 'line', p0: a.off.p0, p1: x };
          b.off = { kind: 'line', p0: x, p1: b.off.p1 };
        }
      }
    };
    for (let i = 0; i < entries.length - 1; i++) {
      connectPair(entries[i], entries[i + 1]);
    }
    if (chain.closed && entries.length >= 2) {
      connectPair(entries[entries.length - 1], entries[0]);
    }
  };

  let active = kept;
  for (let pass = 0; pass < 4; pass++) {
    // 每次重试前恢复原始偏移端点，避免上一轮的错误修剪残留
    const fresh = active.map((entry) => {
      if (entry.orig.kind === 'line') {
        const l = dist(entry.orig.p0, entry.orig.p1);
        const u = { x: (entry.orig.p1.x - entry.orig.p0.x) / l, y: (entry.orig.p1.y - entry.orig.p0.y) / l };
        const nLeft = { x: -u.y, y: u.x };
        return {
          orig: entry.orig,
          off: {
            kind: 'line' as const,
            p0: add(entry.orig.p0, mul(nLeft, d)),
            p1: add(entry.orig.p1, mul(nLeft, d)),
          },
        };
      }
      return { orig: entry.orig, off: { ...entry.off } };
    });
    connectAll(fresh);
    const survivors = fresh.filter((entry) => {
      if (entry.off.kind === 'line' && entry.orig.kind === 'line') {
        const origDir = sub(entry.orig.p1, entry.orig.p0);
        const offDir = sub(entry.off.p1, entry.off.p0);
        const dot = origDir.x * offDir.x + origDir.y * offDir.y;
        return dot > 1e-6 && dist(entry.off.p0, entry.off.p1) >= 1e-5;
      }
      return true;
    });
    if (survivors.length === fresh.length) {
      active = fresh;
      break;
    }
    active = survivors;
    if (!active.length) break;
  }

  if (!active.length) {
    throw new Error('偏移距离过大，所有边均已收缩消失');
  }

  const finalCurves: Curve[] = [];
  for (const entry of active) {
    if (finalCurves.length) {
      const prevEnd = curveEnd(finalCurves[finalCurves.length - 1]);
      const curStart = curveStart(entry.off);
      if (dist(prevEnd, curStart) > 0.05) {
        finalCurves.push({ kind: 'line', p0: prevEnd, p1: curStart });
      }
    }
    finalCurves.push(entry.off);
  }

  if (chain.closed) {
    const firstStart = curveStart(finalCurves[0]);
    const lastEnd = curveEnd(finalCurves[finalCurves.length - 1]);
    if (dist(lastEnd, firstStart) > 0.05) {
      finalCurves.push({ kind: 'line', p0: lastEnd, p1: firstStart });
    }
  }

  return { curves: finalCurves, closed: chain.closed };
}

export function buildNestedOffsetArray(options: {
  source: Rebar[];
  layerSpacing: number;
  count: number;
  endTrimStep: number;
  side: TurnSide;
  sourceNodeId?: string;
}): Rebar[] {
  const { source, layerSpacing, count, endTrimStep, side, sourceNodeId } = options;
  const n = Math.floor(count);
  if (n < 1) throw new Error('嵌套层数至少为 1');
  if (endTrimStep < -1e-6) throw new Error('逐层端缩不能为负数');
  const sgn = side === 'left' ? 1 : -1;

  const out: Rebar[] = [];
  for (let k = 0; k < n; k++) {
    const d = sgn * layerSpacing * k;
    const trim = endTrimStep * k;
    for (const r of source) {
      let nextChain = offsetChainByNormal(r.chain, d);
      if (!nextChain.closed && trim > 1e-5) {
        const trimmed = trimChainCurves(nextChain.curves, trim, trim);
        if (!trimmed.length) {
          throw new Error(`第 ${k + 1} 层端缩过大，钢筋长度不足`);
        }
        nextChain = { curves: trimmed, closed: false };
      }
      out.push({
        ...r,
        id: '',
        chain: nextChain,
        sourceNodeId: r.sourceNodeId ?? sourceNodeId,
        index: out.length,
      });
    }
  }
  return out;
}

/** 13. 分段间距阵列（如 5*100 + 10*150 + 5*100） */
export function parseSpacingSpec(spec: string, symmetric: boolean): number[] {
  const cleaned = spec.trim();
  if (!cleaned) throw new Error('请填写分段间距规格，例如 5*100 + 10*150 + 5*100');
  const tokens = cleaned
    .split(/[,;+\s，；]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (!tokens.length) throw new Error('分段间距规格为空');

  const intervals: number[] = [];
  for (const tok of tokens) {
    const m = tok.match(/^(\d+)\s*[*xX×]\s*([+-]?\d+(?:\.\d+)?)$/);
    if (m) {
      const cnt = Number(m[1]);
      const step = Number(m[2]);
      if (!Number.isInteger(cnt) || cnt < 1) throw new Error(`无效段数：${tok}`);
      if (!Number.isFinite(step) || step <= 0) throw new Error(`无效间距：${tok}`);
      for (let i = 0; i < cnt; i++) intervals.push(step);
      continue;
    }
    const single = Number(tok);
    if (Number.isFinite(single) && single > 0) {
      intervals.push(single);
      continue;
    }
    throw new Error(`无法解析分段项「${tok}」，格式应为 数量*间距（如 5*100）`);
  }

  const allIntervals = symmetric ? [...intervals, ...[...intervals].reverse()] : intervals;
  const positions: number[] = [0];
  let acc = 0;
  for (const step of allIntervals) {
    acc += step;
    positions.push(Number(acc.toFixed(6)));
  }
  return positions;
}

export function buildSegmentedArray(options: {
  source: Rebar[];
  spec: string;
  symmetric: boolean;
  startOffset: number;
  angleDeg?: number;
  direction?: Vec2;
  sourceNodeId?: string;
}): { rebars: Rebar[]; count: number; totalSpan: number } {
  const { source, spec, symmetric, startOffset, angleDeg = 0, direction, sourceNodeId } = options;
  const dir = direction
    ? unitVec(direction, '排布方向')
    : { x: Math.cos(angleDeg * DEG2RAD), y: Math.sin(angleDeg * DEG2RAD) };
  const relPositions = parseSpacingSpec(spec, symmetric);
  const out: Rebar[] = [];
  for (const rel of relPositions) {
    const shift = mul(dir, startOffset + rel);
    for (const r of source) {
      out.push({
        ...r,
        id: '',
        chain: translateChain(r.chain, shift),
        sourceNodeId: r.sourceNodeId ?? sourceNodeId,
        index: out.length,
      });
    }
  }
  const totalSpan = relPositions[relPositions.length - 1] ?? 0;
  return {
    rebars: out,
    count: relPositions.length,
    totalSpan,
  };
}

/* ==================== 贴靠弯弧与双向合并 ==================== */

/** 14. 路径合并（支持首尾顺接与同起点双向合并，自动合并同心相切圆弧） */
export type JoinPathsMode = 'auto' | 'endToStart' | 'startToStart' | 'endToEnd';

function mergeAdjacentSeam(first: Curve[], second: Curve[], bendRadius: number): Curve[] {
  if (!first.length) return [...second];
  if (!second.length) return [...first];

  const a = first[first.length - 1];
  const b = second[0];
  const endA = curveEnd(a);
  const startB = curveStart(b);

  // 若接缝处两段为同圆心、同半径、同转向的相切圆弧（如 N4 顶点左右两半圆弧），直接合并为整段圆弧
  if (
    a.kind === 'arc' &&
    b.kind === 'arc' &&
    dist(endA, startB) <= 0.05 &&
    dist(a.center, b.center) <= 0.05 &&
    Math.abs(a.radius - b.radius) <= 0.05 &&
    a.sweep * b.sweep > 0 &&
    Math.abs(a.sweep + b.sweep) < TAU - 1e-4
  ) {
    const mergedArc: ArcCurve = {
      kind: 'arc',
      center: a.center,
      radius: a.radius,
      start: a.start,
      sweep: a.sweep + b.sweep,
    };
    return [...first.slice(0, -1), mergedArc, ...second.slice(1)];
  }

  return joinCurveLists(first, second, bendRadius);
}

export function joinRebarPaths(
  pathA: RebarPath,
  pathB: RebarPath,
  mode: JoinPathsMode = 'auto',
): RebarPath {
  if (!pathA.curves.length) throw new Error('路径 A 为空，无法合并');
  if (!pathB.curves.length) throw new Error('路径 B 为空，无法合并');
  if (pathA.closed || pathB.closed) throw new Error('已闭合的路径不能直接合并');

  const aStart = curveStart(pathA.curves[0]);
  const aEnd = curveEnd(pathA.curves[pathA.curves.length - 1]);
  const bStart = curveStart(pathB.curves[0]);
  const bEnd = curveEnd(pathB.curves[pathB.curves.length - 1]);

  let resolved: Exclude<JoinPathsMode, 'auto'> | 'startToEnd';
  if (mode === 'auto') {
    const candidates: Array<{
      kind: 'endToStart' | 'startToStart' | 'endToEnd' | 'startToEnd';
      d: number;
    }> = [
      { kind: 'endToStart', d: dist(aEnd, bStart) },
      { kind: 'startToStart', d: dist(aStart, bStart) },
      { kind: 'endToEnd', d: dist(aEnd, bEnd) },
      { kind: 'startToEnd', d: dist(aStart, bEnd) },
    ];
    candidates.sort((x, y) => x.d - y.d);
    resolved = candidates[0].kind;
  } else {
    resolved = mode;
  }

  const revA = () => [...pathA.curves].reverse().map(reverseCurve);
  const revB = () => [...pathB.curves].reverse().map(reverseCurve);
  const bendRadius = Math.max(pathA.bendRadius, pathB.bendRadius);

  let combined: Curve[];
  if (resolved === 'endToStart') {
    combined = mergeAdjacentSeam(pathA.curves, pathB.curves, bendRadius);
  } else if (resolved === 'startToStart') {
    // 典型场景：从顶部切点分别向左、向右画出两支，反转左支后焊成一根连续钢筋
    combined = mergeAdjacentSeam(revA(), pathB.curves, bendRadius);
  } else if (resolved === 'endToEnd') {
    combined = mergeAdjacentSeam(pathA.curves, revB(), bendRadius);
  } else {
    combined = mergeAdjacentSeam(pathB.curves, pathA.curves, bendRadius);
  }

  const last = combined[combined.length - 1];
  return {
    kind: 'rebarPath',
    curves: combined,
    endPoint: curveEnd(last),
    tangent: curveEndTangent(last),
    diameter: pathA.diameter,
    bendRadius,
    closed: false,
  };
}

/** 15. 贴靠弯弧段（保证圆弧外缘精确相切于目标钢筋/构造线，兼顾 N4 单弧贴顶与 N3/N5 贴顶平段） */
export type TangentBendExitMode = 'symmetric' | 'angle' | 'follow';

export function appendTangentBendSegment(
  path: RebarPath,
  options: {
    geometry: Geometry[];
    turnAngle?: number;
    clearance?: number;
    includeSelfRadius?: boolean;
    includeTargetRadius?: boolean;
    includeContourCover?: boolean;
    bendRadius?: number;
    contactLength?: number;
    exitMode: TangentBendExitMode;
    exitAngle?: number;
    tangentSide?: RayTangentSide;
  },
): { path: RebarPath; touchPoint: Vec2; endPoint: Vec2 } {
  if (path.closed) throw new Error('路径已闭合，无法继续拼接贴靠弯弧段');
  if (!options.geometry.length) throw new Error('贴靠弯弧段缺少目标几何体输入');

  const baseClearance = options.clearance ?? 0;
  if (baseClearance < -1e-6) throw new Error('退距不能为负数');

  const contactLength = options.contactLength ?? 0;
  if (contactLength < -1e-6) throw new Error('贴靠平段长度不能为负数');

  const R =
    (options.bendRadius ?? 0) > 1e-4
      ? options.bendRadius!
      : path.bendRadius > 1e-4
        ? path.bendRadius
        : Math.max(2.5 * path.diameter, 30);

  const p0 = path.endPoint;
  const T1 = rotateDeg(unitVec(path.tangent, '路径切向'), options.turnAngle ?? 0);

  const hit = rayProjectTargets(p0, T1, options.geometry, {
    clearance: Math.max(0, baseClearance),
    selfRadius: options.includeSelfRadius ? path.diameter / 2 : 0,
    includeTargetRebarRadius: Boolean(options.includeTargetRadius),
    includeContourCover: Boolean(options.includeContourCover),
    clearanceMode: 'normal',
  });

  const NWall = unitVec(hit.normal, '目标法向');
  // 来向与目标法向夹角的余弦（正值表示迎向目标）
  const approachSin = -(T1.x * NWall.x + T1.y * NWall.y);
  if (approachSin < 1e-4) {
    throw new Error('来向与目标几何体近似平行，无法构造贴靠弯弧');
  }

  // 按指定朝向（顺来向滑移 / 右转 / 左转）选择目标切向 TWall
  const tRight = { x: -NWall.y, y: NWall.x };
  const tLeft = { x: NWall.y, y: -NWall.x };
  const sideMode = options.tangentSide ?? 'alongRay';
  const TWall =
    sideMode === 'right'
      ? tRight
      : sideMode === 'left'
        ? tLeft
        : tRight.x * T1.x + tRight.y * T1.y >= tLeft.x * T1.x + tLeft.y * T1.y
          ? tRight
          : tLeft;

  const cosAlpha = Math.max(-1, Math.min(1, T1.x * TWall.x + T1.y * TWall.y));
  const alphaIn = Math.acos(cosAlpha);
  if (alphaIn < 1e-3) {
    throw new Error('来向已与目标平行，无需贴靠弯弧');
  }

  // 从 T1 转向 TWall 的转向符号（+1 逆时针左转，-1 顺时针右转）
  const crossVal = T1.x * TWall.y - T1.y * TWall.x;
  const sgn: 1 | -1 = crossVal >= 0 ? 1 : -1;
  const N1 = perpVec(T1, sgn);

  // 严格几何解：让圆心同时落在来向偏移 R 与目标退靠线偏移 R 上
  const s = hit.distance - R * Math.tan(alphaIn / 2);
  if (s < -1e-3) {
    throw new Error('当前起点距目标过近，不足以容纳指定弯弧半径的贴靠圆弧');
  }

  const sClamped = Math.max(0, s);
  const pTanIn = add(p0, mul(T1, sClamped));
  const center1 = add(pTanIn, mul(N1, R));
  const touchPoint = sub(center1, mul(NWall, R));

  let curves = path.curves.slice();
  if (sClamped > 1e-4) {
    curves = appendLineWithFillet(curves, p0, pTanIn, path.bendRadius);
  }

  const startAng1 = Math.atan2(pTanIn.y - center1.y, pTanIn.x - center1.x);

  if (options.exitMode === 'follow') {
    const arcIn: ArcCurve = {
      kind: 'arc',
      center: center1,
      radius: R,
      start: startAng1,
      sweep: sgn * alphaIn,
    };
    curves.push(arcIn);
    let endPoint = arcPoint(arcIn, 1);
    if (contactLength > 1e-4) {
      const pFlatEnd = add(endPoint, mul(TWall, contactLength));
      curves.push({ kind: 'line', p0: endPoint, p1: pFlatEnd });
      endPoint = pFlatEnd;
    }
    return {
      path: {
        ...path,
        curves,
        endPoint,
        tangent: TWall,
      },
      touchPoint,
      endPoint,
    };
  }

  let alphaOut: number;
  if (options.exitMode === 'symmetric') {
    alphaOut = alphaIn;
  } else {
    const deg = options.exitAngle ?? 45;
    if (deg <= 1 || deg >= 179) throw new Error('折离角需在 1° ~ 179° 之间');
    alphaOut = deg * DEG2RAD;
  }

  if (contactLength <= 1e-4) {
    // 贴靠平段为 0：生成单段完整圆弧，顶点精确相切于目标线（图中 N4 形态）
    const totalSweep = sgn * (alphaIn + alphaOut);
    const arc: ArcCurve = {
      kind: 'arc',
      center: center1,
      radius: R,
      start: startAng1,
      sweep: totalSweep,
    };
    curves.push(arc);
    const endPoint = arcPoint(arc, 1);
    return {
      path: {
        ...path,
        curves,
        endPoint,
        tangent: curveEndTangent(arc),
      },
      touchPoint,
      endPoint,
    };
  }

  // 贴靠平段 > 0：入弧切到目标 → 沿目标走平段 → 出弧折离（图中 N3 / N5 形态）
  const arcIn: ArcCurve = {
    kind: 'arc',
    center: center1,
    radius: R,
    start: startAng1,
    sweep: sgn * alphaIn,
  };
  const pFlatStart = arcPoint(arcIn, 1);
  const pFlatEnd = add(pFlatStart, mul(TWall, contactLength));
  const center2 = add(pFlatEnd, mul(NWall, R));
  const startAng2 = Math.atan2(pFlatEnd.y - center2.y, pFlatEnd.x - center2.x);
  const arcOut: ArcCurve = {
    kind: 'arc',
    center: center2,
    radius: R,
    start: startAng2,
    sweep: sgn * alphaOut,
  };
  curves.push(arcIn, { kind: 'line', p0: pFlatStart, p1: pFlatEnd }, arcOut);
  const endPoint = arcPoint(arcOut, 1);
  return {
    path: {
      ...path,
      curves,
      endPoint,
      tangent: curveEndTangent(arcOut),
    },
    touchPoint: add(pFlatStart, mul(TWall, contactLength / 2)),
    endPoint,
  };
}
