import { useEffect, useRef, useState } from 'react';
import { Handle, Position, useStore, useUpdateNodeInternals, type NodeProps } from '@xyflow/react';
import { resolveItemDiameter } from '../engine';
import {
  formatGeometryTargetShortTag,
  getCandidateGeometryItems,
  getDirectTargetIds,
} from '../directTargets';
import {
  POINT_PICK_OPTIONS,
  exposedParamNodesFor,
  exprInputCount,
  getNodeDef,
  getNodeInputs,
  resolveHitOffsetFlags,
} from '../nodes';
import type { GraphNode, Item, PortDef } from '../model';
import { useAppStore } from '../store';

function NodeDirectGeometryPicker({
  candidates,
  selectedIds,
  variadic,
  onChange,
}: {
  candidates: Item[];
  selectedIds: string[];
  variadic: boolean;
  onChange: (ids: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const validSelected = candidates.filter((c) => selectedIds.includes(c.id));
  const label =
    validSelected.length === 0
      ? '选轮廓/筋/线'
      : validSelected.length === 1
        ? validSelected[0].name
        : `${validSelected[0].name} +${validSelected.length - 1}`;

  return (
    <div
      className="nodrag nowheel node-direct-picker"
      ref={wrapRef}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className={`nodrag node-direct-trigger ${validSelected.length ? 'is-bound' : 'is-empty'}`}
        title={
          validSelected.length
            ? `已直接选择：${validSelected.map((c) => c.name).join('、')}（无需连节点）`
            : '无需连线，可直接选择轮廓、钢筋或参考线'
        }
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        <span className="node-direct-text">{label}</span>
        <span className="node-direct-caret">▾</span>
      </button>
      {open ? (
        <div
          className="nodrag nowheel node-direct-popover"
          onWheel={(e) => e.stopPropagation()}
        >
          {candidates.length ? (
            candidates.map((cand) => {
              const checked = selectedIds.includes(cand.id);
              return (
                <button
                  key={cand.id}
                  type="button"
                  className={`nodrag node-direct-option ${checked ? 'is-selected' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (variadic) {
                      const next = checked
                        ? selectedIds.filter((id) => id !== cand.id)
                        : [...selectedIds, cand.id];
                      onChange(next);
                    } else {
                      onChange(checked ? [] : [cand.id]);
                      setOpen(false);
                    }
                  }}
                >
                  <span className={`node-direct-tag kind-${cand.kind}`}>
                    {formatGeometryTargetShortTag(cand)}
                  </span>
                  <span className="node-direct-name">{cand.name}</span>
                  {checked ? <span className="node-direct-check">✓</span> : null}
                </button>
              );
            })
          ) : (
            <div className="node-direct-empty">暂无可选对象</div>
          )}
          {validSelected.length ? (
            <button
              type="button"
              className="nodrag node-direct-clear"
              onClick={(e) => {
                e.stopPropagation();
                onChange([]);
              }}
            >
              清空选择
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function NodeCard({ id, data, selected }: NodeProps<GraphNode>) {
  const def = getNodeDef(data.kind);
  const updateNodeInternals = useUpdateNodeInternals();
  const updateNodeValues = useAppStore((s) => s.updateNodeValues);
  const updateNodeProps = useAppStore((s) => s.updateNodeProps);
  const updateNodeDirectTargets = useAppStore((s) => s.updateNodeDirectTargets);
  const items = useAppStore((s) => s.items);
  const result = useAppStore((s) => s.results[data.itemId]);
  const edges = useStore((s) => s.edges);

  // React Flow 在 effect 中才把 nodes 同步进内部 store，节点卡片拿到的 data 会滞后一帧。
  // 输入框若读取 data，输入时会先渲染旧值再回写，导致光标跳到末尾，因此这里直接取 store 最新节点。
  const ownerItem = items.find((item) => item.id === data.itemId);
  const liveNode = ownerItem?.graph.nodes.find((n) => n.id === id);
  const props = liveNode?.data.props ?? data.props;
  const values = liveNode?.data.values ?? data.values;

  const nodeProxy = { id, position: { x: 0, y: 0 }, data: { ...data, props, values } } as GraphNode;
  const hitFlags = resolveHitOffsetFlags(nodeProxy);
  const ownerDiameter = ownerItem ? resolveItemDiameter(ownerItem) : 16;
  const inputPorts = def ? getNodeInputs(def, nodeProxy) : [];
  const inputPortKey = inputPorts.map((p) => p.name).join(',');

  useEffect(() => {
    updateNodeInternals(id);
  }, [id, inputPortKey, updateNodeInternals]);

  if (!def) {
    return (
      <div className="node-card node-invalid">
        <div className="node-head">未知节点：{data.kind}</div>
      </div>
    );
  }

  const error = result?.issues.find((i) => i.nodeId === id && i.severity === 'error');
  const incoming = edges.filter((e) => e.target === id);
  const connectedHandles = new Set(incoming.map((e) => e.targetHandle));
  const targetItem = items.find((i) => i.id === props.targetItemId);
  const targetParam =
    targetItem && (data.kind === 'ref.param' || data.kind === 'ref.point')
      ? exposedParamNodesFor(
          targetItem.graph.nodes,
          data.kind === 'ref.param' ? 'number' : 'point',
        ).find((n) => n.data.props.key === props.paramKey)
      : undefined;
  const multiTargetIds =
    data.kind === 'ref.rebarGroups' && Array.isArray(props.targetItemIds)
      ? props.targetItemIds.map((id: unknown) => String(id))
      : [];
  const multiTargetNames = multiTargetIds
    .map((id: string) => items.find((i) => i.id === id)?.name)
    .filter((name: string | undefined): name is string => Boolean(name));

  const candidateGeometryItems = getCandidateGeometryItems(items, data.itemId);

  const renderInline = (port: PortDef) => {
    const portIncoming = incoming.filter((e) => e.targetHandle === port.name);
    if (port.type === 'geometry') {
      if (portIncoming.length) {
        return (
          <span className="node-hint">
            {port.variadic ? `已连 ${portIncoming.length}` : '已连接'}
          </span>
        );
      }
      return (
        <NodeDirectGeometryPicker
          candidates={candidateGeometryItems}
          selectedIds={getDirectTargetIds(nodeProxy, port.name)}
          variadic={Boolean(port.variadic)}
          onChange={(ids) => updateNodeDirectTargets(data.itemId, id, port.name, ids)}
        />
      );
    }
    if (port.variadic) {
      const n = portIncoming.length;
      return <span className="node-hint">{n ? `已连 ${n}` : '可多连'}</span>;
    }
    if (connectedHandles.has(port.name)) {
      return <span className="node-hint">已连接</span>;
    }
    if (port.type === 'number') {
      const value = Number(values[port.name] ?? port.default ?? 0);
      return (
        <input
          className="nodrag node-number"
          type="number"
          value={Number.isFinite(value) ? value : 0}
          onChange={(e) =>
            updateNodeValues(data.itemId, id, { [port.name]: Number(e.target.value) })
          }
          onClick={(e) => e.stopPropagation()}
        />
      );
    }
    if (port.type === 'boolean') {
      return (
        <input
          className="nodrag"
          type="checkbox"
          checked={Boolean(values[port.name] ?? port.default)}
          onChange={(e) =>
            updateNodeValues(data.itemId, id, { [port.name]: e.target.checked })
          }
          onClick={(e) => e.stopPropagation()}
        />
      );
    }
    if (port.type === 'point' && port.default && typeof port.default === 'object') {
      const p = port.default as { x: number; y: number };
      return <span className="node-hint">({p.x}, {p.y})</span>;
    }
    if (port.type === 'vector' && port.default && typeof port.default === 'object') {
      const vec = port.default as { x: number; y: number };
      return <span className="node-hint">({vec.x}, {vec.y})</span>;
    }
    return null;
  };

  const renderHitOffsetChips = () => (
    <div className="node-offset-chips" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        className={`nodrag node-offset-chip ${hitFlags.includeSelfRadius ? 'is-active' : ''}`}
        title={`命中目标时自动叠加本筋半径（+${(ownerDiameter / 2).toFixed(1)} mm）`}
        onClick={(e) => {
          e.stopPropagation();
          updateNodeProps(data.itemId, id, { includeSelfRadius: !hitFlags.includeSelfRadius });
        }}
      >
        本筋d/2
      </button>
      <button
        type="button"
        className={`nodrag node-offset-chip ${hitFlags.includeTargetRadius ? 'is-active' : ''}`}
        title="命中其他钢筋时自动叠加目标钢筋半径（+d目标/2）"
        onClick={(e) => {
          e.stopPropagation();
          updateNodeProps(data.itemId, id, {
            includeTargetRadius: !hitFlags.includeTargetRadius,
          });
        }}
      >
        目标d/2
      </button>
      <button
        type="button"
        className={`nodrag node-offset-chip ${hitFlags.includeContourCover ? 'is-active' : ''}`}
        title="命中外轮廓时自动叠加保护层厚度"
        onClick={(e) => {
          e.stopPropagation();
          updateNodeProps(data.itemId, id, {
            includeContourCover: !hitFlags.includeContourCover,
          });
        }}
      >
        保护层
      </button>
    </div>
  );

  const isSegNode = data.kind.startsWith('seg.');
  const segCode = isSegNode ? String(props.segmentCode ?? '') : '';
  const customSegLabel = isSegNode ? String(props.label ?? '').trim() : '';

  return (
    <div className={`node-card category-${def.category} ${selected ? 'is-selected' : ''}`}>
      <div className="node-head">
        <span className="node-category">{def.category}</span>
        <span className="node-title" title={customSegLabel ? `${def.label} · ${customSegLabel}` : def.label}>
          {customSegLabel || def.label}
        </span>
        {isSegNode ? (
          <input
            type="text"
            className={`nodrag node-seg-code-input ${segCode.trim() ? 'has-code' : ''}`}
            placeholder="编号"
            title="自定义段落编号（布置钢筋时按此编号显示并排序，留空默认 S1、S2…）"
            value={segCode}
            maxLength={12}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            onChange={(e) =>
              updateNodeProps(data.itemId, id, { segmentCode: e.target.value })
            }
          />
        ) : null}
        {error ? (
          <span className="node-error" title={error.message}>
            !
          </span>
        ) : null}
      </div>

      <div className="node-rows">
        {inputPorts.map((port) => (
          <div className="node-row input" key={port.name}>
            <Handle
              type="target"
              position={Position.Left}
              id={port.name}
              className={`port-dot type-${port.type}`}
            />
            <span className="port-label">{port.label}</span>
            <span className="port-control">{renderInline(port)}</span>
          </div>
        ))}
        {def.outputs.map((port) => (
          <div className="node-row output" key={port.name}>
            <span className="port-label">{port.label}</span>
            <Handle
              type="source"
              position={Position.Right}
              id={port.name}
              className={`port-dot type-${port.type}`}
            />
          </div>
        ))}
      </div>

      {data.kind === 'param.diameter' ? (
        <div className="node-extra node-ref">
          大样直径 Ø{ownerDiameter} · 半径 {(ownerDiameter / 2).toFixed(1)} mm
        </div>
      ) : null}

      {data.kind === 'param.number' ? (
        <div className="node-extra">
          <span className="node-extra-name">{String(props.label ?? '参数')}</span>
          <input
            className="nodrag node-number"
            type="number"
            value={Number(props.value ?? 0)}
            onChange={(e) =>
              updateNodeProps(data.itemId, id, { value: Number(e.target.value) })
            }
            onClick={(e) => e.stopPropagation()}
          />
          <span className="node-unit">{String(props.unit ?? '')}</span>
        </div>
      ) : null}

      {data.kind === 'param.point' ? (
        <div className="node-extra node-extra-stack">
          <div className="node-extra-row">
            <span className="node-extra-name">{String(props.label ?? '控制点')}</span>
            <span className="node-unit">{String(props.unit ?? 'mm')}</span>
          </div>
          <div className="node-extra-row">
            <span className="node-extra-label">X</span>
            <input
              className="nodrag node-number"
              type="number"
              value={Number(props.x ?? 0)}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { x: Number(e.target.value) })
              }
              onClick={(e) => e.stopPropagation()}
            />
            <span className="node-extra-label">Y</span>
            <input
              className="nodrag node-number"
              type="number"
              value={Number(props.y ?? 0)}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { y: Number(e.target.value) })
              }
              onClick={(e) => e.stopPropagation()}
            />
          </div>
        </div>
      ) : null}

      {data.kind === 'param.boolean' ? (
        <div className="node-extra">
          <span className="node-extra-name">{String(props.label ?? '开关')}</span>
          <label
            className="nodrag"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}
            onClick={(e) => e.stopPropagation()}
          >
            <input
              type="checkbox"
              checked={Boolean(props.value)}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { value: e.target.checked })
              }
            />
            <span className="node-unit">{props.value ? '开' : '关'}</span>
          </label>
        </div>
      ) : null}

      {data.kind === 'math.arith' ? (
        <div className="node-extra">
          <select
            className="nodrag node-select"
            value={String(props.op ?? '+')}
            onChange={(e) =>
              updateNodeProps(data.itemId, id, { op: e.target.value })
            }
            onClick={(e) => e.stopPropagation()}
          >
            <option value="+">+</option>
            <option value="-">-</option>
            <option value="×">×</option>
            <option value="÷">÷</option>
          </select>
        </div>
      ) : null}

      {data.kind === 'math.expr' ? (
        <div className="node-extra node-extra-stack">
          <input
            className="nodrag node-expr-input"
            type="text"
            placeholder="例如：(a + b) / 2"
            value={String(props.expression ?? '')}
            onChange={(e) =>
              updateNodeProps(data.itemId, id, { expression: e.target.value })
            }
            onClick={(e) => e.stopPropagation()}
          />
          <div className="node-extra-row">
            <span className="node-extra-label">变量数（1~9）</span>
            <div className="node-stepper">
              <button
                type="button"
                className="nodrag stepper-btn"
                disabled={exprInputCount(nodeProxy) <= 1}
                onClick={(e) => {
                  e.stopPropagation();
                  updateNodeProps(data.itemId, id, {
                    inputCount: Math.max(1, exprInputCount(nodeProxy) - 1),
                  });
                }}
              >
                -
              </button>
              <span className="stepper-count">{exprInputCount(nodeProxy)}</span>
              <button
                type="button"
                className="nodrag stepper-btn"
                disabled={exprInputCount(nodeProxy) >= 9}
                onClick={(e) => {
                  e.stopPropagation();
                  updateNodeProps(data.itemId, id, {
                    inputCount: Math.min(9, exprInputCount(nodeProxy) + 1),
                  });
                }}
              >
                +
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {data.kind === 'logic.compare' ? (
        <div className="node-extra">
          <select
            className="nodrag node-select"
            value={String(props.op ?? '>')}
            onChange={(e) => updateNodeProps(data.itemId, id, { op: e.target.value })}
            onClick={(e) => e.stopPropagation()}
          >
            <option value=">">A &gt; B</option>
            <option value=">=">A ≥ B</option>
            <option value="<">A &lt; B</option>
            <option value="<=">A ≤ B</option>
            <option value="==">A = B</option>
            <option value="!=">A ≠ B</option>
          </select>
          {typeof result?.nodeOutputs?.[id]?.result === 'boolean' ? (
            <span className="node-unit">
              {result.nodeOutputs[id].result ? '真' : '假'}
            </span>
          ) : null}
        </div>
      ) : null}

      {data.kind === 'logic.select' ? (
        <div className="node-extra node-extra-stack">
          <div className="node-extra-row">
            <span className="node-extra-label">类型</span>
            <select
              className="nodrag node-select"
              value={String(props.mode ?? 'number')}
              onChange={(e) => updateNodeProps(data.itemId, id, { mode: e.target.value })}
              onClick={(e) => e.stopPropagation()}
            >
              <option value="number">数值（可手填）</option>
              <option value="any">通用（路径/钢筋/点）</option>
            </select>
          </div>
        </div>
      ) : null}

      {data.kind === 'param.pass' ? (
        <div className="node-extra node-ref">
          <span className="node-ref-alias">{String(props.label ?? '传递参数')} · </span>
          参数键 {String(props.key ?? '')}
        </div>
      ) : null}

      {data.kind === 'ref.param' ? (
        <div className="node-extra node-ref">
          {String(props.label ?? '').trim() ? (
            <span className="node-ref-alias">{String(props.label)} · </span>
          ) : null}
          {targetItem ? `${targetItem.name} / ${String(targetParam?.data.props.label ?? props.paramKey)}` : '未选择引用对象'}
        </div>
      ) : null}

      {data.kind === 'ref.point' ? (
        <div className="node-extra node-ref">
          {String(props.label ?? '').trim() ? (
            <span className="node-ref-alias">{String(props.label)} · </span>
          ) : null}
          {targetItem ? `${targetItem.name} / ${String(targetParam?.data.props.label ?? props.paramKey)}` : '未选择引用对象'}
        </div>
      ) : null}

      {data.kind === 'ref.guideLine' ? (
        <div className="node-extra node-ref">
          {String(props.label ?? '').trim() ? (
            <span className="node-ref-alias">{String(props.label)} · </span>
          ) : null}
          {targetItem ? targetItem.name : '未选择辅助线'}
        </div>
      ) : null}

      {data.kind === 'ref.rebarGroup' ? (
        <div className="node-extra node-ref">
          {String(props.label ?? '').trim() ? (
            <span className="node-ref-alias">{String(props.label)} · </span>
          ) : null}
          {targetItem ? targetItem.name : '未选择钢筋组'}
        </div>
      ) : null}

      {data.kind === 'ref.rebarGroups' ? (
        <div className="node-extra node-ref">
          {String(props.label ?? '').trim() ? (
            <span className="node-ref-alias">{String(props.label)} · </span>
          ) : null}
          {multiTargetNames.length ? multiTargetNames.join('、') : '未选择钢筋组'}
        </div>
      ) : null}

      {data.kind === 'point.pick' ? (
        <div className="node-extra">
          <select
            className="nodrag node-select"
            value={String(props.mode ?? 'minX')}
            onChange={(e) => updateNodeProps(data.itemId, id, { mode: e.target.value })}
            onClick={(e) => e.stopPropagation()}
          >
            {POINT_PICK_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {data.kind === 'geom.rayFirstHit' ? (
        <div className="node-extra node-extra-stack">
          <div className="node-extra-row">
            <span className="node-extra-label">退距</span>
            <select
              className="nodrag node-select"
              value={String(props.clearanceMode ?? 'normal')}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { clearanceMode: e.target.value })
              }
              onClick={(e) => e.stopPropagation()}
            >
              <option value="normal">垂直净距</option>
              <option value="alongRay">沿射线回退</option>
            </select>
          </div>
          <div className="node-extra-row">
            <span className="node-extra-label">切向</span>
            <select
              className="nodrag node-select"
              value={String(props.tangentSide ?? 'right')}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { tangentSide: e.target.value })
              }
              onClick={(e) => e.stopPropagation()}
            >
              <option value="right">右转</option>
              <option value="left">左转</option>
              <option value="alongRay">顺射线滑移</option>
            </select>
          </div>
          {renderHitOffsetChips()}
        </div>
      ) : null}

      {data.kind === 'seg.start' ? (
        <div className="node-extra node-extra-stack">
          <div className="node-extra-row">
            <span className="node-extra-label">定向</span>
            <select
              className="nodrag node-select"
              value={String(props.dirMode ?? 'angle')}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { dirMode: e.target.value })
              }
              onClick={(e) => e.stopPropagation()}
            >
              <option value="angle">按角度 (°)</option>
              <option value="vector">按方向向量</option>
            </select>
          </div>
        </div>
      ) : null}

      {data.kind === 'seg.straight' ? (
        <div className="node-extra node-extra-stack">
          <div className="node-extra-row">
            <span className="node-extra-label">模式</span>
            <select
              className="nodrag node-select"
              value={String(props.mode ?? 'length')}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { mode: e.target.value })
              }
              onClick={(e) => e.stopPropagation()}
            >
              <option value="length">定长延伸</option>
              <option value="toPoint">连到目标点</option>
              <option value="hit">撞停投影</option>
              <option value="alignX">对齐到 X</option>
              <option value="alignY">对齐到 Y</option>
            </select>
          </div>
          {props.mode === 'hit' ? (
            <>
              <div className="node-extra-row">
                <span className="node-extra-label">退距</span>
                <select
                  className="nodrag node-select"
                  value={String(props.clearanceMode ?? 'normal')}
                  onChange={(e) =>
                    updateNodeProps(data.itemId, id, { clearanceMode: e.target.value })
                  }
                  onClick={(e) => e.stopPropagation()}
                >
                  <option value="normal">垂直净距</option>
                  <option value="alongRay">沿射线回退</option>
                </select>
              </div>
              <div className="node-extra-row">
                <span className="node-extra-label">撞后</span>
                <select
                  className="nodrag node-select"
                  value={String(props.afterHitTangent ?? 'keep')}
                  onChange={(e) =>
                    updateNodeProps(data.itemId, id, { afterHitTangent: e.target.value })
                  }
                  onClick={(e) => e.stopPropagation()}
                >
                  <option value="keep">保持原方向</option>
                  <option value="right">贴目标右转</option>
                  <option value="left">贴目标左转</option>
                  <option value="alongRay">顺来向滑移</option>
                </select>
              </div>
              {renderHitOffsetChips()}
            </>
          ) : null}
        </div>
      ) : null}

      {data.kind === 'seg.crank' ? (
        <div className="node-extra node-extra-stack">
          <div className="node-extra-row">
            <span className="node-extra-label">形式</span>
            <select
              className="nodrag node-select"
              value={String(props.pattern ?? 'hat')}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { pattern: e.target.value })
              }
              onClick={(e) => e.stopPropagation()}
            >
              <option value="hat">对称帽形弯起</option>
              <option value="single">单侧斜弯抬升</option>
            </select>
          </div>
          <div className="node-extra-row">
            <span className="node-extra-label">朝向</span>
            <select
              className="nodrag node-select"
              value={String(props.side ?? 'left')}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { side: e.target.value })
              }
              onClick={(e) => e.stopPropagation()}
            >
              <option value="left">左侧 / 向上</option>
              <option value="right">右侧 / 向下</option>
            </select>
          </div>
        </div>
      ) : null}

      {data.kind === 'seg.arc' ? (
        <div className="node-extra node-extra-stack">
          <div className="node-extra-row">
            <span className="node-extra-label">模式</span>
            <select
              className="nodrag node-select"
              value={String(props.mode ?? 'tangent')}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { mode: e.target.value })
              }
              onClick={(e) => e.stopPropagation()}
            >
              <option value="tangent">相切圆弧</option>
              <option value="chordSagitta">弦长 + 矢高</option>
              <option value="threePoint">续接三点弧</option>
            </select>
          </div>
          {props.mode !== 'threePoint' ? (
            <div className="node-extra-row">
              <span className="node-extra-label">弯向</span>
              <select
                className="nodrag node-select"
                value={String(props.side ?? 'left')}
                onChange={(e) =>
                  updateNodeProps(data.itemId, id, { side: e.target.value })
                }
                onClick={(e) => e.stopPropagation()}
              >
                <option value="left">左转 / 向上凸</option>
                <option value="right">右转 / 向下凸</option>
              </select>
            </div>
          ) : null}
        </div>
      ) : null}

      {data.kind === 'seg.hook' ? (
        <div className="node-extra node-extra-stack">
          <div className="node-extra-row">
            <span className="node-extra-label">样式</span>
            <select
              className="nodrag node-select"
              value={String(props.hookType ?? '180')}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { hookType: e.target.value })
              }
              onClick={(e) => e.stopPropagation()}
            >
              <option value="90">90° 直钩</option>
              <option value="135">135° 抗震钩</option>
              <option value="180">180° 半圆钩</option>
            </select>
          </div>
          <div className="node-extra-row">
            <span className="node-extra-label">位置</span>
            <select
              className="nodrag node-select"
              value={String(props.position ?? 'both')}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { position: e.target.value })
              }
              onClick={(e) => e.stopPropagation()}
            >
              <option value="both">首尾双端</option>
              <option value="end">仅尾端</option>
              <option value="start">仅首端</option>
            </select>
          </div>
          <div className="node-extra-row">
            <span className="node-extra-label">朝向</span>
            <select
              className="nodrag node-select"
              value={String(props.side ?? 'left')}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { side: e.target.value })
              }
              onClick={(e) => e.stopPropagation()}
            >
              <option value="left">左侧 / 内弯</option>
              <option value="right">右侧 / 外弯</option>
            </select>
          </div>
        </div>
      ) : null}

      {data.kind === 'seg.mirrorComplete' ? (
        <div className="node-extra node-extra-stack">
          <div className="node-extra-row">
            <span className="node-extra-label">轴线</span>
            <select
              className="nodrag node-select"
              value={String(props.axisMode ?? 'vertical')}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { axisMode: e.target.value })
              }
              onClick={(e) => e.stopPropagation()}
            >
              <option value="vertical">竖直轴 (X=常数)</option>
              <option value="horizontal">水平轴 (Y=常数)</option>
              <option value="twoPoints">两点定轴</option>
            </select>
          </div>
          <div className="node-extra-row">
            <span className="node-extra-label">拼接</span>
            <select
              className="nodrag node-select"
              value={String(props.joinAt ?? 'start')}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { joinAt: e.target.value })
              }
              onClick={(e) => e.stopPropagation()}
            >
              <option value="start">从起点侧镜像连接</option>
              <option value="end">从末端侧镜像连接</option>
            </select>
          </div>
        </div>
      ) : null}

      {data.kind === 'seg.close' ? (
        <div className="node-extra node-extra-stack">
          <div className="node-extra-row">
            <span className="node-extra-label">收口</span>
            <select
              className="nodrag node-select"
              value={String(props.closeType ?? 'direct')}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { closeType: e.target.value })
              }
              onClick={(e) => e.stopPropagation()}
            >
              <option value="direct">直接封闭</option>
              <option value="hook135">135° 双弯钩闭合</option>
              <option value="crossOverlap">交叉出头闭合</option>
              <option value="arc">圆弧封闭</option>
            </select>
          </div>
          {props.closeType === 'hook135' ? (
            <div className="node-extra-row">
              <span className="node-extra-label">钩向</span>
              <select
                className="nodrag node-select"
                value={String(props.hookSide ?? 'inward')}
                onChange={(e) =>
                  updateNodeProps(data.itemId, id, { hookSide: e.target.value })
                }
                onClick={(e) => e.stopPropagation()}
              >
                <option value="inward">向内</option>
                <option value="outward">向外</option>
              </select>
            </div>
          ) : null}
        </div>
      ) : null}

      {data.kind === 'seg.stirrup' ? (
        <div className="node-extra node-extra-stack">
          <div className="node-extra-row">
            <span className="node-extra-label">接头</span>
            <select
              className="nodrag node-select"
              value={String(props.jointType ?? 'hook135')}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { jointType: e.target.value })
              }
              onClick={(e) => e.stopPropagation()}
            >
              <option value="hook135">135° 双弯钩闭合</option>
              <option value="closed">纯闭合箍筋</option>
              <option value="crossOverlap">角点交叉出头</option>
              <option value="openTopOut">顶口外撇脚</option>
              <option value="openBottomIn">底口内折留缝</option>
            </select>
          </div>
        </div>
      ) : null}

      {data.kind === 'seg.startOnEdge' ? (
        <div className="node-extra node-extra-stack">
          <div className="node-extra-row">
            <span className="node-extra-label">绕向</span>
            <select
              className="nodrag node-select"
              value={String(props.direction ?? 'ccw')}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { direction: e.target.value })
              }
              onClick={(e) => e.stopPropagation()}
            >
              <option value="ccw">逆时针沿边</option>
              <option value="cw">顺时针沿边</option>
            </select>
          </div>
          <div className="node-extra-row">
            <span className="node-extra-label">定位</span>
            <select
              className="nodrag node-select"
              value={String(props.offsetMode ?? 'distance')}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { offsetMode: e.target.value })
              }
              onClick={(e) => e.stopPropagation()}
            >
              <option value="distance">按距离 (mm)</option>
              <option value="ratio">按比例 (0~1)</option>
            </select>
          </div>
        </div>
      ) : null}

      {data.kind === 'seg.followEdge' ? (
        <div className="node-extra node-extra-stack">
          <div className="node-extra-row">
            <span className="node-extra-label">绕向</span>
            <select
              className="nodrag node-select"
              value={String(props.direction ?? 'ccw')}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { direction: e.target.value })
              }
              onClick={(e) => e.stopPropagation()}
            >
              <option value="ccw">逆时针沿边</option>
              <option value="cw">顺时针沿边</option>
            </select>
          </div>
          <div className="node-extra-row">
            <span className="node-extra-label">止点</span>
            <select
              className="nodrag node-select"
              value={String(props.stopMode ?? 'edges')}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { stopMode: e.target.value })
              }
              onClick={(e) => e.stopPropagation()}
            >
              <option value="edges">走过指定边数</option>
              <option value="distance">走过指定长度</option>
              <option value="toPoint">走到目标点附近</option>
            </select>
          </div>
        </div>
      ) : null}

      {data.kind === 'seg.detour' ? (
        <div className="node-extra node-extra-stack">
          <div className="node-extra-row">
            <span className="node-extra-label">形状</span>
            <select
              className="nodrag node-select"
              value={String(props.shape ?? 'trapezoid')}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { shape: e.target.value })
              }
              onClick={(e) => e.stopPropagation()}
            >
              <option value="trapezoid">折线梯形凹槽</option>
              <option value="arc">平滑 S 形圆弧槽</option>
            </select>
          </div>
          <div className="node-extra-row">
            <span className="node-extra-label">偏移</span>
            <select
              className="nodrag node-select"
              value={String(props.side ?? 'right')}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { side: e.target.value })
              }
              onClick={(e) => e.stopPropagation()}
            >
              <option value="right">右侧 / 向下凹</option>
              <option value="left">左侧 / 向上凸</option>
            </select>
          </div>
        </div>
      ) : null}

      {data.kind === 'seg.nestedArray' ? (
        <div className="node-extra node-extra-stack">
          <div className="node-extra-row">
            <span className="node-extra-label">方向</span>
            <select
              className="nodrag node-select"
              value={String(props.side ?? 'right')}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { side: e.target.value })
              }
              onClick={(e) => e.stopPropagation()}
            >
              <option value="right">右侧 / 向内侧嵌套</option>
              <option value="left">左侧 / 向外侧嵌套</option>
            </select>
          </div>
        </div>
      ) : null}

      {data.kind === 'seg.segmentedArray' ? (
        <div className="node-extra node-extra-stack">
          <input
            className="nodrag node-expr-input"
            type="text"
            placeholder="例如：5*100 + 10*150 + 5*100"
            value={String(props.spec ?? '')}
            onChange={(e) =>
              updateNodeProps(data.itemId, id, { spec: e.target.value })
            }
            onClick={(e) => e.stopPropagation()}
          />
          <div className="node-extra-row">
            <span className="node-extra-label">对称镜像</span>
            <input
              className="nodrag"
              type="checkbox"
              checked={Boolean(props.symmetric)}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { symmetric: e.target.checked })
              }
              onClick={(e) => e.stopPropagation()}
            />
          </div>
        </div>
      ) : null}

      {data.kind === 'seg.tangentBend' ? (
        <div className="node-extra node-extra-stack">
          <div className="node-extra-row">
            <span className="node-extra-label">出射</span>
            <select
              className="nodrag node-select"
              value={String(props.exitMode ?? 'symmetric')}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { exitMode: e.target.value })
              }
              onClick={(e) => e.stopPropagation()}
            >
              <option value="symmetric">对称折离</option>
              <option value="angle">指定折离角</option>
              <option value="follow">贴靠后沿目标直行</option>
            </select>
          </div>
          <div className="node-extra-row">
            <span className="node-extra-label">朝向</span>
            <select
              className="nodrag node-select"
              value={String(props.tangentSide ?? 'alongRay')}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { tangentSide: e.target.value })
              }
              onClick={(e) => e.stopPropagation()}
            >
              <option value="alongRay">顺来向滑移</option>
              <option value="right">贴目标右转</option>
              <option value="left">贴目标左转</option>
            </select>
          </div>
          {renderHitOffsetChips()}
        </div>
      ) : null}

      {data.kind === 'seg.joinPaths' ? (
        <div className="node-extra node-extra-stack">
          <div className="node-extra-row">
            <span className="node-extra-label">拼接</span>
            <select
              className="nodrag node-select"
              value={String(props.mode ?? 'auto')}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { mode: e.target.value })
              }
              onClick={(e) => e.stopPropagation()}
            >
              <option value="auto">自动匹配最近端</option>
              <option value="startToStart">同起点双向合并</option>
              <option value="endToStart">A 尾接 B 头</option>
              <option value="endToEnd">A 尾接 B 尾</option>
            </select>
          </div>
        </div>
      ) : null}
    </div>
  );
}
