import { useEffect, useMemo, useRef, useState } from 'react';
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
import { useAppStore, type GraphSnapshot } from '../store';
import { GraphPreview } from './GraphPreview';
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
  const resolvedTheme = useAppStore((s) => s.resolvedTheme);
  const canUndo = useAppStore((s) => (s.history[item.id]?.past.length ?? 0) > 0);
  const canRedo = useAppStore((s) => (s.history[item.id]?.future.length ?? 0) > 0);
  const rf = useReactFlow();
  const wrapRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    snapshot: GraphSnapshot;
    positions: Map<string, { x: number; y: number }>;
  } | null>(null);
  const [search, setSearch] = useState('');
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const isEditable = (el: Element | null): boolean => {
      if (!(el instanceof HTMLElement)) return false;
      return (
        el.tagName === 'INPUT' ||
        el.tagName === 'TEXTAREA' ||
        el.tagName === 'SELECT' ||
        el.isContentEditable
      );
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditable(document.activeElement)) return;
      if (e.altKey) return;
      const state = useAppStore.getState();
      if (!e.ctrlKey && !e.metaKey) {
        if (e.key === 'Delete' || e.key === 'Backspace') {
          const count = state.deleteSelection(item.id);
          if (count > 0) {
            e.preventDefault();
            state.setNotice(`已删除 ${count} 个元素`);
          }
        }
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 'z') {
        const ok = e.shiftKey ? state.redo() : state.undo();
        if (ok) {
          e.preventDefault();
          state.setNotice(e.shiftKey ? '已重做' : '已撤销');
        }
        return;
      }
      if (key === 'y') {
        if (state.redo()) {
          e.preventDefault();
          state.setNotice('已重做');
        }
        return;
      }
      if (key === 'c') {
        const count = state.copySelection(item.id);
        if (count > 0) {
          e.preventDefault();
          state.setNotice(`已复制 ${count} 个节点`);
        }
        return;
      }
      if (key === 'v') {
        if (!state.clipboard?.nodes.length) return;
        const count = state.clipboard.nodes.length;
        e.preventDefault();
        if (state.pasteClipboard(item.id)) state.setNotice(`已粘贴 ${count} 个节点`);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [item.id]);

  const defs = useMemo(() => nodesForItem(item.kind), [item.kind]);
  const query = search.trim().toLowerCase();
  const filtered = defs.filter(
    (d) => !query || d.label.toLowerCase().includes(query) || d.kind.toLowerCase().includes(query),
  );
  const groups = useMemo(() => {
    const order: NodeCategory[] = ['钢筋段落', '钢筋', '输入', '几何', '引用', '构造线', '输出'];
    const map = new Map<NodeCategory, typeof filtered>();
    for (const d of filtered) {
      const list = map.get(d.category) ?? [];
      list.push(d);
      map.set(d.category, list);
    }
    return [...map.entries()].sort(
      ([a], [b]) => order.indexOf(a) - order.indexOf(b),
    );
  }, [filtered]);

  const toggleGroup = (category: NodeCategory) => {
    setCollapsedGroups((prev) => ({ ...prev, [category]: !prev[category] }));
  };

  const nodes = item.graph.nodes;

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
          {groups.map(([category, list]) => {
            const isCollapsed = !query && Boolean(collapsedGroups[category]);
            return (
              <div className={`palette-group category-${category}`} key={category}>
                <button
                  type="button"
                  className={`palette-category-btn ${isCollapsed ? 'is-collapsed' : ''}`}
                  aria-expanded={!isCollapsed}
                  onClick={() => toggleGroup(category)}
                >
                  <span className="palette-caret">{isCollapsed ? '▸' : '▾'}</span>
                  <span className="palette-cat-dot" />
                  <span className="palette-cat-name">{category}</span>
                  <span className="palette-cat-count">{list.length}</span>
                </button>
                {!isCollapsed ? (
                  <div className="palette-items">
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
                ) : null}
              </div>
            );
          })}
          {!filtered.length ? <div className="palette-empty">没有匹配节点</div> : null}
        </div>
      </aside>

      <div className="graph-canvas">
        <div className="graph-toolbar">
          <span className="graph-title">{item.name} · 节点图</span>
          <span className="graph-hint">
            拖拽端口连线 · Delete 删除 · Ctrl+C/V 复制粘贴 · Ctrl+Z 撤销
          </span>
          <div className="graph-actions">
            <button
              className="ghost-button"
              disabled={!canUndo}
              title="撤销 (Ctrl+Z)"
              onClick={() => {
                if (useAppStore.getState().undo()) useAppStore.getState().setNotice('已撤销');
              }}
            >
              撤销
            </button>
            <button
              className="ghost-button"
              disabled={!canRedo}
              title="重做 (Ctrl+Shift+Z)"
              onClick={() => {
                if (useAppStore.getState().redo()) useAppStore.getState().setNotice('已重做');
              }}
            >
              重做
            </button>
            <button className="ghost-button" onClick={() => rf.fitView({ padding: 0.2 })}>
              适应
            </button>
          </div>
        </div>
        <ReactFlow
          key={item.id}
          nodes={nodes}
          edges={item.graph.edges}
          nodeTypes={nodeTypes}
          onNodesChange={(changes) => onNodesChange(item.id, changes)}
          onEdgesChange={(changes) => onEdgesChange(item.id, changes)}
          onConnect={(conn) => onConnect(item.id, conn)}
          onNodeClick={(e, node) => {
            if (e.shiftKey || e.ctrlKey || e.metaKey) {
              useAppStore.setState({ selectedNodeId: node.id, view: 'graph' });
            } else {
              selectNode(node.id);
            }
          }}
          onPaneClick={() => selectNode(null)}
          onNodeDragStart={(_e, _node, dragged) => {
            const current = useAppStore.getState().items.find((i) => i.id === item.id);
            if (!current) return;
            dragRef.current = {
              snapshot: current.graph,
              positions: new Map(
                dragged.map((n) => [n.id, { x: n.position.x, y: n.position.y }]),
              ),
            };
          }}
          onNodeDragStop={(_e, _node, dragged) => {
            const pending = dragRef.current;
            dragRef.current = null;
            if (!pending) return;
            const moved = dragged.some((n) => {
              const start = pending.positions.get(n.id);
              return start ? start.x !== n.position.x || start.y !== n.position.y : false;
            });
            if (moved) useAppStore.getState().pushHistory(item.id, pending.snapshot);
          }}
          multiSelectionKeyCode={['Shift', 'Meta', 'Control']}
          isValidConnection={validateConnection}
          fitView
          fitViewOptions={{ padding: 0.15, minZoom: 0.5, maxZoom: 1 }}
          minZoom={0.2}
          maxZoom={2.2}
          deleteKeyCode={null}
          defaultEdgeOptions={{
            type: 'smoothstep',
            style: { stroke: 'var(--edge)', strokeWidth: 1.5 },
          }}
          connectionLineStyle={{ stroke: 'var(--accent)', strokeWidth: 1.5 }}
          colorMode={resolvedTheme}
        >
          <Background gap={22} color={resolvedTheme === 'light' ? '#d5dde7' : '#232a35'} />
          <Controls showInteractive={false} />
        </ReactFlow>
        <GraphPreview item={item} />
      </div>
    </div>
  );
}
