import type { ArcCurve, Chain, Curve, Loop, Vec2 } from './model';
import { arcPoint, curveStart, dist } from './geometry';

export interface View {
  scale: number;
  tx: number;
  ty: number;
}

export function toScreen(p: Vec2, view: View): Vec2 {
  return { x: view.tx + p.x * view.scale, y: view.ty - p.y * view.scale };
}

export function toWorld(p: Vec2, view: View): Vec2 {
  return { x: (p.x - view.tx) / view.scale, y: (view.ty - p.y) / view.scale };
}

const fmt = (n: number) => (Math.round(n * 1000) / 1000).toString();

function arcSegmentPath(arc: ArcCurve, view: View): string {
  const r = arc.radius * view.scale;
  // 模型坐标 Y 轴向上、SVG 屏幕坐标 Y 轴向下，翻转 Y 后逆时针(sweep > 0)在屏幕上对应 sweepFlag = 0
  const sweepFlag = arc.sweep > 0 ? 0 : 1;
  const full = Math.abs(arc.sweep) >= Math.PI * 2 - 1e-7;
  const end = toScreen(arcPoint(arc, 1), view);
  if (full) {
    const mid = toScreen(arcPoint(arc, 0.5), view);
    return `A ${fmt(r)} ${fmt(r)} 0 0 ${sweepFlag} ${fmt(mid.x)} ${fmt(mid.y)} A ${fmt(r)} ${fmt(r)} 0 0 ${sweepFlag} ${fmt(end.x)} ${fmt(end.y)}`;
  }
  const large = Math.abs(arc.sweep) > Math.PI ? 1 : 0;
  return `A ${fmt(r)} ${fmt(r)} 0 ${large} ${sweepFlag} ${fmt(end.x)} ${fmt(end.y)}`;
}

function curveSegmentPath(c: Curve, view: View): string {
  const end = toScreen(
    c.kind === 'line' ? c.p1 : arcPoint(c, 1),
    view,
  );
  if (c.kind === 'line') return `L ${fmt(end.x)} ${fmt(end.y)}`;
  return arcSegmentPath(c, view);
}

export function chainToScreenPath(chain: Chain, view: View): string {
  if (!chain.curves.length) return '';
  const first = toScreen(curveStart(chain.curves[0]), view);
  const parts = [`M ${fmt(first.x)} ${fmt(first.y)}`];
  let current = curveStart(chain.curves[0]);
  for (const c of chain.curves) {
    const cs = curveStart(c);
    if (dist(cs, current) > 0.01) {
      const p = toScreen(cs, view);
      parts.push(`M ${fmt(p.x)} ${fmt(p.y)}`);
    }
    parts.push(curveSegmentPath(c, view));
    current = c.kind === 'line' ? c.p1 : arcPoint(c, 1);
  }
  if (chain.closed) parts.push('Z');
  return parts.join(' ');
}

export function loopToScreenPath(loop: Loop, view: View): string {
  return chainToScreenPath({ curves: loop.curves, closed: true }, view);
}
