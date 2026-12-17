import { useEffect, useRef, useState } from 'react';
import type { GraphNode, GuideLineMode, Item, ItemMirrorAxisKind, ItemMirrorMode, Vec2 } from '../model';
import { resolveItemDiameter } from '../engine';
import { bboxOfLoop, bboxOfRebars, chainLength } from '../geometry';
import {
  POINT_PICK_OPTIONS,
  exposedParamNodesFor,
  exprInputCount,
  getNodeDef,
  getNodeInputs,
  resolveHitOffsetFlags,
} from '../nodes';
import {
  extractEditableSegments,
  findUnconnectedGeometrySlots,
  formatGeometryTargetOptionLabel,
  getCandidateGeometryItems,
  getDirectTargetIds,
  summarizeSegmentParams,
} from '../directTargets';
import { useAppStore } from '../store';

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function MultiSelect({
  options,
  value,
  onChange,
  placeholder,
}: {
  options: Array<{ id: string; label: string }>;
  value: string[];
  onChange: (ids: string[]) => void;
  placeholder: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const selected = options.filter((o) => value.includes(o.id));
  const summary =
    selected.length === 0
      ? placeholder
      : selected.length === 1
        ? selected[0].label
        : `${selected.length} 个：${selected.map((o) => o.label).join('、')}`;

  return (
    <div className="multi-select" ref={rootRef}>
      <button
        type="button"
        className={`multi-select-trigger ${open ? 'is-open' : ''}`}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={selected.length ? 'multi-select-value' : 'multi-select-placeholder'}>
          {summary}
        </span>
        <span className="multi-select-caret">▾</span>
      </button>
      {open ? (
        <div className="multi-select-popover">
          {options.length ? (
            options.map((o) => (
              <label className="multi-select-option" key={o.id}>
                <input
                  type="checkbox"
                  checked={value.includes(o.id)}
                  onChange={() =>
                    onChange(
                      value.includes(o.id)
                        ? value.filter((id) => id !== o.id)
                        : [...value, o.id],
                    )
                  }
                />
                <span>{o.label}</span>
              </label>
            ))
          ) : (
            <div className="multi-select-empty">没有可引用的前序钢筋组</div>
          )}
        </div>
      ) : null}
    </div>
  );
}

function SimpleContourInspector({ item }: { item: Item }) {
  const results = useAppStore((s) => s.results);
  const updateItemMeta = useAppStore((s) => s.updateItemMeta);
  const updateSimpleContourVertices = useAppStore((s) => s.updateSimpleContourVertices);
  const updateSimpleContourCover = useAppStore((s) => s.updateSimpleContourCover);
  const insertSimpleContourVertex = useAppStore((s) => s.insertSimpleContourVertex);
  const removeSimpleContourVertex = useAppStore((s) => s.removeSimpleContourVertex);
  const setSimpleContourPreset = useAppStore((s) => s.setSimpleContourPreset);
  const setCanvasTool = useAppStore((s) => s.setCanvasTool);
  const setView = useAppStore((s) => s.setView);
  const canvasTool = useAppStore((s) => s.canvasTool);

  const verts = item.simpleContour?.vertices ?? [];
  const result = results[item.id];
  const construction = result?.construction;
  const issues = result?.issues ?? [];
  const bbox = construction ? bboxOfLoop(construction.outer) : null;

  const updateVertex = (idx: number, patch: Partial<Vec2>) => {
    const next = verts.map((v, i) => (i === idx ? { ...v, ...patch } : v));
    updateSimpleContourVertices(item.id, next);
  };

  const addVertexAtEnd = () => {
    if (verts.length < 2) {
      updateSimpleContourVertices(item.id, [
        ...verts,
        { x: (verts[0]?.x ?? 0) + 1000, y: verts[0]?.y ?? 0 },
      ]);
      return;
    }
    const a = verts[verts.length - 1];
    const b = verts[0];
    insertSimpleContourVertex(item.id, verts.length - 1, {
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
    });
  };

  return (
    <div className="inspector">
      <div className="inspector-head">
        <div>
          <div className="inspector-eyebrow">外轮廓（顶点编辑）</div>
          <input
            className="title-input"
            value={item.name}
            onChange={(e) => updateItemMeta(item.id, { name: e.target.value })}
          />
        </div>
      </div>

      <div className="section">
        <div className="section-title">轮廓信息</div>
        <div className="field row">
          <label>可见</label>
          <input
            type="checkbox"
            checked={item.visible}
            onChange={(e) => updateItemMeta(item.id, { visible: e.target.checked })}
          />
        </div>
        <div className="param-row" style={{ marginTop: 6 }}>
          <div className="param-label">
            <span>保护层厚度</span>
            <code>cover</code>
          </div>
          <div className="param-value">
            <input
              type="number"
              min={0}
              max={300}
              step={5}
              value={Math.max(0, Number(item.simpleContour?.cover ?? 40))}
              onChange={(e) => updateSimpleContourCover(item.id, Number(e.target.value))}
            />
            <span>mm</span>
          </div>
        </div>
        <div className="quick-chip-row">
          {[30, 40, 50, 60].map((c) => (
            <button
              key={c}
              type="button"
              className={`ghost-button compact-button ${
                Math.round(Number(item.simpleContour?.cover ?? 40)) === c ? 'is-active' : ''
              }`}
              onClick={() => updateSimpleContourCover(item.id, c)}
            >
              {c} mm
            </button>
          ))}
        </div>
        <div className="stat-grid" style={{ marginTop: 8 }}>
          <Stat label="顶点数" value={`${verts.length}`} />
          <Stat label="状态" value={result?.valid ? '有效闭合' : '有错误'} />
        </div>
        {bbox ? (
          <div className="bbox">
            宽 {(bbox.maxX - bbox.minX).toFixed(0)} × 高 {(bbox.maxY - bbox.minY).toFixed(0)} mm
          </div>
        ) : null}
      </div>

      <div className="section">
        <div className="section-title">快捷外形与拖绘</div>
        <div className="quick-chip-row" style={{ marginBottom: 8 }}>
          <button
            type="button"
            className="ghost-button compact-button"
            onClick={() => setSimpleContourPreset(item.id, 'capbeam')}
          >
            倒角盖梁
          </button>
          <button
            type="button"
            className="ghost-button compact-button"
            onClick={() => setSimpleContourPreset(item.id, 'rect')}
          >
            矩形
          </button>
          <button
            type="button"
            className="ghost-button compact-button"
            onClick={() => setSimpleContourPreset(item.id, 'section')}
          >
            盖梁截面
          </button>
        </div>
        <button
          type="button"
          className={`add-group-button ${canvasTool === 'drawContour' ? 'is-active' : ''}`}
          style={{ width: '100%' }}
          onClick={() => {
            setView('canvas');
            setCanvasTool(canvasTool === 'drawContour' ? 'select' : 'drawContour');
          }}
        >
          {canvasTool === 'drawContour' ? '正在拖绘外轮廓（Esc 取消）' : '在画布上拖绘外轮廓'}
        </button>
      </div>

      <div className="section">
        <div className="section-title">顶点坐标 ({verts.length})</div>
        <div className="vertex-table">
          {verts.map((v, idx) => (
            <div className="vertex-row" key={idx}>
              <span className="vertex-tag">V{idx + 1}</span>
              <label className="xy-field">
                <span>X</span>
                <input
                  type="number"
                  step={10}
                  value={v.x}
                  onChange={(e) => updateVertex(idx, { x: Number(e.target.value) })}
                />
              </label>
              <label className="xy-field">
                <span>Y</span>
                <input
                  type="number"
                  step={10}
                  value={v.y}
                  onChange={(e) => updateVertex(idx, { y: Number(e.target.value) })}
                />
              </label>
              <button
                type="button"
                className="icon-button danger"
                disabled={verts.length <= 3}
                title={verts.length <= 3 ? '至少保留 3 个顶点' : '删除此顶点'}
                onClick={() => removeSimpleContourVertex(item.id, idx)}
              >
                ×
              </button>
            </div>
          ))}
        </div>
        <button
          type="button"
          className="ghost-button"
          style={{ width: '100%', marginTop: 8 }}
          onClick={addVertexAtEnd}
        >
          + 添加顶点
        </button>
        <div className="muted" style={{ marginTop: 6 }}>
          提示：在图形中可直接拖拽顶点位置，点击边中点 + 号可插入顶点，右键顶点可删除。
        </div>
      </div>

      <div className="section">
        <div className="section-title">检查 {issues.length ? `(${issues.length})` : ''}</div>
        {issues.length ? (
          issues.map((issue) => (
            <div key={issue.id} className={`issue-row ${issue.severity}`}>
              <span className="issue-code">{issue.code}</span>
              <span>{issue.message}</span>
            </div>
          ))
        ) : (
          <div className="muted">外轮廓有效。</div>
        )}
      </div>
    </div>
  );
}

function SimpleRebarInspector({ item }: { item: Item }) {
  const results = useAppStore((s) => s.results);
  const updateItemMeta = useAppStore((s) => s.updateItemMeta);
  const updateSimpleRebar = useAppStore((s) => s.updateSimpleRebar);
  const insertSimpleRebarVertex = useAppStore((s) => s.insertSimpleRebarVertex);
  const removeSimpleRebarVertex = useAppStore((s) => s.removeSimpleRebarVertex);

  const data = item.simpleRebar!;
  const verts = data.vertices;
  const result = results[item.id];
  const issues = result?.issues ?? [];

  const updateVertex = (idx: number, patch: Partial<Vec2>) => {
    const next = verts.map((v, i) => (i === idx ? { ...v, ...patch } : v));
    updateSimpleRebar(item.id, { vertices: next });
  };

  const addVertexAtEnd = () => {
    const last = verts[verts.length - 1] ?? { x: 0, y: 0 };
    const prev = verts[verts.length - 2] ?? { x: last.x - 1000, y: last.y };
    const dx = last.x - prev.x;
    const dy = last.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    insertSimpleRebarVertex(item.id, verts.length - 1, {
      x: last.x + (dx / len) * 500,
      y: last.y + (dy / len) * 500,
    });
  };

  return (
    <div className="inspector">
      <div className="inspector-head">
        <div>
          <div className="inspector-eyebrow">测试参考钢筋</div>
          <input
            className="title-input"
            value={item.name}
            onChange={(e) => updateItemMeta(item.id, { name: e.target.value })}
          />
        </div>
      </div>

      <div className="section">
        <div className="section-title">基本属性</div>
        <div className="field row">
          <label>可见</label>
          <input
            type="checkbox"
            checked={item.visible}
            onChange={(e) => updateItemMeta(item.id, { visible: e.target.checked })}
          />
        </div>
        <div className="field row">
          <label>颜色</label>
          <input
            type="color"
            value={item.color ?? '#38bdf8'}
            onChange={(e) => updateItemMeta(item.id, { color: e.target.value })}
          />
        </div>
        <div className="param-row">
          <div className="param-label">
            <span>直径</span>
          </div>
          <div className="param-value">
            <input
              type="number"
              min={6}
              max={60}
              step={2}
              value={data.diameter}
              onChange={(e) =>
                updateSimpleRebar(item.id, {
                  diameter: Math.max(2, Number(e.target.value) || 16),
                })
              }
            />
            <span>mm</span>
          </div>
        </div>
        <div className="field row" style={{ marginTop: 6 }}>
          <label>闭合折线</label>
          <input
            type="checkbox"
            checked={Boolean(data.closed)}
            onChange={(e) => updateSimpleRebar(item.id, { closed: e.target.checked })}
          />
        </div>
      </div>

      <div className="section">
        <div className="section-title">折线顶点 ({verts.length})</div>
        <div className="vertex-table">
          {verts.map((v, idx) => (
            <div className="vertex-row" key={idx}>
              <span className="vertex-tag">V{idx + 1}</span>
              <label className="xy-field">
                <span>X</span>
                <input
                  type="number"
                  step={10}
                  value={v.x}
                  onChange={(e) => updateVertex(idx, { x: Number(e.target.value) })}
                />
              </label>
              <label className="xy-field">
                <span>Y</span>
                <input
                  type="number"
                  step={10}
                  value={v.y}
                  onChange={(e) => updateVertex(idx, { y: Number(e.target.value) })}
                />
              </label>
              <button
                type="button"
                className="icon-button danger"
                disabled={verts.length <= 2}
                title={verts.length <= 2 ? '至少保留 2 个顶点' : '删除此顶点'}
                onClick={() => removeSimpleRebarVertex(item.id, idx)}
              >
                ×
              </button>
            </div>
          ))}
        </div>
        <button
          type="button"
          className="ghost-button"
          style={{ width: '100%', marginTop: 8 }}
          onClick={addVertexAtEnd}
        >
          + 添加顶点
        </button>
      </div>

      <div className="section">
        <div className="section-title">检查 {issues.length ? `(${issues.length})` : ''}</div>
        {issues.length ? (
          issues.map((issue) => (
            <div key={issue.id} className={`issue-row ${issue.severity}`}>
              <span className="issue-code">{issue.code}</span>
              <span>{issue.message}</span>
            </div>
          ))
        ) : (
          <div className="muted">测试钢筋有效。</div>
        )}
      </div>
    </div>
  );
}

function GuideLineInspector({ item }: { item: Item }) {
  const appMode = useAppStore((s) => s.appMode);
  const items = useAppStore((s) => s.items);
  const results = useAppStore((s) => s.results);
  const updateItemMeta = useAppStore((s) => s.updateItemMeta);
  const updateGuideLine = useAppStore((s) => s.updateGuideLine);
  const duplicateItem = useAppStore((s) => s.duplicateItem);

  const data = item.guideLine!;
  const mode: GuideLineMode = data.mode ?? 'segment';
  const result = results[item.id];
  const issues = result?.issues ?? [];
  const dx = data.p1.x - data.p0.x;
  const dy = data.p1.y - data.p0.y;
  const length = Math.hypot(dx, dy);
  const angle = length > 1e-6 ? ((Math.atan2(dy, dx) * 180) / Math.PI).toFixed(1) : '—';

  const cItem = items.find((i) => i.kind === 'construction');
  const cOuter = cItem ? results[cItem.id]?.construction?.outer : undefined;
  const cBox = cOuter ? bboxOfLoop(cOuter) : null;

  const axisVal = Number.isFinite(data.value)
    ? Number(data.value)
    : mode === 'horizontal'
      ? data.p0.y
      : data.p0.x;

  const eyebrowText =
    mode === 'horizontal'
      ? '辅助线（水平）'
      : mode === 'vertical'
        ? '辅助线（竖直）'
        : '辅助线（两点直线）';

  return (
    <div className="inspector">
      <div className="inspector-head">
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="inspector-eyebrow">{eyebrowText}</div>
          <input
            className="title-input"
            value={item.name}
            onChange={(e) => updateItemMeta(item.id, { name: e.target.value })}
          />
        </div>
        {appMode !== 'library' ? (
          <button
            type="button"
            className="ghost-button compact-button"
            onClick={() => duplicateItem(item.id)}
            title="复制此辅助线 (Ctrl+D)"
          >
            ⧉ 复制
          </button>
        ) : null}
      </div>

      <div className="section">
        <div className="section-title">基本属性</div>
        <div className="field">
          <label>辅助线类型</label>
          <select
            className="ref-select"
            value={mode}
            onChange={(e) => updateGuideLine(item.id, { mode: e.target.value as GuideLineMode })}
          >
            <option value="horizontal">水平线（Y 固定，自动贯通轮廓）</option>
            <option value="vertical">竖直线（X 固定，自动贯通轮廓）</option>
            <option value="segment">两点直线（任意倾角）</option>
          </select>
        </div>
        <div className="field row">
          <label>可见</label>
          <input
            type="checkbox"
            checked={item.visible}
            onChange={(e) => updateItemMeta(item.id, { visible: e.target.checked })}
          />
        </div>
        <div className="field row">
          <label>颜色</label>
          <input
            type="color"
            value={item.color ?? '#c084fc'}
            onChange={(e) => updateItemMeta(item.id, { color: e.target.value })}
          />
        </div>
        {mode === 'segment' ? (
          <div className="stat-grid">
            <Stat label="长度" value={`${length.toFixed(1)} mm`} />
            <Stat label="倾角" value={angle === '—' ? '—' : `${angle}°`} />
          </div>
        ) : (
          <div className="stat-grid">
            <Stat label="方向" value={mode === 'horizontal' ? '水平 (0°)' : '竖直 (90°)'} />
            <Stat
              label={mode === 'horizontal' ? '高度 Y' : '位置 X'}
              value={`${axisVal.toFixed(1)} mm`}
            />
          </div>
        )}
      </div>

      {mode === 'horizontal' ? (
        <div className="section">
          <div className="section-title">位置设置 (mm)</div>
          <div className="param-row">
            <div className="param-label">
              <span>高度 Y</span>
              <code>Y = {Math.round(axisVal)}</code>
            </div>
            <div className="param-value">
              <input
                type="number"
                step={10}
                value={axisVal}
                onChange={(e) => updateGuideLine(item.id, { value: Number(e.target.value) })}
              />
              <span>mm</span>
            </div>
          </div>
          {cBox ? (
            <div className="quick-chip-row">
              <button
                type="button"
                className="ghost-button compact-button"
                onClick={() => updateGuideLine(item.id, { value: Math.round(cBox.minY) })}
              >
                底边 ({Math.round(cBox.minY)})
              </button>
              <button
                type="button"
                className="ghost-button compact-button"
                onClick={() =>
                  updateGuideLine(item.id, { value: Math.round((cBox.minY + cBox.maxY) / 2) })
                }
              >
                居中 ({Math.round((cBox.minY + cBox.maxY) / 2)})
              </button>
              <button
                type="button"
                className="ghost-button compact-button"
                onClick={() => updateGuideLine(item.id, { value: Math.round(cBox.maxY) })}
              >
                顶边 ({Math.round(cBox.maxY)})
              </button>
            </div>
          ) : null}
          <div className="muted" style={{ marginTop: 6 }}>
            水平辅助线会自动延伸贯通外轮廓；在图形中可直接按住上下拖动，节点图中配合「求交 + 点筛选」取所需交点。
          </div>
        </div>
      ) : mode === 'vertical' ? (
        <div className="section">
          <div className="section-title">位置设置 (mm)</div>
          <div className="param-row">
            <div className="param-label">
              <span>位置 X</span>
              <code>X = {Math.round(axisVal)}</code>
            </div>
            <div className="param-value">
              <input
                type="number"
                step={10}
                value={axisVal}
                onChange={(e) => updateGuideLine(item.id, { value: Number(e.target.value) })}
              />
              <span>mm</span>
            </div>
          </div>
          {cBox ? (
            <div className="quick-chip-row">
              <button
                type="button"
                className="ghost-button compact-button"
                onClick={() => updateGuideLine(item.id, { value: Math.round(cBox.minX) })}
              >
                左边 ({Math.round(cBox.minX)})
              </button>
              <button
                type="button"
                className="ghost-button compact-button"
                onClick={() =>
                  updateGuideLine(item.id, { value: Math.round((cBox.minX + cBox.maxX) / 2) })
                }
              >
                居中 ({Math.round((cBox.minX + cBox.maxX) / 2)})
              </button>
              <button
                type="button"
                className="ghost-button compact-button"
                onClick={() => updateGuideLine(item.id, { value: Math.round(cBox.maxX) })}
              >
                右边 ({Math.round(cBox.maxX)})
              </button>
            </div>
          ) : null}
          <div className="muted" style={{ marginTop: 6 }}>
            竖直辅助线会自动延伸贯通外轮廓；在图形中可直接按住左右拖动，节点图中配合「求交 + 点筛选」取所需交点。
          </div>
        </div>
      ) : (
        <div className="section">
          <div className="section-title">端点坐标 (mm)</div>
          <div className="vertex-table">
            <div className="vertex-row">
              <span className="vertex-tag">P1</span>
              <label className="xy-field">
                <span>X</span>
                <input
                  type="number"
                  step={10}
                  value={data.p0.x}
                  onChange={(e) =>
                    updateGuideLine(item.id, {
                      p0: { x: Number(e.target.value), y: data.p0.y },
                    })
                  }
                />
              </label>
              <label className="xy-field">
                <span>Y</span>
                <input
                  type="number"
                  step={10}
                  value={data.p0.y}
                  onChange={(e) =>
                    updateGuideLine(item.id, {
                      p0: { x: data.p0.x, y: Number(e.target.value) },
                    })
                  }
                />
              </label>
            </div>
            <div className="vertex-row">
              <span className="vertex-tag">P2</span>
              <label className="xy-field">
                <span>X</span>
                <input
                  type="number"
                  step={10}
                  value={data.p1.x}
                  onChange={(e) =>
                    updateGuideLine(item.id, {
                      p1: { x: Number(e.target.value), y: data.p1.y },
                    })
                  }
                />
              </label>
              <label className="xy-field">
                <span>Y</span>
                <input
                  type="number"
                  step={10}
                  value={data.p1.y}
                  onChange={(e) =>
                    updateGuideLine(item.id, {
                      p1: { x: data.p1.x, y: Number(e.target.value) },
                    })
                  }
                />
              </label>
            </div>
          </div>

          <div className="quick-chip-row" style={{ marginTop: 8 }}>
            <button
              type="button"
              className="ghost-button compact-button"
              onClick={() => updateGuideLine(item.id, { mode: 'horizontal' })}
              title="切换为自动贯通的水平辅助线"
            >
              转为水平线
            </button>
            <button
              type="button"
              className="ghost-button compact-button"
              onClick={() => updateGuideLine(item.id, { mode: 'vertical' })}
              title="切换为自动贯通的竖直辅助线"
            >
              转为竖直线
            </button>
            <button
              type="button"
              className="ghost-button compact-button"
              onClick={() =>
                updateGuideLine(item.id, { p0: data.p1, p1: data.p0 })
              }
              title="交换起点与终点（反转方向向量）"
            >
              翻转方向
            </button>
          </div>
          <div className="muted" style={{ marginTop: 6 }}>
            提示：在图形中可直接拖拽 P1 / P2 端点；钢筋节点图中可通过「辅助线引用」节点引用本直线。
          </div>
        </div>
      )}

      <div className="section">
        <div className="section-title">检查 {issues.length ? `(${issues.length})` : ''}</div>
        {issues.length ? (
          issues.map((issue) => (
            <div key={issue.id} className={`issue-row ${issue.severity}`}>
              <span className="issue-code">{issue.code}</span>
              <span>{issue.message}</span>
            </div>
          ))
        ) : (
          <div className="muted">辅助线有效。</div>
        )}
      </div>
    </div>
  );
}

function ItemInspector({ item }: { item: Item }) {
  const appMode = useAppStore((s) => s.appMode);
  const results = useAppStore((s) => s.results);
  const items = useAppStore((s) => s.items);
  const updateNodeProps = useAppStore((s) => s.updateNodeProps);
  const updateNodeValues = useAppStore((s) => s.updateNodeValues);
  const updateNodeDirectTargets = useAppStore((s) => s.updateNodeDirectTargets);
  const updateItemMeta = useAppStore((s) => s.updateItemMeta);
  const updateItemMirror = useAppStore((s) => s.updateItemMirror);
  const duplicateItem = useAppStore((s) => s.duplicateItem);
  const selectNode = useAppStore((s) => s.selectNode);
  const selectedSegmentNodeId = useAppStore((s) => s.selectedSegmentNodeId);
  const selectSegmentNode = useAppStore((s) => s.selectSegmentNode);
  const startEditGeometryPick = useAppStore((s) => s.startEditGeometryPick);
  const startEditRefPick = useAppStore((s) => s.startEditRefPick);
  const startEditMirrorGuidePick = useAppStore((s) => s.startEditMirrorGuidePick);
  const geometryPickSession = useAppStore((s) => s.geometryPickSession);
  const evaluationMode = useAppStore((s) => s.evaluationMode);
  const dirty = useAppStore((s) => s.dirty);

  const libraryGroups = useAppStore((s) => s.libraryGroups);
  const libraryDetailGroup = useAppStore((s) => s.libraryDetailGroup);
  const libraryDetailDescription = useAppStore((s) => s.libraryDetailDescription);
  const libraryDetailDirty = useAppStore((s) => s.libraryDetailDirty);
  const setLibraryDetailMeta = useAppStore((s) => s.setLibraryDetailMeta);

  const isLibrary = appMode === 'library';

  const result = results[item.id];
  const params = item.graph.nodes
    .filter(
      (n) =>
        (n.data.kind === 'param.number' ||
          n.data.kind === 'param.point' ||
          n.data.kind === 'param.boolean') &&
        n.data.props.exposed !== false,
    )
    .sort((a, b) => String(a.data.props.label).localeCompare(String(b.data.props.label)));
  const refs = item.graph.nodes.filter((n) => n.data.kind.startsWith('ref.'));
  const directGeomSlots = findUnconnectedGeometrySlots(
    item.graph.nodes,
    item.graph.edges,
    item.kind,
  );
  const candidateGeomItems = getCandidateGeometryItems(items, item.id);
  const candidateGeomOptions = candidateGeomItems.map((c) => ({
    id: c.id,
    label: formatGeometryTargetOptionLabel(c),
  }));
  const editableSegments = extractEditableSegments(item, result);
  const activeSegment =
    editableSegments.find((s) => s.nodeId === selectedSegmentNodeId) ?? null;
  const activeSegmentNode = activeSegment
    ? item.graph.nodes.find((n) => n.id === activeSegment.nodeId)
    : undefined;
  const currentIndex = items.findIndex((i) => i.id === item.id);
  const earlier = items.slice(0, Math.max(0, currentIndex));
  const guideTargets = items.filter((i) => i.kind === 'guide');
  const rebarTargets = earlier.filter((i) => i.kind === 'rebar');
  const paramTargets = earlier.filter(
    (i) => exposedParamNodesFor(i.graph.nodes, 'number').length > 0,
  );
  const pointTargets = earlier.filter(
    (i) => exposedParamNodesFor(i.graph.nodes, 'point').length > 0,
  );
  const issues = result?.issues ?? [];
  const construction = item.kind === 'construction' ? result?.construction : undefined;
  const rebars = item.kind === 'rebar' ? result?.rebars ?? [] : [];
  const totalLength = rebars.reduce((s, r) => s + chainLength(r.chain), 0);
  const bbox = construction
    ? bboxOfLoop(construction.outer)
    : rebars.length
      ? bboxOfRebars(rebars)
      : null;
  const constructionItem = items.find((i) => i.kind === 'construction');
  const contourOuter = constructionItem ? results[constructionItem.id]?.construction?.outer : undefined;
  const contourBox = contourOuter ? bboxOfLoop(contourOuter) : null;
  const mirrorMode: ItemMirrorMode = item.mirror?.mode ?? 'off';
  const mirrorAxisKind: ItemMirrorAxisKind = item.mirror?.axisKind ?? 'contourCenterX';
  const mirrorGuideId = String(item.mirror?.guideItemId ?? '');
  const mirrorGuideValid = guideTargets.some((g) => g.id === mirrorGuideId);
  const isPickingMirrorGuide =
    geometryPickSession?.mode === 'edit' &&
    geometryPickSession.targetKind === 'mirrorGuide' &&
    geometryPickSession.itemId === item.id;
  const pending = Boolean(dirty[item.id]);

  return (
    <div className="inspector">
      <div className="inspector-head">
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="inspector-eyebrow">
            {isLibrary ? '钢筋大样（调试中）' : item.kind === 'construction' ? '构造线' : '钢筋组'}
            {pending ? <span className="badge pending">待运行</span> : null}
            {isLibrary && libraryDetailDirty ? (
              <span className="badge pending">未保存</span>
            ) : null}
          </div>
          <input
            className="title-input"
            value={item.name}
            onChange={(e) => updateItemMeta(item.id, { name: e.target.value })}
          />
        </div>
        {!isLibrary && item.kind === 'rebar' ? (
          <button
            type="button"
            className="ghost-button compact-button"
            onClick={() => duplicateItem(item.id)}
            title="复制此钢筋组，保留全部参数与引用 (Ctrl+D)"
          >
            ⧉ 复制
          </button>
        ) : null}
      </div>

      {isLibrary && item.kind === 'rebar' ? (
        <div className="section">
          <div className="section-title">大样库归档信息</div>
          <div className="field">
            <label>所属分组</label>
            <select
              className="ref-select"
              value={libraryDetailGroup}
              onChange={(e) => setLibraryDetailMeta({ group: e.target.value })}
            >
              <option value="">未分组</option>
              {libraryGroups.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
              {libraryDetailGroup && !libraryGroups.includes(libraryDetailGroup) ? (
                <option value={libraryDetailGroup}>{libraryDetailGroup}</option>
              ) : null}
            </select>
          </div>
          <div className="field">
            <label>大样说明（导入前展示给设计人员）</label>
            <textarea
              className="coord-textarea"
              rows={2}
              placeholder="例如：适用于倒角盖梁顶层通长主筋，可调保护层与直径"
              value={libraryDetailDescription}
              onChange={(e) => setLibraryDetailMeta({ description: e.target.value })}
            />
          </div>
        </div>
      ) : null}

      <div className="section">
        <div className="section-title">对象信息</div>
        <div className="field row">
          <label>可见</label>
          <input
            type="checkbox"
            checked={item.visible}
            onChange={(e) => updateItemMeta(item.id, { visible: e.target.checked })}
          />
        </div>
        {item.kind === 'rebar' ? (
          <>
            <div className="field row">
              <label>颜色</label>
              <input
                type="color"
                value={item.color ?? '#f97316'}
                onChange={(e) => updateItemMeta(item.id, { color: e.target.value })}
              />
            </div>
            <div className="param-row" style={{ marginTop: 6 }}>
              <div className="param-label">
                <span>钢筋直径</span>
                <code>Ø{resolveItemDiameter(item)}</code>
              </div>
              <div className="param-value">
                <input
                  type="number"
                  min={4}
                  max={60}
                  step={2}
                  value={resolveItemDiameter(item)}
                  onChange={(e) =>
                    updateItemMeta(item.id, {
                      diameter: Math.max(2, Number(e.target.value) || 16),
                    })
                  }
                />
                <span>mm</span>
              </div>
            </div>
            <div className="quick-chip-row">
              {[12, 16, 20, 25, 28, 32].map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`ghost-button compact-button ${
                    resolveItemDiameter(item) === d ? 'is-active' : ''
                  }`}
                  onClick={() => updateItemMeta(item.id, { diameter: d })}
                >
                  Ø{d}
                </button>
              ))}
            </div>
          </>
        ) : null}
        <div className="stat-grid">
          {item.kind === 'construction' ? (
            <>
              <Stat label="曲线段" value={`${construction?.outer.curves.length ?? 0}`} />
              <Stat
                label="圆弧段"
                value={`${construction?.outer.curves.filter((c) => c.kind === 'arc').length ?? 0}`}
              />
            </>
          ) : (
            <>
              <Stat label="钢筋数量" value={`${rebars.length}`} />
              <Stat label="总长度" value={`${totalLength.toFixed(0)} mm`} />
            </>
          )}
          <Stat label="状态" value={result?.valid ? '有效' : '有错误'} />
        </div>
        {bbox ? (
          <div className="bbox">
            包围盒 {bbox.minX.toFixed(1)}, {bbox.minY.toFixed(1)} → {bbox.maxX.toFixed(1)},{' '}
            {bbox.maxY.toFixed(1)} mm
          </div>
        ) : null}
        {evaluationMode === 'manual' && pending ? (
          <div className="muted">手动模式：修改已记录，点击顶栏「运行」更新结果。</div>
        ) : null}
      </div>

      {!isLibrary && item.kind === 'rebar' ? (
        <div className="section">
          <div className="section-title">
            镜像
            {mirrorMode !== 'off' ? (
              <span className="mirror-status-tag">
                {mirrorMode === 'pair' ? '对称成对' : '仅镜像'}
              </span>
            ) : null}
          </div>
          <div className="segmented mirror-mode-bar" role="group" aria-label="镜像模式">
            {(
              [
                ['off', '关闭'],
                ['pair', '对称成对'],
                ['only', '仅镜像'],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                className={mirrorMode === m ? 'active' : ''}
                onClick={() => updateItemMirror(item.id, m === 'off' ? null : { mode: m })}
              >
                {label}
              </button>
            ))}
          </div>

          {mirrorMode !== 'off' ? (
            <div className="mirror-config-body">
              <div className="field">
                <label>对称轴</label>
                <select
                  className="ref-select"
                  value={mirrorAxisKind}
                  onChange={(e) =>
                    updateItemMirror(item.id, {
                      axisKind: e.target.value as ItemMirrorAxisKind,
                    })
                  }
                >
                  <option value="contourCenterX">
                    外轮廓竖直中心轴
                    {contourBox
                      ? ` (X = ${Math.round((contourBox.minX + contourBox.maxX) / 2)})`
                      : ''}
                  </option>
                  <option value="contourCenterY">
                    外轮廓水平中心轴
                    {contourBox
                      ? ` (Y = ${Math.round((contourBox.minY + contourBox.maxY) / 2)})`
                      : ''}
                  </option>
                  <option value="guide">绑定辅助线（支持竖直/水平/斜线）</option>
                  <option value="customX">自定义竖直轴 (X)</option>
                  <option value="customY">自定义水平轴 (Y)</option>
                </select>
              </div>

              {mirrorAxisKind === 'guide' ? (
                <div className={`ref-card ${!mirrorGuideValid ? 'is-unbound' : ''}`}>
                  <div className="ref-card-head">
                    <span className="ref-card-label">目标辅助线</span>
                    <button
                      type="button"
                      className={`ghost-button compact-button pick-canvas-btn ${
                        isPickingMirrorGuide ? 'is-active' : ''
                      }`}
                      disabled={!guideTargets.length}
                      onClick={() => startEditMirrorGuidePick(item.id)}
                      title="直接在画布上点击一条辅助线作为对称轴"
                    >
                      {isPickingMirrorGuide ? '选取中…' : '图上选取'}
                    </button>
                  </div>
                  <select
                    className="ref-select"
                    value={mirrorGuideValid ? mirrorGuideId : ''}
                    onChange={(e) =>
                      updateItemMirror(item.id, {
                        axisKind: 'guide',
                        guideItemId: e.target.value,
                      })
                    }
                  >
                    <option value="">
                      {guideTargets.length ? '请选择辅助线' : '暂无辅助线（请在左侧添加）'}
                    </option>
                    {guideTargets.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              {mirrorAxisKind === 'customX' || mirrorAxisKind === 'customY' ? (
                <div>
                  <div className="param-row">
                    <div className="param-label">
                      <span>{mirrorAxisKind === 'customX' ? '轴线位置 X' : '轴线高度 Y'}</span>
                      <code>{mirrorAxisKind === 'customX' ? 'X' : 'Y'}</code>
                    </div>
                    <div className="param-value">
                      <input
                        type="number"
                        step={10}
                        value={Number(item.mirror?.axisValue ?? 0)}
                        onChange={(e) =>
                          updateItemMirror(item.id, {
                            axisValue: Number(e.target.value),
                          })
                        }
                      />
                      <span>mm</span>
                    </div>
                  </div>
                  {contourBox ? (
                    <div className="quick-chip-row">
                      <button
                        type="button"
                        className="ghost-button compact-button"
                        onClick={() =>
                          updateItemMirror(item.id, {
                            axisValue: Math.round(
                              mirrorAxisKind === 'customX'
                                ? (contourBox.minX + contourBox.maxX) / 2
                                : (contourBox.minY + contourBox.maxY) / 2,
                            ),
                          })
                        }
                      >
                        外轮廓居中 (
                        {Math.round(
                          mirrorAxisKind === 'customX'
                            ? (contourBox.minX + contourBox.maxX) / 2
                            : (contourBox.minY + contourBox.maxY) / 2,
                        )}
                        )
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div className="muted">
                {mirrorMode === 'pair'
                  ? '保留原筋并联动生成镜像筋；修改参数、拖动控制点或移动对称轴时两侧同步更新。'
                  : '仅输出镜像后的钢筋（翻转方向）；左右不对称时可先复制一份再开启此项独立调整。'}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="section">
        <div className="section-title">参数 {params.length ? `(${params.length})` : ''}</div>
        {params.length ? (
          params.map((node) =>
            node.data.kind === 'param.boolean' ? (
              <div className="param-row" key={node.id}>
                <div className="param-label">
                  <span>{String(node.data.props.label ?? '开关')}</span>
                  <code>{String(node.data.props.key ?? '')}</code>
                </div>
                <label className="param-value" style={{ cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={Boolean(node.data.props.value)}
                    onChange={(e) =>
                      updateNodeProps(item.id, node.id, { value: e.target.checked })
                    }
                  />
                  <span>{node.data.props.value ? '开' : '关'}</span>
                </label>
              </div>
            ) : node.data.kind === 'param.point' ? (
              <div className="param-point-row" key={node.id}>
                <div className="param-point-head">
                  <div className="param-label">
                    <span>{String(node.data.props.label ?? '控制点')}</span>
                    <code>{String(node.data.props.key ?? '')}</code>
                  </div>
                  <span className="param-unit">{String(node.data.props.unit ?? 'mm')}</span>
                </div>
                <div className="param-point-inputs">
                  <label className="xy-field">
                    <span>X</span>
                    <input
                      type="number"
                      value={Number(node.data.props.x ?? 0)}
                      step={node.data.props.step ?? 1}
                      onChange={(e) =>
                        updateNodeProps(item.id, node.id, { x: Number(e.target.value) })
                      }
                    />
                  </label>
                  <label className="xy-field">
                    <span>Y</span>
                    <input
                      type="number"
                      value={Number(node.data.props.y ?? 0)}
                      step={node.data.props.step ?? 1}
                      onChange={(e) =>
                        updateNodeProps(item.id, node.id, { y: Number(e.target.value) })
                      }
                    />
                  </label>
                </div>
              </div>
            ) : (
              <div className="param-row" key={node.id}>
                <div className="param-label">
                  <span>{String(node.data.props.label ?? '参数')}</span>
                  <code>{String(node.data.props.key ?? '')}</code>
                </div>
                <div className="param-value">
                  <input
                    type="number"
                    value={Number(node.data.props.value ?? 0)}
                    min={node.data.props.min}
                    max={node.data.props.max}
                    step={node.data.props.step ?? 1}
                    onChange={(e) =>
                      updateNodeProps(item.id, node.id, { value: Number(e.target.value) })
                    }
                  />
                  <span>{String(node.data.props.unit ?? '')}</span>
                </div>
              </div>
            ),
          )
        ) : (
          <div className="muted">
            {isLibrary
              ? '该对象没有暴露参数。可在节点图中添加「数值参数」或「控制点参数」节点。'
              : '该钢筋大样没有可调参数。'}
          </div>
        )}
        {params.length ? (
          <div className="muted">
            控制点可在图形中直接拖动，修改参数后{evaluationMode === 'auto' ? '立即重算。' : '等待运行。'}
          </div>
        ) : null}
      </div>

      {editableSegments.length ? (
        <div className="section">
          <div className="section-title">
            钢筋段落 ({editableSegments.length})
          </div>
          <div className="seg-list">
            {editableSegments.map((seg) => {
              const segNode = item.graph.nodes.find((n) => n.id === seg.nodeId);
              const isSel = seg.nodeId === selectedSegmentNodeId;
              const summary = segNode
                ? summarizeSegmentParams(segNode, seg.editablePorts, items)
                : '';
              return (
                <button
                  key={seg.nodeId}
                  type="button"
                  className={`seg-list-item ${isSel ? 'is-selected' : ''} ${
                    seg.hasError ? 'is-error' : ''
                  }`}
                  onClick={() => selectSegmentNode(isSel ? null : seg.nodeId)}
                  title={seg.errorMessage ?? '点击选中该段落并在下方修改未连线参数'}
                >
                  <span className="seg-list-badge">{seg.badge}</span>
                  <span className="seg-list-main">
                    <span className="seg-list-name">{seg.displayLabel}</span>
                    {summary ? <span className="seg-list-summary">{summary}</span> : null}
                  </span>
                  {seg.hasError ? <span className="badge error">!</span> : null}
                </button>
              );
            })}
          </div>

          {activeSegment && activeSegmentNode ? (
            <div className="seg-editor-box">
              <div className="seg-editor-head">
                <span className="seg-list-badge">{activeSegment.badge}</span>
                <span className="seg-editor-title">{activeSegment.displayLabel}</span>
                {isLibrary ? (
                  <button
                    type="button"
                    className="icon-button"
                    onClick={() => selectNode(activeSegment.nodeId)}
                    title="定位到节点图"
                  >
                    ↗
                  </button>
                ) : null}
              </div>

              {activeSegment.editablePorts.map(({ port, kind }) => {
                if (kind === 'number') {
                  const val = Number(activeSegmentNode.data.values?.[port.name] ?? port.default ?? 0);
                  const isAngle = port.name === 'turnAngle' || port.name === 'angle';
                  return (
                    <div key={port.name} className="seg-editor-field">
                      <div className="param-row">
                        <div className="param-label">
                          <span>{port.label}</span>
                        </div>
                        <div className="param-value">
                          <input
                            type="number"
                            step={isAngle ? 5 : 10}
                            value={Number.isFinite(val) ? val : 0}
                            onChange={(e) =>
                              updateNodeValues(item.id, activeSegment.nodeId, {
                                [port.name]: Number(e.target.value),
                              })
                            }
                          />
                          <span>{isAngle ? '°' : 'mm'}</span>
                        </div>
                      </div>
                      {isAngle ? (
                        <div className="quick-chip-row">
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
                                updateNodeValues(item.id, activeSegment.nodeId, {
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
                  const checked = Boolean(
                    activeSegmentNode.data.values?.[port.name] ?? port.default,
                  );
                  return (
                    <div className="field row" key={port.name}>
                      <label>{port.label}</label>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          updateNodeValues(item.id, activeSegment.nodeId, {
                            [port.name]: e.target.checked,
                          })
                        }
                      />
                    </div>
                  );
                }

                if (kind === 'point' || kind === 'vector') {
                  const raw =
                    activeSegmentNode.data.values?.[port.name] ??
                    (port.default as { x: number; y: number } | undefined) ?? { x: 0, y: 0 };
                  const px = Number(raw?.x ?? 0);
                  const py = Number(raw?.y ?? 0);
                  return (
                    <div className="param-point-row" key={port.name}>
                      <div className="param-point-head">
                        <div className="param-label">
                          <span>{port.label}</span>
                        </div>
                      </div>
                      <div className="param-point-inputs">
                        <label className="xy-field">
                          <span>X</span>
                          <input
                            type="number"
                            step={10}
                            value={Number.isFinite(px) ? px : 0}
                            onChange={(e) =>
                              updateNodeValues(item.id, activeSegment.nodeId, {
                                [port.name]: { x: Number(e.target.value), y: py },
                              })
                            }
                          />
                        </label>
                        <label className="xy-field">
                          <span>Y</span>
                          <input
                            type="number"
                            step={10}
                            value={Number.isFinite(py) ? py : 0}
                            onChange={(e) =>
                              updateNodeValues(item.id, activeSegment.nodeId, {
                                [port.name]: { x: px, y: Number(e.target.value) },
                              })
                            }
                          />
                        </label>
                      </div>
                    </div>
                  );
                }

                if (kind === 'geometry') {
                  const rawIds = getDirectTargetIds(activeSegmentNode, port.name);
                  const validIds = rawIds.filter((id) =>
                    candidateGeomItems.some((c) => c.id === id),
                  );
                  const isPickingThis =
                    geometryPickSession?.mode === 'edit' &&
                    geometryPickSession.itemId === item.id &&
                    geometryPickSession.nodeId === activeSegment.nodeId &&
                    geometryPickSession.portName === port.name;
                  return (
                    <div className="seg-editor-geom" key={port.name}>
                      <div className="seg-editor-geom-head">
                        <span>{port.label}</span>
                        <button
                          type="button"
                          className={`ghost-button compact-button pick-canvas-btn ${
                            isPickingThis ? 'is-active' : ''
                          }`}
                          onClick={() =>
                            startEditGeometryPick(item.id, activeSegment.nodeId, port.name)
                          }
                          title="在图形画布上直接点击外轮廓、钢筋或参考线作为目标"
                        >
                          {isPickingThis ? '正在图上选取…' : '图上选取'}
                        </button>
                      </div>
                      {port.variadic ? (
                        <MultiSelect
                          options={candidateGeomOptions}
                          value={validIds}
                          onChange={(next) =>
                            updateNodeDirectTargets(item.id, activeSegment.nodeId, port.name, next)
                          }
                          placeholder="未选择轮廓/钢筋/参考线"
                        />
                      ) : (
                        <select
                          className="ref-select"
                          value={validIds[0] ?? ''}
                          onChange={(e) =>
                            updateNodeDirectTargets(
                              item.id,
                              activeSegment.nodeId,
                              port.name,
                              e.target.value ? [e.target.value] : [],
                            )
                          }
                        >
                          <option value="">未选择目标几何</option>
                          {candidateGeomOptions.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  );
                }

                return null;
              })}
            </div>
          ) : (
            <div className="muted" style={{ marginTop: 6 }}>
              在图形中点击钢筋段落端点，或在上方点选段落，即可修改未连线参数或重选目标几何。
            </div>
          )}
        </div>
      ) : null}

      <div className="section">
        <div className="section-title">
          引用 {refs.length + directGeomSlots.length ? `(${refs.length + directGeomSlots.length})` : ''}
        </div>
        {refs.length || directGeomSlots.length ? (
          <>
          {directGeomSlots.map((slot) => {
            const slotNode = item.graph.nodes.find((n) => n.id === slot.nodeId);
            if (!slotNode) return null;
            const rawIds = getDirectTargetIds(slotNode, slot.portName);
            const validIds = rawIds.filter((id) => candidateGeomItems.some((c) => c.id === id));
            const isPickingThis =
              geometryPickSession?.mode === 'edit' &&
              geometryPickSession.itemId === item.id &&
              geometryPickSession.nodeId === slot.nodeId &&
              geometryPickSession.portName === slot.portName;
            return (
              <div
                className={`ref-card ${!validIds.length ? 'is-unbound' : ''}`}
                key={`direct:${slot.nodeId}:${slot.portName}`}
              >
                <div className="ref-card-head">
                  <span className="ref-card-label">{slot.label}</span>
                  <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                    <button
                      type="button"
                      className={`ghost-button compact-button pick-canvas-btn ${
                        isPickingThis ? 'is-active' : ''
                      }`}
                      onClick={() => startEditGeometryPick(item.id, slot.nodeId, slot.portName)}
                      title="直接在画布上点击选择轮廓、钢筋或参考线"
                    >
                      {isPickingThis ? '选取中…' : '图上选取'}
                    </button>
                    {isLibrary ? (
                      <button
                        className="icon-button"
                        onClick={() => selectNode(slot.nodeId)}
                        title="定位到节点图"
                      >
                        ↗
                      </button>
                    ) : null}
                  </div>
                </div>
                {slot.variadic ? (
                  <MultiSelect
                    options={candidateGeomOptions}
                    value={validIds}
                    onChange={(next) =>
                      updateNodeDirectTargets(item.id, slot.nodeId, slot.portName, next)
                    }
                    placeholder="未选择目标几何"
                  />
                ) : (
                  <select
                    className="ref-select"
                    value={validIds[0] ?? ''}
                    onChange={(e) =>
                      updateNodeDirectTargets(
                        item.id,
                        slot.nodeId,
                        slot.portName,
                        e.target.value ? [e.target.value] : [],
                      )
                    }
                  >
                    <option value="">未选择目标几何</option>
                    {candidateGeomOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            );
          })}
          {refs.map((node) => {
            const customLabel = String(node.data.props.label ?? '').trim();
            const displayLabel = customLabel || getNodeDef(node.data.kind)?.label || node.data.kind;
            if (node.data.kind === 'ref.construction') {
              return (
                <div className="ref-card" key={node.id}>
                  <div className="ref-card-head">
                    <span className="ref-card-label">{displayLabel}</span>
                    {isLibrary ? (
                      <button
                        className="icon-button"
                        onClick={() => selectNode(node.id)}
                        title="定位到节点图"
                      >
                        ↗
                      </button>
                    ) : null}
                  </div>
                  <div className="ref-card-fixed">构造线（固定）</div>
                </div>
              );
            }

            if (node.data.kind === 'ref.guideLine') {
              const targetId = String(node.data.props.targetItemId ?? '');
              const validTarget = guideTargets.some((t) => t.id === targetId);
              const isPickingThis =
                geometryPickSession?.mode === 'edit' &&
                geometryPickSession.itemId === item.id &&
                geometryPickSession.nodeId === node.id;
              return (
                <div className={`ref-card ${!validTarget ? 'is-unbound' : ''}`} key={node.id}>
                  <div className="ref-card-head">
                    <span className="ref-card-label">{displayLabel}</span>
                    <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                      <button
                        type="button"
                        className={`ghost-button compact-button pick-canvas-btn ${
                          isPickingThis ? 'is-active' : ''
                        }`}
                        disabled={!guideTargets.length}
                        onClick={() => startEditRefPick(item.id, node.id)}
                        title="直接在画布上点击选择辅助线 / 参考线"
                      >
                        {isPickingThis ? '选取中…' : '图上选取'}
                      </button>
                      {isLibrary ? (
                        <button
                          className="icon-button"
                          onClick={() => selectNode(node.id)}
                          title="定位到节点图（可改显示名）"
                        >
                          ↗
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <select
                    className="ref-select"
                    value={validTarget ? targetId : ''}
                    onChange={(e) =>
                      updateNodeProps(item.id, node.id, { targetItemId: e.target.value })
                    }
                  >
                    <option value="">未选择辅助线</option>
                    {guideTargets.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
              );
            }

            if (node.data.kind === 'ref.rebarGroup') {
              const targetId = String(node.data.props.targetItemId ?? '');
              const validTarget = rebarTargets.some((t) => t.id === targetId);
              const isPickingThis =
                geometryPickSession?.mode === 'edit' &&
                geometryPickSession.itemId === item.id &&
                geometryPickSession.nodeId === node.id;
              return (
                <div className={`ref-card ${!validTarget ? 'is-unbound' : ''}`} key={node.id}>
                  <div className="ref-card-head">
                    <span className="ref-card-label">{displayLabel}</span>
                    <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                      <button
                        type="button"
                        className={`ghost-button compact-button pick-canvas-btn ${
                          isPickingThis ? 'is-active' : ''
                        }`}
                        disabled={!rebarTargets.length}
                        onClick={() => startEditRefPick(item.id, node.id)}
                        title="直接在画布上点击选择前序钢筋组"
                      >
                        {isPickingThis ? '选取中…' : '图上选取'}
                      </button>
                      {isLibrary ? (
                        <button
                          className="icon-button"
                          onClick={() => selectNode(node.id)}
                          title="定位到节点图（可改显示名）"
                        >
                          ↗
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <select
                    className="ref-select"
                    value={validTarget ? targetId : ''}
                    onChange={(e) =>
                      updateNodeProps(item.id, node.id, { targetItemId: e.target.value })
                    }
                  >
                    <option value="">未选择钢筋组</option>
                    {rebarTargets.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
              );
            }

            if (node.data.kind === 'ref.rebarGroups') {
              const ids = Array.isArray(node.data.props.targetItemIds)
                ? node.data.props.targetItemIds.map((id: unknown) => String(id))
                : [];
              const validIds = ids.filter((id: string) =>
                rebarTargets.some((t) => t.id === id),
              );
              const isPickingThis =
                geometryPickSession?.mode === 'edit' &&
                geometryPickSession.itemId === item.id &&
                geometryPickSession.nodeId === node.id;
              return (
                <div
                  className={`ref-card ${!validIds.length ? 'is-unbound' : ''}`}
                  key={node.id}
                >
                  <div className="ref-card-head">
                    <span className="ref-card-label">{displayLabel}</span>
                    <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                      <button
                        type="button"
                        className={`ghost-button compact-button pick-canvas-btn ${
                          isPickingThis ? 'is-active' : ''
                        }`}
                        disabled={!rebarTargets.length}
                        onClick={() => startEditRefPick(item.id, node.id)}
                        title="直接在画布上点击多选前序钢筋组"
                      >
                        {isPickingThis ? '选取中…' : '图上选取'}
                      </button>
                      {isLibrary ? (
                        <button
                          className="icon-button"
                          onClick={() => selectNode(node.id)}
                          title="定位到节点图（可多选前序钢筋组）"
                        >
                          ↗
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <MultiSelect
                    options={rebarTargets.map((t) => ({ id: t.id, label: t.name }))}
                    value={validIds}
                    onChange={(next) =>
                      updateNodeProps(item.id, node.id, { targetItemIds: next })
                    }
                    placeholder="未选择钢筋组"
                  />
                </div>
              );
            }

            if (node.data.kind === 'ref.param') {
              const targetId = String(node.data.props.targetItemId ?? '');
              const targetItem = paramTargets.find((t) => t.id === targetId);
              const targetParams = targetItem
                ? exposedParamNodesFor(targetItem.graph.nodes, 'number')
                : [];
              const paramKey = String(node.data.props.paramKey ?? '');
              const validParam = targetParams.some((p) => String(p.data.props.key ?? '') === paramKey);
              return (
                <div
                  className={`ref-card ${!targetItem || !validParam ? 'is-unbound' : ''}`}
                  key={node.id}
                >
                  <div className="ref-card-head">
                    <span className="ref-card-label">{displayLabel}</span>
                    {isLibrary ? (
                      <button
                        className="icon-button"
                        onClick={() => selectNode(node.id)}
                        title="定位到节点图（可改显示名）"
                      >
                        ↗
                      </button>
                    ) : null}
                  </div>
                  <div className="ref-select-pair">
                    <select
                      className="ref-select"
                      value={targetItem ? targetId : ''}
                      onChange={(e) => {
                        const nextTarget = paramTargets.find((t) => t.id === e.target.value);
                        const firstParam = nextTarget
                          ? exposedParamNodesFor(nextTarget.graph.nodes, 'number')[0]
                          : undefined;
                        updateNodeProps(item.id, node.id, {
                          targetItemId: e.target.value,
                          paramKey: String(firstParam?.data.props.key ?? ''),
                        });
                      }}
                    >
                      <option value="">对象…</option>
                      {paramTargets.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                    <select
                      className="ref-select"
                      value={validParam ? paramKey : ''}
                      onChange={(e) =>
                        updateNodeProps(item.id, node.id, { paramKey: e.target.value })
                      }
                    >
                      <option value="">参数…</option>
                      {targetParams.map((p) => (
                        <option key={p.id} value={String(p.data.props.key)}>
                          {String(p.data.props.label ?? p.data.props.key)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              );
            }

            if (node.data.kind === 'ref.point') {
              const targetId = String(node.data.props.targetItemId ?? '');
              const targetItem = pointTargets.find((t) => t.id === targetId);
              const targetPoints = targetItem
                ? exposedParamNodesFor(targetItem.graph.nodes, 'point')
                : [];
              const paramKey = String(node.data.props.paramKey ?? '');
              const validParam = targetPoints.some((p) => String(p.data.props.key ?? '') === paramKey);
              return (
                <div
                  className={`ref-card ${!targetItem || !validParam ? 'is-unbound' : ''}`}
                  key={node.id}
                >
                  <div className="ref-card-head">
                    <span className="ref-card-label">{displayLabel}</span>
                    {isLibrary ? (
                      <button
                        className="icon-button"
                        onClick={() => selectNode(node.id)}
                        title="定位到节点图（可改显示名）"
                      >
                        ↗
                      </button>
                    ) : null}
                  </div>
                  <div className="ref-select-pair">
                    <select
                      className="ref-select"
                      value={targetItem ? targetId : ''}
                      onChange={(e) => {
                        const nextTarget = pointTargets.find((t) => t.id === e.target.value);
                        const firstPoint = nextTarget
                          ? exposedParamNodesFor(nextTarget.graph.nodes, 'point')[0]
                          : undefined;
                        updateNodeProps(item.id, node.id, {
                          targetItemId: e.target.value,
                          paramKey: String(firstPoint?.data.props.key ?? ''),
                        });
                      }}
                    >
                      <option value="">对象…</option>
                      {pointTargets.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                    <select
                      className="ref-select"
                      value={validParam ? paramKey : ''}
                      onChange={(e) =>
                        updateNodeProps(item.id, node.id, { paramKey: e.target.value })
                      }
                    >
                      <option value="">控制点…</option>
                      {targetPoints.map((p) => (
                        <option key={p.id} value={String(p.data.props.key)}>
                          {String(p.data.props.label ?? p.data.props.key)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              );
            }

            return null;
          })}
          </>
        ) : (
          <div className="muted">该对象没有引用其他对象。</div>
        )}
      </div>

      <div className="section">
        <div className="section-title">检查 {issues.length ? `(${issues.length})` : ''}</div>
        {issues.length ? (
          issues.map((issue) => (
            <button
              key={issue.id}
              className={`issue-row ${issue.severity}`}
              onClick={() => isLibrary && issue.nodeId && selectNode(issue.nodeId)}
              disabled={!isLibrary || !issue.nodeId}
            >
              <span className="issue-code">{issue.code}</span>
              <span>{issue.message}</span>
            </button>
          ))
        ) : (
          <div className="muted">没有发现问题。</div>
        )}
      </div>
    </div>
  );
}

function NodeInspector({ item, node }: { item: Item; node: GraphNode }) {
  const items = useAppStore((s) => s.items);
  const edges = item.graph.edges;
  const results = useAppStore((s) => s.results);
  const updateNodeProps = useAppStore((s) => s.updateNodeProps);
  const updateNodeValues = useAppStore((s) => s.updateNodeValues);
  const updateNodeDirectTargets = useAppStore((s) => s.updateNodeDirectTargets);
  const startEditRefPick = useAppStore((s) => s.startEditRefPick);
  const deleteNode = useAppStore((s) => s.deleteNode);
  const selectNode = useAppStore((s) => s.selectNode);

  const def = getNodeDef(node.data.kind);
  if (!def) return <div className="inspector">未知节点类型</div>;
  const inputPorts = getNodeInputs(def, node);

  const currentIndex = items.findIndex((i) => i.id === item.id);
  const earlier = items.slice(0, Math.max(0, currentIndex));
  const guideTargets = items.filter((i) => i.kind === 'guide');
  const paramTargets = earlier.filter(
    (i) => exposedParamNodesFor(i.graph.nodes, 'number').length > 0,
  );
  const pointTargets = earlier.filter(
    (i) => exposedParamNodesFor(i.graph.nodes, 'point').length > 0,
  );
  const rebarTargets = earlier.filter((i) => i.kind === 'rebar');
  const candidateGeomItems = getCandidateGeometryItems(items, item.id);
  const candidateGeomOptions = candidateGeomItems.map((c) => ({
    id: c.id,
    label: formatGeometryTargetOptionLabel(c),
  }));
  const targetItem = items.find((i) => i.id === node.data.props.targetItemId);
  const targetParams = targetItem
    ? exposedParamNodesFor(targetItem.graph.nodes, 'number')
    : [];
  const targetPoints = targetItem
    ? exposedParamNodesFor(targetItem.graph.nodes, 'point')
    : [];
  const nodeIssues = (results[item.id]?.issues ?? []).filter((i) => i.nodeId === node.id);
  const hitFlags = resolveHitOffsetFlags(node);
  const itemDiameter = resolveItemDiameter(item);
  const constructionItem = items.find((i) => i.kind === 'construction');
  const contourCover = Math.max(
    0,
    Number(
      (constructionItem ? results[constructionItem.id]?.construction?.cover : undefined) ??
        constructionItem?.simpleContour?.cover ??
        40,
    ),
  );

  return (
    <div className="inspector">
      <div className="inspector-head">
        <div>
          <div className="inspector-eyebrow">
            {def.category} · 节点 <code>{node.id}</code>
          </div>
          <div className="inspector-title">{def.label}</div>
        </div>
        <button className="icon-button" onClick={() => selectNode(null)} title="返回对象属性">
          ×
        </button>
      </div>

      {node.data.kind === 'param.number' ? (
        <div className="section">
          <div className="section-title">参数设置</div>
          <div className="field">
            <label>显示名</label>
            <input
              value={String(node.data.props.label ?? '')}
              onChange={(e) => updateNodeProps(item.id, node.id, { label: e.target.value })}
            />
          </div>
          <div className="field">
            <label>参数键</label>
            <input value={String(node.data.props.key ?? '')} readOnly />
          </div>
          <div className="field">
            <label>数值</label>
            <input
              type="number"
              value={Number(node.data.props.value ?? 0)}
              onChange={(e) => updateNodeProps(item.id, node.id, { value: Number(e.target.value) })}
            />
          </div>
          <div className="field">
            <label>单位</label>
            <input
              value={String(node.data.props.unit ?? '')}
              onChange={(e) => updateNodeProps(item.id, node.id, { unit: e.target.value })}
            />
          </div>
          <div className="field row">
            <label>暴露到属性面板</label>
            <input
              type="checkbox"
              checked={node.data.props.exposed !== false}
              onChange={(e) =>
                updateNodeProps(item.id, node.id, { exposed: e.target.checked })
              }
            />
          </div>
        </div>
      ) : null}

      {node.data.kind === 'param.point' ? (
        <div className="section">
          <div className="section-title">控制点设置</div>
          <div className="field">
            <label>显示名</label>
            <input
              value={String(node.data.props.label ?? '')}
              onChange={(e) => updateNodeProps(item.id, node.id, { label: e.target.value })}
            />
          </div>
          <div className="field">
            <label>参数键</label>
            <input value={String(node.data.props.key ?? '')} readOnly />
          </div>
          <div className="field-pair">
            <div className="field">
              <label>X</label>
              <input
                type="number"
                value={Number(node.data.props.x ?? 0)}
                step={node.data.props.step ?? 1}
                onChange={(e) => updateNodeProps(item.id, node.id, { x: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label>Y</label>
              <input
                type="number"
                value={Number(node.data.props.y ?? 0)}
                step={node.data.props.step ?? 1}
                onChange={(e) => updateNodeProps(item.id, node.id, { y: Number(e.target.value) })}
              />
            </div>
          </div>
          <div className="field-pair">
            <div className="field">
              <label>拖拽步进</label>
              <input
                type="number"
                min={0.1}
                step={1}
                value={Number(node.data.props.step ?? 1)}
                onChange={(e) =>
                  updateNodeProps(item.id, node.id, { step: Math.max(0.1, Number(e.target.value)) })
                }
              />
            </div>
            <div className="field">
              <label>单位</label>
              <input
                value={String(node.data.props.unit ?? 'mm')}
                onChange={(e) => updateNodeProps(item.id, node.id, { unit: e.target.value })}
              />
            </div>
          </div>
          <div className="field row">
            <label>暴露到图形与属性面板</label>
            <input
              type="checkbox"
              checked={node.data.props.exposed !== false}
              onChange={(e) =>
                updateNodeProps(item.id, node.id, { exposed: e.target.checked })
              }
            />
          </div>
        </div>
      ) : null}

      {node.data.kind === 'param.boolean' ? (
        <div className="section">
          <div className="section-title">开关参数设置</div>
          <div className="field">
            <label>显示名</label>
            <input
              placeholder="例如：向右镜像、启用弯钩"
              value={String(node.data.props.label ?? '')}
              onChange={(e) => updateNodeProps(item.id, node.id, { label: e.target.value })}
            />
          </div>
          <div className="field">
            <label>参数键</label>
            <input value={String(node.data.props.key ?? '')} readOnly />
          </div>
          <div className="field row">
            <label>当前开关状态（{node.data.props.value ? '开 / 真' : '关 / 假'}）</label>
            <input
              type="checkbox"
              checked={Boolean(node.data.props.value)}
              onChange={(e) =>
                updateNodeProps(item.id, node.id, { value: e.target.checked })
              }
            />
          </div>
          <div className="field row">
            <label>暴露到属性面板</label>
            <input
              type="checkbox"
              checked={node.data.props.exposed !== false}
              onChange={(e) =>
                updateNodeProps(item.id, node.id, { exposed: e.target.checked })
              }
            />
          </div>
          <div className="muted">
            可连入「条件选择」节点控制方向、角度或左右分支；暴露后在布筋属性面板可直接勾选切换。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'logic.compare' ? (
        <div className="section">
          <div className="section-title">条件比较设置</div>
          <div className="field">
            <label>比较方式</label>
            <select
              value={String(node.data.props.op ?? '>')}
              onChange={(e) => updateNodeProps(item.id, node.id, { op: e.target.value })}
            >
              <option value=">">A &gt; B（大于）</option>
              <option value=">=">A ≥ B（大于等于）</option>
              <option value="<">A &lt; B（小于）</option>
              <option value="<=">A ≤ B（小于等于）</option>
              <option value="==">A = B（等于）</option>
              <option value="!=">A ≠ B（不等于）</option>
            </select>
          </div>
          <div className="muted">
            常用于比较坐标（例如控制点 X 与对称轴辅助线 X），自动判断钢筋位于左侧还是右侧并驱动「条件选择」。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'logic.select' ? (
        <div className="section">
          <div className="section-title">条件选择设置</div>
          <div className="field">
            <label>分支值类型</label>
            <select
              value={String(node.data.props.mode ?? 'number')}
              onChange={(e) => updateNodeProps(item.id, node.id, { mode: e.target.value })}
            >
              <option value="number">数值分支（可在节点上直接填真值/假值）</option>
              <option value="any">通用分支（可连接路径、钢筋、点、向量、几何）</option>
            </select>
          </div>
          <div className="muted">
            条件为真时输出「真 (是)」，为假时输出「假 (否)」。未选中的分支报错会被自动忽略，适合按左右方向切换起笔角度或整条路径分支（撞停不同底边/倒角斜边）。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'param.pass' ? (
        <div className="section">
          <div className="section-title">传递参数设置</div>
          <div className="field">
            <label>显示名</label>
            <input
              placeholder="例如：顶筋起弯点、箍筋间距"
              value={String(node.data.props.label ?? '')}
              onChange={(e) => updateNodeProps(item.id, node.id, { label: e.target.value })}
            />
          </div>
          <div className="field">
            <label>参数键</label>
            <input value={String(node.data.props.key ?? '')} readOnly />
          </div>
          <div className="muted">
            把上游节点的计算结果以该参数键暴露，后续钢筋组可用「参数引用」节点引用；该节点无需连到输出。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'ref.param' ? (
        <div className="section">
          <div className="section-title">引用设置</div>
          <div className="field">
            <label>显示名</label>
            <input
              placeholder="例如：盖梁宽、保护层"
              value={String(node.data.props.label ?? '')}
              onChange={(e) => updateNodeProps(item.id, node.id, { label: e.target.value })}
            />
          </div>
          <div className="field">
            <label>前序对象</label>
            <select
              value={String(node.data.props.targetItemId ?? '')}
              onChange={(e) => {
                const nextTarget = items.find((i) => i.id === e.target.value);
                const firstParam = nextTarget
                  ? exposedParamNodesFor(nextTarget.graph.nodes, 'number')[0]
                  : undefined;
                updateNodeProps(item.id, node.id, {
                  targetItemId: e.target.value,
                  paramKey: String(firstParam?.data.props.key ?? ''),
                });
              }}
            >
              <option value="">未选择</option>
              {paramTargets.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>参数</label>
            <select
              value={String(node.data.props.paramKey ?? '')}
              onChange={(e) => updateNodeProps(item.id, node.id, { paramKey: e.target.value })}
            >
              <option value="">未选择</option>
              {targetParams.map((n) => (
                <option key={n.id} value={String(n.data.props.key)}>
                  {String(n.data.props.label ?? n.data.props.key)}
                </option>
              ))}
            </select>
          </div>
          <div className="muted">可选前序对象的数值参数或「传递参数」节点；自定义显示名后，在图形视图的属性栏即可直接识别并下拉切换。</div>
        </div>
      ) : null}

      {node.data.kind === 'ref.point' ? (
        <div className="section">
          <div className="section-title">引用设置</div>
          <div className="field">
            <label>显示名</label>
            <input
              placeholder="例如：顶部控制点、左侧控制点"
              value={String(node.data.props.label ?? '')}
              onChange={(e) => updateNodeProps(item.id, node.id, { label: e.target.value })}
            />
          </div>
          <div className="field">
            <label>前序对象</label>
            <select
              value={String(node.data.props.targetItemId ?? '')}
              onChange={(e) => {
                const nextTarget = items.find((i) => i.id === e.target.value);
                const firstPoint = nextTarget
                  ? exposedParamNodesFor(nextTarget.graph.nodes, 'point')[0]
                  : undefined;
                updateNodeProps(item.id, node.id, {
                  targetItemId: e.target.value,
                  paramKey: String(firstPoint?.data.props.key ?? ''),
                });
              }}
            >
              <option value="">未选择</option>
              {pointTargets.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>控制点</label>
            <select
              value={String(node.data.props.paramKey ?? '')}
              onChange={(e) => updateNodeProps(item.id, node.id, { paramKey: e.target.value })}
            >
              <option value="">未选择</option>
              {targetPoints.map((n) => (
                <option key={n.id} value={String(n.data.props.key)}>
                  {String(n.data.props.label ?? n.data.props.key)}
                </option>
              ))}
            </select>
          </div>
          <div className="muted">引用前序对象中暴露的「控制点参数」，输出可直接接入几何节点。</div>
        </div>
      ) : null}

      {node.data.kind === 'ref.guideLine' ? (
        <div className="section">
          <div className="section-title">引用设置</div>
          <div className="field">
            <label>显示名</label>
            <input
              placeholder="例如：中心轴线、弯起基准线、支座线"
              value={String(node.data.props.label ?? '')}
              onChange={(e) => updateNodeProps(item.id, node.id, { label: e.target.value })}
            />
          </div>
          <div className="field">
            <div className="seg-editor-geom-head">
              <label>目标辅助线</label>
              <button
                type="button"
                className="ghost-button compact-button pick-canvas-btn"
                disabled={!guideTargets.length}
                onClick={() => startEditRefPick(item.id, node.id)}
                title="切换到画布点击辅助线，选完自动返回节点图"
              >
                图上选取
              </button>
            </div>
            <select
              value={String(node.data.props.targetItemId ?? '')}
              onChange={(e) => updateNodeProps(item.id, node.id, { targetItemId: e.target.value })}
            >
              <option value="">未选择</option>
              {guideTargets.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </select>
          </div>
          <div className="muted">
            输出直线可直接接入求交、投影、撞停、曲线偏移或曲线取点等几何节点，同时提供起点、终点、方向向量与长度。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'ref.rebarGroup' ? (
        <div className="section">
          <div className="section-title">引用设置</div>
          <div className="field">
            <label>显示名</label>
            <input
              placeholder="例如：顶筋、底筋、箍筋"
              value={String(node.data.props.label ?? '')}
              onChange={(e) => updateNodeProps(item.id, node.id, { label: e.target.value })}
            />
          </div>
          <div className="field">
            <div className="seg-editor-geom-head">
              <label>前序钢筋组</label>
              <button
                type="button"
                className="ghost-button compact-button pick-canvas-btn"
                disabled={!rebarTargets.length}
                onClick={() => startEditRefPick(item.id, node.id)}
                title="切换到画布点击目标钢筋，选完自动返回节点图"
              >
                图上选取
              </button>
            </div>
            <select
              value={String(node.data.props.targetItemId ?? '')}
              onChange={(e) => updateNodeProps(item.id, node.id, { targetItemId: e.target.value })}
            >
              <option value="">未选择</option>
              {rebarTargets.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </select>
          </div>
          <div className="muted">自定义显示名后，保存为模板复用时可在图上直接点选或下拉重新绑定。</div>
        </div>
      ) : null}

      {node.data.kind === 'ref.rebarGroups' ? (
        <div className="section">
          <div className="section-title">引用设置</div>
          <div className="field">
            <label>显示名</label>
            <input
              placeholder="例如：顶筋 + 底筋"
              value={String(node.data.props.label ?? '')}
              onChange={(e) => updateNodeProps(item.id, node.id, { label: e.target.value })}
            />
          </div>
          <div className="field">
            <div className="seg-editor-geom-head">
              <label>前序钢筋组（可多选）</label>
              <button
                type="button"
                className="ghost-button compact-button pick-canvas-btn"
                disabled={!rebarTargets.length}
                onClick={() => startEditRefPick(item.id, node.id)}
                title="切换到画布点击多选目标钢筋，选完自动返回节点图"
              >
                图上选取
              </button>
            </div>
            <MultiSelect
              options={rebarTargets.map((i) => ({ id: i.id, label: i.name }))}
              value={
                Array.isArray(node.data.props.targetItemIds)
                  ? node.data.props.targetItemIds.map((id: unknown) => String(id))
                  : []
              }
              onChange={(ids) => updateNodeProps(item.id, node.id, { targetItemIds: ids })}
              placeholder="未选择"
            />
          </div>
          <div className="muted">按勾选顺序合并各钢筋组的钢筋列表，仅可选择列表中更靠前的钢筋组。</div>
        </div>
      ) : null}

      {node.data.kind === 'point.pick' ? (
        <div className="section">
          <div className="section-title">筛选设置</div>
          <div className="field">
            <label>挑选规则</label>
            <select
              value={String(node.data.props.mode ?? 'minX')}
              onChange={(e) => updateNodeProps(item.id, node.id, { mode: e.target.value })}
            >
              {POINT_PICK_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="muted">
            常接在「求交」之后，用于从辅助线与外轮廓或钢筋组的多个交点中稳定挑出目标点。按序号取值时 0 表示第 1 个，负数（如 -1）表示倒数第 1 个。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'geom.rayFirstHit' ? (
        <div className="section">
          <div className="section-title">投影设置</div>
          <div className="field">
            <label>退距方式</label>
            <select
              value={String(node.data.props.clearanceMode ?? 'normal')}
              onChange={(e) =>
                updateNodeProps(item.id, node.id, { clearanceMode: e.target.value })
              }
            >
              <option value="normal">垂直净距（点到目标垂距 = 总退距）</option>
              <option value="alongRay">沿射线回退（沿反方向退固定距离）</option>
            </select>
          </div>
          <div className="field">
            <label>切向朝向</label>
            <select
              value={String(node.data.props.tangentSide ?? 'right')}
              onChange={(e) =>
                updateNodeProps(item.id, node.id, { tangentSide: e.target.value })
              }
            >
              <option value="right">右转（沿射线面向目标向右）</option>
              <option value="left">左转（沿射线面向目标向左）</option>
              <option value="alongRay">顺射线滑移（与射线呈锐角）</option>
            </select>
          </div>
          <div className="field row">
            <label>自动含本筋半径（+{(itemDiameter / 2).toFixed(1)} mm）</label>
            <input
              type="checkbox"
              checked={hitFlags.includeSelfRadius}
              onChange={(e) =>
                updateNodeProps(item.id, node.id, { includeSelfRadius: e.target.checked })
              }
            />
          </div>
          <div className="field row">
            <label>自动含目标筋半径（命中钢筋时 +d目标/2）</label>
            <input
              type="checkbox"
              checked={hitFlags.includeTargetRadius}
              onChange={(e) =>
                updateNodeProps(item.id, node.id, { includeTargetRadius: e.target.checked })
              }
            />
          </div>
          <div className="field row">
            <label>自动含外轮廓保护层（+{contourCover} mm）</label>
            <input
              type="checkbox"
              checked={hitFlags.includeContourCover}
              onChange={(e) =>
                updateNodeProps(item.id, node.id, { includeContourCover: e.target.checked })
              }
            />
          </div>
          <div className="muted">
            命中外轮廓时自动按「保护层 + 本筋半径 + 净距」退让；命中其他钢筋时自动按「目标筋半径 + 本筋半径 + 净距」退让。若不同目标需独立额外净距，可先经过「净距目标」节点。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'geom.clearanceTarget' ? (
        <div className="section">
          <div className="section-title">说明</div>
          <div className="muted">
            为单个几何体指定独立额外净距后接入「沿向量投影 / 直线段撞停 / 贴靠弯弧段」。也可按目标单独勾选「含目标筋半径」或「含保护层」。
          </div>
        </div>
      ) : null}

      {node.data.kind.startsWith('seg.') ? (
        <div className="section">
          <div className="section-title">段落编号与名称</div>
          <div className="field">
            <label>段落编号（自定义序号）</label>
            <input
              placeholder="留空按默认 S1、S2…（如 1、2、S1、L1）"
              maxLength={12}
              value={String(node.data.props.segmentCode ?? '')}
              onChange={(e) =>
                updateNodeProps(item.id, node.id, { segmentCode: e.target.value })
              }
            />
          </div>
          <div className="field">
            <label>段落名称（可选）</label>
            <input
              placeholder={`留空按默认显示「${def.label}」`}
              value={String(node.data.props.label ?? '')}
              onChange={(e) => updateNodeProps(item.id, node.id, { label: e.target.value })}
            />
          </div>
          <div className="muted">
            布置钢筋时，画布端点标签与右侧段落列表会优先按自定义编号自然排序并显示；留空则按默认 S1、S2… 编号。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.start' ? (
        <div className="section">
          <div className="section-title">路径起点设置</div>
          <div className="field">
            <label>初始定向方式</label>
            <select
              value={String(node.data.props.dirMode ?? 'angle')}
              onChange={(e) => updateNodeProps(item.id, node.id, { dirMode: e.target.value })}
            >
              <option value="angle">按角度 (°)：0°向右，90°向上</option>
              <option value="vector">按方向向量</option>
            </select>
          </div>
          <div className="muted">
            开启一条可连续拼接的钢筋路径；弯弧半径大于 0 时，后续直线折角会自动按半径倒圆，填 0 保留尖角。路径输出可直接连入「钢筋组」或「钢筋组输出」。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.straight' ? (
        <div className="section">
          <div className="section-title">直线段设置</div>
          <div className="field">
            <label>止点模式</label>
            <select
              value={String(node.data.props.mode ?? 'length')}
              onChange={(e) => updateNodeProps(item.id, node.id, { mode: e.target.value })}
            >
              <option value="length">定长延伸（转角 + 长度）</option>
              <option value="toPoint">连到目标点</option>
              <option value="hit">撞停投影（遇构造线/钢筋按退距截停）</option>
              <option value="alignX">对齐到指定 X 坐标</option>
              <option value="alignY">对齐到指定 Y 坐标</option>
            </select>
          </div>
          {node.data.props.mode === 'hit' ? (
            <>
              <div className="field">
                <label>退距方式</label>
                <select
                  value={String(node.data.props.clearanceMode ?? 'normal')}
                  onChange={(e) =>
                    updateNodeProps(item.id, node.id, { clearanceMode: e.target.value })
                  }
                >
                  <option value="normal">垂直净距（点到目标垂距 = 退距）</option>
                  <option value="alongRay">沿射线回退</option>
                </select>
              </div>
              <div className="field">
                <label>撞后切向（游标转向）</label>
                <select
                  value={String(node.data.props.afterHitTangent ?? 'keep')}
                  onChange={(e) =>
                    updateNodeProps(item.id, node.id, { afterHitTangent: e.target.value })
                  }
                >
                  <option value="keep">保持原前进方向</option>
                  <option value="right">转为目标切向 · 右转（面向目标向右）</option>
                  <option value="left">转为目标切向 · 左转（面向目标向左）</option>
                  <option value="alongRay">转为目标切向 · 顺来向滑移</option>
                </select>
              </div>
              <div className="field row">
                <label>自动含本筋半径（+{(itemDiameter / 2).toFixed(1)} mm）</label>
                <input
                  type="checkbox"
                  checked={hitFlags.includeSelfRadius}
                  onChange={(e) =>
                    updateNodeProps(item.id, node.id, { includeSelfRadius: e.target.checked })
                  }
                />
              </div>
              <div className="field row">
                <label>自动含目标筋半径（命中钢筋时 +d目标/2）</label>
                <input
                  type="checkbox"
                  checked={hitFlags.includeTargetRadius}
                  onChange={(e) =>
                    updateNodeProps(item.id, node.id, { includeTargetRadius: e.target.checked })
                  }
                />
              </div>
              <div className="field row">
                <label>自动含外轮廓保护层（+{contourCover} mm）</label>
                <input
                  type="checkbox"
                  checked={hitFlags.includeContourCover}
                  onChange={(e) =>
                    updateNodeProps(item.id, node.id, { includeContourCover: e.target.checked })
                  }
                />
              </div>
            </>
          ) : null}
          <div className="muted">
            转角为相对当前前进方向的偏转角：正值左转（逆时针），负值右转（顺时针），0 为直行。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.crank' ? (
        <div className="section">
          <div className="section-title">弯起段设置</div>
          <div className="field">
            <label>弯起形式</label>
            <select
              value={String(node.data.props.pattern ?? 'hat')}
              onChange={(e) => updateNodeProps(item.id, node.id, { pattern: e.target.value })}
            >
              <option value="hat">对称帽形弯起（斜上 + 顶平 + 斜下）</option>
              <option value="single">单侧斜弯抬升（斜上 + 顶平）</option>
            </select>
          </div>
          <div className="field">
            <label>弯起朝向</label>
            <select
              value={String(node.data.props.side ?? 'left')}
              onChange={(e) => updateNodeProps(item.id, node.id, { side: e.target.value })}
            >
              <option value="left">左侧 / 向上抬升</option>
              <option value="right">右侧 / 向下弯起</option>
            </select>
          </div>
          <div className="muted">
            顶平段长填 0 可生成倒 V 形弯起（配合弯弧半径自动形成圆弧顶）。帽形弯起结束后自动恢复原前进方向。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.arc' ? (
        <div className="section">
          <div className="section-title">圆弧段设置</div>
          <div className="field">
            <label>圆弧模式</label>
            <select
              value={String(node.data.props.mode ?? 'tangent')}
              onChange={(e) => updateNodeProps(item.id, node.id, { mode: e.target.value })}
            >
              <option value="tangent">相切圆弧（半径 + 圆心角）</option>
              <option value="chordSagitta">弦长 + 矢高（大半径缓曲线）</option>
              <option value="threePoint">续接三点圆弧（自动接当前末端）</option>
            </select>
          </div>
          {node.data.props.mode !== 'threePoint' ? (
            <div className="field">
              <label>弯曲方向</label>
              <select
                value={String(node.data.props.side ?? 'left')}
                onChange={(e) => updateNodeProps(item.id, node.id, { side: e.target.value })}
              >
                <option value="left">左转 / 向上凸</option>
                <option value="right">右转 / 向下凸</option>
              </select>
            </div>
          ) : null}
          <div className="muted">
            相切模式自动与前一段平滑相切；弦长+矢高模式适合桥梁竖曲线、拱筋等大半径圆弧。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.hook' ? (
        <div className="section">
          <div className="section-title">标准弯钩设置</div>
          <div className="field">
            <label>弯钩样式</label>
            <select
              value={String(node.data.props.hookType ?? '180')}
              onChange={(e) => updateNodeProps(item.id, node.id, { hookType: e.target.value })}
            >
              <option value="90">90° 直钩</option>
              <option value="135">135° 抗震钩</option>
              <option value="180">180° 半圆回弯钩</option>
            </select>
          </div>
          <div className="field">
            <label>应用位置</label>
            <select
              value={String(node.data.props.position ?? 'both')}
              onChange={(e) => updateNodeProps(item.id, node.id, { position: e.target.value })}
            >
              <option value="both">首尾双端</option>
              <option value="end">仅尾端</option>
              <option value="start">仅首端</option>
            </select>
          </div>
          <div className="field">
            <label>弯折朝向</label>
            <select
              value={String(node.data.props.side ?? 'left')}
              onChange={(e) => updateNodeProps(item.id, node.id, { side: e.target.value })}
            >
              <option value="left">左侧 / 同向内弯</option>
              <option value="right">右侧 / 同向外弯</option>
            </select>
          </div>
          <div className="muted">
            平直段填 0 时按规范默认取值（90°取 5d、135°取 10d、180°取 3d）；弯弧半径填 0 时继承路径弯弧半径或取 2.5d。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.mirrorComplete' ? (
        <div className="section">
          <div className="section-title">对称补全设置</div>
          <div className="field">
            <label>对称轴方式</label>
            <select
              value={String(node.data.props.axisMode ?? 'vertical')}
              onChange={(e) => updateNodeProps(item.id, node.id, { axisMode: e.target.value })}
            >
              <option value="vertical">竖直轴 (X = 常数)</option>
              <option value="horizontal">水平轴 (Y = 常数)</option>
              <option value="twoPoints">两点定轴</option>
            </select>
          </div>
          <div className="field">
            <label>对称连接端</label>
            <select
              value={String(node.data.props.joinAt ?? 'start')}
              onChange={(e) => updateNodeProps(item.id, node.id, { joinAt: e.target.value })}
            >
              <option value="start">从起点侧镜像连接（适合从对称轴起笔）</option>
              <option value="end">从末端侧镜像连接（适合画到对称轴结束）</option>
            </select>
          </div>
          <div className="muted">
            只需拼出半根钢筋即可自动镜像并焊成一根连续钢筋；若端腿越过对称轴再镜像，可直接形成 X 形交叉八字脚。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.close' ? (
        <div className="section">
          <div className="section-title">闭合收口设置</div>
          <div className="field">
            <label>收口样式</label>
            <select
              value={String(node.data.props.closeType ?? 'direct')}
              onChange={(e) => updateNodeProps(item.id, node.id, { closeType: e.target.value })}
            >
              <option value="direct">直接封闭（连回起点）</option>
              <option value="hook135">135° 双弯钩闭合（标准箍筋接头）</option>
              <option value="crossOverlap">交叉出头闭合（护栏/瓶形箍接头）</option>
              <option value="arc">圆弧封闭（跑道形/圆弧封口）</option>
            </select>
          </div>
          {node.data.props.closeType === 'hook135' ? (
            <div className="field">
              <label>弯钩方向</label>
              <select
                value={String(node.data.props.hookSide ?? 'inward')}
                onChange={(e) => updateNodeProps(item.id, node.id, { hookSide: e.target.value })}
              >
                <option value="inward">向内</option>
                <option value="outward">向外</option>
              </select>
            </div>
          ) : null}
          <div className="muted">
            将开放路径收口闭合，支持普通闭合、135° 双弯钩、角点交叉出头及相切圆弧封闭。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.stirrup' ? (
        <div className="section">
          <div className="section-title">轮廓箍筋设置</div>
          <div className="field">
            <label>接头 / 开口样式</label>
            <select
              value={String(node.data.props.jointType ?? 'hook135')}
              onChange={(e) => updateNodeProps(item.id, node.id, { jointType: e.target.value })}
            >
              <option value="hook135">135° 双弯钩闭合箍</option>
              <option value="closed">纯闭合箍筋</option>
              <option value="crossOverlap">角点交叉出头箍</option>
              <option value="openTopOut">顶部开口外撇脚</option>
              <option value="openBottomIn">底部开口内折留缝</option>
            </select>
          </div>
          <div className="muted">
            直接基于构造线或任意闭合轮廓按保护层内偏移生成箍筋；修改「接头索引」可切换弯钩/开口所在的角点或边。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.startOnEdge' ? (
        <div className="section">
          <div className="section-title">贴边起笔设置</div>
          <div className="field">
            <label>沿边前进方向</label>
            <select
              value={String(node.data.props.direction ?? 'ccw')}
              onChange={(e) => updateNodeProps(item.id, node.id, { direction: e.target.value })}
            >
              <option value="ccw">逆时针（默认轮廓方向）</option>
              <option value="cw">顺时针（反向沿该边）</option>
            </select>
          </div>
          <div className="field">
            <label>起笔定位方式</label>
            <select
              value={String(node.data.props.offsetMode ?? 'distance')}
              onChange={(e) => updateNodeProps(item.id, node.id, { offsetMode: e.target.value })}
            >
              <option value="distance">距起端固定距离 (mm)</option>
              <option value="ratio">沿边比例 (0 ~ 1)</option>
            </select>
          </div>
          <div className="muted">
            自动在构造线（或其保护层内偏移轮廓）的指定边上取起笔点和沿边切向，适合与构造线联动的底筋、顶筋和斜底托筋。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.followEdge' ? (
        <div className="section">
          <div className="section-title">沿轮廓贴边设置</div>
          <div className="field">
            <label>沿轮廓绕向</label>
            <select
              value={String(node.data.props.direction ?? 'ccw')}
              onChange={(e) => updateNodeProps(item.id, node.id, { direction: e.target.value })}
            >
              <option value="ccw">逆时针</option>
              <option value="cw">顺时针</option>
            </select>
          </div>
          <div className="field">
            <label>终止条件</label>
            <select
              value={String(node.data.props.stopMode ?? 'edges')}
              onChange={(e) => updateNodeProps(item.id, node.id, { stopMode: e.target.value })}
            >
              <option value="edges">走过指定边数（支持末边退距）</option>
              <option value="distance">沿边走过指定总长度 (mm)</option>
              <option value="toPoint">沿边走到目标点最近投影处</option>
            </select>
          </div>
          <div className="muted">
            从当前路径末端吸附到轮廓（或内偏移轮廓）并沿边界连续行走，支持直线与圆弧边，转角自动按路径弯弧半径倒圆。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.detour' ? (
        <div className="section">
          <div className="section-title">避让凹槽设置</div>
          <div className="field">
            <label>凹槽形状</label>
            <select
              value={String(node.data.props.shape ?? 'trapezoid')}
              onChange={(e) => updateNodeProps(item.id, node.id, { shape: e.target.value })}
            >
              <option value="trapezoid">折线梯形凹槽（带自动弯折倒圆）</option>
              <option value="arc">平滑 S 形双切圆弧槽（波浪让位）</option>
            </select>
          </div>
          <div className="field">
            <label>避让偏移方向</label>
            <select
              value={String(node.data.props.side ?? 'right')}
              onChange={(e) => updateNodeProps(item.id, node.id, { side: e.target.value })}
            >
              <option value="right">右侧 / 向下凹</option>
              <option value="left">左侧 / 向上凸</option>
            </select>
          </div>
          <div className="muted">
            用于绕过预应力波纹管、预留孔洞或交叉钢筋；凹槽结束后自动回到原轴线并保持原前进方向。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.nestedArray' ? (
        <div className="section">
          <div className="section-title">偏移嵌套阵列设置</div>
          <div className="field">
            <label>嵌套偏移方向</label>
            <select
              value={String(node.data.props.side ?? 'right')}
              onChange={(e) => updateNodeProps(item.id, node.id, { side: e.target.value })}
            >
              <option value="right">右侧（常见向下 / 向内侧嵌套）</option>
              <option value="left">左侧（常见向上 / 向外侧嵌套）</option>
            </select>
          </div>
          <div className="muted">
            按法向层间距生成多层同心/平行嵌套钢筋（适合多层弯起筋、多层 U 形筋）；小弯弧向内收缩时自动转为直线斜接，并支持设置「逐层端缩」使内层两端逐级收短。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.segmentedArray' ? (
        <div className="section">
          <div className="section-title">分段间距阵列设置</div>
          <div className="field">
            <label>分段规格</label>
            <input
              placeholder="例如：5*100 + 10*150 + 5*100"
              value={String(node.data.props.spec ?? '')}
              onChange={(e) => updateNodeProps(item.id, node.id, { spec: e.target.value })}
            />
          </div>
          <div className="field row">
            <label>自动对称镜像后半段</label>
            <input
              type="checkbox"
              checked={Boolean(node.data.props.symmetric)}
              onChange={(e) =>
                updateNodeProps(item.id, node.id, { symmetric: e.target.checked })
              }
            />
          </div>
          <div className="field">
            <label>排布定向方式</label>
            <select
              value={String(node.data.props.dirMode ?? 'angle')}
              onChange={(e) => updateNodeProps(item.id, node.id, { dirMode: e.target.value })}
            >
              <option value="angle">按角度 (°)</option>
              <option value="vector">按方向向量</option>
            </select>
          </div>
          <div className="muted">
            格式支持 <code>数量*间距</code>（也支持 <code>×</code> 或 <code>x</code>），多段用 <code>+</code>、逗号或空格分隔；相邻分区自动共用分界钢筋不重复生成，同时输出总道数与总跨度。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.tangentBend' ? (
        <div className="section">
          <div className="section-title">贴靠弯弧段设置</div>
          <div className="field">
            <label>贴靠后出射方式</label>
            <select
              value={String(node.data.props.exitMode ?? 'symmetric')}
              onChange={(e) => updateNodeProps(item.id, node.id, { exitMode: e.target.value })}
            >
              <option value="symmetric">对称折离（按相同折角折回）</option>
              <option value="angle">指定折离角（自由控制出射角度）</option>
              <option value="follow">贴靠后沿目标直行（不再折离）</option>
            </select>
          </div>
          <div className="field">
            <label>贴靠切向朝向</label>
            <select
              value={String(node.data.props.tangentSide ?? 'alongRay')}
              onChange={(e) => updateNodeProps(item.id, node.id, { tangentSide: e.target.value })}
            >
              <option value="alongRay">顺来向滑移（自动选钝角平顺方向）</option>
              <option value="right">贴目标右转（面向目标向右）</option>
              <option value="left">贴目标左转（面向目标向左）</option>
            </select>
          </div>
          <div className="field row">
            <label>自动含本筋半径（+{(itemDiameter / 2).toFixed(1)} mm）</label>
            <input
              type="checkbox"
              checked={hitFlags.includeSelfRadius}
              onChange={(e) =>
                updateNodeProps(item.id, node.id, { includeSelfRadius: e.target.checked })
              }
            />
          </div>
          <div className="field row">
            <label>自动含目标筋半径（命中钢筋时 +d目标/2）</label>
            <input
              type="checkbox"
              checked={hitFlags.includeTargetRadius}
              onChange={(e) =>
                updateNodeProps(item.id, node.id, { includeTargetRadius: e.target.checked })
              }
            />
          </div>
          <div className="field row">
            <label>自动含外轮廓保护层（+{contourCover} mm）</label>
            <input
              type="checkbox"
              checked={hitFlags.includeContourCover}
              onChange={(e) =>
                updateNodeProps(item.id, node.id, { includeContourCover: e.target.checked })
              }
            />
          </div>
          <div className="muted">
            保证弯弧外缘顶点严格相切于目标钢筋或构造线。三项自动开关开启时，额外净距填 0 即可自动按外轮廓保护层或两侧钢筋半径严格贴靠。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.joinPaths' ? (
        <div className="section">
          <div className="section-title">路径合并设置</div>
          <div className="field">
            <label>端点拼接方式</label>
            <select
              value={String(node.data.props.mode ?? 'auto')}
              onChange={(e) => updateNodeProps(item.id, node.id, { mode: e.target.value })}
            >
              <option value="auto">自动匹配最近端点</option>
              <option value="startToStart">同起点双向合并（自动反转路径 A）</option>
              <option value="endToStart">A 尾接 B 头（顺序连接）</option>
              <option value="endToEnd">A 尾接 B 尾（自动反转路径 B）</option>
            </select>
          </div>
          <div className="muted">
            适合从墩中心线/顶部切点分别向左、向右画出左右不对称的两支路径后焊成一根连续钢筋；接缝处若为同心同半径相切圆弧，会自动合并为整段圆弧。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'math.expr' ? (
        <div className="section">
          <div className="section-title">表达式设置</div>
          <div className="field">
            <label>表达式</label>
            <input
              placeholder="例如：(a + b) / 2 或 hypot(a, b)"
              value={String(node.data.props.expression ?? '')}
              onChange={(e) =>
                updateNodeProps(item.id, node.id, { expression: e.target.value })
              }
            />
          </div>
          <div className="field row">
            <label>输入变量数（a ~ i）</label>
            <div className="node-stepper">
              <button
                type="button"
                className="stepper-btn"
                disabled={exprInputCount(node) <= 1}
                onClick={() =>
                  updateNodeProps(item.id, node.id, {
                    inputCount: Math.max(1, exprInputCount(node) - 1),
                  })
                }
              >
                -
              </button>
              <span className="stepper-count">{exprInputCount(node)}</span>
              <button
                type="button"
                className="stepper-btn"
                disabled={exprInputCount(node) >= 9}
                onClick={() =>
                  updateNodeProps(item.id, node.id, {
                    inputCount: Math.min(9, exprInputCount(node) + 1),
                  })
                }
              >
                +
              </button>
            </div>
          </div>
          <div className="muted">
            支持 + - * / % ^ ()、变量 a~i（不区分大小写）、常量 pi，以及 abs、sqrt、min、max、hypot、pow、round、floor、ceil、sin/cos/tan、sind/cosd/tand（角度制）等函数。
          </div>
        </div>
      ) : null}

      <div className="section">
        <div className="section-title">输入</div>
        {inputPorts.length ? (
          inputPorts.map((port) => {
            const incoming = edges.filter(
              (e) => e.target === node.id && e.targetHandle === port.name,
            );
            const connected = incoming.length > 0;
            const literal = node.data.values?.[port.name];
            return (
              <div className="field" key={port.name}>
                <label>
                  {port.label}
                  {port.variadic ? <span className="tiny">（多连）</span> : null}
                </label>
                {connected ? (
                  <div className="connected">
                    已连接 {port.variadic ? `${incoming.length} 条` : ''}
                  </div>
                ) : port.type === 'number' ? (
                  <input
                    type="number"
                    value={Number(literal ?? port.default ?? 0)}
                    onChange={(e) =>
                      updateNodeValues(item.id, node.id, {
                        [port.name]: Number(e.target.value),
                      })
                    }
                  />
                ) : port.type === 'boolean' ? (
                  <input
                    type="checkbox"
                    checked={Boolean(literal ?? port.default)}
                    onChange={(e) =>
                      updateNodeValues(item.id, node.id, {
                        [port.name]: e.target.checked,
                      })
                    }
                  />
                ) : port.type === 'geometry' ? (
                  (() => {
                    const rawIds = getDirectTargetIds(node, port.name);
                    const validIds = rawIds.filter((id) =>
                      candidateGeomItems.some((c) => c.id === id),
                    );
                    return (
                      <div>
                        {port.variadic ? (
                          <MultiSelect
                            options={candidateGeomOptions}
                            value={validIds}
                            onChange={(ids) =>
                              updateNodeDirectTargets(item.id, node.id, port.name, ids)
                            }
                            placeholder="直接选轮廓/钢筋/参考线"
                          />
                        ) : (
                          <select
                            className="ref-select"
                            value={validIds[0] ?? ''}
                            onChange={(e) =>
                              updateNodeDirectTargets(
                                item.id,
                                node.id,
                                port.name,
                                e.target.value ? [e.target.value] : [],
                              )
                            }
                          >
                            <option value="">直接选轮廓/钢筋/参考线</option>
                            {candidateGeomOptions.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        )}
                        <div className="muted" style={{ marginTop: 4, fontSize: 11 }}>
                          可不连引用节点直接选目标；布筋导入时将在图上先选定目标几何。
                        </div>
                      </div>
                    );
                  })()
                ) : (
                  <div className="connected">未连接</div>
                )}
              </div>
            );
          })
        ) : (
          <div className="muted">该节点没有输入。</div>
        )}
      </div>

      <div className="section">
        <div className="section-title">检查 {nodeIssues.length ? `(${nodeIssues.length})` : ''}</div>
        {nodeIssues.length ? (
          nodeIssues.map((issue) => (
            <div key={issue.id} className={`issue-row ${issue.severity}`}>
              <span className="issue-code">{issue.code}</span>
              <span>{issue.message}</span>
            </div>
          ))
        ) : (
          <div className="muted">该节点没有发现问题。</div>
        )}
      </div>

      <button className="danger-button" onClick={() => deleteNode(item.id, node.id)}>
        删除节点
      </button>
    </div>
  );
}

function CapBeamVirtualConstructionInspector({ item }: { item: Item }) {
  const capBeam = useAppStore((s) => s.capBeam);
  const capBeamEditing = useAppStore((s) => s.capBeamEditing);
  const evaluated = useAppStore((s) => s.capBeamEvaluated);
  const results = useAppStore((s) => s.results);
  const updateCapBeamParams = useAppStore((s) => s.updateCapBeamParams);
  const setCapBeamSectionX = useAppStore((s) => s.setCapBeamSectionX);
  const updateItemMeta = useAppStore((s) => s.updateItemMeta);
  const p = capBeam.params;
  const construction = results[item.id]?.construction;

  return (
    <div className="inspector">
      <div className="inspector-head">
        <div>
          <div className="inspector-eyebrow">
            {capBeamEditing?.kind === 'stirrup' ? '盖梁截面轮廓' : '盖梁立面轮廓'}
          </div>
          <div className="inspector-title">{item.name}</div>
        </div>
      </div>

      <div className="section">
        <div className="section-title">轮廓显示</div>
        <div className="field row">
          <label>可见</label>
          <input
            type="checkbox"
            checked={item.visible}
            onChange={(e) => updateItemMeta(item.id, { visible: e.target.checked })}
          />
        </div>
        <div className="stat-grid">
          <Stat label="轮廓边数" value={`${construction?.outer.curves.length ?? 0}`} />
          <Stat
            label={capBeamEditing?.kind === 'stirrup' ? '当前截面高' : '盖梁全高'}
            value={`${Math.round(
              capBeamEditing?.kind === 'stirrup' ? evaluated.sectionHeight : p.height,
            )} mm`}
          />
        </div>
      </div>

      {capBeamEditing?.kind === 'stirrup' ? (
        <div className="section">
          <div className="section-title">预览截面位置 (X)</div>
          <div className="param-row">
            <div className="param-label">
              <span>截面位置 X</span>
              <code>{evaluated.sectionYBottom > 0.5 ? '斜底段' : '平底段'}</code>
            </div>
            <div className="param-value">
              <input
                type="number"
                min={0}
                max={p.length}
                step={10}
                value={Math.round(capBeam.sectionX)}
                onChange={(e) => setCapBeamSectionX(Number(e.target.value))}
              />
              <span>mm</span>
            </div>
          </div>
          <input
            type="range"
            min={0}
            max={Math.max(1, p.length)}
            step={10}
            value={capBeam.sectionX}
            onChange={(e) => setCapBeamSectionX(Number(e.target.value))}
            style={{ width: '100%', marginTop: 6 }}
          />
        </div>
      ) : null}

      <div className="section">
        <div className="section-title">盖梁外形参数 (联动)</div>
        {(
          [
            ['length', '盖梁长度', p.length],
            ['height', '盖梁高度', p.height],
            ['chamferWidth', '倒角宽度', p.chamferWidth],
            ['chamferHeight', '倒角高度', p.chamferHeight],
            ['width', '盖梁宽度', p.width],
            ['cover', '保护层厚度', p.cover ?? 40],
          ] as const
        ).map(([key, label, val]) => (
          <div className="param-row" key={key}>
            <div className="param-label">
              <span>{label}</span>
              <code>{key}</code>
            </div>
            <div className="param-value">
              <input
                type="number"
                min={key.startsWith('chamfer') || key === 'cover' ? 0 : 100}
                step={key === 'cover' ? 5 : 50}
                value={val}
                onChange={(e) => updateCapBeamParams({ [key]: Number(e.target.value) })}
              />
              <span>mm</span>
            </div>
          </div>
        ))}
        <div className="muted" style={{ marginTop: 6 }}>
          钢筋组节点图中可通过「参数引用」节点直接引用盖梁长度、高度、倒角与当前截面高度。
        </div>
      </div>
    </div>
  );
}

export function Inspector() {
  const appMode = useAppStore((s) => s.appMode);
  const capBeamEditing = useAppStore((s) => s.capBeamEditing);
  const libraryEditing = useAppStore((s) => s.libraryEditing);
  const libraryActiveTemplateId = useAppStore((s) => s.libraryActiveTemplateId);
  const libraryDetailDirty = useAppStore((s) => s.libraryDetailDirty);
  const saveLibraryDetail = useAppStore((s) => s.saveLibraryDetail);
  const items = useAppStore((s) => s.items);
  const selectedItemId = useAppStore((s) => s.selectedItemId);
  const selectedNodeId = useAppStore((s) => s.selectedNodeId);
  const [savingTemplate, setSavingTemplate] = useState(false);

  const item = items.find((i) => i.id === selectedItemId);
  const node = item && selectedNodeId
    ? item.graph.nodes.find((n) => n.id === selectedNodeId)
    : undefined;
  const isLibraryEdit = appMode === 'library' && libraryEditing;
  const activeLibraryDetail = isLibraryEdit
    ? items.find((i) => i.kind === 'rebar' && !i.simpleRebar)
    : undefined;

  return (
    <aside className={`inspector-panel ${isLibraryEdit ? 'has-footer' : ''}`}>
      <div className="panel-head">
        <span>属性</span>
        {isLibraryEdit && libraryDetailDirty ? (
          <span className="badge pending">未保存</span>
        ) : null}
      </div>
      <div className="inspector-scroll">
        {item ? (
          item.kind === 'construction' && item.simpleContour ? (
            <SimpleContourInspector item={item} />
          ) : item.kind === 'guide' && item.guideLine ? (
            <GuideLineInspector item={item} />
          ) : item.kind === 'rebar' && item.simpleRebar ? (
            <SimpleRebarInspector item={item} />
          ) : appMode === 'capbeam' && capBeamEditing && item.kind === 'construction' ? (
            <CapBeamVirtualConstructionInspector item={item} />
          ) : appMode === 'library' && node ? (
            <NodeInspector item={item} node={node} />
          ) : (
            <ItemInspector item={item} />
          )
        ) : (
          <div className="empty-hint">选择一个对象</div>
        )}
      </div>
      {isLibraryEdit ? (
        <div className="inspector-footer">
          <button
            type="button"
            className={`inspector-save-btn ${
              libraryDetailDirty ? 'run-button hot' : 'primary-cta-btn'
            }`}
            disabled={savingTemplate || !activeLibraryDetail}
            onClick={async () => {
              setSavingTemplate(true);
              try {
                await saveLibraryDetail(false);
              } finally {
                setSavingTemplate(false);
              }
            }}
          >
            {savingTemplate ? '保存中…' : libraryActiveTemplateId ? '保存大样' : '保存到库'}
          </button>
          {libraryActiveTemplateId ? (
            <button
              type="button"
              className="ghost-button inspector-saveas-btn"
              disabled={savingTemplate || !activeLibraryDetail}
              onClick={async () => {
                const defaultName = `${activeLibraryDetail?.name ?? '大样'} 副本`;
                const nextName = window.prompt('另存为新大样名称：', defaultName);
                if (nextName && nextName.trim()) {
                  setSavingTemplate(true);
                  try {
                    await saveLibraryDetail(true, nextName.trim());
                  } finally {
                    setSavingTemplate(false);
                  }
                }
              }}
            >
              另存为
            </button>
          ) : null}
        </div>
      ) : null}
    </aside>
  );
}
