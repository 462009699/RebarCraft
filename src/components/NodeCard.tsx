import { useEffect } from 'react';
import { Handle, Position, useStore, useUpdateNodeInternals, type NodeProps } from '@xyflow/react';
import { exprInputCount, getNodeDef, getNodeInputs } from '../nodes';
import type { GraphNode, PortDef } from '../model';
import { useAppStore } from '../store';

export function NodeCard({ id, data, selected }: NodeProps<GraphNode>) {
  const def = getNodeDef(data.kind);
  const updateNodeInternals = useUpdateNodeInternals();
  const updateNodeValues = useAppStore((s) => s.updateNodeValues);
  const updateNodeProps = useAppStore((s) => s.updateNodeProps);
  const items = useAppStore((s) => s.items);
  const result = useAppStore((s) => s.results[data.itemId]);
  const edges = useStore((s) => s.edges);

  const nodeProxy = { id, position: { x: 0, y: 0 }, data } as GraphNode;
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
  const targetItem = items.find((i) => i.id === data.props.targetItemId);
  const targetParam = targetItem?.graph.nodes.find(
    (n) => n.data.kind === 'param.number' && n.data.props.key === data.props.paramKey,
  );
  const multiTargetIds =
    data.kind === 'ref.rebarGroups' && Array.isArray(data.props.targetItemIds)
      ? data.props.targetItemIds.map((id: unknown) => String(id))
      : [];
  const multiTargetNames = multiTargetIds
    .map((id: string) => items.find((i) => i.id === id)?.name)
    .filter((name: string | undefined): name is string => Boolean(name));

  const renderInline = (port: PortDef) => {
    if (port.variadic) {
      const n = incoming.filter((e) => e.targetHandle === port.name).length;
      return <span className="node-hint">{n ? `已连 ${n}` : '可多连'}</span>;
    }
    if (connectedHandles.has(port.name)) {
      return <span className="node-hint">已连接</span>;
    }
    if (port.type === 'number') {
      const value = Number(data.values[port.name] ?? port.default ?? 0);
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
          checked={Boolean(data.values[port.name] ?? port.default)}
          onChange={(e) =>
            updateNodeValues(data.itemId, id, { [port.name]: e.target.checked })
          }
          onClick={(e) => e.stopPropagation()}
        />
      );
    }
    return null;
  };

  return (
    <div className={`node-card category-${def.category} ${selected ? 'is-selected' : ''}`}>
      <div className="node-head">
        <span className="node-category">{def.category}</span>
        <span className="node-title">{def.label}</span>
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

      {data.kind === 'param.number' ? (
        <div className="node-extra">
          <span className="node-extra-name">{String(data.props.label ?? '参数')}</span>
          <input
            className="nodrag node-number"
            type="number"
            value={Number(data.props.value ?? 0)}
            onChange={(e) =>
              updateNodeProps(data.itemId, id, { value: Number(e.target.value) })
            }
            onClick={(e) => e.stopPropagation()}
          />
          <span className="node-unit">{String(data.props.unit ?? '')}</span>
        </div>
      ) : null}

      {data.kind === 'param.point' ? (
        <div className="node-extra node-extra-stack">
          <div className="node-extra-row">
            <span className="node-extra-name">{String(data.props.label ?? '控制点')}</span>
            <span className="node-unit">{String(data.props.unit ?? 'mm')}</span>
          </div>
          <div className="node-extra-row">
            <span className="node-extra-label">X</span>
            <input
              className="nodrag node-number"
              type="number"
              value={Number(data.props.x ?? 0)}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { x: Number(e.target.value) })
              }
              onClick={(e) => e.stopPropagation()}
            />
            <span className="node-extra-label">Y</span>
            <input
              className="nodrag node-number"
              type="number"
              value={Number(data.props.y ?? 0)}
              onChange={(e) =>
                updateNodeProps(data.itemId, id, { y: Number(e.target.value) })
              }
              onClick={(e) => e.stopPropagation()}
            />
          </div>
        </div>
      ) : null}

      {data.kind === 'math.arith' ? (
        <div className="node-extra">
          <select
            className="nodrag node-select"
            value={String(data.props.op ?? '+')}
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
            value={String(data.props.expression ?? '')}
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

      {data.kind === 'ref.param' ? (
        <div className="node-extra node-ref">
          {String(data.props.label ?? '').trim() ? (
            <span className="node-ref-alias">{String(data.props.label)} · </span>
          ) : null}
          {targetItem ? `${targetItem.name} / ${String(targetParam?.data.props.label ?? data.props.paramKey)}` : '未选择引用对象'}
        </div>
      ) : null}

      {data.kind === 'ref.rebarGroup' ? (
        <div className="node-extra node-ref">
          {String(data.props.label ?? '').trim() ? (
            <span className="node-ref-alias">{String(data.props.label)} · </span>
          ) : null}
          {targetItem ? targetItem.name : '未选择钢筋组'}
        </div>
      ) : null}

      {data.kind === 'ref.rebarGroups' ? (
        <div className="node-extra node-ref">
          {String(data.props.label ?? '').trim() ? (
            <span className="node-ref-alias">{String(data.props.label)} · </span>
          ) : null}
          {multiTargetNames.length ? multiTargetNames.join('、') : '未选择钢筋组'}
        </div>
      ) : null}

      {data.kind === 'geom.rayFirstHit' ? (
        <div className="node-extra node-extra-stack">
          <div className="node-extra-row">
            <span className="node-extra-label">退距</span>
            <select
              className="nodrag node-select"
              value={String(data.props.clearanceMode ?? 'normal')}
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
              value={String(data.props.tangentSide ?? 'right')}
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
        </div>
      ) : null}
    </div>
  );
}
