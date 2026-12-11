import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildCapBeamScene,
  cameraBasis,
  drawAxisGizmo,
  renderSceneFallback2D,
  type OrbitCamera,
} from '../capbeam3d';
import type { CapBeamExportFormat, CapBeamThreeRenderer } from '../capbeam3dThree';
import { useAppStore } from '../store';

function defaultIsoCamera(length: number, height: number, width: number): OrbitCamera {
  const diag = Math.hypot(length, height, width) || 12000;
  return {
    target: { x: length * 0.5, y: height * 0.48, z: width * 0.5 },
    yaw: Math.PI * 0.34,
    pitch: 0.38,
    distance: diag * 1.15,
    fovDeg: 38,
  };
}

export function CapBeam3DView({
  maximized,
  onToggleMaximize,
}: {
  maximized?: boolean;
  onToggleMaximize?: () => void;
}) {
  const params = useAppStore((s) => s.capBeam.params);
  const sectionX = useAppStore((s) => s.capBeam.sectionX);
  const evaluated = useAppStore((s) => s.capBeamEvaluated);
  const selected = useAppStore((s) => s.capBeamSelected);
  const resolvedTheme = useAppStore((s) => s.resolvedTheme);
  const fitTick = useAppStore((s) => s.capBeamFitTick);
  const showToast = useAppStore((s) => s.showToast);

  const [showConcrete, setShowConcrete] = useState(true);
  const [showSectionPlane, setShowSectionPlane] = useState(true);
  // three.js 是异步 chunk：ready 前不能碰 webgl canvas，否则会被 2D 上下文占用
  const [glStatus, setGlStatus] = useState<'loading' | 'ready' | 'fallback'>('loading');
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportSplit, setExportSplit] = useState(true);
  const [exportConcrete, setExportConcrete] = useState(true);

  const bodyRef = useRef<HTMLDivElement>(null);
  const glCanvasRef = useRef<HTMLCanvasElement>(null);
  const hudCanvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<CapBeamThreeRenderer | null>(null);
  const drawNowRef = useRef<() => void>(() => {});
  const [size, setSize] = useState({ w: 0, h: 0 });

  const camRef = useRef<OrbitCamera>(
    defaultIsoCamera(params.length, params.height, params.width),
  );
  const dragRef = useRef<{
    pointerId: number;
    mode: 'orbit' | 'pan';
    startX: number;
    startY: number;
    startCam: OrbitCamera;
  } | null>(null);

  const scene = useMemo(
    () => buildCapBeamScene(params, evaluated, selected),
    [params, evaluated, selected],
  );
  const sceneRef = useRef(scene);

  const drawNow = useCallback(() => {
    const w = size.w;
    const h = size.h;
    if (!w || !h) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const glCanvas = glCanvasRef.current;
    const hudCanvas = hudCanvasRef.current;
    if (!glCanvas || !hudCanvas) return;

    // HUD 叠层始终按 DPR 放大
    const pw = Math.max(1, Math.round(w * dpr));
    const ph = Math.max(1, Math.round(h * dpr));
    if (hudCanvas.width !== pw || hudCanvas.height !== ph) {
      hudCanvas.width = pw;
      hudCanvas.height = ph;
    }

    const renderer = rendererRef.current;
    if (renderer && glStatus === 'ready') {
      renderer.setSize(w, h, dpr);
      renderer.render({
        theme: resolvedTheme,
        showConcrete,
        showSectionPlane,
        sectionX,
        params,
      });
      // OrbitControls 会改相机，这里反算回 OrbitCamera 供坐标轴指示器使用
      camRef.current = renderer.getOrbitCamera();
    } else if (glStatus === 'fallback') {
      if (glCanvas.width !== pw || glCanvas.height !== ph) {
        glCanvas.width = pw;
        glCanvas.height = ph;
      }
      const ctx2d = glCanvas.getContext('2d');
      if (ctx2d) {
        ctx2d.save();
        ctx2d.scale(dpr, dpr);
        renderSceneFallback2D(ctx2d, w, h, sceneRef.current, camRef.current, {
          theme: resolvedTheme,
          showConcrete,
          showSectionPlane,
          sectionX,
        });
        ctx2d.restore();
      }
    }

    const hudCtx = hudCanvas.getContext('2d');
    if (hudCtx) {
      hudCtx.save();
      hudCtx.scale(dpr, dpr);
      drawAxisGizmo(hudCtx, w, h, camRef.current, resolvedTheme);
      hudCtx.restore();
    }
  }, [size, glStatus, resolvedTheme, showConcrete, showSectionPlane, sectionX, params]);

  useEffect(() => {
    drawNowRef.current = drawNow;
  }, [drawNow]);

  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const update = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // three.js 渲染器在独立 chunk 中，首次挂载时按需加载；失败则退回 Canvas 2D
  useEffect(() => {
    const glCanvas = glCanvasRef.current;
    const hudCanvas = hudCanvasRef.current;
    if (!glCanvas || !hudCanvas) return;

    let cancelled = false;
    let instance: CapBeamThreeRenderer | null = null;

    import('../capbeam3dThree')
      .then((mod) => {
        if (cancelled) return;
        try {
          instance = new mod.CapBeamThreeRenderer(glCanvas, hudCanvas, {
            onChange: () => drawNowRef.current(),
          });
        } catch (e) {
          console.warn('[capbeam3d] three.js 初始化失败，退回 Canvas 2D 兜底渲染', e);
          setGlStatus('fallback');
          return;
        }
        rendererRef.current = instance;
        instance.uploadScene(sceneRef.current);
        instance.setOrbitCamera(camRef.current);
        setGlStatus('ready');
      })
      .catch((e) => {
        if (cancelled) return;
        console.warn('[capbeam3d] three.js chunk 加载失败，退回 Canvas 2D 兜底渲染', e);
        setGlStatus('fallback');
      });

    return () => {
      cancelled = true;
      instance?.dispose();
      rendererRef.current = null;
    };
  }, []);

  useEffect(() => {
    sceneRef.current = scene;
    const renderer = rendererRef.current;
    if (renderer) renderer.uploadScene(scene);
    drawNow();
  }, [scene, drawNow]);

  useEffect(() => {
    drawNow();
  }, [drawNow]);

  const setPreset = useCallback(
    (preset: 'iso' | 'front' | 'side' | 'top') => {
      const diag = Math.hypot(params.length, params.height, params.width) || 12000;
      const target = { x: params.length * 0.5, y: params.height * 0.48, z: params.width * 0.5 };
      if (preset === 'iso') {
        camRef.current = defaultIsoCamera(params.length, params.height, params.width);
      } else if (preset === 'front') {
        camRef.current = { target, yaw: Math.PI * 0.5, pitch: 0.02, distance: diag * 1.05, fovDeg: 36 };
      } else if (preset === 'side') {
        camRef.current = { target, yaw: 0.02, pitch: 0.04, distance: diag * 0.9, fovDeg: 36 };
      } else {
        camRef.current = { target, yaw: Math.PI * 0.5, pitch: 1.48, distance: diag * 1.1, fovDeg: 36 };
      }
      rendererRef.current?.setOrbitCamera(camRef.current);
      drawNow();
    },
    [params.length, params.height, params.width, drawNow],
  );

  const lastFitRef = useRef(0);
  useEffect(() => {
    if (fitTick !== lastFitRef.current) {
      lastFitRef.current = fitTick;
      setPreset('iso');
    }
  }, [fitTick, setPreset]);

  // 仅在 2D 兜底模式下需要手写滚轮/拖拽交互；three 模式交给 OrbitControls
  useEffect(() => {
    if (glStatus !== 'fallback') return;
    const el = hudCanvasRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = Math.exp(e.deltaY * 0.0011);
      camRef.current = {
        ...camRef.current,
        distance: Math.max(800, Math.min(120000, camRef.current.distance * factor)),
      };
      drawNowRef.current();
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [glStatus]);

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.button !== 1 && e.button !== 2) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const mode: 'orbit' | 'pan' =
      e.button === 2 || e.button === 1 || e.shiftKey ? 'pan' : 'orbit';
    dragRef.current = {
      pointerId: e.pointerId,
      mode,
      startX: e.clientX,
      startY: e.clientY,
      startCam: { ...camRef.current, target: { ...camRef.current.target } },
    };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (d.mode === 'orbit') {
      const nextPitch = Math.max(-1.52, Math.min(1.52, d.startCam.pitch + dy * 0.0075));
      camRef.current = {
        ...d.startCam,
        yaw: d.startCam.yaw + dx * 0.0075,
        pitch: nextPitch,
      };
    } else {
      const basis = cameraBasis(d.startCam);
      const scale = d.startCam.distance * 0.0014;
      camRef.current = {
        ...d.startCam,
        target: {
          x: d.startCam.target.x - basis.right.x * dx * scale + basis.up.x * dy * scale,
          y: d.startCam.target.y - basis.right.y * dx * scale + basis.up.y * dy * scale,
          z: d.startCam.target.z - basis.right.z * dx * scale + basis.up.z * dy * scale,
        },
      };
    }
    drawNowRef.current();
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      dragRef.current = null;
    }
  };

  const handleExport = async (format: CapBeamExportFormat) => {
    setExportOpen(false);
    const renderer = rendererRef.current;
    if (!renderer) {
      showToast('三维渲染器尚未就绪，暂时无法导出');
      return;
    }
    setExporting(true);
    try {
      const { blob, fileName } = await renderer.exportModel(format, {
        includeConcrete: exportConcrete,
        splitObjects: exportSplit,
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      showToast(`已导出 ${fileName}`);
    } catch (e) {
      console.error('[capbeam3d] 导出失败', e);
      showToast(`导出失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setExporting(false);
    }
  };

  const manualHandlers = glStatus === 'fallback';

  return (
    <div className="quad-pane">
      <div className="quad-pane-head">
        <div className="quad-pane-title-group">
          <span className="quad-pane-badge">3D</span>
          <span className="quad-pane-title">三维预览</span>
          <span className="quad-pane-hint">左键旋转 · 右键/Shift 平移 · 滚轮缩放</span>
        </div>
        <div className="quad-pane-tools">
          <button type="button" className="mini-btn" onClick={() => setPreset('iso')}>
            等轴测
          </button>
          <button type="button" className="mini-btn" onClick={() => setPreset('front')}>
            正
          </button>
          <button type="button" className="mini-btn" onClick={() => setPreset('side')}>
            侧
          </button>
          <button type="button" className="mini-btn" onClick={() => setPreset('top')}>
            顶
          </button>
          <button
            type="button"
            className={`mini-btn ${showConcrete ? 'is-active' : ''}`}
            onClick={() => setShowConcrete((v) => !v)}
            title="切换混凝土半透明外框显隐"
          >
            混凝土
          </button>
          <button
            type="button"
            className={`mini-btn ${showSectionPlane ? 'is-active' : ''}`}
            onClick={() => setShowSectionPlane((v) => !v)}
            title="切换当前剖切面显隐"
          >
            剖面
          </button>
          {onToggleMaximize ? (
            <button
              type="button"
              className="mini-btn"
              onClick={onToggleMaximize}
              title={maximized ? '还原四视图' : '最大化三维预览'}
            >
              {maximized ? '还原' : '放大'}
            </button>
          ) : null}
        </div>
      </div>

      <div className="quad-pane-body cap3d-body" ref={bodyRef}>
        <canvas ref={glCanvasRef} className="cap3d-canvas" />
        <canvas
          ref={hudCanvasRef}
          className="cap3d-hud"
          onPointerDown={manualHandlers ? onPointerDown : undefined}
          onPointerMove={manualHandlers ? onPointerMove : undefined}
          onPointerUp={manualHandlers ? onPointerUp : undefined}
          onPointerCancel={manualHandlers ? onPointerUp : undefined}
          onContextMenu={(e) => e.preventDefault()}
          onDoubleClick={() => setPreset('iso')}
        />
        <div
          className="cap3d-export"
          onMouseLeave={() => setExportOpen(false)}
        >
          {exportOpen ? (
            <div className="cap3d-export-menu" role="menu">
              <button type="button" role="menuitem" onClick={() => handleExport('glb')}>
                glTF 二进制 (.glb)
              </button>
              <button type="button" role="menuitem" onClick={() => handleExport('gltf')}>
                glTF 文本 (.gltf)
              </button>
              <button type="button" role="menuitem" onClick={() => handleExport('stl')}>
                STL 网格 ({exportSplit ? '.zip' : '.stl'})
              </button>
              <button type="button" role="menuitem" onClick={() => handleExport('obj')}>
                Wavefront OBJ (.obj)
              </button>
              <button type="button" role="menuitem" onClick={() => handleExport('ifc')}>
                IFC 几何实体 (.ifc)
              </button>
              <div className="cap3d-export-sep" />
              <label className="cap3d-export-check">
                <input
                  type="checkbox"
                  checked={exportSplit}
                  onChange={(e) => setExportSplit(e.target.checked)}
                />
                按钢筋分类拆分对象
              </label>
              <label className="cap3d-export-check">
                <input
                  type="checkbox"
                  checked={exportConcrete}
                  onChange={(e) => setExportConcrete(e.target.checked)}
                />
                含混凝土外框
              </label>
            </div>
          ) : null}
          <button
            type="button"
            className="mini-btn cap3d-export-btn"
            onClick={() => setExportOpen((v) => !v)}
            disabled={glStatus !== 'ready' || exporting}
            title={
              glStatus === 'ready'
                ? '导出为常见三维模型格式'
                : '三维渲染器未就绪，无法导出'
            }
          >
            {exporting ? '导出中…' : '导出'}
          </button>
        </div>
      </div>
    </div>
  );
}
