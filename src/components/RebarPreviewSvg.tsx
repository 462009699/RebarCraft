import { useMemo } from 'react';
import { bboxOfLoop, bboxOfRebars } from '../geometry';
import { chainToScreenPath, loopToScreenPath, type View } from '../path';
import type { TemplatePreview } from '../templates';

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

export function RebarPreviewSvg({
  preview,
  color = '#f97316',
  className = '',
  emptyText = '暂无预览',
}: {
  preview?: TemplatePreview | null;
  color?: string;
  className?: string;
  emptyText?: string;
}) {
  const W = 240;
  const H = 150;

  const computed = useMemo(() => {
    if (!preview || !preview.rebars?.length) return null;

    let box: Box | null = null;
    if (preview.contour?.length) {
      box = mergeBox(box, bboxOfLoop({ curves: preview.contour }));
    }
    if (preview.refRebars?.length) {
      const refFake = preview.refRebars.map((r, i) => ({
        id: `ref_${i}`,
        chain: { curves: r.curves, closed: r.closed },
        diameter: 16,
      }));
      box = mergeBox(box, bboxOfRebars(refFake));
    }
    const mainFake = preview.rebars.map((r, i) => ({
      id: `m_${i}`,
      chain: { curves: r.curves, closed: r.closed },
      diameter: r.diameter,
    }));
    box = mergeBox(box, bboxOfRebars(mainFake));
    if (!box) return null;

    const bw = Math.max(box.maxX - box.minX, 120);
    const bh = Math.max(box.maxY - box.minY, 80);
    const pad = 16;
    const scale = Math.min((W - pad * 2) / bw, (H - pad * 2) / bh);
    const cx = (box.minX + box.maxX) / 2;
    const cy = (box.minY + box.maxY) / 2;
    const view: View = {
      scale,
      tx: W / 2 - cx * scale,
      ty: H / 2 + cy * scale,
    };

    return {
      view,
      contourPath: preview.contour?.length
        ? loopToScreenPath({ curves: preview.contour }, view)
        : '',
      refPaths: (preview.refRebars ?? []).map((r) =>
        chainToScreenPath({ curves: r.curves, closed: r.closed }, view),
      ),
      rebarPaths: preview.rebars.map((r) => ({
        d: chainToScreenPath({ curves: r.curves, closed: r.closed }, view),
        strokeWidth: Math.max(2.2, Math.min(5, r.diameter * scale * 1.4)),
      })),
    };
  }, [preview]);

  if (!computed) {
    return (
      <div className={`rebar-preview-empty ${className}`}>
        <span>{emptyText}</span>
      </div>
    );
  }

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className={`rebar-preview-svg ${className}`}
      aria-label="钢筋大样形状预览"
    >
      {computed.contourPath ? (
        <path
          d={computed.contourPath}
          fill="rgba(96, 165, 250, 0.08)"
          stroke="#60a5fa"
          strokeWidth={1.2}
          strokeDasharray="4 3"
          opacity={0.75}
        />
      ) : null}
      {computed.refPaths.map((d, i) => (
        <path
          key={`ref-${i}`}
          d={d}
          fill="none"
          stroke="#94a3b8"
          strokeWidth={1.2}
          strokeDasharray="3 2"
          opacity={0.6}
        />
      ))}
      {computed.rebarPaths.map((item, i) => (
        <path
          key={`rb-${i}`}
          d={item.d}
          fill="none"
          stroke={color}
          strokeWidth={item.strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </svg>
  );
}
