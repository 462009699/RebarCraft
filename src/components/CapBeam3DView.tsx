import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildCapBeamScene,
  cameraBasis,
  CapBeamGLRenderer,
  drawAxisGizmo,
  renderSceneFallback2D,
  type OrbitCamera,
} from '../capbeam3d';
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

  const [showConcrete, setShowConcrete] = useState(true);
  const [showSectionPlane, setShowSectionPlane] = useState(true);
  const [useFallback2D, setUseFallback2D] = useState(false);

  const bodyRef = useRef<HTMLDivElement>(null);
  const glCanvasRef = useRef<HTMLCanvasElement>(null);
  const hudCanvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<CapBeamGLRenderer | null>(null);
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

  const drawNow = useCallback(() => {
    const w = size.w;
    const h = size.h;
    if (!w || !h) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.max(1, Math.round(w * dpr));
    const ph = Math.max(1, Math.round(h * dpr));

    const glCanvas = glCanvasRef.current;
    const hudCanvas = hudCanvasRef.current;
    if (!glCanvas || !hudCanvas) return;

    if (glCanvas.width !== pw || glCanvas.height !== ph) {
      glCanvas.width = pw;
      glCanvas.height = ph;
    }
    if (hudCanvas.width !== pw || hudCanvas.height !== ph) {
      hudCanvas.width = pw;
      hudCanvas.height = ph;
    }

    const renderer = rendererRef.current;
    if (renderer && !useFallback2D) {
      renderer.render(pw, ph, camRef.current, {
        theme: resolvedTheme,
        showConcrete,
        showSectionPlane,
        sectionX,
        params,
      });
    } else {
      const ctx2d = glCanvas.getContext('2d');
      if (ctx2d) {
        ctx2d.save();
        ctx2d.scale(dpr, dpr);
        renderSceneFallback2D(ctx2d, w, h, scene, camRef.current, {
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
  }, [size, useFallback2D, resolvedTheme, showConcrete, showSectionPlane, sectionX, params, scene]);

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
    const canvas = glCanvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext('webgl', { antialias: true, alpha: false });
    if (!gl) {
      setUseFallback2D(true);
      return;
    }
    try {
      const renderer = new CapBeamGLRenderer(gl);
      rendererRef.current = renderer;
      renderer.uploadScene(scene);
      drawNow();
      return () => {
        renderer.dispose();
        rendererRef.current = null;
      };
    } catch {
      setUseFallback2D(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (rendererRef.current && !useFallback2D) {
      rendererRef.current.uploadScene(scene);
    }
    drawNow();
  }, [scene, useFallback2D, drawNow]);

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

  useEffect(() => {
    const el = hudCanvasRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = Math.exp(e.deltaY * 0.0011);
      camRef.current = {
        ...camRef.current,
        distance: Math.max(800, Math.min(120000, camRef.current.distance * factor)),
      };
      drawNow();
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [drawNow]);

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
    drawNow();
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
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onContextMenu={(e) => e.preventDefault()}
          onDoubleClick={() => setPreset('iso')}
        />
      </div>
    </div>
  );
}
