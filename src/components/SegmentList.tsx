import { useEffect, useRef, useState } from 'react';
import type { Item, SegmentStep } from '../model';
import { segmentLabel } from '../simpleSegments';
import { useAppStore } from '../store';

const fmt = (value: number): string => String(Number(value.toFixed(1)));

function targetName(itemId: string, items: Item[]): string {
  if (!itemId) return '构造线';
  return items.find((i) => i.id === itemId)?.name ?? '前序钢筋组';
}

function segmentSummary(segment: SegmentStep, items: Item[]): string {
  if (segment.kind === 'start') {
    return `X ${fmt(segment.origin.x)} · Y ${fmt(segment.origin.y)} · Ø${fmt(segment.diameter)}`;
  }
  if (segment.kind === 'straight') {
    if (segment.mode === 'toPoint') {
      return `到点 (${fmt(segment.target.x)}, ${fmt(segment.target.y)})`;
    }
    if (segment.mode === 'hit') {
      return `撞停 ${targetName(segment.targetItemId, items)} · 退距 ${fmt(segment.clearance)}`;
    }
    if (segment.mode === 'alignX') {
      return `对齐 X ${fmt(segment.targetX)} · 转角 ${fmt(segment.turnAngle)}°`;
    }
    if (segment.mode === 'alignY') {
      return `对齐 Y ${fmt(segment.targetY)} · 转角 ${fmt(segment.turnAngle)}°`;
    }
    return `长度 ${fmt(segment.length)} · 转角 ${fmt(segment.turnAngle)}°`;
  }
  if (segment.kind === 'arc') {
    if (segment.mode === 'chordSagitta') {
      return `弦长 ${fmt(segment.chord)} · 矢高 ${fmt(segment.sagitta)} · ${
        segment.side === 'left' ? '左转' : '右转'
      }`;
    }
    if (segment.mode === 'threePoint') {
      return `三点 (${fmt(segment.midPoint.x)}, ${fmt(segment.midPoint.y)}) → (${fmt(
        segment.endPoint.x,
      )}, ${fmt(segment.endPoint.y)})`;
    }
    return `R ${fmt(segment.radius)} · ${fmt(segment.sweepAngle)}° · ${
      segment.side === 'left' ? '左转' : '右转'
    }`;
  }
  if (segment.kind === 'tangentBend') {
    return `贴靠 ${targetName(segment.targetItemId, items)} · 净距 ${fmt(segment.clearance)}`;
  }
  return segment.mode === 'direct' ? '直接闭合' : '开放';
}

const ADD_OPTIONS: Array<{ kind: 'straight' | 'arc' | 'tangentBend'; label: string }> = [
  { kind: 'straight', label: '直线段' },
  { kind: 'arc', label: '圆弧段' },
  { kind: 'tangentBend', label: '贴靠圆弧段' },
];

export function SegmentList({ item }: { item: Item }) {
  const items = useAppStore((s) => s.items);
  const results = useAppStore((s) => s.results);
  const selectedSegmentId = useAppStore((s) => s.selectedSegmentId);
  const selectItem = useAppStore((s) => s.selectItem);
  const selectSegment = useAppStore((s) => s.selectSegment);
  const addSegment = useAppStore((s) => s.addSegment);
  const deleteSegment = useAppStore((s) => s.deleteSegment);
  const updateSegment = useAppStore((s) => s.updateSegment);
  const reorderSegment = useAppStore((s) => s.reorderSegment);

  const [addOpen, setAddOpen] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    id: string;
    place: 'before' | 'after';
  } | null>(null);
  const addRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!addOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (addRef.current && !addRef.current.contains(e.target as Node)) setAddOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [addOpen]);

  const segments = item.segments ?? [];
  const constructionId = items.find((i) => i.kind === 'construction')?.id ?? '';
  const result = results[item.id];
  const issues = result?.issues ?? [];
  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const rebarCount = result?.rebars?.length ?? 0;
  const segmentError = (segmentId: string) =>
    issues.find((i) => i.severity === 'error' && i.segmentId === segmentId);

  return (
    <aside className="object-panel">
      <div className="panel-head">
        <button
          className="icon-button"
          onClick={() => selectItem(constructionId)}
          title="返回对象列表"
        >
          ←
        </button>
        <span>{item.name}</span>
        <span className="panel-count">{segments.length}</span>
      </div>
      <div className="segment-meta">
        {rebarCount} 根钢筋 · {errorCount ? `错误 ${errorCount}` : '无错误'}
      </div>
      <div className="object-list">
        {segments.map((segment, index) => {
          const error = segmentError(segment.id);
          const canBeAuxiliary = segment.kind !== 'start' && segment.kind !== 'close';
          const auxiliary = canBeAuxiliary && segment.auxiliary === true;
          const deletable =
            segment.kind === 'straight' ||
            segment.kind === 'arc' ||
            segment.kind === 'tangentBend';
          return (
            <div
              key={segment.id}
              className={`object-row ${selectedSegmentId === segment.id ? 'active' : ''} ${
                dragId === segment.id ? 'is-dragging' : ''
              } ${dropTarget?.id === segment.id ? `drop-${dropTarget.place}` : ''}`}
              draggable={canBeAuxiliary}
              onDragStart={
                canBeAuxiliary
                  ? (e) => {
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', segment.id);
                      setDragId(segment.id);
                    }
                  : undefined
              }
              onDragEnd={
                canBeAuxiliary
                  ? () => {
                      setDragId(null);
                      setDropTarget(null);
                    }
                  : undefined
              }
              onDragOver={(e) => {
                if (!dragId || dragId === segment.id) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                const rect = e.currentTarget.getBoundingClientRect();
                let place: 'before' | 'after' =
                  e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                if (segment.kind === 'start') place = 'after';
                if (segment.kind === 'close') place = 'before';
                if (
                  !dropTarget ||
                  dropTarget.id !== segment.id ||
                  dropTarget.place !== place
                ) {
                  setDropTarget({ id: segment.id, place });
                }
              }}
              onDrop={(e) => {
                if (!dragId || dragId === segment.id) return;
                e.preventDefault();
                const place =
                  dropTarget?.id === segment.id
                    ? dropTarget.place
                    : segment.kind === 'close'
                      ? 'before'
                      : 'after';
                reorderSegment(item.id, dragId, segment.id, place);
                setDragId(null);
                setDropTarget(null);
              }}
              onClick={() => selectSegment(item.id, segment.id)}
              title={
                canBeAuxiliary
                  ? '点击选中 · 拖动调整顺序'
                  : '点击在画布中高亮该段落'
              }
            >
              <span className="segment-index">{index + 1}</span>
              <span className="object-main">
                <span className="object-name">
                  {segmentLabel(segment.kind)}
                  {auxiliary ? <span className="segment-aux-tag">辅助</span> : null}
                </span>
                <span className="object-meta">{segmentSummary(segment, items)}</span>
              </span>
              <span className="object-badges">
                {error ? (
                  <span className="badge error" title={error.message}>
                    !
                  </span>
                ) : null}
              </span>
              {canBeAuxiliary ? (
                <button
                  className="icon-button"
                  title={auxiliary ? '取消辅助线' : '设为辅助线'}
                  onClick={(e) => {
                    e.stopPropagation();
                    updateSegment(item.id, segment.id, { auxiliary: !auxiliary });
                  }}
                >
                  {auxiliary ? '◆' : '◇'}
                </button>
              ) : null}
              {deletable ? (
                <button
                  className="icon-button danger"
                  title="删除该段落"
                  onClick={(e) => {
                    e.stopPropagation();
                    deleteSegment(item.id, segment.id);
                  }}
                >
                  ×
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
      <div className="object-footer segment-add" ref={addRef}>
        <button className="add-group-button" onClick={() => setAddOpen((open) => !open)}>
          + 添加段落
        </button>
        {addOpen ? (
          <div className="segment-add-popover">
            {ADD_OPTIONS.map((option) => (
              <button
                key={option.kind}
                className="segment-add-option"
                onClick={() => {
                  addSegment(item.id, option.kind);
                  setAddOpen(false);
                }}
              >
                {option.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </aside>
  );
}
