import { addEdge, applyEdgeChanges, applyNodeChanges, type Connection, type EdgeChange, type NodeChange } from '@xyflow/react';
import { create } from 'zustand';
import { evaluateAll } from './engine';
import { defaultPropsFor, defaultValuesFor, getNodeDef, getNodeInputs } from './nodes';
import type { GraphEdge, GraphNode, Item, ItemResult } from './model';
import defaultProject from './defaultProject.json';

const STORAGE_KEY = 'rebar-node-proto-v4';
const REBAR_COLORS = ['#f97316', '#22c55e', '#eab308', '#22d3ee', '#a78bfa', '#f472b6'];

export type EvalMode = 'auto' | 'manual';
export type ThemeMode = 'dark' | 'light' | 'system';
export type ResolvedTheme = 'dark' | 'light';

const THEME_KEY = 'rebar-node-theme';

function systemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || !window.matchMedia) return 'dark';
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function resolveTheme(mode: ThemeMode): ResolvedTheme {
  return mode === 'system' ? systemTheme() : mode;
}

function loadThemeMode(): ThemeMode {
  try {
    const raw = localStorage.getItem(THEME_KEY);
    if (raw === 'dark' || raw === 'light' || raw === 'system') return raw;
  } catch {
    // localStorage 不可用时使用默认值
  }
  return 'system';
}

export type GraphSnapshot = {
  nodes: GraphNode[];
  edges: GraphEdge[];
};

export type GraphClipboard = {
  nodes: GraphNode[];
  edges: GraphEdge[];
};

const MAX_HISTORY = 60;
const COALESCE_MS = 700;
let lastRecord: { itemId: string; key: string; time: number } | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;

export interface AppState {
  items: Item[];
  evaluationMode: EvalMode;
  themeMode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  results: Record<string, ItemResult>;
  dirty: Record<string, boolean>;
  selectedItemId: string;
  selectedNodeId: string | null;
  view: 'canvas' | 'graph';
  fitTick: number;
  notice: string | null;
  toast: string | null;
  templatesOpen: boolean;

  history: Record<string, { past: GraphSnapshot[]; future: GraphSnapshot[] }>;
  clipboard: GraphClipboard | null;
  pasteCount: number;

  selectItem: (id: string) => void;
  openGraph: (id: string) => void;
  selectNode: (nodeId: string | null) => void;
  setView: (view: 'canvas' | 'graph') => void;
  setMode: (mode: EvalMode) => void;
  setThemeMode: (mode: ThemeMode) => void;
  syncSystemTheme: () => void;
  runAll: () => void;
  requestFit: () => void;
  setNotice: (message: string | null) => void;
  showToast: (message: string) => void;
  openTemplates: () => void;
  closeTemplates: () => void;

  updateGraph: (
    itemId: string,
    updater: (graph: { nodes: GraphNode[]; edges: GraphEdge[] }) => {
      nodes: GraphNode[];
      edges: GraphEdge[];
    },
    options?: { evaluate?: boolean; history?: boolean; coalesceKey?: string },
  ) => void;
  onNodesChange: (itemId: string, changes: NodeChange<GraphNode>[]) => void;
  onEdgesChange: (itemId: string, changes: EdgeChange[]) => void;
  onConnect: (itemId: string, connection: Connection) => void;
  addNode: (itemId: string, kind: string, position: { x: number; y: number }) => void;
  deleteNode: (itemId: string, nodeId: string) => void;
  deleteSelection: (itemId: string) => number;
  updateNodeProps: (itemId: string, nodeId: string, patch: Record<string, any>) => void;
  updateNodeValues: (itemId: string, nodeId: string, patch: Record<string, any>) => void;

  pushHistory: (itemId: string, snapshot?: GraphSnapshot, coalesceKey?: string) => void;
  undo: () => boolean;
  redo: () => boolean;
  copySelection: (itemId: string) => number;
  pasteClipboard: (itemId: string, offset?: { x: number; y: number }) => string | null;

  addRebarGroup: () => void;
  deleteItem: (id: string) => void;
  reorderItems: (dragId: string, targetId: string, place: 'before' | 'after') => void;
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

/**
 * 清理已失效的引用：目标对象不存在、不是钢筋组，或已排到当前对象之后。
 * 失效的引用会清空为「未选择」，由用户重新选择。
 */
function clearInvalidRefs(items: Item[]): Item[] {
  const indexById = new Map(items.map((item, index) => [item.id, index]));
  const isEarlier = (id: string, currentIndex: number) => {
    const index = indexById.get(id);
    return index !== undefined && index < currentIndex;
  };
  const isEarlierRebar = (id: string, currentIndex: number) =>
    isEarlier(id, currentIndex) && items[indexById.get(id) as number].kind === 'rebar';
  return items.map((item, currentIndex) => {
    let itemChanged = false;
    const nodes = item.graph.nodes.map((node) => {
      const kind = node.data.kind;
      if (!kind.startsWith('ref.') || kind === 'ref.construction') return node;
      const props = { ...node.data.props };
      let nodeChanged = false;
      if (kind === 'ref.rebarGroups') {
        const ids = Array.isArray(props.targetItemIds)
          ? props.targetItemIds.map((id: unknown) => String(id))
          : [];
        const valid = ids.filter((id: string) => isEarlierRebar(id, currentIndex));
        if (valid.length !== ids.length) {
          props.targetItemIds = valid;
          nodeChanged = true;
        }
      } else {
        const targetId = String(props.targetItemId ?? '');
        const valid = kind === 'ref.param' ? isEarlier(targetId, currentIndex) : isEarlierRebar(targetId, currentIndex);
        if (targetId && !valid) {
          props.targetItemId = '';
          if (kind === 'ref.param') props.paramKey = '';
          nodeChanged = true;
        }
      }
      if (!nodeChanged) return node;
      itemChanged = true;
      return { ...node, data: { ...node.data, props } };
    });
    return itemChanged ? { ...item, graph: { ...item.graph, nodes } } : item;
  });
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
        .flatMap((n) => {
          if (n.data.kind === 'ref.construction') return [constructionId];
          const ids: string[] = [];
          const single = String(n.data.props.targetItemId ?? '');
          if (single) ids.push(single);
          const multi = n.data.props.targetItemIds;
          if (Array.isArray(multi)) ids.push(...multi.map((id: unknown) => String(id)));
          return ids;
        })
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

  if (kind === 'ref.rebarGroups') {
    const current = items.find((i) => i.id === itemId);
    const count = current
      ? current.graph.nodes.filter((n) => n.data.kind === 'ref.rebarGroups').length
      : 0;
    props.label = `多重引用 ${count + 1}`;
    const currentIndex = items.findIndex((i) => i.id === itemId);
    const candidates = items.slice(0, Math.max(0, currentIndex)).filter((i) => i.kind === 'rebar');
    props.targetItemIds = candidates.length ? [candidates[candidates.length - 1].id] : [];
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
const initialThemeMode = loadThemeMode();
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

  const applyGraph = (itemId: string, graph: GraphSnapshot) => {
    const state = get();
    const items = state.items.map((item) => (item.id === itemId ? { ...item, graph } : item));
    const selectedNodeId =
      state.selectedNodeId && graph.nodes.some((n) => n.id === state.selectedNodeId)
        ? state.selectedNodeId
        : null;
    if (state.evaluationMode === 'auto') {
      set({ items, selectedNodeId, results: evaluateAll(items), dirty: {} });
    } else {
      set({ items, selectedNodeId, dirty: computeDirty(items, itemId, state.dirty) });
    }
  };

  return {
    items: initialItems,
    evaluationMode: initialMode,
    themeMode: initialThemeMode,
    resolvedTheme: resolveTheme(initialThemeMode),
    results: evaluateAll(initialItems),
    dirty: {},
    selectedItemId: initialConstructionId,
    selectedNodeId: null,
    view: 'canvas',
    fitTick: 0,
    notice: null,
    toast: null,
    templatesOpen: false,
    history: {},
    clipboard: null,
    pasteCount: 0,

    selectItem: (id) =>
      set({ selectedItemId: id, selectedNodeId: null, view: 'canvas' }),
    openGraph: (id) =>
      set({ selectedItemId: id, selectedNodeId: null, view: 'graph' }),
    selectNode: (nodeId) => {
      const state = get();
      const items = state.items.map((item) => {
        if (item.id !== state.selectedItemId) return item;
        const changed = item.graph.nodes.some(
          (n) => Boolean(n.selected) !== (nodeId !== null && n.id === nodeId),
        );
        if (!changed) return item;
        return {
          ...item,
          graph: {
            ...item.graph,
            nodes: item.graph.nodes.map((n) => ({ ...n, selected: n.id === nodeId })),
          },
        };
      });
      set({
        items,
        selectedNodeId: nodeId,
        view: nodeId ? 'graph' : state.view,
      });
    },
    setView: (view) => set({ view }),
    setMode: (mode) => {
      if (mode === 'auto') {
        const results = evaluateAll(get().items);
        set({ evaluationMode: 'auto', results, dirty: {} });
      } else {
        set({ evaluationMode: 'manual' });
      }
    },
    setThemeMode: (mode) => {
      try {
        localStorage.setItem(THEME_KEY, mode);
      } catch {
        // localStorage 不可用时仅当前会话生效
      }
      set({ themeMode: mode, resolvedTheme: resolveTheme(mode) });
    },
    syncSystemTheme: () => {
      if (get().themeMode === 'system') {
        set({ resolvedTheme: systemTheme() });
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
    showToast: (message) => {
      if (toastTimer) clearTimeout(toastTimer);
      set({ toast: message });
      toastTimer = setTimeout(() => {
        if (get().toast === message) set({ toast: null });
      }, 3200);
    },
    openTemplates: () => set({ templatesOpen: true }),
    closeTemplates: () => set({ templatesOpen: false }),

    updateGraph: (itemId, updater, options = {}) => {
      const { evaluate = true, history = true, coalesceKey } = options;
      const item = get().items.find((i) => i.id === itemId);
      if (!item) return;
      if (history) get().pushHistory(itemId, item.graph, coalesceKey);
      const items = get().items.map((i) => {
        if (i.id !== itemId) return i;
        return { ...i, graph: pruneGraph(updater(i.graph)) };
      });
      commit(items, itemId, evaluate);
    },

    onNodesChange: (itemId, changes) => {
      const structural = changes.some((c) => c.type === 'remove');
      const removedIds = changes.filter((c) => c.type === 'remove').map((c) => c.id);
      get().updateGraph(
        itemId,
        (graph) => ({
          ...graph,
          nodes: applyNodeChanges(changes, graph.nodes),
        }),
        { evaluate: structural, history: structural },
      );
      if (get().selectedNodeId && removedIds.includes(get().selectedNodeId as string)) {
        set({ selectedNodeId: null });
      }
    },

    onEdgesChange: (itemId, changes) => {
      const structural = changes.some((c) => c.type === 'remove');
      get().updateGraph(
        itemId,
        (graph) => ({
          ...graph,
          edges: applyEdgeChanges(changes, graph.edges),
        }),
        { evaluate: structural, history: structural },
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
      const current = items.find((i) => i.id === itemId);
      if (current) get().pushHistory(itemId, current.graph);
      const node = { ...newNode(items, itemId, kind, position), selected: true };
      const next = items.map((item) =>
        item.id === itemId
          ? {
              ...item,
              graph: {
                ...item.graph,
                nodes: [
                  ...item.graph.nodes.map((n) => (n.selected ? { ...n, selected: false } : n)),
                  node,
                ],
              },
            }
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

    deleteSelection: (itemId) => {
      const state = get();
      const item = state.items.find((i) => i.id === itemId);
      if (!item) return 0;
      const nodeIds = new Set(item.graph.nodes.filter((n) => n.selected).map((n) => n.id));
      const edgeIds = new Set(item.graph.edges.filter((e) => e.selected).map((e) => e.id));
      if (!nodeIds.size && !edgeIds.size) return 0;
      get().pushHistory(itemId, item.graph);
      const graph: GraphSnapshot = {
        nodes: item.graph.nodes.filter((n) => !nodeIds.has(n.id)),
        edges: item.graph.edges.filter(
          (e) =>
            !edgeIds.has(e.id) && !nodeIds.has(e.source) && !nodeIds.has(e.target),
        ),
      };
      const items = state.items.map((i) => (i.id === itemId ? { ...i, graph } : i));
      commit(items, itemId);
      const removedCount = item.graph.nodes.length - graph.nodes.length;
      const remainedSelected =
        state.selectedNodeId && graph.nodes.some((n) => n.id === state.selectedNodeId)
          ? state.selectedNodeId
          : null;
      set({ selectedNodeId: remainedSelected });
      return (removedCount || edgeIds.size) as number;
    },

    updateNodeProps: (itemId, nodeId, patch) => {
      get().updateGraph(
        itemId,
        (graph) => ({
          ...graph,
          nodes: graph.nodes.map((n) =>
            n.id === nodeId
              ? { ...n, data: { ...n.data, props: { ...n.data.props, ...patch } } }
              : n,
          ),
        }),
        { coalesceKey: `props:${nodeId}` },
      );
    },

    updateNodeValues: (itemId, nodeId, patch) => {
      get().updateGraph(
        itemId,
        (graph) => ({
          ...graph,
          nodes: graph.nodes.map((n) =>
            n.id === nodeId
              ? { ...n, data: { ...n.data, values: { ...n.data.values, ...patch } } }
              : n,
          ),
        }),
        { coalesceKey: `values:${nodeId}` },
      );
    },

    pushHistory: (itemId, snapshot, coalesceKey) => {
      const item = get().items.find((i) => i.id === itemId);
      if (!item) return;
      if (coalesceKey) {
        const now = Date.now();
        if (
          lastRecord &&
          lastRecord.itemId === itemId &&
          lastRecord.key === coalesceKey &&
          now - lastRecord.time < COALESCE_MS
        ) {
          lastRecord.time = now;
          return;
        }
        lastRecord = { itemId, key: coalesceKey, time: now };
      } else {
        lastRecord = null;
      }
      const entry = get().history[itemId] ?? { past: [], future: [] };
      const past = [...entry.past, snapshot ?? item.graph].slice(-MAX_HISTORY);
      set({ history: { ...get().history, [itemId]: { past, future: [] } } });
    },

    undo: () => {
      const state = get();
      const itemId = state.selectedItemId;
      const entry = state.history[itemId];
      const item = state.items.find((i) => i.id === itemId);
      if (!entry || !entry.past.length || !item) return false;
      const target = entry.past[entry.past.length - 1];
      const past = entry.past.slice(0, -1);
      const future = [item.graph, ...entry.future].slice(0, MAX_HISTORY);
      lastRecord = null;
      set({ history: { ...state.history, [itemId]: { past, future } } });
      applyGraph(itemId, target);
      return true;
    },

    redo: () => {
      const state = get();
      const itemId = state.selectedItemId;
      const entry = state.history[itemId];
      const item = state.items.find((i) => i.id === itemId);
      if (!entry || !entry.future.length || !item) return false;
      const target = entry.future[0];
      const past = [...entry.past, item.graph].slice(-MAX_HISTORY);
      const future = entry.future.slice(1);
      lastRecord = null;
      set({ history: { ...state.history, [itemId]: { past, future } } });
      applyGraph(itemId, target);
      return true;
    },

    copySelection: (itemId) => {
      const state = get();
      const item = state.items.find((i) => i.id === itemId);
      if (!item) return 0;
      const selected = item.graph.nodes.filter((n) => n.selected);
      if (!selected.length) return 0;
      const ids = new Set(selected.map((n) => n.id));
      const edges = item.graph.edges.filter((e) => ids.has(e.source) && ids.has(e.target));
      const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
      set({
        clipboard: {
          nodes: clone(selected).map((n) => ({ ...n, selected: false })),
          edges: clone(edges).map((e) => ({ ...e, selected: false })),
        },
        pasteCount: 0,
      });
      return selected.length;
    },

    pasteClipboard: (itemId, offset) => {
      const state = get();
      const item = state.items.find((i) => i.id === itemId);
      const clipboard = state.clipboard;
      if (!item || !clipboard || !clipboard.nodes.length) return null;
      const step = 36 * (state.pasteCount + 1);
      const dx = offset?.x ?? step;
      const dy = offset?.y ?? step;
      const usedKeys = new Set(
        item.graph.nodes
          .filter((n) => n.data.kind === 'param.number' || n.data.kind === 'param.point')
          .map((n) => String(n.data.props.key ?? '')),
      );
      const idMap = new Map<string, string>();
      const clonedNodes: GraphNode[] = clipboard.nodes.map((n) => {
        const id = `${n.data.kind.replace(/\./g, '_')}_${uid().slice(0, 8)}`;
        idMap.set(n.id, id);
        const props = { ...n.data.props };
        if ((n.data.kind === 'param.number' || n.data.kind === 'param.point') && props.key) {
          const base = `${String(props.key)}_copy`;
          let key = base;
          let index = 2;
          while (usedKeys.has(key)) key = `${base}${index++}`;
          usedKeys.add(key);
          props.key = key;
        }
        return {
          id,
          type: 'nodeCard',
          position: {
            x: Number(n.position?.x ?? 0) + dx,
            y: Number(n.position?.y ?? 0) + dy,
          },
          selected: true,
          data: {
            kind: n.data.kind,
            props,
            values: { ...n.data.values },
            itemId,
          },
        };
      });
      const clonedEdges: GraphEdge[] = clipboard.edges.map((e) => ({
        ...e,
        id: `e_${uid()}`,
        source: idMap.get(e.source) as string,
        target: idMap.get(e.target) as string,
        selected: false,
      }));
      const graph: GraphSnapshot = {
        nodes: [
          ...item.graph.nodes.map((n) => (n.selected ? { ...n, selected: false } : n)),
          ...clonedNodes,
        ],
        edges: [...item.graph.edges, ...clonedEdges],
      };
      get().pushHistory(itemId, item.graph);
      const items = state.items.map((i) => (i.id === itemId ? { ...i, graph } : i));
      commit(items, itemId);
      set({ selectedNodeId: clonedNodes[0]?.id ?? null, pasteCount: state.pasteCount + 1 });
      return clonedNodes[0]?.id ?? null;
    },

    addRebarGroup: () => {
      const items = get().items;
      const count = items.filter((i) => i.kind === 'rebar').length;
      const id = `g_${uid().slice(0, 8)}`;
      const output: GraphNode = {
        id: `out_${uid().slice(0, 6)}`,
        type: 'nodeCard',
        position: { x: 520, y: 220 },
        selected: true,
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
          item.graph.nodes.some((n) => {
            if (!n.data.kind.startsWith('ref.')) return false;
            if (n.data.props.targetItemId === id) return true;
            const ids = n.data.props.targetItemIds;
            return Array.isArray(ids) && ids.includes(id);
          }),
      );
      if (dependents.length) {
        const ok = window.confirm(
          `${target.name} 被 ${dependents.map((i) => i.name).join('、')} 引用。删除后这些引用会失效，仍要删除吗？`,
        );
        if (!ok) return;
      }
      const items = clearInvalidRefs(get().items.filter((i) => i.id !== id));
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

    reorderItems: (dragId, targetId, place) => {
      const items = get().items;
      const moving = items.find((i) => i.id === dragId);
      const target = items.find((i) => i.id === targetId);
      if (!moving || !target || moving.id === target.id || moving.kind !== 'rebar') return;
      const rest = items.filter((i) => i.id !== dragId);
      const targetIndex = rest.findIndex((i) => i.id === targetId);
      if (targetIndex < 0) return;
      let insertIndex = targetIndex + (place === 'after' ? 1 : 0);
      // 构造线始终固定在第一项
      if (target.kind === 'construction' && place === 'before') insertIndex = targetIndex + 1;
      const next = [...rest.slice(0, insertIndex), moving, ...rest.slice(insertIndex)];
      const cleaned = clearInvalidRefs(next);
      commit(cleaned, dragId);
      set({ history: {} });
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
        history: {},
        clipboard: null,
        pasteCount: 0,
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
          history: {},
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
          } else if (n.data?.kind === 'ref.rebarGroups') {
            const ids = Array.isArray(props.targetItemIds)
              ? props.targetItemIds.map((id: unknown) => String(id))
              : [];
            const validIds = ids.filter((id: string) =>
              existing.some((i) => i.id === id && i.kind === 'rebar'),
            );
            if (validIds.length !== ids.length) unboundRefs += ids.length - validIds.length;
            props.targetItemIds = validIds;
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
