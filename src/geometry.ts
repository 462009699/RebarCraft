import {
  CLOSE_TOL,
  type ArcCurve,
  type Chain,
  type Construction,
  type Curve,
  type Geometry,
  type LineCurve,
  type Loop,
  type Rebar,
  type Vec2,
} from './model';

const TAU = Math.PI * 2;

export const v = (x: number, y: number): Vec2 => ({ x, y });
export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a: Vec2, s: number): Vec2 => ({ x: a.x * s, y: a.y * s });
export const len = (a: Vec2): number => Math.hypot(a.x, a.y);
export const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);
export const polar = (r: number, ang: number): Vec2 => ({
  x: r * Math.cos(ang),
  y: r * Math.sin(ang),
});

export function normAngle(a: number): number {
  let x = a % TAU;
  if (x < 0) x += TAU;
  return x;
}

export function parseNum(value: unknown, label: string): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) throw new Error(`${label} 不是有效数值`);
  return n;
}

export function parsePoint(value: unknown, label: string): Vec2 {
  if (!value || typeof value !== 'object') throw new Error(`${label} 缺少点输入`);
  const p = value as Vec2;
  if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) {
    throw new Error(`${label} 不是有效点`);
  }
  return { x: p.x, y: p.y };
}

export function arcFrom3Points(p0: Vec2, p1: Vec2, p2: Vec2): ArcCurve {
  const d =
    2 *
    (p0.x * (p1.y - p2.y) +
      p1.x * (p2.y - p0.y) +
      p2.x * (p0.y - p1.y));
  if (Math.abs(d) < 1e-8) throw new Error('三点共线，无法生成圆弧');
  const s0 = p0.x * p0.x + p0.y * p0.y;
  const s1 = p1.x * p1.x + p1.y * p1.y;
  const s2 = p2.x * p2.x + p2.y * p2.y;
  const center = {
    x: (s0 * (p1.y - p2.y) + s1 * (p2.y - p0.y) + s2 * (p0.y - p1.y)) / d,
    y: (s0 * (p2.x - p1.x) + s1 * (p0.x - p2.x) + s2 * (p1.x - p0.x)) / d,
  };
  const radius = dist(center, p0);
  if (radius < 1e-6) throw new Error('圆弧半径过小');
  const a0 = Math.atan2(p0.y - center.y, p0.x - center.x);
  const a1 = Math.atan2(p1.y - center.y, p1.x - center.x);
  const a2 = Math.atan2(p2.y - center.y, p2.x - center.x);
  const ccw = normAngle(a2 - a0);
  const midRel = normAngle(a1 - a0);
  const sweep = midRel <= ccw + 1e-9 ? ccw : -(TAU - ccw);
  return { kind: 'arc', center, radius, start: a0, sweep };
}

export function arcPoint(a: ArcCurve, t: number): Vec2 {
  const ang = a.start + a.sweep * t;
  return { x: a.center.x + a.radius * Math.cos(ang), y: a.center.y + a.radius * Math.sin(ang) };
}

export function curveStart(c: Curve): Vec2 {
  return c.kind === 'line' ? c.p0 : arcPoint(c, 0);
}

export function curveEnd(c: Curve): Vec2 {
  return c.kind === 'line' ? c.p1 : arcPoint(c, 1);
}

export function reverseCurve(c: Curve): Curve {
  if (c.kind === 'line') return { kind: 'line', p0: c.p1, p1: c.p0 };
  return {
    kind: 'arc',
    center: c.center,
    radius: c.radius,
    start: c.start + c.sweep,
    sweep: -c.sweep,
  };
}

export function reverseLoop(loop: Loop): Loop {
  return { curves: [...loop.curves].reverse().map(reverseCurve) };
}

export function normalizeLoop(loop: Loop): Loop {
  return loopArea(loop) < 0 ? reverseLoop(loop) : loop;
}

export function curveLength(c: Curve): number {
  return c.kind === 'line' ? dist(c.p0, c.p1) : Math.abs(c.sweep) * c.radius;
}

export function chainLength(chain: Chain): number {
  return chain.curves.reduce((s, c) => s + curveLength(c), 0);
}

export function curveSegments(c: Curve): number {
  if (c.kind === 'line') return 1;
  return Math.max(8, Math.ceil(Math.abs(c.sweep) / (Math.PI / 24)));
}

export function sampleCurve(c: Curve): Vec2[] {
  if (c.kind === 'line') return [c.p0, c.p1];
  const n = curveSegments(c);
  const pts: Vec2[] = [];
  for (let i = 0; i <= n; i++) pts.push(arcPoint(c, i / n));
  return pts;
}

export function sampleChain(chain: Chain): Vec2[] {
  const pts: Vec2[] = [];
  for (const c of chain.curves) {
    const cp = sampleCurve(c);
    for (const p of cp) {
      if (!pts.length || dist(pts[pts.length - 1], p) > 1e-7) pts.push(p);
    }
  }
  if (chain.closed && pts.length && dist(pts[0], pts[pts.length - 1]) > 1e-7) {
    pts.push(pts[0]);
  }
  return pts;
}

export function sampleLoop(loop: Loop): Vec2[] {
  const pts: Vec2[] = [];
  for (const c of loop.curves) {
    const cp = sampleCurve(c);
    for (const p of cp) {
      if (!pts.length || dist(pts[pts.length - 1], p) > 1e-7) pts.push(p);
    }
  }
  if (pts.length && dist(pts[0], pts[pts.length - 1]) > 1e-7) pts.push(pts[0]);
  return pts;
}

export function loopArea(loop: Loop): number {
  const pts = sampleLoop(loop);
  let a = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    a += pts[i].x * pts[i + 1].y - pts[i + 1].x * pts[i].y;
  }
  return a / 2;
}

export function isLoopClosed(loop: Loop, tol = CLOSE_TOL): boolean {
  if (!loop.curves.length) return false;
  return dist(curveEnd(loop.curves[loop.curves.length - 1]), curveStart(loop.curves[0])) <= tol;
}

export function isChainContinuous(chain: Chain, tol = CLOSE_TOL): boolean {
  if (!chain.curves.length) return false;
  for (let i = 0; i < chain.curves.length - 1; i++) {
    if (dist(curveEnd(chain.curves[i]), curveStart(chain.curves[i + 1])) > tol) return false;
  }
  if (chain.closed) {
    return dist(curveEnd(chain.curves[chain.curves.length - 1]), curveStart(chain.curves[0])) <= tol;
  }
  return true;
}

export function orderCurves(input: Curve[], tol = CLOSE_TOL): Curve[] {
  if (input.length <= 1) return [...input];
  const tryOrder = (start: number, reversed: boolean): Curve[] | null => {
    const used = new Set<number>([start]);
    const first = reversed ? reverseCurve(input[start]) : input[start];
    const result: Curve[] = [first];
    let end = curveEnd(first);
    while (result.length < input.length) {
      let found = false;
      for (let i = 0; i < input.length; i++) {
        if (used.has(i)) continue;
        if (dist(curveStart(input[i]), end) <= tol) {
          used.add(i);
          result.push(input[i]);
          end = curveEnd(input[i]);
          found = true;
          break;
        }
        if (dist(curveEnd(input[i]), end) <= tol) {
          used.add(i);
          const rc = reverseCurve(input[i]);
          result.push(rc);
          end = curveEnd(rc);
          found = true;
          break;
        }
      }
      if (!found) return null;
    }
    return result;
  };
  for (let i = 0; i < input.length; i++) {
    const a = tryOrder(i, false);
    if (a) return a;
    const b = tryOrder(i, true);
    if (b) return b;
  }
  return [...input];
}

export function pointInPolygon(p: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const hit =
      yi > p.y !== yj > p.y &&
      p.x < ((xj - xi) * (p.y - yi)) / (yj - yi || 1e-12) + xi;
    if (hit) inside = !inside;
  }
  return inside;
}

export function distancePointToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const ab = sub(b, a);
  const l2 = ab.x * ab.x + ab.y * ab.y;
  if (l2 < 1e-12) return dist(p, a);
  let t = ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / l2;
  t = Math.max(0, Math.min(1, t));
  return dist(p, { x: a.x + ab.x * t, y: a.y + ab.y * t });
}

export function pointInLoop(p: Vec2, loop: Loop, tol = 0.5): boolean {
  const poly = sampleLoop(loop);
  if (poly.length < 4) return false;
  if (pointInPolygon(p, poly)) return true;
  for (let i = 0; i < poly.length - 1; i++) {
    if (distancePointToSegment(p, poly[i], poly[i + 1]) <= tol) return true;
  }
  return false;
}

function cross(a: Vec2, b: Vec2): number {
  return a.x * b.y - a.y * b.x;
}

function onSegment(a: Vec2, b: Vec2, p: Vec2, eps = 1e-7): boolean {
  return (
    Math.abs(cross(sub(b, a), sub(p, a))) <= eps &&
    p.x >= Math.min(a.x, b.x) - eps &&
    p.x <= Math.max(a.x, b.x) + eps &&
    p.y >= Math.min(a.y, b.y) - eps &&
    p.y <= Math.max(a.y, b.y) + eps
  );
}

export function segmentsIntersect(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const r = sub(b, a);
  const s = sub(d, c);
  const denom = cross(r, s);
  const qp = sub(c, a);
  if (Math.abs(denom) < 1e-10) {
    if (Math.abs(cross(qp, r)) > 1e-8) return false;
    return (
      onSegment(a, b, c) || onSegment(a, b, d) || onSegment(c, d, a) || onSegment(c, d, b)
    );
  }
  const t = cross(qp, s) / denom;
  const u = cross(qp, r) / denom;
  return t > 1e-9 && t < 1 - 1e-9 && u > 1e-9 && u < 1 - 1e-9;
}

export function polylineSelfIntersects(poly: Vec2[], closed: boolean): boolean {
  const pts = poly.slice();
  if (pts.length < 4) return false;
  if (closed && dist(pts[0], pts[pts.length - 1]) > 1e-7) pts.push(pts[0]);
  const n = pts.length - 1;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1) continue;
      if (closed && i === 0 && j === n - 1) continue;
      if (segmentsIntersect(pts[i], pts[i + 1], pts[j], pts[j + 1])) return true;
    }
  }
  return false;
}

export function loopSelfIntersects(loop: Loop): boolean {
  return polylineSelfIntersects(sampleLoop(loop), true);
}

export function lineLineIntersection(
  p: Vec2,
  p2: Vec2,
  q: Vec2,
  q2: Vec2,
): Vec2 | null {
  const r = sub(p2, p);
  const s = sub(q2, q);
  const denom = cross(r, s);
  if (Math.abs(denom) < 1e-10) return null;
  const t = cross(sub(q, p), s) / denom;
  return { x: p.x + r.x * t, y: p.y + r.y * t };
}

function pointOnArc(p: Vec2, a: ArcCurve, tol = 1e-5): boolean {
  if (Math.abs(dist(p, a.center) - a.radius) > tol + 1e-4) return false;
  const ang = Math.atan2(p.y - a.center.y, p.x - a.center.x);
  const sweepAbs = Math.abs(a.sweep);
  if (sweepAbs >= TAU - 1e-8) return true;
  const rel = a.sweep >= 0 ? normAngle(ang - a.start) : normAngle(a.start - ang);
  return rel <= sweepAbs + 1e-7;
}

export function pointOnCurve(p: Vec2, c: Curve, tol = 1e-5): boolean {
  if (c.kind === 'line') {
    return distancePointToSegment(p, c.p0, c.p1) <= tol;
  }
  return pointOnArc(p, c, tol);
}

function lineArcIntersections(line: LineCurve, arc: ArcCurve, tol = 1e-5): Vec2[] {
  const d = sub(line.p1, line.p0);
  const f = sub(line.p0, arc.center);
  const A = d.x * d.x + d.y * d.y;
  if (A < 1e-12) return [];
  const B = 2 * (f.x * d.x + f.y * d.y);
  const C = f.x * f.x + f.y * f.y - arc.radius * arc.radius;
  const disc = B * B - 4 * A * C;
  if (disc < -1e-8) return [];
  const sq = Math.sqrt(Math.max(0, disc));
  const ts = [-B / (2 * A)];
  if (sq > 1e-8) ts.push((-B + sq) / (2 * A), (-B - sq) / (2 * A));
  const out: Vec2[] = [];
  for (const t of ts) {
    if (t < -1e-7 || t > 1 + 1e-7) continue;
    const p = { x: line.p0.x + d.x * t, y: line.p0.y + d.y * t };
    if (pointOnArc(p, arc, tol) && pointOnCurve(p, line, tol)) out.push(p);
  }
  return dedupePoints(out);
}

function arcArcIntersections(a: ArcCurve, b: ArcCurve, tol = 1e-5): Vec2[] {
  const d = dist(a.center, b.center);
  if (d < 1e-9) return [];
  if (d > a.radius + b.radius + 1e-6) return [];
  if (d < Math.abs(a.radius - b.radius) - 1e-6) return [];
  const x = (a.radius * a.radius - b.radius * b.radius + d * d) / (2 * d);
  const h2 = a.radius * a.radius - x * x;
  const h = Math.sqrt(Math.max(0, h2));
  const ux = (b.center.x - a.center.x) / d;
  const uy = (b.center.y - a.center.y) / d;
  const base = { x: a.center.x + ux * x, y: a.center.y + uy * x };
  const off = { x: -uy * h, y: ux * h };
  const pts = [
    { x: base.x + off.x, y: base.y + off.y },
    { x: base.x - off.x, y: base.y - off.y },
  ];
  return dedupePoints(
    pts.filter((p) => pointOnArc(p, a, tol) && pointOnArc(p, b, tol)),
  );
}

export function dedupePoints(points: Vec2[], tol = CLOSE_TOL): Vec2[] {
  const out: Vec2[] = [];
  for (const p of points) {
    if (!out.some((q) => dist(p, q) <= tol)) out.push(p);
  }
  return out;
}

export function intersectCurves(a: Curve, b: Curve): Vec2[] {
  if (a.kind === 'line' && b.kind === 'line') {
    const p = lineLineIntersection(a.p0, a.p1, b.p0, b.p1);
    if (!p) return [];
    return pointOnCurve(p, a) && pointOnCurve(p, b) ? [p] : [];
  }
  if (a.kind === 'line' && b.kind === 'arc') return lineArcIntersections(a, b);
  if (a.kind === 'arc' && b.kind === 'line') return lineArcIntersections(b, a);
  return arcArcIntersections(a as ArcCurve, b as ArcCurve);
}

function lineCircleIntersections(line: LineCurve, arc: ArcCurve): Vec2[] {
  const d = sub(line.p1, line.p0);
  const f = sub(line.p0, arc.center);
  const A = d.x * d.x + d.y * d.y;
  if (A < 1e-12) return [];
  const B = 2 * (f.x * d.x + f.y * d.y);
  const C = f.x * f.x + f.y * f.y - arc.radius * arc.radius;
  const disc = B * B - 4 * A * C;
  if (disc < -1e-8) return [];
  const sq = Math.sqrt(Math.max(0, disc));
  const ts = sq > 1e-8 ? [(-B + sq) / (2 * A), (-B - sq) / (2 * A)] : [-B / (2 * A)];
  return dedupePoints(
    ts.map((t) => ({ x: line.p0.x + d.x * t, y: line.p0.y + d.y * t })),
  );
}

function arcArcCircleIntersections(a: ArcCurve, b: ArcCurve): Vec2[] {
  const d = dist(a.center, b.center);
  if (d < 1e-9) return [];
  if (d > a.radius + b.radius + 1e-6) return [];
  if (d < Math.abs(a.radius - b.radius) - 1e-6) return [];
  const x = (a.radius * a.radius - b.radius * b.radius + d * d) / (2 * d);
  const h2 = a.radius * a.radius - x * x;
  const h = Math.sqrt(Math.max(0, h2));
  const ux = (b.center.x - a.center.x) / d;
  const uy = (b.center.y - a.center.y) / d;
  const base = { x: a.center.x + ux * x, y: a.center.y + uy * x };
  const off = { x: -uy * h, y: ux * h };
  return dedupePoints([
    { x: base.x + off.x, y: base.y + off.y },
    { x: base.x - off.x, y: base.y - off.y },
  ]);
}

function intersectCurvesExtended(a: Curve, b: Curve): Vec2[] {
  if (a.kind === 'line' && b.kind === 'line') {
    const p = lineLineIntersection(a.p0, a.p1, b.p0, b.p1);
    return p ? [p] : [];
  }
  if (a.kind === 'line' && b.kind === 'arc') {
    return lineCircleIntersections(a, b);
  }
  if (a.kind === 'arc' && b.kind === 'line') {
    return lineCircleIntersections(b, a);
  }
  return arcArcCircleIntersections(a as ArcCurve, b as ArcCurve);
}

export function flattenGeometry(g: Geometry | undefined | null): Curve[] {
  if (!g) return [];
  if (Array.isArray(g)) return g.flatMap((r) => r.chain.curves);
  if ((g as Curve).kind === 'line' || (g as Curve).kind === 'arc') {
    return [g as Curve];
  }
  if ((g as Construction).outer) return (g as Construction).outer.curves;
  if ((g as Rebar).chain) return (g as Rebar).chain.curves;
  if ((g as Chain).curves) return (g as Chain).curves;
  return [];
}

export function intersectGeometries(a: Geometry, b: Geometry): Vec2[] {
  const ca = flattenGeometry(a);
  const cb = flattenGeometry(b);
  const out: Vec2[] = [];
  for (const x of ca) {
    for (const y of cb) out.push(...intersectCurves(x, y));
  }
  return dedupePoints(out);
}

/**
 * 从点沿向量方向发射射线，返回与曲线集合的第一个交点（距离最近且在正方向上）。
 */
export function rayFirstHit(
  origin: Vec2,
  direction: Vec2,
  curves: Curve[],
): { point: Vec2; distance: number } | null {
  const length = len(direction);
  if (length < 1e-9) throw new Error('方向向量长度为零，无法求交');
  const unit = { x: direction.x / length, y: direction.y / length };
  const ray: LineCurve = {
    kind: 'line',
    p0: origin,
    p1: { x: origin.x + unit.x, y: origin.y + unit.y },
  };
  let best: { point: Vec2; distance: number } | null = null;
  for (const curve of curves) {
    for (const hit of intersectCurvesExtended(ray, curve)) {
      // 交点必须落在曲线本身上，不能落在直线的延长线 / 圆弧的余圆上
      if (!pointOnCurve(hit, curve, 1e-4)) continue;
      const t = (hit.x - origin.x) * unit.x + (hit.y - origin.y) * unit.y;
      if (t <= 1e-6) continue;
      if (!best || t < best.distance) best = { point: hit, distance: t };
    }
  }
  return best;
}


function offsetCurve(c: Curve, d: number): Curve {
  if (c.kind === 'line') {
    const dir = sub(c.p1, c.p0);
    const l = len(dir);
    if (l < 1e-9) throw new Error('存在零长度边，无法偏移');
    const n = { x: -dir.y / l, y: dir.x / l };
    return {
      kind: 'line',
      p0: { x: c.p0.x + n.x * d, y: c.p0.y + n.y * d },
      p1: { x: c.p1.x + n.x * d, y: c.p1.y + n.y * d },
    };
  }
  if (c.sweep < 0) {
    throw new Error('v1 轮廓偏移暂不支持顺时针圆弧');
  }
  const r = c.radius - d;
  if (r <= 1e-6) throw new Error('偏移距离过大，圆弧半径变为非正');
  return { ...c, radius: r };
}

export function offsetLoop(input: Loop, distance: number): Loop {
  if (Math.abs(distance) < 1e-9) return input;
  if (distance < 0) throw new Error('偏移距离必须为正数（向内）');
  const area = loopArea(input);
  if (Math.abs(area) < 1e-6) throw new Error('轮廓面积过小，无法偏移');
  const loop = area < 0 ? reverseLoop(input) : input;

  if (loop.curves.length === 1) {
    const c = loop.curves[0];
    if (c.kind === 'arc' && Math.abs(c.sweep) >= TAU - 1e-8) {
      const r = c.radius - distance;
      if (r <= 1e-6) throw new Error('偏移距离过大，圆半径变为非正');
      return { curves: [{ ...c, radius: r }] };
    }
  }

  const offsets = loop.curves.map((c) => offsetCurve(c, distance));
  const n = offsets.length;
  const joints: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const a = offsets[i];
    const b = offsets[(i + 1) % n];
    const original = curveEnd(loop.curves[i]);
    const candidates = intersectCurvesExtended(a, b);
    if (!candidates.length) {
      throw new Error('相邻边偏移后无法求交，偏移距离可能过大');
    }
    let best = candidates[0];
    for (const p of candidates) {
      if (dist(p, original) < dist(best, original)) best = p;
    }
    joints.push(best);
  }

  const curves: Curve[] = [];
  for (let i = 0; i < n; i++) {
    const start = joints[(i - 1 + n) % n];
    const end = joints[i];
    const orig = loop.curves[i];
    if (orig.kind === 'line') {
      curves.push({ kind: 'line', p0: start, p1: end });
    } else {
      const r = orig.radius - distance;
      if (r <= 1e-6) throw new Error('偏移距离过大，圆弧半径变为非正');
      const midAng = orig.start + orig.sweep / 2;
      const mid = {
        x: orig.center.x + r * Math.cos(midAng),
        y: orig.center.y + r * Math.sin(midAng),
      };
      curves.push(arcFrom3Points(start, mid, end));
    }
  }

  const result: Loop = { curves };
  if (!isLoopClosed(result, 0.1)) throw new Error('偏移结果未闭合');
  if (loopSelfIntersects(result)) throw new Error('偏移结果自交，偏移距离可能过大');
  if (loopArea(result) <= 0) throw new Error('偏移结果面积无效');
  const outside = sampleLoop(result).some((p) => !pointInLoop(p, loop, 0.5));
  if (outside) throw new Error('偏移结果超出原轮廓，偏移距离可能过大');
  return result;
}

export function mirrorPoint(p: Vec2, a: Vec2, b: Vec2): Vec2 {
  const d = sub(b, a);
  const l2 = d.x * d.x + d.y * d.y;
  if (l2 < 1e-10) throw new Error('镜像轴线长度为零');
  const t = ((p.x - a.x) * d.x + (p.y - a.y) * d.y) / l2;
  const proj = { x: a.x + d.x * t, y: a.y + d.y * t };
  return { x: 2 * proj.x - p.x, y: 2 * proj.y - p.y };
}

export function mirrorCurve(c: Curve, a: Vec2, b: Vec2): Curve {
  if (c.kind === 'line') {
    return { kind: 'line', p0: mirrorPoint(c.p0, a, b), p1: mirrorPoint(c.p1, a, b) };
  }
  const p0 = arcPoint(c, 0);
  const p1 = arcPoint(c, 0.5);
  const p2 = arcPoint(c, 1);
  return arcFrom3Points(
    mirrorPoint(p0, a, b),
    mirrorPoint(p1, a, b),
    mirrorPoint(p2, a, b),
  );
}

export function mirrorChain(chain: Chain, a: Vec2, b: Vec2): Chain {
  return {
    curves: chain.curves.map((c) => mirrorCurve(c, a, b)),
    closed: chain.closed,
  };
}

export function translateCurve(c: Curve, d: Vec2): Curve {
  if (c.kind === 'line') {
    return {
      kind: 'line',
      p0: { x: c.p0.x + d.x, y: c.p0.y + d.y },
      p1: { x: c.p1.x + d.x, y: c.p1.y + d.y },
    };
  }
  return { ...c, center: { x: c.center.x + d.x, y: c.center.y + d.y } };
}

export function translateChain(chain: Chain, d: Vec2): Chain {
  return { curves: chain.curves.map((c) => translateCurve(c, d)), closed: chain.closed };
}

export function bboxOfPoints(points: Vec2[]): { minX: number; minY: number; maxX: number; maxY: number } | null {
  if (!points.length) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return { minX, minY, maxX, maxY };
}

export function bboxOfLoop(loop: Loop) {
  return bboxOfPoints(sampleLoop(loop));
}

export function bboxOfRebars(rebars: Rebar[]) {
  const pts: Vec2[] = [];
  for (const r of rebars) pts.push(...sampleChain(r.chain));
  return bboxOfPoints(pts);
}

export function arcMidPoint(a: ArcCurve): Vec2 {
  return arcPoint(a, 0.5);
}

export function fullCircle(center: Vec2, radius: number): Loop {
  return {
    curves: [{ kind: 'arc', center, radius, start: 0, sweep: TAU }],
  };
}

export function rectLoop(center: Vec2, width: number, height: number): Loop {
  if (width <= 0 || height <= 0) throw new Error('矩形宽高必须大于 0');
  const x0 = center.x - width / 2;
  const x1 = center.x + width / 2;
  const y0 = center.y - height / 2;
  const y1 = center.y + height / 2;
  const a = { x: x0, y: y0 };
  const b = { x: x1, y: y0 };
  const c = { x: x1, y: y1 };
  const d = { x: x0, y: y1 };
  return {
    curves: [
      { kind: 'line', p0: a, p1: b },
      { kind: 'line', p0: b, p1: c },
      { kind: 'line', p0: c, p1: d },
      { kind: 'line', p0: d, p1: a },
    ],
  };
}

export function arcCount(loop: Loop): number {
  return loop.curves.filter((c) => c.kind === 'arc').length;
}

export function samePoint(a: Vec2, b: Vec2, tol = CLOSE_TOL): boolean {
  return dist(a, b) <= tol;
}

export function sameChain(a: Chain, b: Chain, tol = 0.5): boolean {
  if (a.closed !== b.closed) return false;
  const pa = sampleChain(a);
  const pb = sampleChain(b);
  if (pa.length !== pb.length) return false;
  return pa.every((p, i) => dist(p, pb[i]) <= tol);
}
