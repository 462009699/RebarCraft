import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Rebar, Vec2 } from '../model';
import { bboxOfLoop, bboxOfPoints, bboxOfRebars } from '../geometry';
import { chainToScreenPath, loopToScreenPath, toScreen, toWorld, type View } from '../path';
import { useAppStore, type CanvasTool } from '../store';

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

function snapCoord(val: number, step: number): number {
  return Math.round(Math.round(val / step) * step * 1000) / 1000;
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
  const canvasTool = useAppStore((s) => s.canvasTool);
  const setCanvasTool = useAppStore((s) => s.setCanvasTool);
  const updateSimpleContourVertices = useAppStore((s) => s.updateSimpleContourVertices);
  const insertSimpleContourVertex = useAppStore((s) => s.insertSimpleContourVertex);
  const removeSimpleContourVertex = useAppStore((s) => s.removeSimpleContourVertex);
  const addSimpleTestRebar = useAppStore((s) => s.addSimpleTestRebar);
  const updateSimpleRebar = useAppStore((s) => s.updateSimpleRebar);
  const insertSimpleRebarVertex = useAppStore((s) => s.insertSimpleRebarVertex);
  const removeSimpleRebarVertex = useAppStore((s) => s.removeSimpleRebarVertex);
  const addGuideLine = useAppStore((s) => s.addGuideLine);
  const updateGuideLine = useAppStore((s) => s.updateGuideLine);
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
  const [hoveredVertexIdx, setHoveredVertexIdx] = useState<number | null>(null);
  const [drawPreview, setDrawPreview] = useState<{
    tool: Exclude<CanvasTool, 'select'>;
    start: Vec2;
    end: Vec2;
  } | null>(null);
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

  const dragVertexRef = useRef<{
    pointerId: number;
    kind: 'contour' | 'rebar' | 'guide';
    itemId: string;
    vertexIndex: number;
    baseVertices: Vec2[];
    startClientX: number;
    startClientY: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
  } | null>(null);

  const dragAxisGuideRef = useRef<{
    pointerId: number;
    itemId: string;
    mode: 'horizontal' | 'vertical';
    startClientX: number;
    startClientY: number;
    startVal: number;
    lastVal: number;
  } | null>(null);

  const drawDragRef = useRef<{
    pointerId: number;
    tool: Exclude<CanvasTool, 'select'>;
    start: Vec2;
    end: Vec2;
  } | null>(null);

  useEffect(() => {
    if (canvasTool === 'select') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        drawDragRef.current = null;
        setDrawPreview(null);
        setCanvasTool('select');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canvasTool, setCanvasTool]);

  const constructionItem = items.find((i) => i.kind === 'construction');
  const construction = constructionItem
    ? results[constructionItem.id]?.construction
    : undefined;
  const constructionValid = constructionItem
    ? results[constructionItem.id]?.valid !== false
    : false;

  const guideItems = useMemo(
    () => items.filter((i) => i.kind === 'guide' && i.visible),
    [items],
  );

  const groups = useMemo(
    () => items.filter((i) => i.kind === 'rebar' && i.visible),
    [items],
  );

  const editableShape = useMemo(() => {
    const activeItem = items.find((i) => i.id === selectedItemId && i.visible);
    if (!activeItem) return null;
    if (
      activeItem.kind === 'guide' &&
      activeItem.guideLine &&
      (activeItem.guideLine.mode ?? 'segment') === 'segment'
    ) {
      return {
        kind: 'guide' as const,
        itemId: activeItem.id,
        vertices: [activeItem.guideLine.p0, activeItem.guideLine.p1],
        closed: false,
        allowInsertDelete: false,
        color: activeItem.color ?? '#c084fc',
      };
    }
    if (appMode === 'capbeam' && capBeamEditing) return null;
    if (activeItem.kind === 'construction' && activeItem.simpleContour) {
      return {
        kind: 'contour' as const,
        itemId: activeItem.id,
        vertices: activeItem.simpleContour.vertices,
        closed: true,
        allowInsertDelete: true,
        color: '#60a5fa',
      };
    }
    if (activeItem.kind === 'rebar' && activeItem.simpleRebar) {
      return {
        kind: 'rebar' as const,
        itemId: activeItem.id,
        vertices: activeItem.simpleRebar.vertices,
        closed: Boolean(
          activeItem.simpleRebar.closed && activeItem.simpleRebar.vertices.length >= 3,
        ),
        allowInsertDelete: true,
        color: activeItem.color ?? '#f97316',
      };
    }
    return null;
  }, [appMode, capBeamEditing, items, selectedItemId]);

  const controlPoints = useMemo(() => {
    const activeItem = items.find((i) => i.id === selectedItemId && i.visible);
    if (!activeItem || activeItem.simpleContour || activeItem.simpleRebar || activeItem.guideLine) {
      return [];
    }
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
    if (constructionItem?.visible && constructionItem.simpleContour?.vertices.length) {
      box = mergeBox(box, bboxOfPoints(constructionItem.simpleContour.vertices));
    }
    for (const g of guideItems) {
      if (g.guideLine && (g.guideLine.mode ?? 'segment') === 'segment') {
        box = mergeBox(box, bboxOfPoints([g.guideLine.p0, g.guideLine.p1]));
      }
    }
    for (const item of groups) {
      const rebars = results[item.id]?.rebars;
      if (rebars?.length) box = mergeBox(box, bboxOfRebars(rebars));
      if (item.simpleRebar?.vertices.length) {
        box = mergeBox(box, bboxOfPoints(item.simpleRebar.vertices));
      }
    }
    if (controlPoints.length) {
      box = mergeBox(
        box,
        bboxOfPoints(controlPoints.map((cp) => ({ x: cp.x, y: cp.y }))),
      );
    }
    return box;
  }, [constructionItem, construction, guideItems, groups, results, controlPoints]);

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

  const clientToSnappedWorld = (clientX: number, clientY: number, step: number): Vec2 => {
    const rect = svgRef.current?.getBoundingClientRect();
    const sx = rect ? clientX - rect.left : clientX;
    const sy = rect ? clientY - rect.top : clientY;
    const w = toWorld({ x: sx, y: sy }, view);
    return { x: snapCoord(w.x, step), y: snapCoord(w.y, step) };
  };

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button === 0 && canvasTool !== 'select') {
      const step = e.shiftKey ? 50 : e.altKey ? 1 : 10;
      const start = clientToSnappedWorld(e.clientX, e.clientY, step);
      e.currentTarget.setPointerCapture(e.pointerId);
      const drag = { pointerId: e.pointerId, tool: canvasTool, start, end: start };
      drawDragRef.current = drag;
      setDrawPreview({ tool: canvasTool, start, end: start });
      return;
    }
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
    const da = dragAxisGuideRef.current;
    if (da && da.pointerId === e.pointerId) {
      const snap = e.shiftKey ? 50 : e.altKey ? 1 : 10;
      const rawVal =
        da.mode === 'horizontal'
          ? da.startVal - (e.clientY - da.startClientY) / view.scale
          : da.startVal + (e.clientX - da.startClientX) / view.scale;
      const nextVal = snapCoord(rawVal, snap);
      if (nextVal !== da.lastVal) {
        da.lastVal = nextVal;
        updateGuideLine(da.itemId, { value: nextVal });
      }
      return;
    }

    const dv = dragVertexRef.current;
    if (dv && dv.pointerId === e.pointerId) {
      const rawX = dv.startX + (e.clientX - dv.startClientX) / view.scale;
      const rawY = dv.startY - (e.clientY - dv.startClientY) / view.scale;
      const snap = e.shiftKey ? 50 : e.altKey ? 1 : 10;
      const nextX = snapCoord(rawX, snap);
      const nextY = snapCoord(rawY, snap);
      if (nextX !== dv.lastX || nextY !== dv.lastY) {
        dv.lastX = nextX;
        dv.lastY = nextY;
        const nextVerts = dv.baseVertices.map((v, idx) =>
          idx === dv.vertexIndex ? { x: nextX, y: nextY } : v,
        );
        dv.baseVertices = nextVerts;
        if (dv.kind === 'contour') {
          updateSimpleContourVertices(dv.itemId, nextVerts);
        } else if (dv.kind === 'guide') {
          updateGuideLine(
            dv.itemId,
            dv.vertexIndex === 0
              ? { p0: { x: nextX, y: nextY } }
              : { p1: { x: nextX, y: nextY } },
          );
        } else {
          updateSimpleRebar(dv.itemId, { vertices: nextVerts });
        }
      }
      return;
    }

    const dp = dragPointRef.current;
    if (dp && dp.pointerId === e.pointerId) {
      const rawX = dp.startX + (e.clientX - dp.startClientX) / view.scale;
      const rawY = dp.startY - (e.clientY - dp.startClientY) / view.scale;
      const snap = e.shiftKey ? 10 : dp.step > 0 ? dp.step : 1;
      const nextX = snapCoord(rawX, snap);
      const nextY = snapCoord(rawY, snap);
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

    const dd = drawDragRef.current;
    if (dd && dd.pointerId === e.pointerId) {
      const step = e.shiftKey ? 50 : e.altKey ? 1 : 10;
      const end = clientToSnappedWorld(e.clientX, e.clientY, step);
      dd.end = end;
      setDrawPreview({ tool: dd.tool, start: dd.start, end });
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
    if (dragAxisGuideRef.current?.pointerId === e.pointerId) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore if already released
      }
      dragAxisGuideRef.current = null;
      setDraggingKey(null);
      return;
    }

    if (dragVertexRef.current?.pointerId === e.pointerId) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore if already released
      }
      dragVertexRef.current = null;
      setDraggingKey(null);
      return;
    }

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

    if (drawDragRef.current?.pointerId === e.pointerId) {
      const { tool, start, end } = drawDragRef.current;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore if already released
      }
      drawDragRef.current = null;
      setDrawPreview(null);
      if (tool === 'drawContour') {
        const dx = Math.abs(end.x - start.x);
        const dy = Math.abs(end.y - start.y);
        if (dx >= 20 && dy >= 20 && constructionItem) {
          const minX = Math.min(start.x, end.x);
          const maxX = Math.max(start.x, end.x);
          const minY = Math.min(start.y, end.y);
          const maxY = Math.max(start.y, end.y);
          updateSimpleContourVertices(constructionItem.id, [
            { x: minX, y: minY },
            { x: maxX, y: minY },
            { x: maxX, y: maxY },
            { x: minX, y: maxY },
          ]);
          selectItem(constructionItem.id);
        }
      } else if (tool === 'drawRebar') {
        if (Math.hypot(end.x - start.x, end.y - start.y) >= 20) {
          addSimpleTestRebar([start, end]);
        }
      } else if (tool === 'drawGuide') {
        if (Math.hypot(end.x - start.x, end.y - start.y) >= 10) {
          addGuideLine(start, end);
        }
      }
      setCanvasTool('select');
      return;
    }

    if (panRef.current?.id === e.pointerId) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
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

  const edgeMidpoints = useMemo(() => {
    if (!editableShape || !editableShape.allowInsertDelete) return [];
    const verts = editableShape.vertices;
    const list: Array<{ afterIndex: number; point: Vec2 }> = [];
    const edgeCount = editableShape.closed ? verts.length : Math.max(0, verts.length - 1);
    for (let i = 0; i < edgeCount; i++) {
      const a = verts[i];
      const b = verts[(i + 1) % verts.length];
      list.push({
        afterIndex: i,
        point: {
          x: Math.round(((a.x + b.x) / 2) * 100) / 100,
          y: Math.round(((a.y + b.y) / 2) * 100) / 100,
        },
      });
    }
    return list;
  }, [editableShape]);

  const showDrawTools =
    appMode === 'free' ||
    appMode === 'library' ||
    Boolean(appMode === 'capbeam' && capBeamEditing);

  const selectedItem = items.find((i) => i.id === selectedItemId);
  const selectedAxisGuideMode =
    selectedItem?.kind === 'guide' && selectedItem.guideLine
      ? selectedItem.guideLine.mode ?? 'segment'
      : null;

  const hintText =
    canvasTool === 'drawContour'
      ? '在画布上按住左键拖拽出矩形外轮廓（Esc 取消）'
      : canvasTool === 'drawGuide'
        ? '在画布上按住左键拖拽绘制直线辅助线（Shift 50mm / Alt 1mm，Esc 取消）'
        : canvasTool === 'drawRebar'
          ? '在画布上按住左键拖拽生成测试钢筋（Esc 取消）'
          : selectedAxisGuideMode === 'horizontal'
            ? '滚轮缩放 · 按住水平辅助线上下拖动调整 Y 坐标（Shift 50mm / Alt 1mm）'
            : selectedAxisGuideMode === 'vertical'
              ? '滚轮缩放 · 按住竖直辅助线左右拖动调整 X 坐标（Shift 50mm / Alt 1mm）'
              : editableShape?.kind === 'guide'
                ? '滚轮缩放 · 拖拽辅助线两端点 P1/P2 调整位置（Shift 50mm / Alt 1mm）'
                : editableShape
                  ? '滚轮缩放 · 拖拽顶点调整形状 · 点边中点 + 增加顶点 · 右键顶点删除（Shift 50mm / Alt 1mm）'
                  : '滚轮缩放 · 空白拖拽平移 · 拖拽控制点调参（Shift 10mm 步进）';

  return (
    <div className="canvas-wrap" ref={wrapRef}>
      <div className="canvas-toolbar">
        <span className="canvas-title">图形视图</span>
        {showDrawTools ? (
          <div className="canvas-tool-group" role="group" aria-label="画布工具">
            <button
              type="button"
              className={`canvas-tool-btn ${canvasTool === 'select' ? 'is-active' : ''}`}
              onClick={() => setCanvasTool('select')}
            >
              选择/拖拽
            </button>
            {appMode === 'free' || appMode === 'library' ? (
              <button
                type="button"
                className={`canvas-tool-btn ${canvasTool === 'drawContour' ? 'is-active' : ''}`}
                onClick={() => setCanvasTool(canvasTool === 'drawContour' ? 'select' : 'drawContour')}
                title="在画布上拖出新的矩形外轮廓"
              >
                拖绘外轮廓
              </button>
            ) : null}
            <button
              type="button"
              className={`canvas-tool-btn ${canvasTool === 'drawGuide' ? 'is-active' : ''}`}
              onClick={() => setCanvasTool(canvasTool === 'drawGuide' ? 'select' : 'drawGuide')}
              title="在画布上拖出一条直线辅助线，供节点图引用"
            >
              拖绘辅助线
            </button>
            {appMode === 'library' ? (
              <button
                type="button"
                className={`canvas-tool-btn ${canvasTool === 'drawRebar' ? 'is-active' : ''}`}
                onClick={() => setCanvasTool(canvasTool === 'drawRebar' ? 'select' : 'drawRebar')}
                title="在画布上拖出一条新的测试参考钢筋"
              >
                拖绘测试钢筋
              </button>
            ) : null}
          </div>
        ) : null}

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
          <span className="canvas-hint">{hintText}</span>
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
        className={`canvas-svg ${canvasTool !== 'select' ? 'is-drawing' : ''}`}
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
          <g>
            <path
              d={constructionPath}
              className="construction-shape"
              fill={constructionValid ? 'rgba(96,165,250,0.10)' : 'rgba(239,68,68,0.08)'}
              stroke={constructionValid ? '#60a5fa' : '#ef4444'}
              strokeWidth={selectedItemId === constructionItem?.id ? 3 : 2}
              strokeDasharray={constructionValid ? undefined : '7 5'}
              pointerEvents="none"
            />
            {/* 命中层：只有轮廓线本身可点选，轮廓内的填充区域不再拦截钢筋的点击 */}
            <path
              d={constructionPath}
              fill="none"
              stroke="transparent"
              strokeWidth={12}
              strokeLinejoin="round"
              style={{ cursor: canvasTool === 'select' ? 'pointer' : undefined }}
              onPointerDown={(e) => {
                if (canvasTool !== 'select') return;
                e.stopPropagation();
              }}
              onClick={(e) => {
                if (canvasTool !== 'select') return;
                e.stopPropagation();
                if (constructionItem) selectItem(constructionItem.id);
              }}
            >
              <title>外轮廓 · 点击轮廓线选中</title>
            </path>
          </g>
        ) : null}

        {guideItems.map((item) => {
          if (!item.guideLine) return null;
          const res = results[item.id];
          const valid = res?.valid !== false;
          const color = valid ? item.color ?? '#c084fc' : '#ef4444';
          const isSelected = item.id === selectedItemId;
          const mode = item.guideLine.mode ?? 'segment';

          if (mode === 'horizontal' || mode === 'vertical') {
            const axisVal = Number.isFinite(item.guideLine.value)
              ? Number(item.guideLine.value)
              : mode === 'horizontal'
                ? item.guideLine.p0.y
                : item.guideLine.p0.x;
            const sp =
              mode === 'horizontal'
                ? toScreen({ x: 0, y: axisVal }, view)
                : toScreen({ x: axisVal, y: 0 }, view);
            const x1 = mode === 'horizontal' ? 0 : sp.x;
            const y1 = mode === 'horizontal' ? sp.y : 0;
            const x2 = mode === 'horizontal' ? size.w : sp.x;
            const y2 = mode === 'horizontal' ? sp.y : size.h;
            const labelX = mode === 'horizontal' ? Math.max(16, Math.min(size.w - 140, 22)) : sp.x + 8;
            const labelY = mode === 'horizontal' ? sp.y - 7 : Math.max(54, Math.min(size.h - 20, 62));
            const axisText = `${item.name} (${mode === 'horizontal' ? 'Y' : 'X'} = ${Math.round(axisVal)})`;
            const isDraggingThis = draggingKey === `axis:${item.id}`;
            return (
              <g key={item.id} className="guide-line-group">
                {isSelected || isDraggingThis ? (
                  <line
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke={color}
                    strokeWidth={10}
                    opacity={isDraggingThis ? 0.28 : 0.18}
                    pointerEvents="none"
                  />
                ) : null}
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke="transparent"
                  strokeWidth={14}
                  style={{
                    cursor:
                      canvasTool !== 'select'
                        ? undefined
                        : mode === 'horizontal'
                          ? 'ns-resize'
                          : 'ew-resize',
                  }}
                  onPointerDown={(e) => {
                    if (canvasTool !== 'select' || e.button !== 0) return;
                    e.stopPropagation();
                    selectItem(item.id);
                    svgRef.current?.setPointerCapture(e.pointerId);
                    dragAxisGuideRef.current = {
                      pointerId: e.pointerId,
                      itemId: item.id,
                      mode,
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      startVal: axisVal,
                      lastVal: axisVal,
                    };
                    setDraggingKey(`axis:${item.id}`);
                  }}
                >
                  <title>{`${axisText} · 拖拽移动`}</title>
                </line>
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={color}
                  strokeWidth={isSelected || isDraggingThis ? 2.2 : 1.5}
                  strokeDasharray="10 4 2 4"
                  pointerEvents="none"
                />
                <text
                  x={labelX}
                  y={labelY}
                  className="control-point-label"
                  fill={isSelected || isDraggingThis ? color : canvasColors.label}
                  pointerEvents="none"
                >
                  {axisText}
                </text>
              </g>
            );
          }

          const sp0 = toScreen(item.guideLine.p0, view);
          const sp1 = toScreen(item.guideLine.p1, view);
          const mx = (sp0.x + sp1.x) / 2;
          const my = (sp0.y + sp1.y) / 2;
          const len = Math.hypot(
            item.guideLine.p1.x - item.guideLine.p0.x,
            item.guideLine.p1.y - item.guideLine.p0.y,
          );
          return (
            <g key={item.id} className="guide-line-group">
              {isSelected ? (
                <line
                  x1={sp0.x}
                  y1={sp0.y}
                  x2={sp1.x}
                  y2={sp1.y}
                  stroke={color}
                  strokeWidth={9}
                  strokeLinecap="round"
                  opacity={0.18}
                  pointerEvents="none"
                />
              ) : null}
              <line
                x1={sp0.x}
                y1={sp0.y}
                x2={sp1.x}
                y2={sp1.y}
                stroke="transparent"
                strokeWidth={12}
                style={{ cursor: canvasTool === 'select' ? 'pointer' : undefined }}
                onPointerDown={(e) => {
                  if (canvasTool !== 'select') return;
                  e.stopPropagation();
                }}
                onClick={(e) => {
                  if (canvasTool !== 'select') return;
                  e.stopPropagation();
                  selectItem(item.id);
                }}
              >
                <title>{`${item.name} · 辅助线 · 长 ${len.toFixed(0)} mm`}</title>
              </line>
              <line
                x1={sp0.x}
                y1={sp0.y}
                x2={sp1.x}
                y2={sp1.y}
                stroke={color}
                strokeWidth={isSelected ? 2.2 : 1.5}
                strokeDasharray="10 4 2 4"
                strokeLinecap="round"
                pointerEvents="none"
              />
              <circle cx={sp0.x} cy={sp0.y} r={3} fill={color} pointerEvents="none" />
              <circle cx={sp1.x} cy={sp1.y} r={3} fill={color} pointerEvents="none" />
              <text
                x={mx}
                y={my - 7}
                textAnchor="middle"
                className="control-point-label"
                fill={isSelected ? color : canvasColors.label}
                pointerEvents="none"
              >
                {item.name}
              </text>
            </g>
          );
        })}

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
                      stroke="#ef4444"
                      strokeWidth={Math.max(6, r.diameter * view.scale + 8)}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      opacity={0.32}
                      pointerEvents="none"
                    />
                  ))
                : null}
              {rebars.map((r, i) => (
                <RebarPath
                  key={i}
                  itemName={item.name}
                  color={item.id === selectedItemId ? '#ef4444' : item.color ?? '#f97316'}
                  rebar={r}
                  index={i}
                  view={view}
                  valid={valid}
                  interactive={canvasTool === 'select'}
                  onSelect={() => selectItem(item.id)}
                />
              ))}
            </g>
          );
        })}

        {editableShape && canvasTool === 'select' ? (
          <g className="vertex-edit-layer">
            {edgeMidpoints.map((mid) => {
              const sp = toScreen(mid.point, view);
              return (
                <g
                  key={`mid-${mid.afterIndex}`}
                  className="vertex-midpoint-handle"
                  transform={`translate(${sp.x}, ${sp.y})`}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    e.stopPropagation();
                    if (editableShape.kind === 'contour') {
                      insertSimpleContourVertex(editableShape.itemId, mid.afterIndex, mid.point);
                    } else {
                      insertSimpleRebarVertex(editableShape.itemId, mid.afterIndex, mid.point);
                    }
                  }}
                >
                  <circle r={10} fill="transparent" />
                  <circle
                    r={6.5}
                    fill={canvasColors.pointFill}
                    stroke={editableShape.color}
                    strokeWidth={1.3}
                    opacity={0.9}
                  />
                  <path
                    d="M -3 0 L 3 0 M 0 -3 L 0 3"
                    stroke={editableShape.color}
                    strokeWidth={1.4}
                    strokeLinecap="round"
                  />
                  <title>点击在此边中点插入顶点</title>
                </g>
              );
            })}

            {editableShape.vertices.map((v, idx) => {
              const key = `v:${editableShape.itemId}:${idx}`;
              const sp = toScreen(v, view);
              const isDragging = draggingKey === key;
              const isHovered = hoveredVertexIdx === idx;
              const prefix = editableShape.kind === 'guide' ? 'P' : 'V';
              const label =
                isDragging || isHovered
                  ? `${prefix}${idx + 1} (${Math.round(v.x)}, ${Math.round(v.y)})`
                  : `${prefix}${idx + 1}`;
              return (
                <g
                  key={key}
                  className={`control-point vertex-handle ${isDragging ? 'is-dragging' : ''}`}
                  transform={`translate(${sp.x}, ${sp.y})`}
                  onPointerEnter={() => setHoveredVertexIdx(idx)}
                  onPointerLeave={() => setHoveredVertexIdx((cur) => (cur === idx ? null : cur))}
                  onContextMenu={
                    editableShape.allowInsertDelete
                      ? (e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          if (editableShape.kind === 'contour') {
                            removeSimpleContourVertex(editableShape.itemId, idx);
                          } else if (editableShape.kind === 'rebar') {
                            removeSimpleRebarVertex(editableShape.itemId, idx);
                          }
                        }
                      : undefined
                  }
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    e.stopPropagation();
                    svgRef.current?.setPointerCapture(e.pointerId);
                    dragVertexRef.current = {
                      pointerId: e.pointerId,
                      kind: editableShape.kind,
                      itemId: editableShape.itemId,
                      vertexIndex: idx,
                      baseVertices: editableShape.vertices.map((pt) => ({ ...pt })),
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      startX: v.x,
                      startY: v.y,
                      lastX: v.x,
                      lastY: v.y,
                    };
                    setDraggingKey(key);
                  }}
                >
                  <circle r={13} fill="transparent" />
                  <circle
                    r={isDragging ? 8.5 : 7}
                    fill={editableShape.color}
                    opacity={isDragging ? 0.35 : 0.16}
                  />
                  <circle
                    r={isDragging ? 6 : 5}
                    fill={isDragging ? canvasColors.pointFillActive : canvasColors.pointFill}
                    stroke={editableShape.color}
                    strokeWidth={2.2}
                  />
                  <text
                    x={9}
                    y={-8}
                    className="control-point-label"
                    fill={isDragging || isHovered ? canvasColors.labelActive : canvasColors.label}
                  >
                    {label}
                  </text>
                  <title>
                    {editableShape.kind === 'guide'
                      ? `端点 P${idx + 1} (${Math.round(v.x)}, ${Math.round(v.y)}) · 拖拽移动`
                      : `顶点 V${idx + 1} (${Math.round(v.x)}, ${Math.round(v.y)}) · 拖拽移动 · 右键删除`}
                  </title>
                </g>
              );
            })}
          </g>
        ) : null}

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
                if (e.button !== 0 || canvasTool !== 'select') return;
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

        {drawPreview
          ? (() => {
              const s = toScreen(drawPreview.start, view);
              const e = toScreen(drawPreview.end, view);
              if (drawPreview.tool === 'drawContour') {
                const x = Math.min(s.x, e.x);
                const y = Math.min(s.y, e.y);
                const w = Math.abs(e.x - s.x);
                const h = Math.abs(e.y - s.y);
                const worldW = Math.round(Math.abs(drawPreview.end.x - drawPreview.start.x));
                const worldH = Math.round(Math.abs(drawPreview.end.y - drawPreview.start.y));
                return (
                  <g pointerEvents="none">
                    <rect
                      x={x}
                      y={y}
                      width={w}
                      height={h}
                      fill="rgba(56, 189, 248, 0.12)"
                      stroke="#38bdf8"
                      strokeWidth={2}
                      strokeDasharray="6 4"
                    />
                    <text
                      x={x + w / 2}
                      y={y - 8}
                      textAnchor="middle"
                      fill="#38bdf8"
                      fontSize={12}
                      fontWeight={600}
                    >
                      {worldW} × {worldH} mm
                    </text>
                  </g>
                );
              }
              const isGuide = drawPreview.tool === 'drawGuide';
              const strokeColor = isGuide ? '#c084fc' : '#f97316';
              const dx = drawPreview.end.x - drawPreview.start.x;
              const dy = drawPreview.end.y - drawPreview.start.y;
              const len = Math.round(Math.hypot(dx, dy));
              const angle = ((Math.atan2(dy, dx) * 180) / Math.PI).toFixed(1);
              return (
                <g pointerEvents="none">
                  <line
                    x1={s.x}
                    y1={s.y}
                    x2={e.x}
                    y2={e.y}
                    stroke={strokeColor}
                    strokeWidth={isGuide ? 2.2 : 3}
                    strokeDasharray={isGuide ? '10 4 2 4' : '6 4'}
                    strokeLinecap="round"
                  />
                  <circle cx={s.x} cy={s.y} r={4} fill={strokeColor} />
                  <circle cx={e.x} cy={e.y} r={4} fill={strokeColor} />
                  <text
                    x={(s.x + e.x) / 2}
                    y={(s.y + e.y) / 2 - 10}
                    textAnchor="middle"
                    fill={strokeColor}
                    fontSize={12}
                    fontWeight={600}
                  >
                    {isGuide ? `L = ${len} mm · ${angle}°` : `L = ${len} mm`}
                  </text>
                </g>
              );
            })()
          : null}

        {!constructionPath &&
        !guideItems.length &&
        !groups.some((g) => results[g.id]?.rebars?.length) &&
        !controlPoints.length ? (
          <text x={size.w / 2} y={size.h / 2} textAnchor="middle" fill={canvasColors.empty} fontSize={14}>
            还没有可显示的几何结果
          </text>
        ) : null}
      </svg>
    </div>
  );
}

function RebarPath({
  itemName,
  color,
  rebar,
  index,
  view,
  valid,
  interactive,
  onSelect,
}: {
  itemName: string;
  color: string;
  rebar: Rebar;
  index: number;
  view: View;
  valid: boolean;
  interactive: boolean;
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
      onPointerDown={(e) => {
        if (!interactive) return;
        e.stopPropagation();
      }}
      onClick={(e) => {
        if (!interactive) return;
        e.stopPropagation();
        onSelect();
      }}
    >
      <title>{`${itemName} · 第 ${index + 1} 根 · Ø${rebar.diameter}`}</title>
    </path>
  );
}
