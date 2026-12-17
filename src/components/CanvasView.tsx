import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Rebar, Vec2 } from '../model';
import { bboxOfLoop, bboxOfPoints, bboxOfRebars } from '../geometry';
import {
  applyMirrorChainToPoint,
  extractEditableSegments,
  formatGeometryTargetShortTag,
  getCandidateGeometryItems,
  getDirectTargetIds,
  getNodeMirrorChains,
  invertMirrorChainToPoint,
  summarizeSegmentParams,
  type EditableSegmentInfo,
  type MirrorAxisSegment,
} from '../directTargets';
import { evaluateImportPreview } from '../templatePreview';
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
  const selectedSegmentNodeId = useAppStore((s) => s.selectedSegmentNodeId);
  const geometryPickSession = useAppStore((s) => s.geometryPickSession);
  const selectItem = useAppStore((s) => s.selectItem);
  const selectSegmentNode = useAppStore((s) => s.selectSegmentNode);
  const updateNodeProps = useAppStore((s) => s.updateNodeProps);
  const updateNodeValues = useAppStore((s) => s.updateNodeValues);
  const updateNodeDirectTargets = useAppStore((s) => s.updateNodeDirectTargets);
  const startEditGeometryPick = useAppStore((s) => s.startEditGeometryPick);
  const pickGeometryTargetOnCanvas = useAppStore((s) => s.pickGeometryTargetOnCanvas);
  const selectAllGeometryPickTargets = useAppStore((s) => s.selectAllGeometryPickTargets);
  const setGeometryPickSlotIndex = useAppStore((s) => s.setGeometryPickSlotIndex);
  const setGeometryPickMultiSelect = useAppStore((s) => s.setGeometryPickMultiSelect);
  const removeGeometryPickTarget = useAppStore((s) => s.removeGeometryPickTarget);
  const confirmGeometryPickStep = useAppStore((s) => s.confirmGeometryPickStep);
  const cancelGeometryPick = useAppStore((s) => s.cancelGeometryPick);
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
  const [hoveredSegmentId, setHoveredSegmentId] = useState<string | null>(null);
  const [hoveredPickId, setHoveredPickId] = useState<string | null>(null);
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
    mirrorAxes: MirrorAxisSegment[];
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
    if (!geometryPickSession) {
      setHoveredPickId(null);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');
      if (e.key === 'Escape') {
        e.preventDefault();
        cancelGeometryPick();
      } else if (e.key === 'Enter' && !isInput) {
        e.preventDefault();
        confirmGeometryPickStep();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [geometryPickSession, cancelGeometryPick, confirmGeometryPickStep]);

  useEffect(() => {
    if (!selectedSegmentNodeId || geometryPickSession || canvasTool !== 'select') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        selectSegmentNode(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedSegmentNodeId, geometryPickSession, canvasTool, selectSegmentNode]);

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
    const activeResult = results[activeItem.id];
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
      mirrorAxes: MirrorAxisSegment[];
    }> = [];
    const activeNodeSet = activeResult?.activeNodeIds
      ? new Set(activeResult.activeNodeIds)
      : null;
    for (const node of activeItem.graph.nodes) {
      if (node.data.kind !== 'param.point' || node.data.props.exposed === false) continue;
      if (
        activeNodeSet &&
        !activeNodeSet.has(node.id) &&
        activeItem.graph.edges.some((e) => e.source === node.id)
      ) {
        continue;
      }
      const rawX = Number(node.data.props.x ?? 0);
      const rawY = Number(node.data.props.y ?? 0);
      if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) continue;
      const chains =
        activeItem.kind === 'rebar'
          ? getNodeMirrorChains(activeItem, activeResult, node.id)
          : [[]];
      const baseLabel = String(node.data.props.label ?? '控制点');
      const placed: Vec2[] = [];
      chains.forEach((axes, copyIdx) => {
        let pos: Vec2 = { x: rawX, y: rawY };
        if (axes.length) {
          try {
            pos = applyMirrorChainToPoint(pos, axes);
          } catch {
            return;
          }
        }
        // 避免对称轴上的控制点重复绘制两个完全重合的手柄
        if (placed.some((p) => Math.hypot(p.x - pos.x, p.y - pos.y) < 1)) return;
        placed.push(pos);
        list.push({
          key: copyIdx === 0 ? `${activeItem.id}:${node.id}` : `${activeItem.id}:${node.id}:m${copyIdx}`,
          itemId: activeItem.id,
          nodeId: node.id,
          label: chains.length > 1 && axes.length > 0 ? `${baseLabel} (镜像)` : baseLabel,
          x: pos.x,
          y: pos.y,
          step: Number(node.data.props.step ?? 1),
          color,
          selected: true,
          mirrorAxes: axes,
        });
      });
    }
    return list;
  }, [items, results, selectedItemId]);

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
      const displayX = dp.startX + (e.clientX - dp.startClientX) / view.scale;
      const displayY = dp.startY - (e.clientY - dp.startClientY) / view.scale;
      let paramPos: Vec2 = { x: displayX, y: displayY };
      if (dp.mirrorAxes.length) {
        try {
          paramPos = invertMirrorChainToPoint(paramPos, dp.mirrorAxes);
        } catch {
          // 轴线退化时直接按原坐标回写
        }
      }
      const snap = e.shiftKey ? 10 : dp.step > 0 ? dp.step : 1;
      const nextX = snapCoord(paramPos.x, snap);
      const nextY = snapCoord(paramPos.y, snap);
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

  const isPickMode = Boolean(geometryPickSession);

  const activePickAllowedKinds = useMemo(() => {
    if (!geometryPickSession) return [];
    if (geometryPickSession.mode === 'edit') return geometryPickSession.allowedKinds;
    return geometryPickSession.slots[geometryPickSession.activeSlotIndex]?.allowedKinds ?? [];
  }, [geometryPickSession]);

  const pickCandidates = useMemo(() => {
    if (!geometryPickSession) return [];
    return getCandidateGeometryItems(
      items,
      geometryPickSession.mode === 'edit' ? geometryPickSession.itemId : undefined,
      activePickAllowedKinds,
    );
  }, [geometryPickSession, items, activePickAllowedKinds]);

  const pickCandidateIdSet = useMemo(
    () => new Set(pickCandidates.map((c) => c.id)),
    [pickCandidates],
  );

  const activePickSelectedIds = useMemo(() => {
    if (!geometryPickSession) return new Set<string>();
    if (geometryPickSession.mode === 'edit') {
      return new Set(geometryPickSession.selectedIds);
    }
    const activeSlot = geometryPickSession.slots[geometryPickSession.activeSlotIndex];
    return new Set(activeSlot?.selectedIds ?? []);
  }, [geometryPickSession]);

  const importPreviewRebars = useMemo(() => {
    if (!geometryPickSession || geometryPickSession.mode !== 'import') return [];
    const activeSlot = geometryPickSession.slots[geometryPickSession.activeSlotIndex];
    if (!activeSlot) return [];
    const previewSlots = geometryPickSession.slots.map((slot, idx) => {
      if (idx !== geometryPickSession.activeSlotIndex) {
        return {
          slotKind: slot.slotKind,
          nodeId: slot.nodeId,
          portName: slot.portName,
          selectedIds: slot.selectedIds,
        };
      }
      if (hoveredPickId && pickCandidateIdSet.has(hoveredPickId)) {
        const ids =
          geometryPickSession.multiSelect && slot.variadic
            ? Array.from(new Set([...slot.selectedIds, hoveredPickId]))
            : [hoveredPickId];
        return {
          slotKind: slot.slotKind,
          nodeId: slot.nodeId,
          portName: slot.portName,
          selectedIds: ids,
        };
      }
      return {
        slotKind: slot.slotKind,
        nodeId: slot.nodeId,
        portName: slot.portName,
        selectedIds: slot.selectedIds,
      };
    });
    if (previewSlots.some((s) => !s.selectedIds.length)) return [];
    return evaluateImportPreview(
      geometryPickSession.template,
      previewSlots,
      items,
      construction,
    );
  }, [geometryPickSession, hoveredPickId, pickCandidateIdSet, items, construction]);

  const editableSegments = useMemo<EditableSegmentInfo[]>(() => {
    if (isPickMode || canvasTool !== 'select') return [];
    if (!selectedItem || !selectedItem.visible || selectedItem.kind !== 'rebar' || selectedItem.simpleRebar) {
      return [];
    }
    return extractEditableSegments(selectedItem, results[selectedItem.id]);
  }, [isPickMode, canvasTool, selectedItem, results]);

  const activeSegment = useMemo(
    () => editableSegments.find((s) => s.nodeId === selectedSegmentNodeId) ?? null,
    [editableSegments, selectedSegmentNodeId],
  );

  const activeSegmentNode = useMemo(() => {
    if (!selectedItem || !activeSegment) return undefined;
    return selectedItem.graph.nodes.find((n) => n.id === activeSegment.nodeId);
  }, [selectedItem, activeSegment]);

  // 合并屏幕位置重合的段落端点，避免多个端点重叠难以点选（同时支持对称镜像副本双侧点选）
  const segmentEndpointClusters = useMemo(() => {
    const clusters: Array<{
      key: string;
      point: Vec2;
      screen: Vec2;
      segments: Array<{ seg: EditableSegmentInfo; tangent: Vec2 | null }>;
    }> = [];
    const pushEndpoint = (
      seg: EditableSegmentInfo,
      endPoint: Vec2 | null,
      tangent: Vec2 | null,
      suffix: string,
    ) => {
      if (!endPoint) return;
      const sp = toScreen(endPoint, view);
      const found = clusters.find(
        (c) => Math.hypot(c.screen.x - sp.x, c.screen.y - sp.y) < 10,
      );
      if (found) {
        if (!found.segments.some((entry) => entry.seg.nodeId === seg.nodeId)) {
          found.segments.push({ seg, tangent });
        }
      } else {
        clusters.push({
          key: `${seg.nodeId}${suffix}`,
          point: endPoint,
          screen: sp,
          segments: [{ seg, tangent }],
        });
      }
    };
    for (const seg of editableSegments) {
      pushEndpoint(seg, seg.endPoint, seg.tangent, '');
      if (seg.extraCopies?.length) {
        seg.extraCopies.forEach((copy, idx) => {
          pushEndpoint(seg, copy.endPoint, copy.tangent, `:m${idx}`);
        });
      }
    }
    return clusters;
  }, [editableSegments, view]);

  const activeSegmentTargetIds = useMemo(() => {
    if (!activeSegment || !activeSegmentNode) return new Set<string>();
    const ids = new Set<string>();
    for (const ep of activeSegment.editablePorts) {
      if (ep.kind === 'geometry') {
        for (const id of getDirectTargetIds(activeSegmentNode, ep.port.name)) {
          ids.add(id);
        }
      }
    }
    return ids;
  }, [activeSegment, activeSegmentNode]);

  const selectedAxisGuideMode =
    selectedItem?.kind === 'guide' && selectedItem.guideLine
      ? selectedItem.guideLine.mode ?? 'segment'
      : null;

  const pickTargetKindLabel = useMemo(() => {
    if (!activePickAllowedKinds.length) return '目标几何';
    const names: string[] = [];
    if (activePickAllowedKinds.includes('construction')) names.push('轮廓');
    if (activePickAllowedKinds.includes('rebar')) names.push('钢筋');
    if (activePickAllowedKinds.includes('guide')) names.push('参考线');
    return names.join(' / ');
  }, [activePickAllowedKinds]);

  const hintText = isPickMode
    ? `请在图上点击${pickTargetKindLabel}（${
        geometryPickSession?.multiSelect ? '多选模式：点击增减，选好后按 Enter 或点完成' : '按住 Shift 可多选'
      } · Esc 取消）`
    : canvasTool === 'drawContour'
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
                  : editableSegments.length
                    ? '滚轮缩放 · 点击菱形端点或段落修改未连线参数/重选目标几何 · 拖拽控制点调参'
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

      {geometryPickSession ? (
        <div
          className="pick-hud"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="pick-hud-top">
            <span className="pick-hud-badge">
              {geometryPickSession.mode === 'import'
                ? `导入选目标 ${geometryPickSession.activeSlotIndex + 1}/${geometryPickSession.slots.length}`
                : '图上选取目标几何'}
            </span>
            <span className="pick-hud-title">
              {geometryPickSession.mode === 'import' ? (
                <>
                  <strong>{geometryPickSession.uniqueName}</strong> ·{' '}
                  {geometryPickSession.slots[geometryPickSession.activeSlotIndex]?.label}
                  {geometryPickSession.slots[geometryPickSession.activeSlotIndex]?.hint ? (
                    <span className="pick-hud-hint">
                      （大样参考：{geometryPickSession.slots[geometryPickSession.activeSlotIndex]?.hint}）
                    </span>
                  ) : null}
                </>
              ) : (
                geometryPickSession.label
              )}
            </span>
            <div className="pick-hud-actions">
              {(geometryPickSession.mode === 'edit'
                ? geometryPickSession.variadic
                : geometryPickSession.slots[geometryPickSession.activeSlotIndex]?.variadic) ? (
                <>
                  <button
                    type="button"
                    className={`ghost-button compact-button ${
                      geometryPickSession.multiSelect ? 'is-active' : ''
                    }`}
                    onClick={() => setGeometryPickMultiSelect(!geometryPickSession.multiSelect)}
                    title="开启后可连续点选多个目标（也可按住 Shift 多选）"
                  >
                    {geometryPickSession.multiSelect ? '多选中 ✓' : '多选'}
                  </button>
                  {geometryPickSession.multiSelect && pickCandidates.length > 1 ? (
                    <button
                      type="button"
                      className="ghost-button compact-button"
                      onClick={selectAllGeometryPickTargets}
                      title="一键选中全部可选目标"
                    >
                      全选
                    </button>
                  ) : null}
                </>
              ) : null}
              {(geometryPickSession.multiSelect ||
                (geometryPickSession.mode === 'import' &&
                  (geometryPickSession.slots[geometryPickSession.activeSlotIndex]?.selectedIds.length ?? 0) > 0) ||
                (geometryPickSession.mode === 'edit' && geometryPickSession.selectedIds.length > 0)) ? (
                <button
                  type="button"
                  className="primary-cta-btn compact-cta"
                  onClick={confirmGeometryPickStep}
                >
                  {geometryPickSession.mode === 'import'
                    ? geometryPickSession.slots.every(
                        (s, idx) =>
                          idx === geometryPickSession.activeSlotIndex
                            ? s.selectedIds.length > 0
                            : s.selectedIds.length > 0,
                      )
                      ? '完成导入'
                      : '下一步'
                    : '完成'}
                </button>
              ) : null}
              <button
                type="button"
                className="ghost-button compact-button"
                onClick={cancelGeometryPick}
              >
                取消 (Esc)
              </button>
            </div>
          </div>

          {geometryPickSession.mode === 'import' && geometryPickSession.slots.length > 1 ? (
            <div className="pick-hud-steps">
              {geometryPickSession.slots.map((slot, idx) => {
                const isActive = idx === geometryPickSession.activeSlotIndex;
                const filled = slot.selectedIds.length > 0;
                const names = slot.selectedIds
                  .map((id) => items.find((i) => i.id === id)?.name)
                  .filter(Boolean)
                  .join('、');
                return (
                  <button
                    key={`${slot.nodeId}:${slot.portName}`}
                    type="button"
                    className={`pick-step-pill ${isActive ? 'is-active' : ''} ${
                      filled ? 'is-filled' : ''
                    }`}
                    onClick={() => setGeometryPickSlotIndex(idx)}
                  >
                    <span>
                      {idx + 1}. {slot.label}
                    </span>
                    {filled ? <span className="pick-step-val">✓ {names}</span> : null}
                  </button>
                );
              })}
            </div>
          ) : null}

          <div className="pick-hud-row">
            <span className="pick-hud-sub">点击图上{pickTargetKindLabel}，或快捷点选：</span>
            <div className="pick-quick-chips">
              {pickCandidates.map((cand) => {
                const selected = activePickSelectedIds.has(cand.id);
                return (
                  <button
                    key={cand.id}
                    type="button"
                    className={`pick-cand-chip ${selected ? 'is-selected' : ''} ${
                      hoveredPickId === cand.id ? 'is-hovered' : ''
                    }`}
                    onMouseEnter={() => setHoveredPickId(cand.id)}
                    onMouseLeave={() => setHoveredPickId((cur) => (cur === cand.id ? null : cur))}
                    onClick={(e) => {
                      if (selected && geometryPickSession.multiSelect) {
                        removeGeometryPickTarget(
                          geometryPickSession.mode === 'import'
                            ? geometryPickSession.activeSlotIndex
                            : 0,
                          cand.id,
                        );
                      } else {
                        pickGeometryTargetOnCanvas(cand.id, { toggle: e.shiftKey });
                      }
                    }}
                  >
                    <span className={`node-direct-tag kind-${cand.kind}`}>
                      {formatGeometryTargetShortTag(cand)}
                    </span>
                    <span>{cand.name}</span>
                    {selected ? <span className="pick-cand-x">✓</span> : null}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}

      <svg
        ref={svgRef}
        className={`canvas-svg ${canvasTool !== 'select' ? 'is-drawing' : ''} ${
          isPickMode ? 'is-picking' : ''
        }`}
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

        {constructionPath && constructionItem ? (
          (() => {
            const pickable = isPickMode && pickCandidateIdSet.has(constructionItem.id);
            const pickHovered = pickable && hoveredPickId === constructionItem.id;
            const pickSelected = pickable && activePickSelectedIds.has(constructionItem.id);
            const segTargetHighlight = !isPickMode && activeSegmentTargetIds.has(constructionItem.id);
            return (
              <g>
                {pickHovered || pickSelected || segTargetHighlight ? (
                  <path
                    d={constructionPath}
                    fill="none"
                    stroke={pickSelected ? '#22c55e' : '#38bdf8'}
                    strokeWidth={pickHovered || pickSelected ? 10 : 7}
                    strokeLinejoin="round"
                    opacity={pickHovered || pickSelected ? 0.35 : 0.22}
                    pointerEvents="none"
                  />
                ) : null}
                <path
                  d={constructionPath}
                  className="construction-shape"
                  fill={constructionValid ? 'rgba(96,165,250,0.10)' : 'rgba(239,68,68,0.08)'}
                  stroke={
                    pickSelected
                      ? '#22c55e'
                      : pickHovered
                        ? '#38bdf8'
                        : constructionValid
                          ? '#60a5fa'
                          : '#ef4444'
                  }
                  strokeWidth={
                    pickHovered || pickSelected
                      ? 3.5
                      : selectedItemId === constructionItem.id
                        ? 3
                        : 2
                  }
                  strokeDasharray={constructionValid ? undefined : '7 5'}
                  pointerEvents="none"
                />
                {/* 命中层：只有轮廓线本身可点选，轮廓内的填充区域不再拦截钢筋的点击 */}
                <path
                  d={constructionPath}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={pickable ? 16 : 12}
                  strokeLinejoin="round"
                  style={{
                    cursor: pickable
                      ? 'crosshair'
                      : canvasTool === 'select' && !isPickMode
                        ? 'pointer'
                        : undefined,
                    pointerEvents: isPickMode && !pickable ? 'none' : undefined,
                  }}
                  onPointerEnter={pickable ? () => setHoveredPickId(constructionItem.id) : undefined}
                  onPointerLeave={
                    pickable
                      ? () => setHoveredPickId((cur) => (cur === constructionItem.id ? null : cur))
                      : undefined
                  }
                  onPointerDown={(e) => {
                    if (canvasTool !== 'select') return;
                    e.stopPropagation();
                  }}
                  onClick={(e) => {
                    if (canvasTool !== 'select') return;
                    e.stopPropagation();
                    if (pickable) {
                      pickGeometryTargetOnCanvas(constructionItem.id, { toggle: e.shiftKey });
                    } else if (!isPickMode) {
                      selectItem(constructionItem.id);
                    }
                  }}
                >
                  <title>
                    {pickable
                      ? `点击选择目标轮廓：${constructionItem.name}`
                      : '外轮廓 · 点击轮廓线选中'}
                  </title>
                </path>
              </g>
            );
          })()
        ) : null}

        {guideItems.map((item) => {
          if (!item.guideLine) return null;
          const res = results[item.id];
          const valid = res?.valid !== false;
          const pickable = isPickMode && pickCandidateIdSet.has(item.id);
          const pickHovered = pickable && hoveredPickId === item.id;
          const pickSelected = pickable && activePickSelectedIds.has(item.id);
          const segTargetHighlight = !isPickMode && activeSegmentTargetIds.has(item.id);
          const color = pickSelected
            ? '#22c55e'
            : pickHovered
              ? '#38bdf8'
              : valid
                ? item.color ?? '#c084fc'
                : '#ef4444';
          const isSelected = !isPickMode && item.id === selectedItemId;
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
                {isSelected || isDraggingThis || pickHovered || pickSelected || segTargetHighlight ? (
                  <line
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke={segTargetHighlight ? '#38bdf8' : color}
                    strokeWidth={10}
                    opacity={pickHovered || pickSelected ? 0.34 : isDraggingThis ? 0.28 : 0.18}
                    pointerEvents="none"
                  />
                ) : null}
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke="transparent"
                  strokeWidth={pickable ? 18 : 14}
                  style={{
                    cursor: pickable
                      ? 'crosshair'
                      : canvasTool !== 'select' || isPickMode
                        ? undefined
                        : mode === 'horizontal'
                          ? 'ns-resize'
                          : 'ew-resize',
                    pointerEvents: isPickMode && !pickable ? 'none' : undefined,
                  }}
                  onPointerEnter={pickable ? () => setHoveredPickId(item.id) : undefined}
                  onPointerLeave={
                    pickable
                      ? () => setHoveredPickId((cur) => (cur === item.id ? null : cur))
                      : undefined
                  }
                  onPointerDown={(e) => {
                    if (canvasTool !== 'select' || e.button !== 0) return;
                    e.stopPropagation();
                    if (isPickMode) return;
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
                  onClick={(e) => {
                    if (!pickable) return;
                    e.stopPropagation();
                    pickGeometryTargetOnCanvas(item.id, { toggle: e.shiftKey });
                  }}
                >
                  <title>{pickable ? `点击选择目标参考线：${axisText}` : `${axisText} · 拖拽移动`}</title>
                </line>
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={color}
                  strokeWidth={isSelected || isDraggingThis || pickHovered || pickSelected ? 2.6 : 1.5}
                  strokeDasharray="10 4 2 4"
                  pointerEvents="none"
                />
                <text
                  x={labelX}
                  y={labelY}
                  className="control-point-label"
                  fill={isSelected || isDraggingThis || pickHovered || pickSelected ? color : canvasColors.label}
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
              {isSelected || pickHovered || pickSelected || segTargetHighlight ? (
                <line
                  x1={sp0.x}
                  y1={sp0.y}
                  x2={sp1.x}
                  y2={sp1.y}
                  stroke={segTargetHighlight ? '#38bdf8' : color}
                  strokeWidth={10}
                  strokeLinecap="round"
                  opacity={pickHovered || pickSelected ? 0.34 : 0.18}
                  pointerEvents="none"
                />
              ) : null}
              <line
                x1={sp0.x}
                y1={sp0.y}
                x2={sp1.x}
                y2={sp1.y}
                stroke="transparent"
                strokeWidth={pickable ? 16 : 12}
                style={{
                  cursor: pickable
                    ? 'crosshair'
                    : canvasTool === 'select' && !isPickMode
                      ? 'pointer'
                      : undefined,
                  pointerEvents: isPickMode && !pickable ? 'none' : undefined,
                }}
                onPointerEnter={pickable ? () => setHoveredPickId(item.id) : undefined}
                onPointerLeave={
                  pickable
                    ? () => setHoveredPickId((cur) => (cur === item.id ? null : cur))
                    : undefined
                }
                onPointerDown={(e) => {
                  if (canvasTool !== 'select') return;
                  e.stopPropagation();
                }}
                onClick={(e) => {
                  if (canvasTool !== 'select') return;
                  e.stopPropagation();
                  if (pickable) {
                    pickGeometryTargetOnCanvas(item.id, { toggle: e.shiftKey });
                  } else if (!isPickMode) {
                    selectItem(item.id);
                  }
                }}
              >
                <title>
                  {pickable
                    ? `点击选择目标参考线：${item.name}`
                    : `${item.name} · 辅助线 · 长 ${len.toFixed(0)} mm`}
                </title>
              </line>
              <line
                x1={sp0.x}
                y1={sp0.y}
                x2={sp1.x}
                y2={sp1.y}
                stroke={color}
                strokeWidth={isSelected || pickHovered || pickSelected ? 2.6 : 1.5}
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
                fill={isSelected || pickHovered || pickSelected ? color : canvasColors.label}
                pointerEvents="none"
              >
                {item.name}
              </text>
            </g>
          );
        })}

        {/* 当前选中钢筋组的镜像对称轴指示线 */}
        {!isPickMode &&
        selectedItem?.kind === 'rebar' &&
        selectedItem.visible &&
        selectedItem.mirror &&
        selectedItem.mirror.mode !== 'off' &&
        results[selectedItem.id]?.mirrorAxis
          ? (() => {
              const axis = results[selectedItem.id]!.mirrorAxis!;
              const sp0 = toScreen(axis.p0, view);
              const sp1 = toScreen(axis.p1, view);
              const mx = (sp0.x + sp1.x) / 2;
              const my = (sp0.y + sp1.y) / 2;
              const isGuideAxis = selectedItem.mirror.axisKind === 'guide';
              return (
                <g className="mirror-axis-layer" pointerEvents="none">
                  <line
                    x1={sp0.x}
                    y1={sp0.y}
                    x2={sp1.x}
                    y2={sp1.y}
                    stroke="#38bdf8"
                    strokeWidth={isGuideAxis ? 8 : 5}
                    opacity={isGuideAxis ? 0.18 : 0.14}
                    strokeLinecap="round"
                  />
                  {!isGuideAxis ? (
                    <>
                      <line
                        x1={sp0.x}
                        y1={sp0.y}
                        x2={sp1.x}
                        y2={sp1.y}
                        stroke="#38bdf8"
                        strokeWidth={1.6}
                        strokeDasharray="10 4 2 4"
                        strokeLinecap="round"
                        opacity={0.9}
                      />
                      <text
                        x={mx + 8}
                        y={my - 8}
                        className="control-point-label"
                        fill="#38bdf8"
                      >
                        对称轴
                      </text>
                    </>
                  ) : null}
                </g>
              );
            })()
          : null}

        {displayGroups.map((item) => {
          const res = results[item.id];
          const rebars = res?.rebars;
          if (!rebars?.length) return null;
          const valid = res.valid !== false;
          const pickable = isPickMode && pickCandidateIdSet.has(item.id);
          const pickDisabled = isPickMode && !pickable;
          const pickHovered = pickable && hoveredPickId === item.id;
          const pickSelected = pickable && activePickSelectedIds.has(item.id);
          const segTargetHighlight = !isPickMode && activeSegmentTargetIds.has(item.id);
          const isNormalSelected = !isPickMode && item.id === selectedItemId;

          const haloColor = pickSelected
            ? '#22c55e'
            : pickHovered || segTargetHighlight
              ? '#38bdf8'
              : '#ef4444';
          const showHalo = isNormalSelected || pickHovered || pickSelected || segTargetHighlight;
          const strokeColor = pickSelected
            ? '#22c55e'
            : pickHovered
              ? '#38bdf8'
              : isNormalSelected
                ? '#ef4444'
                : item.color ?? '#f97316';

          return (
            <g
              key={item.id}
              opacity={pickDisabled ? 0.3 : 1}
              pointerEvents={pickDisabled ? 'none' : undefined}
            >
              {showHalo
                ? rebars.map((r, i) => (
                    <path
                      key={`halo-${i}`}
                      d={chainToScreenPath(r.chain, view)}
                      fill="none"
                      stroke={haloColor}
                      strokeWidth={Math.max(8, r.diameter * view.scale + 10)}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      opacity={pickHovered || pickSelected ? 0.38 : 0.28}
                      pointerEvents="none"
                    />
                  ))
                : null}
              {rebars.map((r, i) => (
                <RebarPath
                  key={i}
                  itemName={item.name}
                  color={strokeColor}
                  rebar={r}
                  index={i}
                  view={view}
                  valid={valid}
                  interactive={pickable || (!isPickMode && canvasTool === 'select')}
                  pickable={pickable}
                  onHoverChange={
                    pickable
                      ? (hovering) =>
                          setHoveredPickId((cur) =>
                            hovering ? item.id : cur === item.id ? null : cur,
                          )
                      : undefined
                  }
                  onSelect={(e) => {
                    if (pickable) {
                      pickGeometryTargetOnCanvas(item.id, { toggle: e.shiftKey });
                    } else if (!isPickMode) {
                      selectItem(item.id);
                    }
                  }}
                />
              ))}
            </g>
          );
        })}

        {/* 导入选目标时的实时钢筋预览 */}
        {importPreviewRebars.length ? (
          <g className="import-preview-layer" pointerEvents="none">
            {importPreviewRebars.map((r, i) => {
              const d = chainToScreenPath({ curves: r.curves, closed: r.closed }, view);
              return (
                <g key={`imp-prev-${i}`}>
                  <path
                    d={d}
                    fill="none"
                    stroke="#38bdf8"
                    strokeWidth={Math.max(7, r.diameter * view.scale + 8)}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    opacity={0.22}
                  />
                  <path
                    d={d}
                    fill="none"
                    stroke="#38bdf8"
                    strokeWidth={Math.max(2, r.diameter * view.scale)}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeDasharray="8 5"
                  />
                </g>
              );
            })}
          </g>
        ) : null}

        {/* 钢筋段落交互层：可点选段落曲线与菱形端点编辑未连线参数 */}
        {!isPickMode && editableSegments.length && selectedItem ? (
          <g className="segment-edit-layer">
            {/* 段落曲线点击命中与高亮（包含对称镜像副本） */}
            {editableSegments.flatMap((seg) => {
              const curveSets: Array<{ key: string; curves: typeof seg.segmentCurves }> = [];
              if (seg.segmentCurves.length) {
                curveSets.push({ key: `seg-curve-${seg.nodeId}`, curves: seg.segmentCurves });
              }
              if (seg.extraCopies?.length) {
                seg.extraCopies.forEach((copy, idx) => {
                  if (copy.segmentCurves.length) {
                    curveSets.push({
                      key: `seg-curve-${seg.nodeId}-m${idx}`,
                      curves: copy.segmentCurves,
                    });
                  }
                });
              }
              const isSegActive = seg.nodeId === selectedSegmentNodeId;
              const isSegHovered = seg.nodeId === hoveredSegmentId;
              const dia = selectedItem.diameter ?? 16;
              return curveSets.map(({ key, curves }) => {
                const d = chainToScreenPath({ curves, closed: false }, view);
                return (
                  <g key={key}>
                    {isSegActive || isSegHovered ? (
                      <>
                        <path
                          d={d}
                          fill="none"
                          stroke={isSegActive ? '#f59e0b' : '#38bdf8'}
                          strokeWidth={Math.max(8, dia * view.scale + 9)}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          opacity={isSegActive ? 0.34 : 0.24}
                          pointerEvents="none"
                        />
                        <path
                          d={d}
                          fill="none"
                          stroke={isSegActive ? '#f59e0b' : '#38bdf8'}
                          strokeWidth={Math.max(2.6, dia * view.scale + 1.2)}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          pointerEvents="none"
                        />
                      </>
                    ) : null}
                    <path
                      d={d}
                      fill="none"
                      stroke="transparent"
                      strokeWidth={Math.max(12, dia * view.scale + 8)}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      style={{ cursor: 'pointer' }}
                      onPointerEnter={() => setHoveredSegmentId(seg.nodeId)}
                      onPointerLeave={() =>
                        setHoveredSegmentId((cur) => (cur === seg.nodeId ? null : cur))
                      }
                      onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        e.stopPropagation();
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        selectSegmentNode(seg.nodeId);
                      }}
                    >
                      <title>{`${seg.badge} ${seg.displayLabel} · 点击编辑段落参数`}</title>
                    </path>
                  </g>
                );
              });
            })}

            {/* 段落端点菱形手柄 */}
            {segmentEndpointClusters.map((cluster) => {
              const activeInCluster = cluster.segments.find(
                (entry) => entry.seg.nodeId === selectedSegmentNodeId,
              );
              const hoveredInCluster = cluster.segments.find(
                (entry) => entry.seg.nodeId === hoveredSegmentId,
              );
              const primaryEntry = activeInCluster ?? hoveredInCluster ?? cluster.segments[0];
              const primary = primaryEntry.seg;
              const primaryTangent = primaryEntry.tangent;
              const isActive = Boolean(activeInCluster);
              const isHovered = Boolean(hoveredInCluster);
              const hasErr = cluster.segments.some((entry) => entry.seg.hasError);
              const accent = hasErr ? '#ef4444' : isActive ? '#f59e0b' : '#0ea5e9';
              const overlapsControlPoint = controlPoints.some((cp) => {
                const cpScreen = toScreen({ x: cp.x, y: cp.y }, view);
                return Math.hypot(cpScreen.x - cluster.screen.x, cpScreen.y - cluster.screen.y) < 12;
              });
              const sp = overlapsControlPoint
                ? { x: cluster.screen.x + 18, y: cluster.screen.y + 18 }
                : cluster.screen;
              const segNode = selectedItem.graph.nodes.find((n) => n.id === primary.nodeId);
              const summary = segNode
                ? summarizeSegmentParams(segNode, primary.editablePorts, items)
                : '';

              return (
                <g
                  key={`seg-ep-${cluster.key}`}
                  className={`segment-endpoint-handle ${isActive ? 'is-active' : ''}`}
                  transform={`translate(${sp.x}, ${sp.y})`}
                  style={{ cursor: 'pointer' }}
                  onPointerEnter={() => setHoveredSegmentId(primary.nodeId)}
                  onPointerLeave={() =>
                    setHoveredSegmentId((cur) =>
                      cluster.segments.some((entry) => entry.seg.nodeId === cur) ? null : cur,
                    )
                  }
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    e.stopPropagation();
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (isActive && cluster.segments.length > 1) {
                      const curIdx = cluster.segments.findIndex(
                        (entry) => entry.seg.nodeId === selectedSegmentNodeId,
                      );
                      const nextSeg = cluster.segments[(curIdx + 1) % cluster.segments.length].seg;
                      selectSegmentNode(nextSeg.nodeId);
                    } else {
                      selectSegmentNode(primary.nodeId);
                    }
                  }}
                >
                  {overlapsControlPoint ? (
                    <line
                      x1={-18}
                      y1={-18}
                      x2={0}
                      y2={0}
                      stroke={accent}
                      strokeWidth={1.2}
                      strokeDasharray="3 2"
                      opacity={0.75}
                      pointerEvents="none"
                    />
                  ) : null}
                  <circle r={14} fill="transparent" />
                  {/* 选中段落时在端点绘制前进切向小箭头 */}
                  {isActive && primaryTangent
                    ? (() => {
                        const tl = Math.hypot(primaryTangent.x, primaryTangent.y) || 1;
                        const dx = primaryTangent.x / tl;
                        const dy = -primaryTangent.y / tl;
                        const len = 24;
                        const tx = dx * len;
                        const ty = dy * len;
                        const bx = tx - dx * 6;
                        const by = ty - dy * 6;
                        return (
                          <g pointerEvents="none">
                            <line
                              x1={0}
                              y1={0}
                              x2={tx}
                              y2={ty}
                              stroke="#f59e0b"
                              strokeWidth={2}
                              strokeLinecap="round"
                            />
                            <polygon
                              points={`${tx},${ty} ${bx - dy * 4},${by + dx * 4} ${bx + dy * 4},${by - dx * 4}`}
                              fill="#f59e0b"
                            />
                          </g>
                        );
                      })()
                    : null}
                  <circle
                    r={isActive ? 10 : isHovered ? 8.5 : 7}
                    fill={accent}
                    opacity={isActive ? 0.28 : isHovered ? 0.22 : 0.14}
                  />
                  <rect
                    x={isActive ? -5.5 : -4.5}
                    y={isActive ? -5.5 : -4.5}
                    width={isActive ? 11 : 9}
                    height={isActive ? 11 : 9}
                    rx={1.5}
                    transform="rotate(45)"
                    fill={isActive ? accent : canvasColors.pointFill}
                    stroke={accent}
                    strokeWidth={2}
                  />
                  {cluster.segments.length > 1 ? (
                    <g transform="translate(8, 8)" pointerEvents="none">
                      <circle r={6.5} fill={accent} />
                      <text
                        textAnchor="middle"
                        dominantBaseline="central"
                        fill="#ffffff"
                        fontSize={9}
                        fontWeight={700}
                      >
                        {cluster.segments.length}
                      </text>
                    </g>
                  ) : null}
                  {isActive || isHovered ? (
                    <text
                      x={11}
                      y={-9}
                      className="control-point-label"
                      fill={isActive ? '#f59e0b' : canvasColors.labelActive}
                      pointerEvents="none"
                    >
                      {`${primary.badge} ${primary.displayLabel}${summary ? ` · ${summary}` : ''}`}
                    </text>
                  ) : (
                    <text
                      x={9}
                      y={-7}
                      className="control-point-label"
                      fill={canvasColors.label}
                      fontSize={10}
                      pointerEvents="none"
                    >
                      {primary.badge}
                    </text>
                  )}
                  <title>
                    {`${primary.badge} ${primary.displayLabel}${summary ? ` (${summary})` : ''} · 点击编辑段落参数`}
                  </title>
                </g>
              );
            })}
          </g>
        ) : null}

        {editableShape && canvasTool === 'select' && !isPickMode ? (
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

        {!isPickMode
          ? controlPoints.map((cp) => {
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
                  mirrorAxes: cp.mirrorAxes,
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  startX: cp.x,
                  startY: cp.y,
                  lastX: Number.NaN,
                  lastY: Number.NaN,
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
        })
          : null}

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

      {/* 画布底部浮动段落参数编辑条：点击钢筋段落端点或段落后直接修改未连线参数或图选目标 */}
      {!isPickMode && activeSegment && activeSegmentNode && selectedItem ? (
        <div
          className="seg-float-bar"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="seg-float-head">
            <span className="seg-list-badge">{activeSegment.badge}</span>
            <span className="seg-float-title">{activeSegment.displayLabel}</span>
            {editableSegments.length > 1 ? (
              <div className="seg-float-nav">
                <button
                  type="button"
                  className="ghost-button compact-button"
                  onClick={() => {
                    const idx = editableSegments.findIndex((s) => s.nodeId === activeSegment.nodeId);
                    const prev =
                      editableSegments[(idx - 1 + editableSegments.length) % editableSegments.length];
                    selectSegmentNode(prev.nodeId);
                  }}
                  title="上一段"
                >
                  ‹
                </button>
                <span className="muted">
                  {activeSegment.index}/{editableSegments.length}
                </span>
                <button
                  type="button"
                  className="ghost-button compact-button"
                  onClick={() => {
                    const idx = editableSegments.findIndex((s) => s.nodeId === activeSegment.nodeId);
                    const next = editableSegments[(idx + 1) % editableSegments.length];
                    selectSegmentNode(next.nodeId);
                  }}
                  title="下一段"
                >
                  ›
                </button>
              </div>
            ) : null}
            <button
              type="button"
              className="icon-button"
              onClick={() => selectSegmentNode(null)}
              title="关闭段落编辑 (Esc)"
            >
              ×
            </button>
          </div>

          <div className="seg-float-fields">
            {activeSegment.editablePorts.map(({ port, kind }) => {
              if (kind === 'number') {
                const val = Number(activeSegmentNode.data.values?.[port.name] ?? port.default ?? 0);
                const isAngle = port.name === 'turnAngle' || port.name === 'angle';
                return (
                  <div className="seg-float-field" key={port.name}>
                    <span className="seg-float-label">{port.label}</span>
                    <input
                      type="number"
                      className="seg-float-input"
                      step={isAngle ? 5 : 10}
                      value={Number.isFinite(val) ? val : 0}
                      onChange={(e) =>
                        updateNodeValues(selectedItem.id, activeSegment.nodeId, {
                          [port.name]: Number(e.target.value),
                        })
                      }
                    />
                    <span className="seg-float-unit">{isAngle ? '°' : 'mm'}</span>
                    {isAngle ? (
                      <div className="seg-float-chips">
                        {[-90, -45, 0, 45, 90].map((deg) => (
                          <button
                            key={deg}
                            type="button"
                            className={`ghost-button compact-button ${
                              Math.abs((Number.isFinite(val) ? val : 0) - deg) < 1e-4
                                ? 'is-active'
                                : ''
                            }`}
                            onClick={() =>
                              updateNodeValues(selectedItem.id, activeSegment.nodeId, {
                                [port.name]: deg,
                              })
                            }
                          >
                            {deg}°
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              }

              if (kind === 'boolean') {
                const checked = Boolean(activeSegmentNode.data.values?.[port.name] ?? port.default);
                return (
                  <label className="seg-float-field" key={port.name}>
                    <span className="seg-float-label">{port.label}</span>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        updateNodeValues(selectedItem.id, activeSegment.nodeId, {
                          [port.name]: e.target.checked,
                        })
                      }
                    />
                  </label>
                );
              }

              if (kind === 'point' || kind === 'vector') {
                const raw =
                  activeSegmentNode.data.values?.[port.name] ??
                  (port.default as { x: number; y: number } | undefined) ?? { x: 0, y: 0 };
                const px = Number(raw?.x ?? 0);
                const py = Number(raw?.y ?? 0);
                return (
                  <div className="seg-float-field" key={port.name}>
                    <span className="seg-float-label">{port.label}</span>
                    <span className="seg-float-unit">X</span>
                    <input
                      type="number"
                      className="seg-float-input"
                      step={10}
                      value={Number.isFinite(px) ? px : 0}
                      onChange={(e) =>
                        updateNodeValues(selectedItem.id, activeSegment.nodeId, {
                          [port.name]: { x: Number(e.target.value), y: py },
                        })
                      }
                    />
                    <span className="seg-float-unit">Y</span>
                    <input
                      type="number"
                      className="seg-float-input"
                      step={10}
                      value={Number.isFinite(py) ? py : 0}
                      onChange={(e) =>
                        updateNodeValues(selectedItem.id, activeSegment.nodeId, {
                          [port.name]: { x: px, y: Number(e.target.value) },
                        })
                      }
                    />
                  </div>
                );
              }

              if (kind === 'geometry') {
                const cands = getCandidateGeometryItems(items, selectedItem.id);
                const rawIds = getDirectTargetIds(activeSegmentNode, port.name);
                const boundItems = cands.filter((c) => rawIds.includes(c.id));
                return (
                  <div className="seg-float-field seg-float-geom" key={port.name}>
                    <span className="seg-float-label">{port.label}</span>
                    <div className="seg-float-targets">
                      {boundItems.length ? (
                        boundItems.map((bi) => (
                          <span className="seg-target-pill" key={bi.id}>
                            <span className={`node-direct-tag kind-${bi.kind}`}>
                              {formatGeometryTargetShortTag(bi)}
                            </span>
                            {bi.name}
                            <button
                              type="button"
                              className="seg-target-rm"
                              title="移除此目标"
                              onClick={() =>
                                updateNodeDirectTargets(
                                  selectedItem.id,
                                  activeSegment.nodeId,
                                  port.name,
                                  rawIds.filter((id) => id !== bi.id),
                                )
                              }
                            >
                              ×
                            </button>
                          </span>
                        ))
                      ) : (
                        <span className="muted">未选目标</span>
                      )}
                    </div>
                    <button
                      type="button"
                      className="primary-cta-btn compact-cta"
                      onClick={() =>
                        startEditGeometryPick(selectedItem.id, activeSegment.nodeId, port.name)
                      }
                    >
                      图上重选
                    </button>
                  </div>
                );
              }

              return null;
            })}
          </div>
          {activeSegment.hasError && activeSegment.errorMessage ? (
            <div className="seg-float-error">{activeSegment.errorMessage}</div>
          ) : null}
        </div>
      ) : null}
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
  pickable,
  onHoverChange,
  onSelect,
}: {
  itemName: string;
  color: string;
  rebar: Rebar;
  index: number;
  view: View;
  valid: boolean;
  interactive: boolean;
  pickable?: boolean;
  onHoverChange?: (hovering: boolean) => void;
  onSelect: (e: React.MouseEvent<SVGPathElement>) => void;
}) {
  const d = chainToScreenPath(rebar.chain, view);
  return (
    <g>
      {pickable ? (
        <path
          d={d}
          fill="none"
          stroke="transparent"
          strokeWidth={Math.max(14, rebar.diameter * view.scale + 10)}
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ cursor: 'crosshair' }}
          onPointerEnter={() => onHoverChange?.(true)}
          onPointerLeave={() => onHoverChange?.(false)}
          onPointerDown={(e) => {
            e.stopPropagation();
          }}
          onClick={(e) => {
            e.stopPropagation();
            onSelect(e);
          }}
        >
          <title>{`点击选择目标钢筋：${itemName}`}</title>
        </path>
      ) : null}
      <path
        d={d}
        fill="none"
        stroke={valid ? color : '#ef4444'}
        strokeWidth={Math.max(1, rebar.diameter * view.scale)}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={valid ? undefined : '7 5'}
        className="rebar-path"
        style={pickable ? { pointerEvents: 'none' } : undefined}
        onPointerDown={(e) => {
          if (!interactive || pickable) return;
          e.stopPropagation();
        }}
        onClick={(e) => {
          if (!interactive || pickable) return;
          e.stopPropagation();
          onSelect(e);
        }}
      >
        <title>{`${itemName} · 第 ${index + 1} 根 · Ø${rebar.diameter}`}</title>
      </path>
    </g>
  );
}
