import { addEdge, applyEdgeChanges, applyNodeChanges, type Connection, type EdgeChange, type NodeChange } from '@xyflow/react';
import { create } from 'zustand';
import { evaluateAll } from './engine';
import { defaultPropsFor, defaultValuesFor, getNodeDef, getNodeInputs } from './nodes';
import type { GraphEdge, GraphNode, Item, ItemResult } from './model';
import defaultProject from './defaultProject.json';

const STORAGE_KEY = 'rebar-node-proto-v4';
const REBAR_COLORS = ['#f97316', '#22c55e', '#eab308', '#22d3ee', '#a78bfa', '#f472b6'];

export type EvalMode = 'auto' | 'manual';

export interface AppState {
  items: Item[];
  evaluationMode: EvalMode;
  results: Record<string, ItemResult>;
  dirty: Record<string, boolean>;
  selectedItemId: string;
  selectedNodeId: string | null;
  view: 'canvas' | 'graph';
  fitTick: number;
  notice: string | null;

  selectItem: (id: string) => void;
  openGraph: (id: string) => void;
  selectNode: (nodeId: string | null) => void;
  setView: (view: 'canvas' | 'graph') => void;
  setMode: (mode: EvalMode) => void;
  runAll: () => void;
  requestFit: () => void;
  setNotice: (message: string | null) => void;

  updateGraph: (
    itemId: string,
    updater: (graph: { nodes: GraphNode[]; edges: GraphEdge[] }) => {
      nodes: GraphNode[];
      edges: GraphEdge[];
    },
    evaluate?: boolean,
  ) => void;
  onNodesChange: (itemId: string, changes: NodeChange<GraphNode>[]) => void;
  onEdgesChange: (itemId: string, changes: EdgeChange[]) => void;
  onConnect: (itemId: string, connection: Connection) => void;
  addNode: (itemId: string, kind: string, position: { x: number; y: number }) => void;
  deleteNode: (itemId: string, nodeId: string) => void;
  updateNodeProps: (itemId: string, nodeId: string, patch: Record<string, any>) => void;
  updateNodeValues: (itemId: string, nodeId: string, patch: Record<string, any>) => void;

  addRebarGroup: () => void;
  deleteItem: (id: string) => void;
  updateItemMeta: (id: string, patch: Partial<Pick<Item, 'name' | 'color' | 'visible'>>) => void;

  resetSample: () => void;
  importState: (raw: unknown) => boolean;
  importRebarGroup: (raw: unknown) => boolean;
}

export interface RebarGroupExport {
  version: 1;
  kind: 'rebar-group';
  name: string;
  color?: string;
  graph: {
    nodes: GraphNode[];
    edges: GraphEdge[];
  };
}

const uid = () =>
  globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2, 12);

function cleanItems(items: Item[]): Item[] {
  return items.map((item) => ({
    id: item.id,
    kind: item.kind,
    name: item.name,
    color: item.color,
    visible: item.visible,
    graph: {
      nodes: item.graph.nodes.map((n) => ({
        id: n.id,
        type: 'nodeCard',
        position: { x: n.position.x, y: n.position.y },
        data: {
          kind: n.data.kind,
          props: n.data.props,
          values: n.data.values,
          itemId: item.id,
        },
      })),
      edges: item.graph.edges.map((e) => ({
        id: e.id,
        source: e.source,
        sourceHandle: e.sourceHandle,
        target: e.target,
        targetHandle: e.targetHandle,
      })),
    },
  }));
}

export function saveState(items: Item[], mode: EvalMode) {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ version: 1, evaluationMode: mode, items: cleanItems(items) }),
    );
  } catch {
    // localStorage 不可用时静默失败
  }
}

function loadSaved(): { items: Item[]; evaluationMode: EvalMode } | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.items)) return null;
    const items: Item[] = parsed.items;
    if (!items.some((i) => i.kind === 'construction')) return null;
    for (const item of items) {
      if (!item.graph || !Array.isArray(item.graph.nodes) || !Array.isArray(item.graph.edges)) {
        return null;
      }
      for (const n of item.graph.nodes) {
        if (!n.data) return null;
        n.data.itemId = item.id;
        n.type = 'nodeCard';
      }
    }
    return {
      items,
      evaluationMode: parsed.evaluationMode === 'manual' ? 'manual' : 'auto',
    };
  } catch {
    return null;
  }
}

export function buildExport() {
  const state = useAppStore.getState();
  return {
    version: 1,
    evaluationMode: state.evaluationMode,
    items: cleanItems(state.items),
  };
}

export function buildRebarGroupExport(itemId: string): RebarGroupExport | null {
  const state = useAppStore.getState();
  const target = state.items.find((i) => i.id === itemId && i.kind === 'rebar');
  if (!target) return null;
  const [cleaned] = cleanItems([target]);
  return {
    version: 1,
    kind: 'rebar-group',
    name: cleaned.name,
    color: cleaned.color,
    graph: cleaned.graph,
  };
}

export function downloadRebarGroup(itemId: string): boolean {
  const payload = buildRebarGroupExport(itemId);
  if (!payload) return false;
  const safeName = payload.name.replace(/[\\/:*?"<>|]/g, '_').trim() || 'rebar-group';
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}.rebar.json`;
  a.click();
  URL.revokeObjectURL(url);
  useAppStore.getState().setNotice(`已导出钢筋组「${payload.name}」`);
  return true;
}

function computeDirty(
  items: Item[],
  editedId: string,
  previous: Record<string, boolean>,
): Record<string, boolean> {
  const dirty: Record<string, boolean> = { ...previous, [editedId]: true };
  let changed = true;
  while (changed) {
    changed = false;
    for (const item of items) {
      if (item.kind !== 'rebar' || dirty[item.id]) continue;
      const constructionId = items.find((i) => i.kind === 'construction')?.id ?? '';
      const targets = item.graph.nodes
        .filter((n) => n.data.kind.startsWith('ref.'))
        .map((n) =>
          n.data.kind === 'ref.construction'
            ? constructionId
            : String(n.data.props.targetItemId ?? ''),
        )
        .filter(Boolean);
      if (targets.some((t) => dirty[t])) {
        dirty[item.id] = true;
        changed = true;
      }
    }
  }
  return dirty;
}

function pruneGraph(graph: { nodes: GraphNode[]; edges: GraphEdge[] }) {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  return {
    nodes: graph.nodes,
    edges: graph.edges.filter((e) => {
      const src = byId.get(e.source);
      const dst = byId.get(e.target);
      if (!src || !dst) return false;
      const dstDef = getNodeDef(dst.data.kind);
      if (dstDef && e.targetHandle) {
        const validInputs = getNodeInputs(dstDef, dst);
        if (!validInputs.some((p) => p.name === e.targetHandle)) return false;
      }
      return true;
    }),
  };
}

function newNode(
  items: Item[],
  itemId: string,
  kind: string,
  position: { x: number; y: number },
): GraphNode {
  const def = getNodeDef(kind);
  if (!def) throw new Error(`未知节点类型：${kind}`);
  const props = defaultPropsFor(def);
  const id = `${kind.replace(/\./g, '_')}_${uid().slice(0, 8)}`;

  if (kind === 'param.number') {
    const current = items.find((i) => i.id === itemId);
    const count = current
      ? current.graph.nodes.filter((n) => n.data.kind === 'param.number').length
      : 0;
    props.key = `P${count + 1}_${uid().slice(0, 4)}`;
    props.label = `参数 ${count + 1}`;
    props.value = 100;
    props.unit = 'mm';
    props.exposed = true;
  }

  if (kind === 'param.point') {
    const current = items.find((i) => i.id === itemId);
    const count = current
      ? current.graph.nodes.filter((n) => n.data.kind === 'param.point').length
      : 0;
    props.key = `PT${count + 1}_${uid().slice(0, 4)}`;
    props.label = `控制点 ${count + 1}`;
    props.x = 0;
    props.y = 0;
    props.unit = 'mm';
    props.step = 1;
    props.exposed = true;
  }

  if (kind === 'ref.param') {
    const current = items.find((i) => i.id === itemId);
    const count = current
      ? current.graph.nodes.filter((n) => n.data.kind === 'ref.param').length
      : 0;
    props.label = `引用参数 ${count + 1}`;
    const currentIndex = items.findIndex((i) => i.id === itemId);
    const candidates = items.slice(0, Math.max(0, currentIndex));
    for (const item of candidates) {
      const params = item.graph.nodes.filter(
        (n) => n.data.kind === 'param.number' && n.data.props.exposed !== false,
      );
      if (params.length) {
        props.targetItemId = item.id;
        props.paramKey = String(params[0].data.props.key ?? '');
        break;
      }
    }
  }

  if (kind === 'ref.rebarGroup') {
    const current = items.find((i) => i.id === itemId);
    const count = current
      ? current.graph.nodes.filter((n) => n.data.kind === 'ref.rebarGroup').length
      : 0;
    props.label = `引用钢筋组 ${count + 1}`;
    const currentIndex = items.findIndex((i) => i.id === itemId);
    const candidates = items.slice(0, Math.max(0, currentIndex)).filter((i) => i.kind === 'rebar');
    if (candidates.length) props.targetItemId = candidates[candidates.length - 1].id;
  }

  return {
    id,
    type: 'nodeCard',
    position,
    data: {
      kind,
      props,
      values: defaultValuesFor(def),
      itemId,
    },
  };
}

const saved = loadSaved();
const defaultState = {
  items: cleanItems((defaultProject as unknown as { items: Item[] }).items),
  evaluationMode: ((defaultProject as unknown as { evaluationMode?: string }).evaluationMode === 'manual'
    ? 'manual'
    : 'auto') as EvalMode,
};
const initialItems = saved?.items ?? defaultState.items;
const initialMode: EvalMode = saved?.evaluationMode ?? defaultState.evaluationMode;
const initialConstructionId =
  initialItems.find((i) => i.kind === 'construction')?.id ?? initialItems[0]?.id ?? '';

export const useAppStore = create<AppState>((set, get) => {
  const commit = (items: Item[], editedId: string, evaluate = true) => {
    if (!evaluate) {
      set({ items });
      return;
    }
    if (get().evaluationMode === 'auto') {
      const results = evaluateAll(items);
      set({ items, results, dirty: {} });
    } else {
      set({ items, dirty: computeDirty(items, editedId, get().dirty) });
    }
  };

  return {
    items: initialItems,
    evaluationMode: initialMode,
    results: evaluateAll(initialItems),
    dirty: {},
    selectedItemId: initialConstructionId,
    selectedNodeId: null,
    view: 'canvas',
    fitTick: 0,
    notice: null,

    selectItem: (id) =>
      set({ selectedItemId: id, selectedNodeId: null, view: 'canvas' }),
    openGraph: (id) =>
      set({ selectedItemId: id, selectedNodeId: null, view: 'graph' }),
    selectNode: (nodeId) => set({ selectedNodeId: nodeId, view: nodeId ? 'graph' : get().view }),
    setView: (view) => set({ view }),
    setMode: (mode) => {
      if (mode === 'auto') {
        const results = evaluateAll(get().items);
        set({ evaluationMode: 'auto', results, dirty: {} });
      } else {
        set({ evaluationMode: 'manual' });
      }
    },
    runAll: () => {
      const results = evaluateAll(get().items);
      set({ results, dirty: {} });
    },
    requestFit: () => set({ fitTick: get().fitTick + 1 }),
    setNotice: (message) => {
      set({ notice: message });
      if (message) {
        setTimeout(() => {
          if (get().notice === message) set({ notice: null });
        }, 2600);
      }
    },

    updateGraph: (itemId, updater, evaluate = true) => {
      const items = get().items.map((item) => {
        if (item.id !== itemId) return item;
        return { ...item, graph: pruneGraph(updater(item.graph)) };
      });
      commit(items, itemId, evaluate);
    },

    onNodesChange: (itemId, changes) => {
      const needsEval = changes.some((c) => c.type === 'remove');
      get().updateGraph(
        itemId,
        (graph) => ({
          ...graph,
          nodes: applyNodeChanges(changes, graph.nodes),
        }),
        needsEval,
      );
    },

    onEdgesChange: (itemId, changes) => {
      const needsEval = changes.some((c) => c.type === 'remove');
      get().updateGraph(
        itemId,
        (graph) => ({
          ...graph,
          edges: applyEdgeChanges(changes, graph.edges),
        }),
        needsEval,
      );
    },

    onConnect: (itemId, connection) => {
      if (!connection.source || !connection.target) return;
      get().updateGraph(itemId, (graph) => {
        const list = addEdge(
          {
            ...connection,
            id: `e_${uid()}`,
            type: 'smoothstep',
          },
          graph.edges,
        );
        return { ...graph, edges: list };
      });
    },

    addNode: (itemId, kind, position) => {
      const items = get().items;
      const node = newNode(items, itemId, kind, position);
      const next = items.map((item) =>
        item.id === itemId
          ? { ...item, graph: { ...item.graph, nodes: [...item.graph.nodes, node] } }
          : item,
      );
      commit(next, itemId);
      set({ selectedNodeId: node.id, view: 'graph' });
    },

    deleteNode: (itemId, nodeId) => {
      get().updateGraph(itemId, (graph) => ({
        nodes: graph.nodes.filter((n) => n.id !== nodeId),
        edges: graph.edges.filter((e) => e.source !== nodeId && e.target !== nodeId),
      }));
      if (get().selectedNodeId === nodeId) set({ selectedNodeId: null });
    },

    updateNodeProps: (itemId, nodeId, patch) => {
      get().updateGraph(itemId, (graph) => ({
        ...graph,
        nodes: graph.nodes.map((n) =>
          n.id === nodeId
            ? { ...n, data: { ...n.data, props: { ...n.data.props, ...patch } } }
            : n,
        ),
      }));
    },

    updateNodeValues: (itemId, nodeId, patch) => {
      get().updateGraph(itemId, (graph) => ({
        ...graph,
        nodes: graph.nodes.map((n) =>
          n.id === nodeId
            ? { ...n, data: { ...n.data, values: { ...n.data.values, ...patch } } }
            : n,
        ),
      }));
    },

    addRebarGroup: () => {
      const items = get().items;
      const count = items.filter((i) => i.kind === 'rebar').length;
      const id = `g_${uid().slice(0, 8)}`;
      const output: GraphNode = {
        id: `out_${uid().slice(0, 6)}`,
        type: 'nodeCard',
        position: { x: 520, y: 220 },
        data: {
          kind: 'output.rebar',
          props: {},
          values: {},
          itemId: id,
        },
      };
      const item: Item = {
        id,
        kind: 'rebar',
        name: `钢筋组 ${count + 1}`,
        color: REBAR_COLORS[count % REBAR_COLORS.length],
        visible: true,
        graph: { nodes: [output], edges: [] },
      };
      const next = [...items, item];
      commit(next, id);
      set({
        selectedItemId: id,
        selectedNodeId: output.id,
        view: 'graph',
      });
    },

    deleteItem: (id) => {
      const target = get().items.find((i) => i.id === id);
      if (!target || target.kind === 'construction') return;
      const dependents = get().items.filter(
        (item) =>
          item.id !== id &&
          item.graph.nodes.some(
            (n) => n.data.kind.startsWith('ref.') && n.data.props.targetItemId === id,
          ),
      );
      if (dependents.length) {
        const ok = window.confirm(
          `${target.name} 被 ${dependents.map((i) => i.name).join('、')} 引用。删除后这些引用会失效，仍要删除吗？`,
        );
        if (!ok) return;
      }
      const items = get().items.filter((i) => i.id !== id);
      const results = evaluateAll(items);
      const constructionId =
        items.find((i) => i.kind === 'construction')?.id ?? items[0]?.id ?? '';
      set({
        items,
        results,
        dirty: {},
        selectedItemId: constructionId,
        selectedNodeId: null,
        view: 'canvas',
      });
    },

    updateItemMeta: (id, patch) => {
      set({
        items: get().items.map((item) => (item.id === id ? { ...item, ...patch } : item)),
      });
    },

    resetSample: () => {
      const items = cleanItems((defaultProject as unknown as { items: Item[] }).items);
      set({
        items,
        results: evaluateAll(items),
        dirty: {},
        evaluationMode: defaultState.evaluationMode,
        selectedItemId: constructionId(items),
        selectedNodeId: null,
        view: 'canvas',
      });
      get().setNotice('已恢复默认工程');
    },

    importState: (raw) => {
      try {
        const parsed = raw as { kind?: string; items?: Item[]; evaluationMode?: string };
        if (parsed && (parsed.kind === 'rebar-group' || parsed.kind === 'rebar')) {
          return get().importRebarGroup(raw);
        }
        if (!parsed || !Array.isArray(parsed.items)) throw new Error('文件格式不正确');
        const items = parsed.items;
        if (!items.some((i) => i.kind === 'construction')) throw new Error('缺少构造线');
        for (const item of items) {
          if (!item.graph || !Array.isArray(item.graph.nodes) || !Array.isArray(item.graph.edges)) {
            throw new Error('节点图数据不完整');
          }
          for (const n of item.graph.nodes) {
            n.type = 'nodeCard';
            n.data.itemId = item.id;
          }
        }
        const mode: EvalMode = parsed.evaluationMode === 'manual' ? 'manual' : 'auto';
        set({
          items,
          evaluationMode: mode,
          results: evaluateAll(items),
          dirty: {},
          selectedItemId: constructionId(items),
          selectedNodeId: null,
          view: 'canvas',
        });
        get().setNotice('导入成功');
        return true;
      } catch (e) {
        get().setNotice(`导入失败：${e instanceof Error ? e.message : String(e)}`);
        return false;
      }
    },

    importRebarGroup: (raw) => {
      try {
        const parsed = raw as Partial<RebarGroupExport> & { kind?: string };
        if (
          !parsed ||
          (parsed.kind !== 'rebar-group' && parsed.kind !== 'rebar') ||
          !parsed.graph ||
          !Array.isArray(parsed.graph.nodes) ||
          !Array.isArray(parsed.graph.edges)
        ) {
          throw new Error('不是有效的钢筋组模板文件');
        }
        const existing = get().items;
        const rebarCount = existing.filter((i) => i.kind === 'rebar').length;
        const newId = `g_${uid().slice(0, 8)}`;
        const baseName = String(parsed.name ?? '').trim() || `钢筋组 ${rebarCount + 1}`;
        const usedNames = new Set(existing.map((i) => i.name));
        let uniqueName = baseName;
        let suffix = 2;
        while (usedNames.has(uniqueName)) {
          uniqueName = `${baseName} (${suffix++})`;
        }

        let unboundRefs = 0;
        const clonedNodes: GraphNode[] = parsed.graph.nodes.map((n) => {
          const props = { ...(n.data?.props ?? {}) };
          const values = { ...(n.data?.values ?? {}) };
          if (n.data?.kind === 'ref.rebarGroup') {
            const targetId = String(props.targetItemId ?? '');
            const validTarget = existing.some((i) => i.id === targetId && i.kind === 'rebar');
            if (!validTarget) {
              props.targetItemId = '';
              unboundRefs++;
            }
          } else if (n.data?.kind === 'ref.param') {
            const targetId = String(props.targetItemId ?? '');
            const paramKey = String(props.paramKey ?? '');
            const targetItem = existing.find((i) => i.id === targetId);
            if (!targetItem) {
              props.targetItemId = '';
              props.paramKey = '';
              unboundRefs++;
            } else {
              const hasParam = targetItem.graph.nodes.some(
                (p) =>
                  p.data.kind === 'param.number' &&
                  p.data.props.exposed !== false &&
                  String(p.data.props.key ?? '') === paramKey,
              );
              if (!hasParam) {
                props.paramKey = '';
                unboundRefs++;
              }
            }
          }
          return {
            id: n.id,
            type: 'nodeCard',
            position: { x: Number(n.position?.x ?? 0), y: Number(n.position?.y ?? 0) },
            data: {
              kind: n.data.kind,
              props,
              values,
              itemId: newId,
            },
          };
        });
        const clonedEdges: GraphEdge[] = parsed.graph.edges.map((e) => ({
          id: e.id,
          source: e.source,
          sourceHandle: e.sourceHandle,
          target: e.target,
          targetHandle: e.targetHandle,
        }));

        const newItem: Item = {
          id: newId,
          kind: 'rebar',
          name: uniqueName,
          color: parsed.color ?? REBAR_COLORS[rebarCount % REBAR_COLORS.length],
          visible: true,
          graph: pruneGraph({ nodes: clonedNodes, edges: clonedEdges }),
        };
        const next = [...existing, newItem];
        commit(next, newId);
        set({
          selectedItemId: newId,
          selectedNodeId: null,
          view: 'canvas',
        });
        get().setNotice(
          unboundRefs > 0
            ? `已导入钢筋组「${uniqueName}」，有 ${unboundRefs} 处引用需在右侧属性栏重新选择`
            : `已导入钢筋组「${uniqueName}」`,
        );
        return true;
      } catch (e) {
        get().setNotice(`导入钢筋组失败：${e instanceof Error ? e.message : String(e)}`);
        return false;
      }
    },
  };
});

function constructionId(items: Item[]): string {
  return items.find((i) => i.kind === 'construction')?.id ?? items[0]?.id ?? '';
}

export function selectedItem(state: AppState): Item | undefined {
  return state.items.find((i) => i.id === state.selectedItemId);
}

export function selectedNode(state: AppState): GraphNode | undefined {
  const item = selectedItem(state);
  if (!item || !state.selectedNodeId) return undefined;
  return item.graph.nodes.find((n) => n.id === state.selectedNodeId);
}
