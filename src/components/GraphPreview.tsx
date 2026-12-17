import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Chain, Curve, Item, Loop, Rebar, RebarPath, Vec2 } from '../model';
import {
  bboxOfLoop,
  bboxOfPoints,
  bboxOfRebars,
  chainLength,
  isRebarPath,
  sampleChain,
} from '../geometry';
import { getNodeDef } from '../nodes';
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

function isVec2(v: unknown): v is Vec2 {
  return Boolean(
    v &&
      typeof v === 'object' &&
      typeof (v as Vec2).x === 'number' &&
      typeof (v as Vec2).y === 'number' &&
      Number.isFinite((v as Vec2).x) &&
      Number.isFinite((v as Vec2).y),
  );
}

function isCurve(v: unknown): v is Curve {
  return Boolean(
    v && typeof v === 'object' && ((v as Curve).kind === 'line' || (v as Curve).kind === 'arc'),
  );
}

function isRebar(v: unknown): v is Rebar {
  return Boolean(
    v &&
      typeof v === 'object' &&
      (v as Rebar).chain &&
      Array.isArray((v as Rebar).chain.curves) &&
      typeof (v as Rebar).diameter === 'number',
  );
}

function isChainLike(v: unknown): v is Chain | Loop {
  return Boolean(
    v && typeof v === 'object' && Array.isArray((v as Chain).curves) && !isRebarPath(v),
  );
}

interface HighlightData {
  nodeLabel: string;
  rebarPath?: RebarPath;
  addedCurves?: Curve[];
  chains: Array<{ chain: Chain; diameter?: number }>;
  points: Vec2[];
}

const APPEND_SEG_KINDS = new Set([
  'seg.straight',
  'seg.crank',
  'seg.arc',
  'seg.detour',
  'seg.followEdge',
  'seg.tangentBend',
]);

export function GraphPreview({ item }: { item: Item }) {
  const items = useAppStore((s) => s.items);
  const results = useAppStore((s) => s.results);
  const selectedNodeId = useAppStore((s) => s.selectedNodeId);
  const evaluationMode = useAppStore((s) => s.evaluationMode);
  const dirty = useAppStore((s) => s.dirty);
  const runAll = useAppStore((s) => s.runAll);
  const resolvedTheme = useAppStore((s) => s.resolvedTheme);

  const [collapsed, setCollapsed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [showAll, setShowAll] = useState(true);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View>({ scale: 0.15, tx: 160, ty: 110 });

  const bodyRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const didFitRef = useRef(false);
  const panRef = useRef<{ id: number; x: number; y: number; tx: number; ty: number } | null>(null);

  const colors =
    resolvedTheme === 'light'
      ? {
          grid: '#e2e8f0',
          axis: '#cbd5e1',
          origin: '#94a3b8',
          empty: '#94a3b8',
          highlight: '#0284c7',
          pathGold: '#d97706',
          cursorFill: '#ffffff',
        }
      : {
          grid: '#1d242e',
          axis: '#2f3d50',
          origin: '#64748b',
          empty: '#64748b',
          highlight: '#38bdf8',
          pathGold: '#facc15',
          cursorFill: '#0b0e12',
        };

  const constructionItem = items.find((i) => i.kind === 'construction');
  const constructionRes = constructionItem ? results[constructionItem.id] : undefined;
  const construction = constructionRes?.construction;
  const constructionValid = constructionRes?.valid !== false;

  const currentResult = results[item.id];
  const currentRebars = item.kind === 'rebar' ? currentResult?.rebars ?? [] : [];
  const currentValid = currentResult?.valid !== false;
  const isDirty = Boolean(dirty[item.id]);

  const guideItems = useMemo(
    () => items.filter((i) => i.kind === 'guide' && i.visible),
    [items],
  );

  const otherRebarItems = useMemo(
    () => items.filter((i) => i.kind === 'rebar' && i.visible && i.id !== item.id),
    [items, item.id],
  );

  // 提取当前选中节点的实时几何输出，支持中间节点与未连接节点预览
  const highlight = useMemo<HighlightData | null>(() => {
    if (!selectedNodeId) return null;
    const node = item.graph.nodes.find((n) => n.id === selectedNodeId);
    if (!node) return null;
    const out = currentResult?.nodeOutputs?.[selectedNodeId];
    if (!out) return null;
    const def = getNodeDef(node.data.kind);
    const nodeLabel = def?.label ?? node.data.kind;

    let rebarPath: RebarPath | undefined;
    let addedCurves: Curve[] | undefined;
    const chains: Array<{ chain: Chain; diameter?: number }> = [];
    const points: Vec2[] = [];

    for (const [portName, val] of Object.entries(out)) {
      if (!val || portName.startsWith('_')) continue;
      if (isRebarPath(val)) {
        rebarPath = val;
        // 对比上游 path 输入，高亮本节点新增的曲线段落
        if (APPEND_SEG_KINDS.has(node.data.kind)) {
          const pathEdge = item.graph.edges.find(
            (e) => e.target === selectedNodeId && e.targetHandle === 'path',
          );
          const prevVal = pathEdge
            ? currentResult?.nodeOutputs?.[pathEdge.source]?.[pathEdge.sourceHandle ?? '']
            : undefined;
          if (isRebarPath(prevVal) && val.curves.length > prevVal.curves.length) {
            const startIdx =
              prevVal.curves.length > 0 ? Math.max(0, prevVal.curves.length - 1) : 0;
            addedCurves = val.curves.slice(startIdx);
          } else if (isRebarPath(prevVal) && prevVal.curves.length === 0 && val.curves.length > 0) {
            addedCurves = val.curves;
          }
        }
        continue;
      }
      if (isRebar(val)) {
        chains.push({ chain: val.chain, diameter: val.diameter });
        continue;
      }
      if (Array.isArray(val) && val.length && isRebar(val[0])) {
        for (const r of val as Rebar[]) {
          chains.push({ chain: r.chain, diameter: r.diameter });
        }
        continue;
      }
      if (isCurve(val)) {
        chains.push({ chain: { curves: [val], closed: false } });
        continue;
      }
      if (isChainLike(val)) {
        chains.push({
          chain: { curves: val.curves, closed: 'closed' in val ? Boolean(val.closed) : true },
        });
        continue;
      }
      if (typeof val === 'object' && Array.isArray((val as any).points)) {
        // point.pick 节点同时输出单点 point 与排序列表 sorted，预览时优先仅高亮被选中的单点
        if (node.data.kind === 'point.pick' && portName === 'sorted' && out.point) {
          continue;
        }
        for (const p of (val as any).points) {
          if (isVec2(p)) points.push(p);
        }
        continue;
      }
      // 跳过仅作为附属输出的 endPoint（已有 rebarPath 游标指示）和向量输出
      if (
        isVec2(val) &&
        portName !== 'tangent' &&
        portName !== 'normal' &&
        portName !== 'vector' &&
        portName !== 'direction'
      ) {
        if (portName !== 'endPoint') points.push(val);
      }
    }

    if (!rebarPath && !chains.length && !points.length) return null;
    return { nodeLabel, rebarPath, addedCurves, chains, points };
  }, [selectedNodeId, item.graph.nodes, item.graph.edges, currentResult]);

  const bbox = useMemo(() => {
    let box: Box | null = null;
    if (construction?.outer) {
      box = mergeBox(box, bboxOfLoop(construction.outer));
    }
    if (currentRebars.length) {
      box = mergeBox(box, bboxOfRebars(currentRebars));
    }
    if (showAll) {
      for (const g of guideItems) {
        const mode = g.guideLine?.mode ?? 'segment';
        if (mode === 'segment' && g.guideLine) {
          box = mergeBox(box, bboxOfPoints([g.guideLine.p0, g.guideLine.p1]));
        }
      }
      for (const other of otherRebarItems) {
        const rebars = results[other.id]?.rebars;
        if (rebars?.length) box = mergeBox(box, bboxOfRebars(rebars));
      }
    }
    if (highlight) {
      if (highlight.rebarPath) {
        const pts = highlight.rebarPath.curves.length
          ? sampleChain({ curves: highlight.rebarPath.curves, closed: highlight.rebarPath.closed })
          : [highlight.rebarPath.endPoint];
        pts.push(highlight.rebarPath.endPoint);
        box = mergeBox(box, bboxOfPoints(pts));
      }
      for (const c of highlight.chains) {
        box = mergeBox(box, bboxOfPoints(sampleChain(c.chain)));
      }
      if (highlight.points.length) {
        box = mergeBox(box, bboxOfPoints(highlight.points));
      }
    }
    return box;
  }, [construction, currentRebars, showAll, guideItems, otherRebarItems, results, highlight]);

  const fit = useCallback(() => {
    const { w, h } = size;
    if (!w || !h) return;
    if (!bbox) {
      setView({ scale: 0.25, tx: w / 2, ty: h / 2 });
      return;
    }
    const bw = Math.max(bbox.maxX - bbox.minX, 160);
    const bh = Math.max(bbox.maxY - bbox.minY, 160);
    const pad = 26;
    const scale = Math.max(
      0.01,
      Math.min((w - pad * 2) / bw, (h - pad * 2) / bh, 5),
    );
    const cx = (bbox.minX + bbox.maxX) / 2;
    const cy = (bbox.minY + bbox.maxY) / 2;
    setView({ scale, tx: w / 2 - cx * scale, ty: h / 2 + cy * scale });
  }, [bbox, size]);

  useEffect(() => {
    if (collapsed) return;
    const el = bodyRef.current;
    if (!el) return;
    const update = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [collapsed, expanded]);

  // 切换对象、展开尺寸变化时自动重新适应一次
  useEffect(() => {
    didFitRef.current = false;
  }, [item.id, expanded, collapsed]);

  useEffect(() => {
    if (collapsed || !size.w || !size.h) return;
    if (!didFitRef.current && bbox) {
      fit();
      didFitRef.current = true;
    }
  }, [collapsed, size, bbox, fit]);

  useEffect(() => {
    const el = svgRef.current;
    if (!el || collapsed) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const factor = Math.exp(-e.deltaY * 0.0014);
      setView((v) => {
        const next = Math.min(20, Math.max(0.01, v.scale * factor));
        const wx = (mx - v.tx) / v.scale;
        const wy = (v.ty - my) / v.scale;
        return { scale: next, tx: mx - wx * next, ty: my + wy * next };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [collapsed]);

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    e.stopPropagation();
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
    const p = panRef.current;
    if (!p || p.id !== e.pointerId) return;
    e.stopPropagation();
    setView((v) => ({
      ...v,
      tx: p.tx + (e.clientX - p.x),
      ty: p.ty + (e.clientY - p.y),
    }));
  };

  const onPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (panRef.current?.id === e.pointerId) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      panRef.current = null;
    }
  };

  const originScreen = toScreen({ x: 0, y: 0 }, view);
  const constructionPath = construction?.outer ? loopToScreenPath(construction.outer, view) : '';

  // 底部实时读数
  const footerText = useMemo(() => {
    if (highlight?.rebarPath) {
      const rp = highlight.rebarPath;
      const ang = ((Math.atan2(rp.tangent.y, rp.tangent.x) * 180) / Math.PI).toFixed(1);
      const lenStr = rp.curves.length
        ? ` · 长 ${chainLength({ curves: rp.curves, closed: rp.closed }).toFixed(0)} mm`
        : '';
      return `${highlight.nodeLabel} · 末端 (${rp.endPoint.x.toFixed(0)}, ${rp.endPoint.y.toFixed(0)}) · ${ang}°${lenStr}`;
    }
    if (highlight) {
      return `已高亮：${highlight.nodeLabel}`;
    }
    if (item.kind === 'construction') {
      const segs = construction?.outer.curves.length ?? 0;
      return segs ? `外轮廓 ${segs} 段` : '尚无有效构造线';
    }
    if (currentRebars.length) {
      const total = currentRebars.reduce((s, r) => s + chainLength(r.chain), 0);
      return `${currentRebars.length} 根钢筋 · 总长 ${total.toFixed(0)} mm`;
    }
    return currentValid ? '尚无输出钢筋' : '存在错误（选中节点可预览中间结果）';
  }, [highlight, item.kind, construction, currentRebars, currentValid]);

  if (collapsed) {
    return (
      <div className="graph-preview-pill">
        <button
          type="button"
          className="preview-pill-btn"
          onClick={() => setCollapsed(false)}
          title="展开结果预览小窗"
        >
          <span className="preview-dot" />
          <span>结果预览</span>
          {isDirty && evaluationMode === 'manual' ? <span className="preview-dirty-dot" /> : null}
          <span className="preview-caret">▾</span>
        </button>
      </div>
    );
  }

  return (
    <div
      className={`graph-preview ${expanded ? 'is-expanded' : ''}`}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="preview-head">
        <span className="preview-dot" />
        <span className="preview-title">结果预览</span>
        {isDirty && evaluationMode === 'manual' ? (
          <button
            type="button"
            className="preview-run-btn"
            onClick={runAll}
            title="当前为手动模式，点击运行更新预览"
          >
            运行
          </button>
        ) : null}
        <div className="preview-actions">
          <button
            type="button"
            className={`preview-btn ${showAll ? 'is-active' : ''}`}
            onClick={() => setShowAll((v) => !v)}
            title={showAll ? '当前显示全部可见钢筋组，点击仅显示本对象' : '当前仅显示本对象，点击显示全部可见钢筋组'}
          >
            {showAll ? '全' : '单'}
          </button>
          <button type="button" className="preview-btn" onClick={fit} title="适应窗口（双击画布也可适应）">
            适应
          </button>
          <button
            type="button"
            className="preview-btn"
            onClick={() => setExpanded((v) => !v)}
            title={expanded ? '缩小预览窗' : '放大预览窗'}
          >
            {expanded ? '缩' : '大'}
          </button>
          <button
            type="button"
            className="preview-btn"
            onClick={() => setCollapsed(true)}
            title="收起预览窗"
          >
            —
          </button>
        </div>
      </div>

      <div className="preview-body" ref={bodyRef}>
        <svg
          ref={svgRef}
          className="preview-svg"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={(e) => {
            e.stopPropagation();
            fit();
          }}
        >
          {/* 坐标轴与原点 */}
          <line
            x1={originScreen.x}
            x2={originScreen.x}
            y1={0}
            y2={size.h}
            stroke={colors.axis}
            strokeWidth={0.9}
          />
          <line
            x1={0}
            x2={size.w}
            y1={originScreen.y}
            y2={originScreen.y}
            stroke={colors.axis}
            strokeWidth={0.9}
          />
          <circle cx={originScreen.x} cy={originScreen.y} r={2.2} fill={colors.origin} />

          {/* 构造线背景轮廓 */}
          {constructionPath ? (
            <path
              d={constructionPath}
              fill={constructionValid ? 'rgba(96,165,250,0.09)' : 'rgba(239,68,68,0.07)'}
              stroke={constructionValid ? '#60a5fa' : '#ef4444'}
              strokeWidth={item.kind === 'construction' ? 2 : 1.2}
              strokeDasharray={constructionValid ? undefined : '5 4'}
              opacity={item.kind === 'construction' ? 1 : 0.75}
            />
          ) : null}

          {/* 辅助线（淡化虚点线参照） */}
          {showAll
            ? guideItems.map((g) => {
                const line = results[g.id]?.guideLine ?? (g.guideLine ? { kind: 'line' as const, p0: g.guideLine.p0, p1: g.guideLine.p1 } : null);
                if (!line) return null;
                const sp0 = toScreen(line.p0, view);
                const sp1 = toScreen(line.p1, view);
                return (
                  <line
                    key={g.id}
                    x1={sp0.x}
                    y1={sp0.y}
                    x2={sp1.x}
                    y2={sp1.y}
                    stroke={g.color ?? '#c084fc'}
                    strokeWidth={1.2}
                    strokeDasharray="6 3 1.5 3"
                    opacity={0.65}
                  />
                );
              })
            : null}

          {/* 其他可见钢筋组（淡化参照） */}
          {showAll
            ? otherRebarItems.map((other) => {
                const rebars = results[other.id]?.rebars;
                if (!rebars?.length) return null;
                return (
                  <g key={other.id} opacity={0.28}>
                    {rebars.map((r, i) => (
                      <path
                        key={i}
                        d={chainToScreenPath(r.chain, view)}
                        fill="none"
                        stroke={other.color ?? '#94a3b8'}
                        strokeWidth={Math.max(1, r.diameter * view.scale)}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    ))}
                  </g>
                );
              })
            : null}

          {/* 当前对象的输出钢筋 */}
          {currentRebars.length ? (
            <g opacity={highlight ? 0.45 : 1}>
              {currentRebars.map((r, i) => (
                <path
                  key={i}
                  d={chainToScreenPath(r.chain, view)}
                  fill="none"
                  stroke={currentValid ? item.color ?? '#f97316' : '#ef4444'}
                  strokeWidth={Math.max(1.4, r.diameter * view.scale)}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray={currentValid ? undefined : '5 4'}
                />
              ))}
            </g>
          ) : null}

          {/* 当前选中节点的实时几何高亮与段落游标 */}
          {highlight ? (
            <g className="preview-highlight">
              {highlight.rebarPath && highlight.rebarPath.curves.length ? (
                <>
                  <path
                    d={chainToScreenPath(
                      { curves: highlight.rebarPath.curves, closed: highlight.rebarPath.closed },
                      view,
                    )}
                    fill="none"
                    stroke={colors.pathGold}
                    strokeWidth={Math.max(5, highlight.rebarPath.diameter * view.scale + 4)}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    opacity={0.22}
                  />
                  <path
                    d={chainToScreenPath(
                      { curves: highlight.rebarPath.curves, closed: highlight.rebarPath.closed },
                      view,
                    )}
                    fill="none"
                    stroke={colors.pathGold}
                    strokeWidth={Math.max(2, highlight.rebarPath.diameter * view.scale)}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </>
              ) : null}

              {highlight.addedCurves?.length ? (
                <path
                  d={chainToScreenPath({ curves: highlight.addedCurves, closed: false }, view)}
                  fill="none"
                  stroke={colors.highlight}
                  strokeWidth={Math.max(2.6, (highlight.rebarPath?.diameter ?? 16) * view.scale + 1)}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ) : null}

              {highlight.chains.map((entry, idx) => (
                <g key={idx}>
                  <path
                    d={chainToScreenPath(entry.chain, view)}
                    fill="none"
                    stroke={colors.highlight}
                    strokeWidth={Math.max(5, (entry.diameter ?? 12) * view.scale + 4)}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    opacity={0.2}
                  />
                  <path
                    d={chainToScreenPath(entry.chain, view)}
                    fill="none"
                    stroke={colors.highlight}
                    strokeWidth={Math.max(2, (entry.diameter ?? 12) * view.scale)}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </g>
              ))}

              {highlight.points.map((pt, idx) => {
                const sp = toScreen(pt, view);
                return (
                  <g key={idx} transform={`translate(${sp.x}, ${sp.y})`}>
                    <circle r={6} fill={colors.highlight} opacity={0.25} />
                    <circle r={3.2} fill={colors.cursorFill} stroke={colors.highlight} strokeWidth={1.8} />
                  </g>
                );
              })}

              {/* 段落游标末端点 + 前进方向箭头（固定屏幕像素尺寸，缩放不变形） */}
              {highlight.rebarPath
                ? (() => {
                    const rp = highlight.rebarPath;
                    const p = toScreen(rp.endPoint, view);
                    const tl = Math.hypot(rp.tangent.x, rp.tangent.y) || 1;
                    // 注意 SVG 屏幕 Y 轴向下，切向 Y 取反
                    const dx = rp.tangent.x / tl;
                    const dy = -rp.tangent.y / tl;
                    const arrowLen = 24;
                    const tipX = p.x + dx * arrowLen;
                    const tipY = p.y + dy * arrowLen;
                    const headLen = 7;
                    const wing = 4;
                    const baseX = tipX - dx * headLen;
                    const baseY = tipY - dy * headLen;
                    const lx = baseX - dy * wing;
                    const ly = baseY + dx * wing;
                    const rx = baseX + dy * wing;
                    const ry = baseY - dx * wing;
                    return (
                      <g className="preview-cursor">
                        <line
                          x1={p.x}
                          y1={p.y}
                          x2={tipX}
                          y2={tipY}
                          stroke={colors.highlight}
                          strokeWidth={2}
                          strokeLinecap="round"
                        />
                        <polygon
                          points={`${tipX},${tipY} ${lx},${ly} ${rx},${ry}`}
                          fill={colors.highlight}
                        />
                        <circle cx={p.x} cy={p.y} r={6} fill={colors.highlight} opacity={0.25} />
                        <circle
                          cx={p.x}
                          cy={p.y}
                          r={3.4}
                          fill={colors.cursorFill}
                          stroke={colors.highlight}
                          strokeWidth={2}
                        />
                      </g>
                    );
                  })()
                : null}
            </g>
          ) : null}

          {!bbox ? (
            <text
              x={size.w / 2}
              y={size.h / 2}
              textAnchor="middle"
              fill={colors.empty}
              fontSize={11.5}
            >
              暂无可预览几何
            </text>
          ) : null}
        </svg>
      </div>

      <div className="preview-foot" title={footerText}>
        {footerText}
      </div>
    </div>
  );
}
