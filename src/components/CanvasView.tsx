import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Rebar } from '../model';
import { bboxOfLoop, bboxOfPoints, bboxOfRebars } from '../geometry';
import { chainToScreenPath, loopToScreenPath, toScreen, type View } from '../path';
import { useAppStore } from '../store';

type Box = { minX: number; minY: number; maxX: number; maxY: number };

function mergeBox(a: Box | null, b: Box | null): Box | null {
  if (!a) return b;
  if (!b) return a;
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
}

export function CanvasView() {
  const appMode = useAppStore((s) => s.appMode);
  const capBeamEditing = useAppStore((s) => s.capBeamEditing);
  const capBeamLength = useAppStore((s) => s.capBeam.params.length);
  const capBeamSectionX = useAppStore((s) => s.capBeam.sectionX);
  const setCapBeamSectionX = useAppStore((s) => s.setCapBeamSectionX);
  const items = useAppStore((s) => s.items);
  const results = useAppStore((s) => s.results);
  const selectedItemId = useAppStore((s) => s.selectedItemId);
  const selectItem = useAppStore((s) => s.selectItem);
  const updateNodeProps = useAppStore((s) => s.updateNodeProps);
  const evaluationMode = useAppStore((s) => s.evaluationMode);
  const dirty = useAppStore((s) => s.dirty);
  const runAll = useAppStore((s) => s.runAll);
  const fitTick = useAppStore((s) => s.fitTick);
  const resolvedTheme = useAppStore((s) => s.resolvedTheme);
  const canvasColors =
    resolvedTheme === 'light'
      ? {
          gridMajor: '#d9e1ea',
          gridMinor: '#e8edf3',
          axis: '#b3bfcd',
          origin: '#8a97a6',
          pointFill: '#ffffff',
          pointFillActive: '#0f172a',
          label: '#64748b',
          labelActive: '#0f172a',
          empty: '#94a3b8',
        }
      : {
          gridMajor: '#2d3644',
          gridMinor: '#1d242e',
          axis: '#38475c',
          origin: '#64748b',
          pointFill: '#0b0e12',
          pointFillActive: '#f8fafc',
          label: '#94a3b8',
          labelActive: '#f1f5f9',
          empty: '#64748b',
        };

  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View>({ scale: 0.6, tx: 120, ty: 560 });
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const didFit = useRef(false);
  const panRef = useRef<{
    id: number;
    x: number;
    y: number;
    tx: number;
    ty: number;
  } | null>(null);
  const dragPointRef = useRef<{
    pointerId: number;
    itemId: string;
    nodeId: string;
    step: number;
    startClientX: number;
    startClientY: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
  } | null>(null);

  const constructionItem = items.find((i) => i.kind === 'construction');
  const construction = constructionItem
    ? results[constructionItem.id]?.construction
    : undefined;
  const constructionValid = constructionItem
    ? results[constructionItem.id]?.valid !== false
    : false;

  const groups = useMemo(
    () => items.filter((i) => i.kind === 'rebar' && i.visible),
    [items],
  );

  const controlPoints = useMemo(() => {
    const activeItem = items.find((i) => i.id === selectedItemId && i.visible);
    if (!activeItem) return [];
    const color = activeItem.kind === 'construction' ? '#60a5fa' : activeItem.color ?? '#38bdf8';
    const list: Array<{
      key: string;
      itemId: string;
      nodeId: string;
      label: string;
      x: number;
      y: number;
      step: number;
      color: string;
      selected: boolean;
    }> = [];
    for (const node of activeItem.graph.nodes) {
      if (node.data.kind !== 'param.point' || node.data.props.exposed === false) continue;
      const x = Number(node.data.props.x ?? 0);
      const y = Number(node.data.props.y ?? 0);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      list.push({
        key: `${activeItem.id}:${node.id}`,
        itemId: activeItem.id,
        nodeId: node.id,
        label: String(node.data.props.label ?? '控制点'),
        x,
        y,
        step: Number(node.data.props.step ?? 1),
        color,
        selected: true,
      });
    }
    return list;
  }, [items, selectedItemId]);

  const bbox = useMemo(() => {
    let box: Box | null = null;
    if (constructionItem?.visible && construction) {
      box = mergeBox(box, bboxOfLoop(construction.outer));
    }
    for (const item of groups) {
      const rebars = results[item.id]?.rebars;
      if (rebars?.length) box = mergeBox(box, bboxOfRebars(rebars));
    }
    if (controlPoints.length) {
      box = mergeBox(
        box,
        bboxOfPoints(controlPoints.map((cp) => ({ x: cp.x, y: cp.y }))),
      );
    }
    return box;
  }, [constructionItem, construction, groups, results, controlPoints]);

  const fit = useCallback(() => {
    const { w, h } = size;
    if (!w || !h) return;
    if (!bbox) {
      setView({ scale: 0.6, tx: w / 2, ty: h / 2 });
      return;
    }
    const bw = Math.max(bbox.maxX - bbox.minX, 200);
    const bh = Math.max(bbox.maxY - bbox.minY, 200);
    const pad = 72;
    const scale = Math.max(
      0.02,
      Math.min((w - pad * 2) / bw, (h - pad * 2) / bh, 6),
    );
    const cx = (bbox.minX + bbox.maxX) / 2;
    const cy = (bbox.minY + bbox.maxY) / 2;
    setView({ scale, tx: w / 2 - cx * scale, ty: h / 2 + cy * scale });
  }, [bbox, size]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!size.w || !size.h) return;
    if (!didFit.current && bbox) {
      fit();
      didFit.current = true;
    }
  }, [size, bbox, fit]);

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
        const next = Math.min(20, Math.max(0.02, v.scale * factor));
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

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const dp = dragPointRef.current;
    if (dp && dp.pointerId === e.pointerId) {
      const rawX = dp.startX + (e.clientX - dp.startClientX) / view.scale;
      const rawY = dp.startY - (e.clientY - dp.startClientY) / view.scale;
      const snap = e.shiftKey ? 10 : dp.step > 0 ? dp.step : 1;
      const snapVal = (val: number) => Math.round(Math.round(val / snap) * snap * 1000) / 1000;
      const nextX = snapVal(rawX);
      const nextY = snapVal(rawY);
      if (nextX !== dp.lastX || nextY !== dp.lastY) {
        dp.lastX = nextX;
        dp.lastY = nextY;
        updateNodeProps(dp.itemId, dp.nodeId, {
          x: nextX,
          y: nextY,
        });
      }
      return;
    }
    const p = panRef.current;
    if (!p || p.id !== e.pointerId) return;
    setView((v) => ({
      ...v,
      tx: p.tx + (e.clientX - p.x),
      ty: p.ty + (e.clientY - p.y),
    }));
  };

  const onPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragPointRef.current?.pointerId === e.pointerId) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore if already released
      }
      dragPointRef.current = null;
      setDraggingKey(null);
      return;
    }
    if (panRef.current?.id === e.pointerId) {
      e.currentTarget.releasePointerCapture(e.pointerId);
      panRef.current = null;
    }
  };

  const grid = useMemo(() => {
    const { w, h } = size;
    if (!w || !h || view.scale <= 0) return null;
    const xMin = (0 - view.tx) / view.scale;
    const xMax = (w - view.tx) / view.scale;
    const yMax = view.ty / view.scale;
    const yMin = (view.ty - h) / view.scale;
    let step = 100;
    if (step * view.scale < 18) step = 500;
    if (step * view.scale < 18) step = 1000;
    if (step * view.scale > 260) step = 50;
    const vertical: { x: number; major: boolean }[] = [];
    const horizontal: { y: number; major: boolean }[] = [];
    const startX = Math.floor(xMin / step) * step;
    for (let x = startX; x <= xMax + step; x += step) {
      vertical.push({ x, major: Math.abs(Math.round(x / step)) % 5 === 0 });
      if (vertical.length > 260) break;
    }
    const startY = Math.floor(yMin / step) * step;
    for (let y = startY; y <= yMax + step; y += step) {
      horizontal.push({ y, major: Math.abs(Math.round(y / step)) % 5 === 0 });
      if (horizontal.length > 260) break;
    }
    return { vertical, horizontal };
  }, [size, view]);

  const dirtyCount = Object.keys(dirty).length;
  const constructionPath =
    construction?.outer && constructionItem?.visible
      ? loopToScreenPath(construction.outer, view)
      : '';

  const displayGroups = [...groups].sort((a, b) => {
    if (a.id === selectedItemId) return 1;
    if (b.id === selectedItemId) return -1;
    return 0;
  });

  return (
    <div className="canvas-wrap" ref={wrapRef}>
      <div className="canvas-toolbar">
        <span className="canvas-title">图形视图</span>
        {appMode === 'capbeam' && capBeamEditing?.kind === 'stirrup' ? (
          <div className="canvas-section-scrub">
            <span>预览截面 X = {Math.round(capBeamSectionX)} mm</span>
            <input
              type="range"
              min={0}
              max={Math.max(1, capBeamLength)}
              step={10}
              value={capBeamSectionX}
              onChange={(e) => setCapBeamSectionX(Number(e.target.value))}
            />
          </div>
        ) : (
          <span className="canvas-hint">滚轮缩放 · 空白拖拽平移 · 拖拽控制点调参（Shift 10mm 步进）</span>
        )}
        <span className="canvas-mode">{evaluationMode === 'auto' ? '自动重算' : '手动运行'}</span>
      </div>

      {evaluationMode === 'manual' && dirtyCount > 0 ? (
        <div className="stale-banner">
          {dirtyCount} 个对象待运行
          <button onClick={runAll}>运行</button>
        </div>
      ) : null}

      <svg
        ref={svgRef}
        className="canvas-svg"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <g className="grid">
          {grid?.vertical.map(({ x, major }) => {
            const p = toScreen({ x, y: 0 }, view);
            return (
              <line
                key={`v${x}`}
                x1={p.x}
                x2={p.x}
                y1={0}
                y2={size.h}
                stroke={major ? canvasColors.gridMajor : canvasColors.gridMinor}
                strokeWidth={major ? 1.2 : 0.8}
              />
            );
          })}
          {grid?.horizontal.map(({ y, major }) => {
            const p = toScreen({ x: 0, y }, view);
            return (
              <line
                key={`h${y}`}
                x1={0}
                x2={size.w}
                y1={p.y}
                y2={p.y}
                stroke={major ? canvasColors.gridMajor : canvasColors.gridMinor}
                strokeWidth={major ? 1.2 : 0.8}
              />
            );
          })}
          {(() => {
            const o = toScreen({ x: 0, y: 0 }, view);
            return (
              <g>
                <line x1={o.x} x2={o.x} y1={0} y2={size.h} stroke={canvasColors.axis} strokeWidth={1.2} />
                <line x1={0} x2={size.w} y1={o.y} y2={o.y} stroke={canvasColors.axis} strokeWidth={1.2} />
                <circle cx={o.x} cy={o.y} r={3} fill={canvasColors.origin} />
              </g>
            );
          })()}
        </g>

        {constructionPath ? (
          <path
            d={constructionPath}
            className="construction-shape"
            fill={constructionValid ? 'rgba(96,165,250,0.10)' : 'rgba(239,68,68,0.08)'}
            stroke={constructionValid ? '#60a5fa' : '#ef4444'}
            strokeWidth={selectedItemId === constructionItem?.id ? 3 : 2}
            strokeDasharray={constructionValid ? undefined : '7 5'}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              if (constructionItem) selectItem(constructionItem.id);
            }}
          />
        ) : null}

        {displayGroups.map((item) => {
          const res = results[item.id];
          const rebars = res?.rebars;
          if (!rebars?.length) return null;
          const valid = res.valid !== false;
          return (
            <g key={item.id}>
              {item.id === selectedItemId
                ? rebars.map((r, i) => (
                    <path
                      key={`halo-${i}`}
                      d={chainToScreenPath(r.chain, view)}
                      fill="none"
                      stroke={item.color ?? '#f97316'}
                      strokeWidth={Math.max(6, r.diameter * view.scale + 8)}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      opacity={0.18}
                      pointerEvents="none"
                    />
                  ))
                : null}
              {rebars.map((r, i) => (
                <RebarPath key={i} itemId={item.id} itemName={item.name} color={item.color ?? '#f97316'} rebar={r} index={i} view={view} valid={valid} onSelect={() => selectItem(item.id)} />
              ))}
            </g>
          );
        })}

        {controlPoints.map((cp) => {
          const sp = toScreen({ x: cp.x, y: cp.y }, view);
          const isDragging = draggingKey === cp.key;
          const active = cp.selected || isDragging;
          const r = active ? 6 : 4.5;
          const coordText = `${cp.label} (${Number(cp.x.toFixed(1))}, ${Number(cp.y.toFixed(1))})`;
          return (
            <g
              key={cp.key}
              className={`control-point ${active ? 'is-active' : ''} ${isDragging ? 'is-dragging' : ''}`}
              transform={`translate(${sp.x}, ${sp.y})`}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.stopPropagation();
                if (!cp.selected) selectItem(cp.itemId);
                svgRef.current?.setPointerCapture(e.pointerId);
                dragPointRef.current = {
                  pointerId: e.pointerId,
                  itemId: cp.itemId,
                  nodeId: cp.nodeId,
                  step: cp.step,
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  startX: cp.x,
                  startY: cp.y,
                  lastX: cp.x,
                  lastY: cp.y,
                };
                setDraggingKey(cp.key);
              }}
            >
              <circle r={14} fill="transparent" />
              {active ? (
                <>
                  <line x1={-11} x2={11} y1={0} y2={0} stroke={cp.color} strokeWidth={1.2} opacity={0.65} />
                  <line x1={0} x2={0} y1={-11} y2={11} stroke={cp.color} strokeWidth={1.2} opacity={0.65} />
                </>
              ) : null}
              <circle
                r={r + 3}
                fill={cp.color}
                opacity={isDragging ? 0.35 : active ? 0.2 : 0.1}
              />
              <circle
                r={r}
                fill={isDragging ? canvasColors.pointFillActive : canvasColors.pointFill}
                stroke={cp.color}
                strokeWidth={active ? 2.2 : 1.6}
              />
              <circle r={active ? 2 : 1.5} fill={cp.color} />
              <text
                x={10}
                y={-9}
                className="control-point-label"
                fill={active ? canvasColors.labelActive : canvasColors.label}
              >
                {active ? coordText : cp.label}
              </text>
              <title>{`${coordText} · 拖拽移动`}</title>
            </g>
          );
        })}

        {!constructionPath && !groups.some((g) => results[g.id]?.rebars?.length) && !controlPoints.length ? (
          <text x={size.w / 2} y={size.h / 2} textAnchor="middle" fill={canvasColors.empty} fontSize={14}>
            还没有可显示的几何结果
          </text>
        ) : null}
      </svg>
    </div>
  );
}

function RebarPath({
  itemId,
  itemName,
  color,
  rebar,
  index,
  view,
  valid,
  onSelect,
}: {
  itemId: string;
  itemName: string;
  color: string;
  rebar: Rebar;
  index: number;
  view: View;
  valid: boolean;
  onSelect: () => void;
}) {
  const d = chainToScreenPath(rebar.chain, view);
  return (
    <path
      d={d}
      fill="none"
      stroke={valid ? color : '#ef4444'}
      strokeWidth={Math.max(1, rebar.diameter * view.scale)}
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeDasharray={valid ? undefined : '7 5'}
      className="rebar-path"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
    >
      <title>{`${itemName} · 第 ${index + 1} 根 · Ø${rebar.diameter}`}</title>
    </path>
  );
}
