import { useMemo, useRef, useState } from 'react';
import {
  Background,
  Controls,
  ReactFlow,
  useReactFlow,
  type Connection,
  type Edge,
  type NodeTypes,
} from '@xyflow/react';
import type { GraphNode, Item, NodeCategory } from '../model';
import { canConnect, getNodeDef, getNodeInputs, nodesForItem } from '../nodes';
import { useAppStore } from '../store';
import { NodeCard } from './NodeCard';

const nodeTypes: NodeTypes = { nodeCard: NodeCard };

function wouldCycle(edges: Edge[], source: string, target: string): boolean {
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    const list = adj.get(e.source) ?? [];
    list.push(e.target);
    adj.set(e.source, list);
  }
  const stack = [target];
  const seen = new Set<string>();
  while (stack.length) {
    const cur = stack.pop()!;
    if (cur === source) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const next of adj.get(cur) ?? []) stack.push(next);
  }
  return false;
}

export function GraphEditor({ item }: { item: Item }) {
  const addNode = useAppStore((s) => s.addNode);
  const onNodesChange = useAppStore((s) => s.onNodesChange);
  const onEdgesChange = useAppStore((s) => s.onEdgesChange);
  const onConnect = useAppStore((s) => s.onConnect);
  const selectNode = useAppStore((s) => s.selectNode);
  const selectedNodeId = useAppStore((s) => s.selectedNodeId);
  const rf = useReactFlow();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState('');

  const defs = useMemo(() => nodesForItem(item.kind), [item.kind]);
  const filtered = defs.filter(
    (d) => !search.trim() || d.label.includes(search.trim()) || d.kind.includes(search.trim()),
  );
  const groups = useMemo(() => {
    const map = new Map<NodeCategory, typeof filtered>();
    for (const d of filtered) {
      const list = map.get(d.category) ?? [];
      list.push(d);
      map.set(d.category, list);
    }
    return [...map.entries()];
  }, [filtered]);

  const nodes = item.graph.nodes.map((n) =>
    Boolean(n.selected) === (n.id === selectedNodeId) ? n : { ...n, selected: n.id === selectedNodeId },
  );

  const add = (kind: string) => {
    const rect = wrapRef.current?.getBoundingClientRect();
    let position = { x: 200, y: 200 };
    if (rect) {
      position = rf.screenToFlowPosition({
        x: rect.left + rect.width / 2 - 80,
        y: rect.top + 160,
      });
    }
    addNode(item.id, kind, position);
  };

  const validateConnection = (connection: Connection | Edge): boolean => {
    if (!connection.source || !connection.target) return false;
    if (connection.source === connection.target) return false;
    const sourceNode = item.graph.nodes.find((n) => n.id === connection.source);
    const targetNode = item.graph.nodes.find((n) => n.id === connection.target);
    if (!sourceNode || !targetNode) return false;
    const sourceDef = getNodeDef(sourceNode.data.kind);
    const targetDef = getNodeDef(targetNode.data.kind);
    if (!sourceDef || !targetDef) return false;
    const sourcePort = sourceDef.outputs.find((p) => p.name === connection.sourceHandle);
    const targetPort = getNodeInputs(targetDef, targetNode).find(
      (p) => p.name === connection.targetHandle,
    );
    if (!sourcePort || !targetPort) return false;
    if (!canConnect(sourcePort.type, targetPort.type)) return false;
    if (
      !targetPort.variadic &&
      item.graph.edges.some(
        (e) =>
          e.target === connection.target &&
          e.targetHandle === connection.targetHandle,
      )
    ) {
      return false;
    }
    return !wouldCycle(item.graph.edges, connection.source, connection.target);
  };

  return (
    <div className="graph-wrap" ref={wrapRef}>
      <aside className="node-palette">
        <div className="palette-title">节点库</div>
        <input
          className="palette-search"
          placeholder="搜索节点…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className="palette-list">
          {groups.map(([category, list]) => (
            <div className="palette-group" key={category}>
              <div className="palette-category">{category}</div>
              {list.map((def) => (
                <button
                  className="palette-item"
                  key={def.kind}
                  title={def.kind}
                  onClick={() => add(def.kind)}
                >
                  {def.label}
                </button>
              ))}
            </div>
          ))}
          {!filtered.length ? <div className="palette-empty">没有匹配节点</div> : null}
        </div>
      </aside>

      <div className="graph-canvas">
        <div className="graph-toolbar">
          <span className="graph-title">{item.name} · 节点图</span>
          <span className="graph-hint">拖拽端口连线 · 点击节点库添加 · Delete 删除</span>
          <button className="ghost-button" onClick={() => rf.fitView({ padding: 0.2 })}>
            适应
          </button>
        </div>
        <ReactFlow
          key={item.id}
          nodes={nodes}
          edges={item.graph.edges}
          nodeTypes={nodeTypes}
          onNodesChange={(changes) => onNodesChange(item.id, changes)}
          onEdgesChange={(changes) => onEdgesChange(item.id, changes)}
          onConnect={(conn) => onConnect(item.id, conn)}
          onNodeClick={(_e, node) => selectNode(node.id)}
          onPaneClick={() => selectNode(null)}
          isValidConnection={validateConnection}
          fitView
          fitViewOptions={{ padding: 0.15, minZoom: 0.5, maxZoom: 1 }}
          minZoom={0.2}
          maxZoom={2.2}
          deleteKeyCode={['Delete', 'Backspace']}
          defaultEdgeOptions={{
            type: 'smoothstep',
            style: { stroke: '#64748b', strokeWidth: 1.5 },
          }}
          connectionLineStyle={{ stroke: '#38bdf8', strokeWidth: 1.5 }}
          colorMode="dark"
        >
          <Background gap={22} color="#232a35" />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
    </div>
  );
}
