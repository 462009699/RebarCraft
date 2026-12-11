import { sampleChain } from './geometry';
import {
  buildCapBeamElevationLoop,
  capBeamBottomYAt,
  validateCapBeamParams,
} from './capbeamGeometry';
import type {
  CapBeamEvaluation,
  CapBeamParams,
  CapBeamSelectedTarget,
} from './capbeamModel';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface OrbitCamera {
  target: Vec3;
  yaw: number;
  pitch: number;
  distance: number;
  fovDeg: number;
}

function v3Sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function v3Add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function v3Scale(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

function v3Dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function v3Cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function v3Norm(a: Vec3): Vec3 {
  const l = Math.hypot(a.x, a.y, a.z) || 1;
  return { x: a.x / l, y: a.y / l, z: a.z / l };
}

export function cameraEye(cam: OrbitCamera): Vec3 {
  const cp = Math.cos(cam.pitch);
  const sp = Math.sin(cam.pitch);
  const cy = Math.cos(cam.yaw);
  const sy = Math.sin(cam.yaw);
  return {
    x: cam.target.x + cam.distance * cp * cy,
    y: cam.target.y + cam.distance * sp,
    z: cam.target.z + cam.distance * cp * sy,
  };
}

export function cameraBasis(cam: OrbitCamera): {
  right: Vec3;
  up: Vec3;
  forward: Vec3;
  eye: Vec3;
} {
  const eye = cameraEye(cam);
  const forward = v3Norm(v3Sub(cam.target, eye));
  const worldUp = Math.abs(forward.y) > 0.99 ? { x: 0, y: 0, z: -1 } : { x: 0, y: 1, z: 0 };
  const right = v3Norm(v3Cross(forward, worldUp));
  const up = v3Norm(v3Cross(right, forward));
  return { right, up, forward, eye };
}

export function mulMat4(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      out[col * 4 + row] =
        a[0 * 4 + row] * b[col * 4 + 0] +
        a[1 * 4 + row] * b[col * 4 + 1] +
        a[2 * 4 + row] * b[col * 4 + 2] +
        a[3 * 4 + row] * b[col * 4 + 3];
    }
  }
  return out;
}

export function perspectiveMat4(fovDeg: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1 / Math.tan(((fovDeg * Math.PI) / 180) * 0.5);
  const nf = 1 / (near - far);
  const out = new Float32Array(16);
  out[0] = f / Math.max(aspect, 0.01);
  out[5] = f;
  out[10] = (far + near) * nf;
  out[11] = -1;
  out[14] = 2 * far * near * nf;
  return out;
}

export function lookAtMat4(eye: Vec3, target: Vec3, upHint: Vec3): Float32Array {
  const f = v3Norm(v3Sub(target, eye));
  const s = v3Norm(v3Cross(f, upHint));
  const u = v3Cross(s, f);
  const out = new Float32Array(16);
  out[0] = s.x;
  out[4] = s.y;
  out[8] = s.z;
  out[12] = -v3Dot(s, eye);
  out[1] = u.x;
  out[5] = u.y;
  out[9] = u.z;
  out[13] = -v3Dot(u, eye);
  out[2] = -f.x;
  out[6] = -f.y;
  out[10] = -f.z;
  out[14] = v3Dot(f, eye);
  out[15] = 1;
  return out;
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16) / 255,
      parseInt(clean[1] + clean[1], 16) / 255,
      parseInt(clean[2] + clean[2], 16) / 255,
    ];
  }
  if (clean.length === 6) {
    return [
      parseInt(clean.slice(0, 2), 16) / 255,
      parseInt(clean.slice(2, 4), 16) / 255,
      parseInt(clean.slice(4, 6), 16) / 255,
    ];
  }
  return [0.95, 0.45, 0.1];
}

export interface RebarPolyline3D {
  points: Vec3[];
  radius: number;
  color: [number, number, number];
  highlighted: boolean;
  /** 归属实体名称（骨架/箍筋），导出时按它拆分对象与图层 */
  owner: string;
}

export interface CapBeamSceneData {
  concreteVerts: Float32Array; // pos(3) + norm(3)
  concreteVertCount: number;
  concreteEdgeVerts: Float32Array; // pos(3)
  concreteEdgeCount: number;
  rebarVerts: Float32Array; // pos(3) + norm(3) + color(3)
  rebarVertCount: number;
  polylines: RebarPolyline3D[];
  concretePolygon: Array<{ x: number; y: number }>;
  params: CapBeamParams;
}

function pushTri(
  arr: number[],
  p0: Vec3,
  n0: Vec3,
  c0: [number, number, number] | null,
  p1: Vec3,
  n1: Vec3,
  c1: [number, number, number] | null,
  p2: Vec3,
  n2: Vec3,
  c2: [number, number, number] | null,
) {
  arr.push(p0.x, p0.y, p0.z, n0.x, n0.y, n0.z);
  if (c0) arr.push(c0[0], c0[1], c0[2]);
  arr.push(p1.x, p1.y, p1.z, n1.x, n1.y, n1.z);
  if (c1) arr.push(c1[0], c1[1], c1[2]);
  arr.push(p2.x, p2.y, p2.z, n2.x, n2.y, n2.z);
  if (c2) arr.push(c2[0], c2[1], c2[2]);
}

export function buildTubeGeometry(
  polylines: RebarPolyline3D[],
  options: { sides?: number } = {},
): {
  verts: Float32Array;
  vertCount: number;
} {
  let totalSegs = 0;
  for (const pl of polylines) totalSegs += Math.max(0, pl.points.length - 1);
  // 屏幕实时预览用低面数；导出（CAD/BIM 里会被放大查看）需要足够多的截面边数，否则钢筋截面是六边形
  const sides = Math.max(3, Math.floor(options.sides ?? (totalSegs > 12000 ? 4 : 6)));
  const data: number[] = [];

  for (const pl of polylines) {
    const pts = pl.points;
    if (pts.length < 2) continue;
    const r = pl.radius * (pl.highlighted ? 1.18 : 1);
    const col: [number, number, number] = pl.highlighted
      ? [
          Math.min(1, pl.color[0] * 1.15 + 0.15),
          Math.min(1, pl.color[1] * 1.15 + 0.15),
          Math.min(1, pl.color[2] * 1.15 + 0.15),
        ]
      : pl.color;

    const firstTan = v3Norm(v3Sub(pts[1], pts[0]));
    const ref = Math.abs(firstTan.y) > 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
    let u = v3Norm(v3Cross(firstTan, ref));
    let prevTan = firstTan;

    const rings: Array<{ center: Vec3; ring: Vec3[]; norms: Vec3[] }> = [];

    for (let i = 0; i < pts.length; i++) {
      let tan: Vec3;
      if (i === 0) tan = firstTan;
      else if (i === pts.length - 1) tan = v3Norm(v3Sub(pts[i], pts[i - 1]));
      else {
        const t1 = v3Norm(v3Sub(pts[i], pts[i - 1]));
        const t2 = v3Norm(v3Sub(pts[i + 1], pts[i]));
        const sum = v3Add(t1, t2);
        tan = Math.hypot(sum.x, sum.y, sum.z) > 1e-4 ? v3Norm(sum) : t2;
      }
      // 平行输运更新法向标架，避免管壁扭曲
      const proj = v3Sub(u, v3Scale(tan, v3Dot(u, tan)));
      if (Math.hypot(proj.x, proj.y, proj.z) > 1e-4) {
        u = v3Norm(proj);
      } else {
        const fallback = Math.abs(tan.y) > 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
        u = v3Norm(v3Cross(tan, fallback));
      }
      const w = v3Norm(v3Cross(tan, u));
      prevTan = tan;
      void prevTan;

      const ring: Vec3[] = [];
      const norms: Vec3[] = [];
      for (let s = 0; s < sides; s++) {
        const ang = (s / sides) * Math.PI * 2;
        const n = v3Add(v3Scale(u, Math.cos(ang)), v3Scale(w, Math.sin(ang)));
        norms.push(n);
        ring.push(v3Add(pts[i], v3Scale(n, r)));
      }
      rings.push({ center: pts[i], ring, norms });
    }

    for (let i = 0; i < rings.length - 1; i++) {
      const a = rings[i];
      const b = rings[i + 1];
      for (let s = 0; s < sides; s++) {
        const sn = (s + 1) % sides;
        pushTri(
          data,
          a.ring[s],
          a.norms[s],
          col,
          b.ring[s],
          b.norms[s],
          col,
          b.ring[sn],
          b.norms[sn],
          col,
        );
        pushTri(
          data,
          a.ring[s],
          a.norms[s],
          col,
          b.ring[sn],
          b.norms[sn],
          col,
          a.ring[sn],
          a.norms[sn],
          col,
        );
      }
    }
  }

  return {
    verts: new Float32Array(data),
    vertCount: data.length / 9,
  };
}

export function buildCapBeamScene(
  params: CapBeamParams,
  evaluated: CapBeamEvaluation,
  selected: CapBeamSelectedTarget,
): CapBeamSceneData {
  const err = validateCapBeamParams(params);
  const concreteData: number[] = [];
  const edgeData: number[] = [];
  let polyPts: Array<{ x: number; y: number }> = [];

  if (!err) {
    const loop = buildCapBeamElevationLoop(params);
    polyPts = loop.curves.map((c) => (c.kind === 'line' ? c.p0 : { x: 0, y: 0 }));
    const W = params.width;
    const n = polyPts.length;
    if (n >= 3) {
      // 前面 Z = W（法向 +Z）与背面 Z = 0（法向 -Z）
      const frontNorm: Vec3 = { x: 0, y: 0, z: 1 };
      const backNorm: Vec3 = { x: 0, y: 0, z: -1 };
      const p0Front: Vec3 = { x: polyPts[0].x, y: polyPts[0].y, z: W };
      const p0Back: Vec3 = { x: polyPts[0].x, y: polyPts[0].y, z: 0 };
      for (let i = 1; i < n - 1; i++) {
        const p1F: Vec3 = { x: polyPts[i].x, y: polyPts[i].y, z: W };
        const p2F: Vec3 = { x: polyPts[i + 1].x, y: polyPts[i + 1].y, z: W };
        pushTri(concreteData, p0Front, frontNorm, null, p1F, frontNorm, null, p2F, frontNorm, null);

        const p1B: Vec3 = { x: polyPts[i].x, y: polyPts[i].y, z: 0 };
        const p2B: Vec3 = { x: polyPts[i + 1].x, y: polyPts[i + 1].y, z: 0 };
        pushTri(concreteData, p0Back, backNorm, null, p2B, backNorm, null, p1B, backNorm, null);
      }

      // 侧壁（多边形逆时针，外法向 = (dy, -dx, 0)）
      for (let i = 0; i < n; i++) {
        const a = polyPts[i];
        const b = polyPts[(i + 1) % n];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const wallNorm = v3Norm({ x: dy, y: -dx, z: 0 });
        const a0: Vec3 = { x: a.x, y: a.y, z: 0 };
        const b0: Vec3 = { x: b.x, y: b.y, z: 0 };
        const a1: Vec3 = { x: a.x, y: a.y, z: W };
        const b1: Vec3 = { x: b.x, y: b.y, z: W };
        pushTri(concreteData, a0, wallNorm, null, b0, wallNorm, null, b1, wallNorm, null);
        pushTri(concreteData, a0, wallNorm, null, b1, wallNorm, null, a1, wallNorm, null);

        // 棱线
        edgeData.push(a.x, a.y, 0, b.x, b.y, 0);
        edgeData.push(a.x, a.y, W, b.x, b.y, W);
        edgeData.push(a.x, a.y, 0, a.x, a.y, W);
      }
    }
  }

  const polylines: RebarPolyline3D[] = [];

  // 骨架：立面 (x, y) 布置在各 z
  for (const sk of evaluated.skeletons) {
    if (!sk.entity.visible) continue;
    const isSelected = selected.kind === 'skeleton' && selected.id === sk.entity.id;
    const col = sk.valid ? parseHexRgb(sk.entity.color) : ([0.94, 0.27, 0.27] as [number, number, number]);
    for (const z of sk.placement.positions) {
      for (const r of sk.rebars) {
        const pts2d = sampleChain(r.chain);
        if (pts2d.length < 2) continue;
        polylines.push({
          points: pts2d.map((p) => ({ x: p.x, y: p.y, z })),
          radius: Math.max(8, r.diameter * 0.65),
          color: col,
          highlighted: isSelected,
          owner: sk.entity.name,
        });
      }
    }
  }

  // 箍筋：侧面 (u=Z, v=Y) 布置在各 x
  for (const st of evaluated.stirrups) {
    if (!st.entity.visible) continue;
    const isSelected = selected.kind === 'stirrup' && selected.id === st.entity.id;
    const baseCol = parseHexRgb(st.entity.color);
    for (const inst of st.instances) {
      const col = inst.valid ? baseCol : ([0.94, 0.27, 0.27] as [number, number, number]);
      for (const r of inst.rebars) {
        const pts2d = sampleChain(r.chain);
        if (pts2d.length < 2) continue;
        polylines.push({
          points: pts2d.map((p) => ({ x: inst.x, y: p.y, z: p.x })),
          radius: Math.max(6, r.diameter * 0.65),
          color: col,
          highlighted: isSelected,
          owner: st.entity.name,
        });
      }
    }
  }

  const tubes = buildTubeGeometry(polylines);

  return {
    concreteVerts: new Float32Array(concreteData),
    concreteVertCount: concreteData.length / 6,
    concreteEdgeVerts: new Float32Array(edgeData),
    concreteEdgeCount: edgeData.length / 3,
    rebarVerts: tubes.verts,
    rebarVertCount: tubes.vertCount,
    polylines,
    concretePolygon: polyPts,
    params,
  };
}

function projectPoint2D(
  p: Vec3,
  mvp: Float32Array,
  w: number,
  h: number,
): { x: number; y: number; depth: number } | null {
  const cx = mvp[0] * p.x + mvp[4] * p.y + mvp[8] * p.z + mvp[12];
  const cy = mvp[1] * p.x + mvp[5] * p.y + mvp[9] * p.z + mvp[13];
  const cz = mvp[2] * p.x + mvp[6] * p.y + mvp[10] * p.z + mvp[14];
  const cw = mvp[3] * p.x + mvp[7] * p.y + mvp[11] * p.z + mvp[15];
  if (cw <= 1e-3) return null;
  return {
    x: ((cx / cw) * 0.5 + 0.5) * w,
    y: (0.5 - (cy / cw) * 0.5) * h,
    depth: cz / cw,
  };
}

/** WebGL 不可用时的 Canvas 2D 透视兜底渲染 */
export function renderSceneFallback2D(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  scene: CapBeamSceneData,
  cam: OrbitCamera,
  options: {
    theme: 'dark' | 'light';
    showConcrete: boolean;
    showSectionPlane: boolean;
    sectionX: number;
  },
) {
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = options.theme === 'light' ? '#f3f6fa' : '#0b0e13';
  ctx.fillRect(0, 0, width, height);

  const basis = cameraBasis(cam);
  const proj = perspectiveMat4(cam.fovDeg, width / Math.max(1, height), 50, 200000);
  const view = lookAtMat4(basis.eye, cam.target, basis.up);
  const mvp = mulMat4(proj, view);

  if (options.showConcrete && scene.concretePolygon.length >= 3) {
    const W = scene.params.width;
    const pts = scene.concretePolygon;
    ctx.strokeStyle = options.theme === 'light' ? 'rgba(37, 99, 235, 0.55)' : 'rgba(96, 165, 250, 0.55)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const f0 = projectPoint2D({ x: a.x, y: a.y, z: W }, mvp, width, height);
      const f1 = projectPoint2D({ x: b.x, y: b.y, z: W }, mvp, width, height);
      const b0 = projectPoint2D({ x: a.x, y: a.y, z: 0 }, mvp, width, height);
      const b1 = projectPoint2D({ x: b.x, y: b.y, z: 0 }, mvp, width, height);
      if (f0 && f1) {
        ctx.moveTo(f0.x, f0.y);
        ctx.lineTo(f1.x, f1.y);
      }
      if (b0 && b1) {
        ctx.moveTo(b0.x, b0.y);
        ctx.lineTo(b1.x, b1.y);
      }
      if (f0 && b0) {
        ctx.moveTo(f0.x, f0.y);
        ctx.lineTo(b0.x, b0.y);
      }
    }
    ctx.stroke();
  }

  // 按深度绘制钢筋线
  const sorted = [...scene.polylines].map((pl) => {
    const mid = pl.points[Math.floor(pl.points.length / 2)];
    const d = mid ? v3Dot(v3Sub(mid, basis.eye), basis.forward) : 0;
    return { pl, d };
  });
  sorted.sort((a, b) => b.d - a.d);

  for (const { pl } of sorted) {
    const rgb = `rgb(${Math.round(pl.color[0] * 255)}, ${Math.round(pl.color[1] * 255)}, ${Math.round(pl.color[2] * 255)})`;
    ctx.strokeStyle = rgb;
    ctx.lineWidth = pl.highlighted ? 2.6 : 1.6;
    ctx.beginPath();
    let started = false;
    for (const p of pl.points) {
      const sp = projectPoint2D(p, mvp, width, height);
      if (!sp) {
        started = false;
        continue;
      }
      if (!started) {
        ctx.moveTo(sp.x, sp.y);
        started = true;
      } else {
        ctx.lineTo(sp.x, sp.y);
      }
    }
    ctx.stroke();
  }

  if (options.showSectionPlane) {
    const sx = Math.max(0, Math.min(scene.params.length, options.sectionX));
    const y0 = capBeamBottomYAt(scene.params, sx);
    const y1 = scene.params.height;
    const W = scene.params.width;
    const pad = 120;
    const corners = [
      projectPoint2D({ x: sx, y: y0 - pad, z: -pad }, mvp, width, height),
      projectPoint2D({ x: sx, y: y0 - pad, z: W + pad }, mvp, width, height),
      projectPoint2D({ x: sx, y: y1 + pad, z: W + pad }, mvp, width, height),
      projectPoint2D({ x: sx, y: y1 + pad, z: -pad }, mvp, width, height),
    ];
    if (corners.every(Boolean)) {
      ctx.fillStyle = 'rgba(20, 184, 166, 0.18)';
      ctx.strokeStyle = 'rgba(45, 212, 191, 0.9)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(corners[0]!.x, corners[0]!.y);
      ctx.lineTo(corners[1]!.x, corners[1]!.y);
      ctx.lineTo(corners[2]!.x, corners[2]!.y);
      ctx.lineTo(corners[3]!.x, corners[3]!.y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }
}

export function drawAxisGizmo(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cam: OrbitCamera,
  theme: 'dark' | 'light',
) {
  ctx.clearRect(0, 0, width, height);
  const { right, up } = cameraBasis(cam);
  const cx = 42;
  const cy = height - 40;
  const len = 24;

  const axes: Array<{ dir: Vec3; label: string; color: string }> = [
    { dir: { x: 1, y: 0, z: 0 }, label: 'X 长', color: '#ef4444' },
    { dir: { x: 0, y: 1, z: 0 }, label: 'Y 高', color: '#22c55e' },
    { dir: { x: 0, y: 0, z: 1 }, label: 'Z 宽', color: '#38bdf8' },
  ];

  ctx.font = '600 10.5px "Segoe UI", "Microsoft YaHei", sans-serif';
  for (const ax of axes) {
    const sx = v3Dot(ax.dir, right) * len;
    const sy = -v3Dot(ax.dir, up) * len;
    ctx.strokeStyle = ax.color;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + sx, cy + sy);
    ctx.stroke();

    ctx.fillStyle = theme === 'light' ? '#1e293b' : '#e2e8f0';
    ctx.fillText(ax.label, cx + sx * 1.18 - 8, cy + sy * 1.18 + 3);
  }
}
