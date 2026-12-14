import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  capBeamBottomYAt,
  intersectRebarsAtX,
} from '../capbeamGeometry';
import { chainToScreenPath, loopToScreenPath, toScreen, type View } from '../path';
import { useAppStore } from '../store';
import { CapBeam3DView } from './CapBeam3DView';

type Box = { minX: number; minY: number; maxX: number; maxY: number };
type QuadPaneId = 'elevation' | 'section' | 'plan' | '3d';

function useSvgViewport(bbox: Box, fitTick: number, layoutKey: string) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View>({ scale: 0.05, tx: 40, ty: 180 });
  const didFit = useRef(false);
  const panRef = useRef<{ id: number; x: number; y: number; tx: number; ty: number } | null>(null);

  const fit = useCallback(() => {
    const { w, h } = size;
    if (!w || !h) return;
    const bw = Math.max(bbox.maxX - bbox.minX, 100);
    const bh = Math.max(bbox.maxY - bbox.minY, 100);
    const padX = Math.min(48, w * 0.12);
    const padY = Math.min(44, h * 0.14);
    const scale = Math.max(
      0.005,
      Math.min((w - padX * 2) / bw, (h - padY * 2) / bh, 4),
    );
    const cx = (bbox.minX + bbox.maxX) / 2;
    const cy = (bbox.minY + bbox.maxY) / 2;
    setView({ scale, tx: w / 2 - cx * scale, ty: h / 2 + cy * scale });
  }, [bbox, size]);

  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const update = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    didFit.current = false;
  }, [layoutKey]);

  useEffect(() => {
    if (!size.w || !size.h) return;
    if (!didFit.current) {
      fit();
      didFit.current = true;
    }
  }, [size, fit]);

  const lastFitTick = useRef(0);
  useEffect(() => {
    if (fitTick !== lastFitTick.current) {
      lastFitTick.current = fitTick;
      fit();
      didFit.current = true;
    }
  }, [fitTick, fit]);

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const factor = Math.exp(-e.deltaY * 0.0012);
      setView((v) => {
        const next = Math.min(12, Math.max(0.005, v.scale * factor));
        const wx = (mx - v.tx) / v.scale;
        const wy = (v.ty - my) / v.scale;
        return { scale: next, tx: mx - wx * next, ty: my + wy * next };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 && e.button !== 1) return;
    if (e.button === 1) e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    panRef.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      tx: view.tx,
      ty: view.ty,
    };
  };

  const onPointerMovePan = (e: React.PointerEvent<SVGSVGElement>) => {
    const p = panRef.current;
    if (!p || p.id !== e.pointerId) return;
    setView((v) => ({
      ...v,
      tx: p.tx + (e.clientX - p.x),
      ty: p.ty + (e.clientY - p.y),
    }));
  };

  const onPointerUpPan = (e: React.PointerEvent<SVGSVGElement>) => {
    if (panRef.current?.id === e.pointerId) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      panRef.current = null;
    }
  };

  return {
    bodyRef,
    svgRef,
    size,
    view,
    fit,
    onPointerDown,
    onPointerMovePan,
    onPointerUpPan,
  };
}

function useThemeCanvasColors(resolvedTheme: 'dark' | 'light') {
  return resolvedTheme === 'light'
    ? {
        grid: '#e6ecf2',
        axis: '#cbd5e1',
        concreteFill: 'rgba(59, 130, 246, 0.08)',
        concreteStroke: '#3b82f6',
        dim: '#64748b',
        sectionCut: '#0d9488',
        muted: '#94a3b8',
      }
    : {
        grid: '#18202b',
        axis: '#2a3748',
        concreteFill: 'rgba(96, 165, 250, 0.09)',
        concreteStroke: '#60a5fa',
        dim: '#94a3b8',
        sectionCut: '#2dd4bf',
        muted: '#64748b',
      };
}

function ElevationPane({
  maximized,
  onToggleMaximize,
}: {
  maximized: boolean;
  onToggleMaximize: () => void;
}) {
  const params = useAppStore((s) => s.capBeam.params);
  const sectionX = useAppStore((s) => s.capBeam.sectionX);
  const evaluated = useAppStore((s) => s.capBeamEvaluated);
  const selected = useAppStore((s) => s.capBeamSelected);
  const selectTarget = useAppStore((s) => s.selectCapBeamTarget);
  const setSectionX = useAppStore((s) => s.setCapBeamSectionX);
  const enterEdit = useAppStore((s) => s.enterCapBeamEntityEdit);
  const fitTick = useAppStore((s) => s.capBeamFitTick);
  const resolvedTheme = useAppStore((s) => s.resolvedTheme);
  const colors = useThemeCanvasColors(resolvedTheme);

  const [showStirrups, setShowStirrups] = useState(true);
  const dragCutRef = useRef<{ pointerId: number } | null>(null);

  const bbox = useMemo<Box>(
    () => ({
      minX: -Math.max(300, params.length * 0.04),
      minY: -Math.max(250, params.height * 0.14),
      maxX: params.length + Math.max(300, params.length * 0.04),
      maxY: params.height + Math.max(250, params.height * 0.16),
    }),
    [params],
  );

  const vp = useSvgViewport(bbox, fitTick, `elev-${maximized}`);

  const elevPath = evaluated.elevationConstruction?.outer
    ? loopToScreenPath(evaluated.elevationConstruction.outer, vp.view)
    : '';

  const p0 = toScreen({ x: 0, y: 0 }, vp.view);
  const pLen = toScreen({ x: params.length, y: params.height }, vp.view);
  const cutScreen = toScreen({ x: sectionX, y: params.height }, vp.view);
  const cutBotScreen = toScreen(
    { x: sectionX, y: capBeamBottomYAt(params, sectionX) },
    vp.view,
  );

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragCutRef.current?.pointerId === e.pointerId && vp.svgRef.current) {
      const rect = vp.svgRef.current.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const worldX = (sx - vp.view.tx) / vp.view.scale;
      setSectionX(Math.round(worldX / 10) * 10);
      return;
    }
    vp.onPointerMovePan(e);
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragCutRef.current?.pointerId === e.pointerId) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      dragCutRef.current = null;
      return;
    }
    vp.onPointerUpPan(e);
  };

  return (
    <div className="quad-pane">
      <div className="quad-pane-head">
        <div className="quad-pane-title-group">
          <span className="quad-pane-badge">立面</span>
          <span className="quad-pane-title">立面图 (X-Y)</span>
          <span className="quad-pane-hint">可拖动青色剖切线 I-I · 双击骨架编辑</span>
        </div>
        <div className="quad-pane-tools">
          <button
            type="button"
            className={`mini-btn ${showStirrups ? 'is-active' : ''}`}
            onClick={() => setShowStirrups((v) => !v)}
            title="显示/隐藏箍筋竖向投影线"
          >
            箍筋线
          </button>
          <button type="button" className="mini-btn" onClick={vp.fit}>
            适应
          </button>
          <button type="button" className="mini-btn" onClick={onToggleMaximize}>
            {maximized ? '还原' : '放大'}
          </button>
        </div>
      </div>

      <div className="quad-pane-body" ref={vp.bodyRef}>
        <svg
          ref={vp.svgRef}
          className="quad-svg"
          onPointerDown={vp.onPointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onDoubleClick={vp.fit}
        >
          {/* 基准坐标线 */}
          <line x1={0} x2={vp.size.w} y1={p0.y} y2={p0.y} stroke={colors.axis} strokeWidth={1} />
          <line x1={p0.x} x2={p0.x} y1={0} y2={vp.size.h} stroke={colors.axis} strokeWidth={1} />

          {/* 轮廓命中层：放在最底层，只在轮廓线上响应点选，且不会盖住任何钢筋 */}
          {elevPath ? (
            <path
              d={elevPath}
              fill="none"
              stroke="transparent"
              strokeWidth={12}
              strokeLinejoin="round"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                selectTarget({ kind: 'outline' });
              }}
              style={{ cursor: 'pointer' }}
            >
              <title>盖梁外轮廓 · 点击轮廓线选中</title>
            </path>
          ) : null}

          {/* 箍筋在立面图上的位置投影线 */}
          {showStirrups
            ? evaluated.stirrups.map((st) => {
                if (!st.entity.visible) return null;
                const isSel = selected.kind === 'stirrup' && selected.id === st.entity.id;
                return (
                  <g key={st.entity.id} opacity={isSel ? 0.9 : 0.42}>
                    {st.instances.map((inst, idx) => {
                      const topS = toScreen({ x: inst.x, y: params.height - 35 }, vp.view);
                      const botS = toScreen({ x: inst.x, y: inst.yBottom + 35 }, vp.view);
                      return (
                        <line
                          key={idx}
                          x1={topS.x}
                          y1={topS.y}
                          x2={botS.x}
                          y2={botS.y}
                          stroke={isSel || !inst.valid ? '#ef4444' : st.entity.color}
                          strokeWidth={isSel ? 1.5 : 1}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            selectTarget({ kind: 'stirrup', id: st.entity.id });
                            setSectionX(inst.x);
                          }}
                          style={{ cursor: 'pointer' }}
                        >
                          <title>{`${st.entity.name} @ X=${inst.x} mm（点击定位侧面图）`}</title>
                        </line>
                      );
                    })}
                  </g>
                );
              })
            : null}

          {/* 盖梁立面轮廓 */}
          {elevPath ? (
            <path
              d={elevPath}
              fill={colors.concreteFill}
              stroke={colors.concreteStroke}
              strokeWidth={selected.kind === 'outline' ? 2.4 : 1.6}
              pointerEvents="none"
            />
          ) : null}

          {/* 全部可见骨架 */}
          {evaluated.skeletons.map((sk) => {
            if (!sk.entity.visible) return null;
            const isSel = selected.kind === 'skeleton' && selected.id === sk.entity.id;
            return (
              <g key={sk.entity.id}>
                {isSel
                  ? sk.rebars.map((r, i) => (
                      <path
                        key={`halo-${i}`}
                        d={chainToScreenPath(r.chain, vp.view)}
                        fill="none"
                        stroke="#ef4444"
                        strokeWidth={Math.max(5, r.diameter * vp.view.scale + 6)}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        opacity={0.32}
                        pointerEvents="none"
                      />
                    ))
                  : null}
                {sk.rebars.map((r, i) => (
                  <path
                    key={i}
                    d={chainToScreenPath(r.chain, vp.view)}
                    fill="none"
                    stroke={isSel || !sk.valid ? '#ef4444' : sk.entity.color}
                    strokeWidth={Math.max(1.4, r.diameter * vp.view.scale)}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    style={{ cursor: 'pointer' }}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      selectTarget({ kind: 'skeleton', id: sk.entity.id });
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      enterEdit('skeleton', sk.entity.id);
                    }}
                  >
                    <title>{`${sk.entity.name} · Ø${r.diameter}（双击编辑）`}</title>
                  </path>
                ))}
              </g>
            );
          })}

          {/* 简洁尺寸标注 */}
          {!evaluated.paramsError ? (
            <g className="quad-dim" pointerEvents="none">
              {/* 总长 L */}
              <line x1={p0.x} x2={pLen.x} y1={pLen.y - 16} y2={pLen.y - 16} stroke={colors.dim} strokeWidth={1} />
              <text x={(p0.x + pLen.x) / 2} y={pLen.y - 21} textAnchor="middle" fill={colors.dim}>
                L = {params.length}
              </text>
              {/* 总高 H */}
              <line x1={pLen.x + 14} x2={pLen.x + 14} y1={pLen.y} y2={p0.y} stroke={colors.dim} strokeWidth={1} />
              <text x={pLen.x + 19} y={(p0.y + pLen.y) / 2 + 4} fill={colors.dim}>
                H={params.height}
              </text>
              {params.chamferWidth > 0 && params.chamferHeight > 0 ? (
                <text
                  x={(p0.x + toScreen({ x: params.chamferWidth, y: 0 }, vp.view).x) / 2}
                  y={p0.y + 15}
                  textAnchor="middle"
                  fill={colors.dim}
                >
                  倒角 {params.chamferWidth}×{params.chamferHeight}
                </text>
              ) : null}
            </g>
          ) : null}

          {/* 可拖动剖切线 I - I */}
          <g
            style={{ cursor: 'ew-resize' }}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.stopPropagation();
              vp.svgRef.current?.setPointerCapture(e.pointerId);
              dragCutRef.current = { pointerId: e.pointerId };
            }}
          >
            <line
              x1={cutScreen.x}
              x2={cutScreen.x}
              y1={cutScreen.y - 26}
              y2={cutBotScreen.y + 24}
              stroke="transparent"
              strokeWidth={14}
            />
            <line
              x1={cutScreen.x}
              x2={cutScreen.x}
              y1={cutScreen.y - 12}
              y2={cutBotScreen.y + 22}
              stroke={colors.sectionCut}
              strokeWidth={1.6}
              strokeDasharray="6 4"
            />
            <rect
              x={cutScreen.x - 26}
              y={cutBotScreen.y + 22}
              width={52}
              height={16}
              rx={3}
              fill={colors.sectionCut}
            />
            <text
              x={cutScreen.x}
              y={cutBotScreen.y + 33.5}
              textAnchor="middle"
              fontSize={10}
              fontWeight={700}
              fill="#042f2e"
            >
              I-I {Math.round(sectionX)}
            </text>
          </g>
        </svg>
      </div>
    </div>
  );
}

function SectionPane({
  maximized,
  onToggleMaximize,
}: {
  maximized: boolean;
  onToggleMaximize: () => void;
}) {
  const params = useAppStore((s) => s.capBeam.params);
  const sectionX = useAppStore((s) => s.capBeam.sectionX);
  const evaluated = useAppStore((s) => s.capBeamEvaluated);
  const selected = useAppStore((s) => s.capBeamSelected);
  const selectTarget = useAppStore((s) => s.selectCapBeamTarget);
  const setSectionX = useAppStore((s) => s.setCapBeamSectionX);
  const enterEdit = useAppStore((s) => s.enterCapBeamEntityEdit);
  const fitTick = useAppStore((s) => s.capBeamFitTick);
  const resolvedTheme = useAppStore((s) => s.resolvedTheme);
  const colors = useThemeCanvasColors(resolvedTheme);

  const bbox = useMemo<Box>(
    () => ({
      minX: -Math.max(180, params.width * 0.1),
      minY: -Math.max(180, params.height * 0.12),
      maxX: params.width + Math.max(180, params.width * 0.1),
      maxY: params.height + Math.max(180, params.height * 0.14),
    }),
    [params],
  );

  const vp = useSvgViewport(bbox, fitTick, `sec-${maximized}`);

  const sectionPath = evaluated.sectionConstruction?.outer
    ? loopToScreenPath(evaluated.sectionConstruction.outer, vp.view)
    : '';
  const fullTopLeft = toScreen({ x: 0, y: params.height }, vp.view);
  const fullBotRight = toScreen({ x: params.width, y: 0 }, vp.view);
  const activeBotLeft = toScreen({ x: 0, y: evaluated.sectionYBottom }, vp.view);
  const activeBotRight = toScreen({ x: params.width, y: evaluated.sectionYBottom }, vp.view);

  const quickStations = useMemo(() => {
    const list: Array<{ label: string; x: number }> = [
      { label: '左端 (X=0)', x: 0 },
    ];
    if (params.chamferWidth > 0) {
      list.push({ label: `左倒角中点 (X=${Math.round(params.chamferWidth * 0.5)})`, x: Math.round(params.chamferWidth * 0.5) });
      list.push({ label: `左倒角终点 (X=${params.chamferWidth})`, x: params.chamferWidth });
    }
    list.push({ label: `跨中 (X=${Math.round(params.length * 0.5)})`, x: Math.round(params.length * 0.5) });
    if (params.chamferWidth > 0) {
      list.push({
        label: `右倒角起点 (X=${params.length - params.chamferWidth})`,
        x: params.length - params.chamferWidth,
      });
    }
    list.push({ label: `右端 (X=${params.length})`, x: params.length });
    return list;
  }, [params]);

  // 骨架在当前截面处的纵筋断面圆点
  const skeletonDots = useMemo(() => {
    const dots: Array<{
      skId: string;
      skName: string;
      color: string;
      z: number;
      y: number;
      diameter: number;
      selected: boolean;
    }> = [];
    for (const sk of evaluated.skeletons) {
      if (!sk.entity.visible) continue;
      const hits = intersectRebarsAtX(sk.rebars, sectionX);
      const isSel = selected.kind === 'skeleton' && selected.id === sk.entity.id;
      for (const z of sk.placement.positions) {
        for (const hit of hits) {
          dots.push({
            skId: sk.entity.id,
            skName: sk.entity.name,
            color: sk.valid ? sk.entity.color : '#ef4444',
            z,
            y: hit.y,
            diameter: hit.diameter,
            selected: isSel,
          });
        }
      }
    }
    return dots;
  }, [evaluated.skeletons, sectionX, selected]);

  // 判断各箍筋在当前截面是否命中实配位置
  const stirrupRenderData = useMemo(() => {
    let anyExact = false;
    let nearestX: number | null = null;
    let nearestDist = Infinity;
    const rows = evaluated.stirrups.map((st) => {
      if (!st.entity.visible) return { st, exact: null as null | typeof st.instances[number] };
      let best: typeof st.instances[number] | null = null;
      let bestD = Infinity;
      for (const inst of st.instances) {
        const d = Math.abs(inst.x - sectionX);
        if (d < nearestDist) {
          nearestDist = d;
          nearestX = inst.x;
        }
        if (d <= 15 && d < bestD) {
          best = inst;
          bestD = d;
        }
      }
      if (best) anyExact = true;
      return { st, exact: best };
    });
    return { rows, anyExact, nearestX };
  }, [evaluated.stirrups, sectionX]);

  return (
    <div className="quad-pane">
      <div className="quad-pane-head quad-pane-head-wrap">
        <div className="quad-pane-title-group">
          <span className="quad-pane-badge">侧面</span>
          <span className="quad-pane-title">侧面图 (Z-Y)</span>
          <span className="sec-height-tag">
            高 {Math.round(evaluated.sectionHeight)} mm
            {evaluated.sectionYBottom > 0.5 ? ' · 斜底段' : ''}
          </span>
        </div>

        <div className="sec-pos-controls">
          <label className="sec-pos-num">
            <span>X</span>
            <input
              type="number"
              min={0}
              max={params.length}
              step={10}
              value={Math.round(sectionX)}
              onChange={(e) => setSectionX(Number(e.target.value))}
            />
          </label>
          <input
            className="sec-pos-slider"
            type="range"
            min={0}
            max={Math.max(1, params.length)}
            step={10}
            value={sectionX}
            onChange={(e) => setSectionX(Number(e.target.value))}
          />
          <select
            className="sec-pos-select"
            value=""
            onChange={(e) => {
              if (e.target.value !== '') setSectionX(Number(e.target.value));
            }}
            title="快速跳转到特征截面或已布置箍筋位置"
          >
            <option value="">定位截面…</option>
            <optgroup label="特征位置">
              {quickStations.map((s) => (
                <option key={s.label} value={s.x}>
                  {s.label}
                </option>
              ))}
            </optgroup>
            {evaluated.stirrups.map((st) =>
              st.instances.length ? (
                <optgroup key={st.entity.id} label={`${st.entity.name}（${st.instances.length} 道）`}>
                  {st.instances.slice(0, 80).map((inst, idx) => (
                    <option key={idx} value={inst.x}>
                      第 {idx + 1} 道 · X = {inst.x} mm（高 {Math.round(inst.sectionHeight)}）
                    </option>
                  ))}
                </optgroup>
              ) : null,
            )}
          </select>
          <button type="button" className="mini-btn" onClick={vp.fit}>
            适应
          </button>
          <button type="button" className="mini-btn" onClick={onToggleMaximize}>
            {maximized ? '还原' : '放大'}
          </button>
        </div>
      </div>

      <div className="quad-pane-body" ref={vp.bodyRef}>
        <svg
          ref={vp.svgRef}
          className="quad-svg"
          onPointerDown={vp.onPointerDown}
          onPointerMove={vp.onPointerMovePan}
          onPointerUp={vp.onPointerUpPan}
          onPointerCancel={vp.onPointerUpPan}
          onDoubleClick={vp.fit}
        >
          {/* 斜底段时用虚线淡显全高参考截面 */}
          {evaluated.sectionYBottom > 0.5 ? (
            <rect
              x={fullTopLeft.x}
              y={fullTopLeft.y}
              width={Math.max(1, fullBotRight.x - fullTopLeft.x)}
              height={Math.max(1, fullBotRight.y - fullTopLeft.y)}
              fill="none"
              stroke={colors.muted}
              strokeWidth={1}
              strokeDasharray="4 4"
              opacity={0.45}
            />
          ) : null}

          {/* 当前位置混凝土截面 */}
          {sectionPath ? (
            <g>
              <path
                d={sectionPath}
                fill={colors.concreteFill}
                stroke={colors.concreteStroke}
                strokeWidth={selected.kind === 'outline' ? 2.4 : 1.6}
                pointerEvents="none"
              />
              {/* 命中层：只在轮廓线上响应点选，避免挡住内部钢筋 */}
              <path
                d={sectionPath}
                fill="none"
                stroke="transparent"
                strokeWidth={12}
                strokeLinejoin="round"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  selectTarget({ kind: 'outline' });
                }}
                style={{ cursor: 'pointer' }}
              >
                <title>混凝土截面 · 点击轮廓线选中</title>
              </path>
            </g>
          ) : null}

          {/* 箍筋：命中实配画实线，未命中则虚线自适应预览 */}
          {stirrupRenderData.rows.map(({ st, exact }) => {
            if (!st.entity.visible) return null;
            const isSel = selected.kind === 'stirrup' && selected.id === st.entity.id;
            const list = exact ? exact.rebars : st.previewRebars;
            const valid = exact ? exact.valid : st.valid;
            const isPreview = !exact;
            return (
              <g key={st.entity.id} opacity={isPreview ? 0.65 : 1}>
                {isSel
                  ? list.map((r, i) => (
                      <path
                        key={`halo-${i}`}
                        d={chainToScreenPath(r.chain, vp.view)}
                        fill="none"
                        stroke="#ef4444"
                        strokeWidth={Math.max(5, r.diameter * vp.view.scale + 6)}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        opacity={0.32}
                        pointerEvents="none"
                      />
                    ))
                  : null}
                {list.map((r, i) => (
                  <path
                    key={i}
                    d={chainToScreenPath(r.chain, vp.view)}
                    fill="none"
                    stroke={isSel || !valid ? '#ef4444' : st.entity.color}
                    strokeWidth={Math.max(1.5, r.diameter * vp.view.scale)}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeDasharray={isPreview ? '5 4' : undefined}
                    style={{ cursor: 'pointer' }}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      selectTarget({ kind: 'stirrup', id: st.entity.id });
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      enterEdit('stirrup', st.entity.id);
                    }}
                  >
                    <title>
                      {`${st.entity.name}${isPreview ? '（当前截面虚线预览）' : `（实配 @ X=${exact?.x}mm）`} · 双击编辑`}
                    </title>
                  </path>
                ))}
              </g>
            );
          })}

          {/* 骨架纵筋断面圆点 */}
          {skeletonDots.map((d, idx) => {
            const sp = toScreen({ x: d.z, y: d.y }, vp.view);
            const r = Math.max(2.6, (d.diameter * 0.5) * vp.view.scale);
            return (
              <g
                key={idx}
                transform={`translate(${sp.x}, ${sp.y})`}
                style={{ cursor: 'pointer' }}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  selectTarget({ kind: 'skeleton', id: d.skId });
                }}
              >
                {d.selected ? <circle r={r + 3} fill="#ef4444" opacity={0.32} /> : null}
                <circle r={r} fill={d.selected ? '#ef4444' : d.color} stroke="#0f172a" strokeWidth={0.7} />
                <title>{`${d.skName} · Z=${d.z}mm, Y=${Math.round(d.y)}mm, Ø${d.diameter}`}</title>
              </g>
            );
          })}

          {/* 尺寸标示 */}
          {!evaluated.paramsError ? (
            <g className="quad-dim" pointerEvents="none">
              <line
                x1={activeBotLeft.x}
                x2={activeBotRight.x}
                y1={activeBotLeft.y + 14}
                y2={activeBotRight.y + 14}
                stroke={colors.dim}
                strokeWidth={1}
              />
              <text
                x={(activeBotLeft.x + activeBotRight.x) / 2}
                y={activeBotLeft.y + 27}
                textAnchor="middle"
                fill={colors.dim}
              >
                W = {params.width} mm
              </text>
              <line
                x1={activeBotRight.x + 12}
                x2={activeBotRight.x + 12}
                y1={fullTopLeft.y}
                y2={activeBotRight.y}
                stroke={colors.dim}
                strokeWidth={1}
              />
              <text
                x={activeBotRight.x + 17}
                y={(fullTopLeft.y + activeBotRight.y) / 2 + 4}
                fill={colors.dim}
              >
                {Math.round(evaluated.sectionHeight)}
              </text>
            </g>
          ) : null}
        </svg>

        {!stirrupRenderData.anyExact && stirrupRenderData.nearestX !== null ? (
          <button
            type="button"
            className="sec-nearest-pill"
            onClick={() => setSectionX(stirrupRenderData.nearestX!)}
            title="点击跳转到最近的实配箍筋截面"
          >
            虚线为截面预览 · 最近实配 X={stirrupRenderData.nearestX} mm
          </button>
        ) : null}
      </div>
    </div>
  );
}

function PlanPane({
  maximized,
  onToggleMaximize,
}: {
  maximized: boolean;
  onToggleMaximize: () => void;
}) {
  const params = useAppStore((s) => s.capBeam.params);
  const sectionX = useAppStore((s) => s.capBeam.sectionX);
  const evaluated = useAppStore((s) => s.capBeamEvaluated);
  const selected = useAppStore((s) => s.capBeamSelected);
  const selectTarget = useAppStore((s) => s.selectCapBeamTarget);
  const setSectionX = useAppStore((s) => s.setCapBeamSectionX);
  const enterEdit = useAppStore((s) => s.enterCapBeamEntityEdit);
  const fitTick = useAppStore((s) => s.capBeamFitTick);
  const resolvedTheme = useAppStore((s) => s.resolvedTheme);
  const colors = useThemeCanvasColors(resolvedTheme);

  const dragCutRef = useRef<{ pointerId: number } | null>(null);

  const bbox = useMemo<Box>(
    () => ({
      minX: -Math.max(300, params.length * 0.04),
      minY: -Math.max(250, params.width * 0.14),
      maxX: params.length + Math.max(300, params.length * 0.04),
      maxY: params.width + Math.max(250, params.width * 0.16),
    }),
    [params],
  );

  const vp = useSvgViewport(bbox, fitTick, `plan-${maximized}`);

  const topLeft = toScreen({ x: 0, y: params.width }, vp.view);
  const botRight = toScreen({ x: params.length, y: 0 }, vp.view);
  const cwLeftX = toScreen({ x: params.chamferWidth, y: 0 }, vp.view).x;
  const cwRightX = toScreen({ x: params.length - params.chamferWidth, y: 0 }, vp.view).x;
  const cutXScreen = toScreen({ x: sectionX, y: 0 }, vp.view).x;

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragCutRef.current?.pointerId === e.pointerId && vp.svgRef.current) {
      const rect = vp.svgRef.current.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const worldX = (sx - vp.view.tx) / vp.view.scale;
      setSectionX(Math.round(worldX / 10) * 10);
      return;
    }
    vp.onPointerMovePan(e);
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragCutRef.current?.pointerId === e.pointerId) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      dragCutRef.current = null;
      return;
    }
    vp.onPointerUpPan(e);
  };

  return (
    <div className="quad-pane">
      <div className="quad-pane-head">
        <div className="quad-pane-title-group">
          <span className="quad-pane-badge">平面</span>
          <span className="quad-pane-title">平面图 (X-Z)</span>
          <span className="quad-pane-hint">横向绿线=骨架槽位 · 竖向橙线=箍筋位置</span>
        </div>
        <div className="quad-pane-tools">
          <button type="button" className="mini-btn" onClick={vp.fit}>
            适应
          </button>
          <button type="button" className="mini-btn" onClick={onToggleMaximize}>
            {maximized ? '还原' : '放大'}
          </button>
        </div>
      </div>

      <div className="quad-pane-body" ref={vp.bodyRef}>
        <svg
          ref={vp.svgRef}
          className="quad-svg"
          onPointerDown={vp.onPointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onDoubleClick={vp.fit}
        >
          {/* 平面轮廓 */}
          <rect
            x={topLeft.x}
            y={topLeft.y}
            width={Math.max(1, botRight.x - topLeft.x)}
            height={Math.max(1, botRight.y - topLeft.y)}
            fill={colors.concreteFill}
            stroke={colors.concreteStroke}
            strokeWidth={selected.kind === 'outline' ? 2.4 : 1.6}
            pointerEvents="none"
          />
          {/* 命中层：只在轮廓线上响应点选，避免挡住内部钢筋 */}
          <rect
            x={topLeft.x}
            y={topLeft.y}
            width={Math.max(1, botRight.x - topLeft.x)}
            height={Math.max(1, botRight.y - topLeft.y)}
            fill="none"
            stroke="transparent"
            strokeWidth={12}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              selectTarget({ kind: 'outline' });
            }}
            style={{ cursor: 'pointer' }}
          >
            <title>平面轮廓 · 点击轮廓线选中</title>
          </rect>

          {/* 倒角斜底过渡虚线 */}
          {params.chamferWidth > 0 && params.chamferHeight > 0 ? (
            <>
              <line
                x1={cwLeftX}
                x2={cwLeftX}
                y1={topLeft.y}
                y2={botRight.y}
                stroke={colors.concreteStroke}
                strokeWidth={1}
                strokeDasharray="4 4"
                opacity={0.55}
              />
              <line
                x1={cwRightX}
                x2={cwRightX}
                y1={topLeft.y}
                y2={botRight.y}
                stroke={colors.concreteStroke}
                strokeWidth={1}
                strokeDasharray="4 4"
                opacity={0.55}
              />
            </>
          ) : null}

          {/* 箍筋在平面上的竖线 */}
          {evaluated.stirrups.map((st) => {
            if (!st.entity.visible) return null;
            const isSel = selected.kind === 'stirrup' && selected.id === st.entity.id;
            const yTop = toScreen({ x: 0, y: params.width - 40 }, vp.view).y;
            const yBot = toScreen({ x: 0, y: 40 }, vp.view).y;
            return (
              <g key={st.entity.id}>
                {st.instances.map((inst, idx) => {
                  const sx = toScreen({ x: inst.x, y: 0 }, vp.view).x;
                  return (
                    <line
                      key={idx}
                      x1={sx}
                      x2={sx}
                      y1={yTop}
                      y2={yBot}
                      stroke={isSel || !inst.valid ? '#ef4444' : st.entity.color}
                      strokeWidth={isSel ? 2.2 : 1.3}
                      opacity={isSel ? 0.95 : 0.72}
                      style={{ cursor: 'pointer' }}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        selectTarget({ kind: 'stirrup', id: st.entity.id });
                        setSectionX(inst.x);
                      }}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        enterEdit('stirrup', st.entity.id);
                      }}
                    >
                      <title>{`${st.entity.name} @ X=${inst.x}mm（点击切换侧面图位置）`}</title>
                    </line>
                  );
                })}
              </g>
            );
          })}

          {/* 骨架在平面上的水平线 */}
          {evaluated.skeletons.map((sk) => {
            if (!sk.entity.visible) return null;
            const isSel = selected.kind === 'skeleton' && selected.id === sk.entity.id;
            const xL = toScreen({ x: 65, y: 0 }, vp.view).x;
            const xR = toScreen({ x: params.length - 65, y: 0 }, vp.view).x;
            return (
              <g key={sk.entity.id}>
                {sk.placement.positions.map((z, idx) => {
                  const sy = toScreen({ x: 0, y: z }, vp.view).y;
                  return (
                    <g key={idx}>
                      {isSel ? (
                        <line
                          x1={xL}
                          x2={xR}
                          y1={sy}
                          y2={sy}
                          stroke="#ef4444"
                          strokeWidth={6}
                          opacity={0.32}
                          pointerEvents="none"
                        />
                      ) : null}
                      <line
                        x1={xL}
                        x2={xR}
                        y1={sy}
                        y2={sy}
                        stroke={isSel || !sk.valid ? '#ef4444' : sk.entity.color}
                        strokeWidth={isSel ? 2.4 : 1.6}
                        style={{ cursor: 'pointer' }}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          selectTarget({ kind: 'skeleton', id: sk.entity.id });
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          enterEdit('skeleton', sk.entity.id);
                        }}
                      >
                        <title>{`${sk.entity.name} @ Z=${z}mm（双击编辑）`}</title>
                      </line>
                    </g>
                  );
                })}
              </g>
            );
          })}

          {/* 平面尺寸 */}
          {!evaluated.paramsError ? (
            <g className="quad-dim" pointerEvents="none">
              <text x={botRight.x + 10} y={(topLeft.y + botRight.y) / 2 + 4} fill={colors.dim}>
                W={params.width}
              </text>
            </g>
          ) : null}

          {/* 同步剖切线 I-I */}
          <g
            style={{ cursor: 'ew-resize' }}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.stopPropagation();
              vp.svgRef.current?.setPointerCapture(e.pointerId);
              dragCutRef.current = { pointerId: e.pointerId };
            }}
          >
            <line
              x1={cutXScreen}
              x2={cutXScreen}
              y1={topLeft.y - 16}
              y2={botRight.y + 16}
              stroke="transparent"
              strokeWidth={14}
            />
            <line
              x1={cutXScreen}
              x2={cutXScreen}
              y1={topLeft.y - 14}
              y2={botRight.y + 14}
              stroke={colors.sectionCut}
              strokeWidth={1.6}
              strokeDasharray="6 4"
            />
          </g>
        </svg>
      </div>
    </div>
  );
}

export function CapBeamQuadView() {
  const [maximizedPane, setMaximizedPane] = useState<QuadPaneId | null>(null);
  const evaluationMode = useAppStore((s) => s.capBeam.evaluationMode);
  const dirty = useAppStore((s) => s.capBeamDirty);
  const runAll = useAppStore((s) => s.runAll);

  const toggle = (id: QuadPaneId) =>
    setMaximizedPane((cur) => (cur === id ? null : id));

  return (
    <div className="quad-wrap">
      {evaluationMode === 'manual' && dirty ? (
        <div className="stale-banner">
          盖梁参数或布筋已修改，待运行
          <button onClick={runAll}>运行</button>
        </div>
      ) : null}

      <div className={`quad-grid ${maximizedPane ? 'has-maximized' : ''}`}>
        {(!maximizedPane || maximizedPane === 'elevation') && (
          <ElevationPane
            maximized={maximizedPane === 'elevation'}
            onToggleMaximize={() => toggle('elevation')}
          />
        )}
        {(!maximizedPane || maximizedPane === 'section') && (
          <SectionPane
            maximized={maximizedPane === 'section'}
            onToggleMaximize={() => toggle('section')}
          />
        )}
        {(!maximizedPane || maximizedPane === 'plan') && (
          <PlanPane
            maximized={maximizedPane === 'plan'}
            onToggleMaximize={() => toggle('plan')}
          />
        )}
        {(!maximizedPane || maximizedPane === '3d') && (
          <CapBeam3DView
            maximized={maximizedPane === '3d'}
            onToggleMaximize={() => toggle('3d')}
          />
        )}
      </div>
    </div>
  );
}
