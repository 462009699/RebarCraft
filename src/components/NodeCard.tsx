import { Handle, Position, useStore, type NodeProps } from '@xyflow/react';
import { getNodeDef } from '../nodes';
import type { GraphNode, PortDef } from '../model';
import { useAppStore } from '../store';

export function NodeCard({ id, data, selected }: NodeProps<GraphNode>) {
  const def = getNodeDef(data.kind);
  const updateNodeValues = useAppStore((s) => s.updateNodeValues);
  const updateNodeProps = useAppStore((s) => s.updateNodeProps);
  const items = useAppStore((s) => s.items);
  const result = useAppStore((s) => s.results[data.itemId]);
  const edges = useStore((s) => s.edges);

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
        {def.inputs.map((port) => (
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

      {data.kind === 'ref.param' ? (
        <div className="node-extra node-ref">
          {targetItem ? `${targetItem.name} / ${String(targetParam?.data.props.label ?? data.props.paramKey)}` : '未选择引用对象'}
        </div>
      ) : null}

      {data.kind === 'ref.rebarGroup' ? (
        <div className="node-extra node-ref">
          {targetItem ? targetItem.name : '未选择钢筋组'}
        </div>
      ) : null}
    </div>
  );
}
