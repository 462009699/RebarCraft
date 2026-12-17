import { addEdge, applyEdgeChanges, applyNodeChanges, type Connection, type EdgeChange, type NodeChange } from '@xyflow/react';
import { arcPoint, bboxOfLoop } from './geometry';
import { create } from 'zustand';
import { evaluateAll, resolveItemDiameter } from './engine';
import {
  defaultPropsFor,
  defaultValuesFor,
  exposedParamNodesFor,
  getNodeDef,
  getNodeInputs,
} from './nodes';
import {
  findImportPickSlots,
  formatSegmentNodeWithCode,
  getAllDirectTargetItemIds,
  getCandidateGeometryItems,
  getDirectTargetIds,
  type AllowedTargetKind,
  type ImportPickSlotKind,
} from './directTargets';
import type {
  Construction,
  GraphEdge,
  GraphNode,
  GuideLineData,
  GuideLineMode,
  Item,
  ItemMirrorAxisKind,
  ItemMirrorConfig,
  ItemResult,
  Vec2,
} from './model';
import defaultProject from './defaultProject.json';
import {
  deleteTemplate,
  fetchTemplate,
  listTemplateGroups,
  listTemplates,
  saveTemplate,
  saveTemplateGroups,
  updateTemplate,
  type RebarGroupExport,
  type TemplateMeta,
} from './templates';
import {
  autoBindGraphRefs,
  buildPreviewFromEvaluation,
  buildSimpleContourParamNodes,
} from './templatePreview';
import type {
  AppMode,
  CapBeamEditingTarget,
  CapBeamEntity,
  CapBeamEntityKind,
  CapBeamEvaluation,
  CapBeamParams,
  CapBeamProject,
  CapBeamProjectExport,
  CapBeamSelectedTarget,
  PlacementConfig,
} from './capbeamModel';
import {
  buildCapBeamElevationLoop,
  buildCapBeamSectionLoop,
  evaluateCapBeamProject,
  makeCapBeamElevationConstructionItem,
  makeCapBeamSectionConstructionItem,
} from './capbeamGeometry';
import {
  createDefaultCapBeamProject,
  createStarterSkeleton,
  createStarterStirrup,
} from './capbeamDefault';

const STORAGE_KEY = 'rebar-node-proto-v4';
const CAPBEAM_STORAGE_KEY = 'rebar-capbeam-v1';
const LIBRARY_SCENE_STORAGE_KEY = 'rebar-library-scene-v1';
const REBAR_COLORS = ['#f97316', '#22c55e', '#eab308', '#22d3ee', '#a78bfa', '#f472b6'];

export type { RebarGroupExport };
export type CanvasTool = 'select' | 'drawContour' | 'drawRebar' | 'drawGuide';

export interface GeometryPickSlot {
  slotKind: ImportPickSlotKind;
  nodeId: string;
  portName: string;
  variadic: boolean;
  defaultMulti: boolean;
  allowedKinds: AllowedTargetKind[];
  label: string;
  hint?: string;
  selectedIds: string[];
}

export type GeometryPickSession =
  | {
      mode: 'import';
      template: RebarGroupExport;
      uniqueName: string;
      slots: GeometryPickSlot[];
      activeSlotIndex: number;
      multiSelect: boolean;
    }
  | {
      mode: 'edit';
      targetKind: ImportPickSlotKind | 'mirrorGuide';
      itemId: string;
      nodeId: string;
      portName: string;
      variadic: boolean;
      allowedKinds: AllowedTargetKind[];
      label: string;
      selectedIds: string[];
      initialIds: string[];
      multiSelect: boolean;
      returnToGraph?: boolean;
    };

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

export interface FreeSnapshot {
  items: Item[];
  evaluationMode: EvalMode;
  results: Record<string, ItemResult>;
  dirty: Record<string, boolean>;
  selectedItemId: string;
  selectedNodeId: string | null;
  view: 'canvas' | 'graph';
  history: Record<string, { past: GraphSnapshot[]; future: GraphSnapshot[] }>;
}

export interface AppState {
  appMode: AppMode;
  freeSnapshot: FreeSnapshot;
  librarySnapshot: FreeSnapshot;

  items: Item[];
  evaluationMode: EvalMode;
  themeMode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  results: Record<string, ItemResult>;
  dirty: Record<string, boolean>;
  selectedItemId: string;
  selectedNodeId: string | null;
  selectedSegmentNodeId: string | null;
  geometryPickSession: GeometryPickSession | null;
  view: 'canvas' | 'graph';
  canvasTool: CanvasTool;
  fitTick: number;
  notice: string | null;
  toast: string | null;
  templatesOpen: boolean;

  libraryEditing: boolean;
  libraryActiveTemplateId: string | null;
  libraryDetailGroup: string;
  libraryDetailDescription: string;
  libraryDetailDirty: boolean;
  libraryTemplates: TemplateMeta[];
  libraryGroups: string[];
  libraryLoading: boolean;

  history: Record<string, { past: GraphSnapshot[]; future: GraphSnapshot[] }>;
  clipboard: GraphClipboard | null;
  pasteCount: number;

  capBeam: CapBeamProject;
  capBeamEvaluated: CapBeamEvaluation;
  capBeamSelected: CapBeamSelectedTarget;
  capBeamEditing: CapBeamEditingTarget;
  capBeamFitTick: number;
  capBeamDirty: boolean;

  setAppMode: (mode: AppMode) => void;
  setCanvasTool: (tool: CanvasTool) => void;
  updateCapBeamParams: (patch: Partial<CapBeamParams>) => void;
  updateCapBeamMeta: (patch: Partial<Pick<CapBeamProject, 'name'>>) => void;
  setCapBeamSectionX: (x: number) => void;
  selectCapBeamTarget: (target: CapBeamSelectedTarget) => void;
  addCapBeamSkeleton: () => void;
  addCapBeamStirrup: () => void;
  duplicateCapBeamEntity: (kind: CapBeamEntityKind, id: string) => void;
  deleteCapBeamEntity: (kind: CapBeamEntityKind, id: string) => void;
  updateCapBeamEntityMeta: (
    kind: CapBeamEntityKind,
    id: string,
    patch: Partial<Pick<CapBeamEntity, 'name' | 'color' | 'visible'>>,
  ) => void;
  updateCapBeamEntityPlacement: (
    kind: CapBeamEntityKind,
    id: string,
    patch: Partial<PlacementConfig>,
  ) => void;
  enterCapBeamEntityEdit: (
    kind: CapBeamEntityKind,
    id: string,
    initialGroupId?: string,
    openGraphView?: boolean,
  ) => void;
  exitCapBeamEntityEdit: () => void;
  requestCapBeamFit: () => void;
  resetCapBeamSample: () => void;
  importCapBeamState: (raw: unknown) => boolean;

  selectItem: (id: string) => void;
  openGraph: (id: string) => void;
  selectNode: (nodeId: string | null) => void;
  selectSegmentNode: (nodeId: string | null) => void;
  updateNodeDirectTargets: (
    itemId: string,
    nodeId: string,
    portName: string,
    targetIds: string[],
  ) => void;
  startEditGeometryPick: (itemId: string, nodeId: string, portName: string) => void;
  startEditRefPick: (itemId: string, nodeId: string) => void;
  startEditMirrorGuidePick: (itemId: string) => void;
  pickGeometryTargetOnCanvas: (targetItemId: string, options?: { toggle?: boolean }) => void;
  selectAllGeometryPickTargets: () => void;
  setGeometryPickSlotIndex: (index: number) => void;
  setGeometryPickMultiSelect: (multi: boolean) => void;
  removeGeometryPickTarget: (slotIndex: number, targetId: string) => void;
  confirmGeometryPickStep: () => void;
  cancelGeometryPick: () => void;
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
    options?: { evaluate?: boolean; history?: boolean; coalesceKey?: string; markDirty?: boolean },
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
  duplicateItem: (id: string) => void;
  deleteItem: (id: string) => void;
  reorderItems: (dragId: string, targetId: string, place: 'before' | 'after') => void;
  updateItemMeta: (
    id: string,
    patch: Partial<Pick<Item, 'name' | 'color' | 'visible' | 'diameter'>>,
  ) => void;
  updateItemMirror: (itemId: string, patch: Partial<ItemMirrorConfig> | null) => void;

  resetSample: () => void;
  importState: (raw: unknown) => boolean;
  importRebarGroup: (raw: unknown) => boolean;

  updateSimpleContourVertices: (itemId: string, vertices: Vec2[]) => void;
  updateSimpleContourCover: (itemId: string, cover: number) => void;
  insertSimpleContourVertex: (itemId: string, afterIndex: number, point: Vec2) => void;
  removeSimpleContourVertex: (itemId: string, index: number) => void;
  setSimpleContourPreset: (itemId: string, preset: 'capbeam' | 'rect' | 'section') => void;
  addSimpleTestRebar: (
    vertices: Vec2[],
    name?: string,
    diameter?: number,
    closed?: boolean,
  ) => void;
  updateSimpleRebar: (
    itemId: string,
    patch: Partial<{ vertices: Vec2[]; diameter: number; closed: boolean }>,
  ) => void;
  insertSimpleRebarVertex: (itemId: string, afterIndex: number, point: Vec2) => void;
  removeSimpleRebarVertex: (itemId: string, index: number) => void;
  addGuideLine: (
    p0: Vec2,
    p1: Vec2,
    name?: string,
    mode?: GuideLineMode,
    value?: number,
  ) => void;
  addAxisGuideLine: (mode: 'horizontal' | 'vertical', value?: number) => void;
  updateGuideLine: (itemId: string, patch: Partial<GuideLineData>) => void;

  refreshLibrary: () => Promise<void>;
  loadLibraryDetail: (id: string, openGraphView?: boolean) => Promise<void>;
  newLibraryDetail: () => void;
  exitLibraryDetail: () => void;
  setLibraryDetailMeta: (patch: { group?: string; description?: string }) => void;
  saveLibraryDetail: (asNew?: boolean, customName?: string) => Promise<boolean>;
  deleteLibraryDetail: (id: string) => Promise<void>;
  updateLibraryGroups: (payload: {
    groups: string[];
    rename?: { from: string; to: string };
    deleteGroup?: string;
  }) => Promise<void>;
}

const uid = () =>
  globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2, 12);

function cleanItems(items: Item[]): Item[] {
  return items.map((item) => ({
    id: item.id,
    kind: item.kind,
    name: item.name,
    color: item.color,
    ...(item.kind === 'rebar' ? { diameter: resolveItemDiameter(item) } : {}),
    visible: item.visible,
    ...(item.simpleContour
      ? {
          simpleContour: {
            vertices: item.simpleContour.vertices.map((v) => ({
              x: Number(v.x),
              y: Number(v.y),
            })),
            cover: Math.max(0, Number(item.simpleContour.cover ?? 40)),
          },
        }
      : {}),
    ...(item.simpleRebar
      ? {
          simpleRebar: {
            vertices: item.simpleRebar.vertices.map((v) => ({
              x: Number(v.x),
              y: Number(v.y),
            })),
            diameter: Number(item.simpleRebar.diameter) || 16,
            ...(item.simpleRebar.closed ? { closed: true } : {}),
          },
        }
      : {}),
    ...(item.guideLine
      ? {
          guideLine: {
            ...(item.guideLine.mode && item.guideLine.mode !== 'segment'
              ? { mode: item.guideLine.mode }
              : {}),
            p0: { x: Number(item.guideLine.p0.x), y: Number(item.guideLine.p0.y) },
            p1: { x: Number(item.guideLine.p1.x), y: Number(item.guideLine.p1.y) },
            ...(Number.isFinite(item.guideLine.value)
              ? { value: Number(item.guideLine.value) }
              : {}),
          },
        }
      : {}),
    ...(item.mirror && item.mirror.mode !== 'off'
      ? {
          mirror: {
            mode: item.mirror.mode,
            axisKind: item.mirror.axisKind,
            ...(item.mirror.guideItemId ? { guideItemId: String(item.mirror.guideItemId) } : {}),
            ...(Number.isFinite(item.mirror.axisValue)
              ? { axisValue: Number(item.mirror.axisValue) }
              : {}),
          },
        }
      : {}),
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

const DEFAULT_CAPBEAM_VERTICES: Vec2[] = [
  { x: 1200, y: 0 },
  { x: 10800, y: 0 },
  { x: 12000, y: 800 },
  { x: 12000, y: 2200 },
  { x: 0, y: 2200 },
  { x: 0, y: 800 },
];

function extractLoopVertices(items: Item[], constructionIdValue: string): Vec2[] | null {
  try {
    const results = evaluateAll(items);
    const outer = results[constructionIdValue]?.construction?.outer;
    if (!outer?.curves?.length) return null;
    const pts: Vec2[] = [];
    for (const c of outer.curves) {
      if (c.kind === 'line') {
        pts.push({ x: Math.round(c.p0.x * 100) / 100, y: Math.round(c.p0.y * 100) / 100 });
      } else {
        for (let k = 0; k < 6; k++) {
          const p = arcPoint(c, k / 6);
          pts.push({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 });
        }
      }
    }
    return pts.length >= 3 ? pts : null;
  } catch {
    return null;
  }
}

export function createDefaultSimpleFreeItems(): Item[] {
  const verts = DEFAULT_CAPBEAM_VERTICES.map((v) => ({ ...v }));
  const constructionItem: Item = {
    id: 'construction',
    kind: 'construction',
    name: '外轮廓',
    visible: true,
    simpleContour: { vertices: verts, cover: 40 },
    graph: {
      nodes: buildSimpleContourParamNodes(verts, [], 40),
      edges: [],
    },
  };
  const defaultRawItems = cleanItems((defaultProject as unknown as { items: Item[] }).items);
  const firstGroup = defaultRawItems.find((i) => i.kind === 'rebar');
  return firstGroup ? [constructionItem, firstGroup] : [constructionItem];
}

function createDefaultLibrarySceneItems(): Item[] {
  const verts: Vec2[] = [
    { x: 1200, y: 0 },
    { x: 10800, y: 0 },
    { x: 12000, y: 800 },
    { x: 12000, y: 1800 },
    { x: 0, y: 1800 },
    { x: 0, y: 800 },
  ];
  const constructionItem: Item = {
    id: 'construction',
    kind: 'construction',
    name: '测试外轮廓',
    visible: true,
    simpleContour: { vertices: verts, cover: 40 },
    graph: {
      nodes: buildSimpleContourParamNodes(verts, [], 40),
      edges: [],
    },
  };
  const testTop: Item = {
    id: 'test_top',
    kind: 'rebar',
    name: '测试顶筋',
    color: '#38bdf8',
    diameter: 20,
    visible: true,
    simpleRebar: {
      vertices: [
        { x: 100, y: 1730 },
        { x: 11900, y: 1730 },
      ],
      diameter: 20,
    },
    graph: { nodes: [], edges: [] },
  };
  const testBottom: Item = {
    id: 'test_bottom',
    kind: 'rebar',
    name: '测试底筋',
    color: '#22c55e',
    diameter: 20,
    visible: true,
    simpleRebar: {
      vertices: [
        { x: 100, y: 860 },
        { x: 1250, y: 70 },
        { x: 10750, y: 70 },
        { x: 11900, y: 860 },
      ],
      diameter: 20,
    },
    graph: { nodes: [], edges: [] },
  };
  return [constructionItem, testTop, testBottom];
}

function makeBlankDetailItem(): Item {
  const id = `lib_${uid().slice(0, 8)}`;
  return {
    id,
    kind: 'rebar',
    name: '新建钢筋大样',
    color: REBAR_COLORS[0],
    diameter: 16,
    visible: true,
    graph: {
      nodes: [
        {
          id: `out_${uid().slice(0, 6)}`,
          type: 'nodeCard',
          position: { x: 520, y: 220 },
          data: {
            kind: 'output.rebar',
            props: {},
            values: {},
            itemId: id,
          },
        },
      ],
      edges: [],
    },
  };
}

export function saveLibraryScene(items: Item[]) {
  try {
    const testItems = cleanItems(
      items.filter(
        (i) =>
          (i.kind === 'construction' && i.simpleContour) ||
          i.kind === 'guide' ||
          Boolean(i.simpleRebar),
      ),
    );
    localStorage.setItem(LIBRARY_SCENE_STORAGE_KEY, JSON.stringify({ version: 1, items: testItems }));
  } catch {
    // localStorage 不可用时静默失败
  }
}

function loadSavedLibraryScene(): Item[] {
  const defaults = createDefaultLibrarySceneItems();
  try {
    const raw = localStorage.getItem(LIBRARY_SCENE_STORAGE_KEY);
    if (!raw) return [...defaults, makeBlankDetailItem()];
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.items)) return [...defaults, makeBlankDetailItem()];
    const loaded: Item[] = cleanItems(parsed.items);
    const hasContour = loaded.some((i) => i.kind === 'construction' && i.simpleContour?.vertices?.length);
    if (!hasContour) return [...defaults, makeBlankDetailItem()];
    const fixed = loaded.map((i) => {
      if (i.kind === 'construction' && i.simpleContour) {
        const cover = Math.max(0, Number(i.simpleContour.cover ?? 40));
        return {
          ...i,
          simpleContour: { ...i.simpleContour, cover },
          graph: {
            nodes: buildSimpleContourParamNodes(i.simpleContour.vertices, i.graph.nodes, cover),
            edges: [],
          },
        };
      }
      return i;
    });
    return [...fixed, makeBlankDetailItem()];
  } catch {
    return [...defaults, makeBlankDetailItem()];
  }
}

function cleanCapBeamProject(project: CapBeamProject): CapBeamProject {
  return {
    version: 1,
    name: String(project.name || '盖梁布筋'),
    evaluationMode: project.evaluationMode === 'manual' ? 'manual' : 'auto',
    params: { ...project.params },
    sectionX: Number(project.sectionX ?? project.params.length / 2),
    skeletons: project.skeletons.map((sk) => ({
      ...sk,
      rebarGroups: cleanItems(sk.rebarGroups),
      placement: { ...sk.placement },
    })),
    stirrups: project.stirrups.map((st) => ({
      ...st,
      rebarGroups: cleanItems(st.rebarGroups),
      placement: { ...st.placement },
    })),
  };
}

export function saveCapBeamState(project: CapBeamProject) {
  try {
    localStorage.setItem(CAPBEAM_STORAGE_KEY, JSON.stringify(cleanCapBeamProject(project)));
  } catch {
    // localStorage 不可用时静默失败
  }
}

function loadSavedCapBeam(): CapBeamProject | null {
  try {
    const raw = localStorage.getItem(CAPBEAM_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CapBeamProject>;
    if (!parsed || !parsed.params || !Array.isArray(parsed.skeletons) || !Array.isArray(parsed.stirrups)) {
      return null;
    }
    const normalizeEntities = (list: CapBeamEntity[], kind: CapBeamEntityKind): CapBeamEntity[] =>
      list.map((e) => ({
        ...e,
        kind,
        rebarGroups: cleanItems(e.rebarGroups ?? []).map((g) => ({
          ...g,
          kind: g.kind === 'guide' ? 'guide' : 'rebar',
          graph: pruneGraph(g.graph),
        })),
      }));
    const L = Number(parsed.params.length) || 12100;
    return {
      version: 1,
      name: String(parsed.name || '盖梁布筋'),
      evaluationMode: parsed.evaluationMode === 'manual' ? 'manual' : 'auto',
      params: {
        length: Number(parsed.params.length ?? 12100),
        height: Number(parsed.params.height ?? 1800),
        chamferWidth: Number(parsed.params.chamferWidth ?? 1300),
        chamferHeight: Number(parsed.params.chamferHeight ?? 1000),
        width: Number(parsed.params.width ?? 2400),
        cover: Math.max(0, Number(parsed.params.cover ?? 40)),
      },
      sectionX: Math.max(0, Math.min(L, Number(parsed.sectionX ?? L / 2))),
      skeletons: normalizeEntities(parsed.skeletons, 'skeleton'),
      stirrups: normalizeEntities(parsed.stirrups, 'stirrup'),
    };
  } catch {
    return null;
  }
}

export function buildCapBeamExport(): CapBeamProjectExport {
  return {
    version: 1,
    kind: 'capbeam-project',
    project: cleanCapBeamProject(useAppStore.getState().capBeam),
  };
}

function loadSaved(): { items: Item[]; evaluationMode: EvalMode } | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.items)) return null;
    const rawItems: Item[] = parsed.items;
    if (!rawItems.some((i) => i.kind === 'construction')) return null;
    for (const item of rawItems) {
      if (!item.graph || !Array.isArray(item.graph.nodes) || !Array.isArray(item.graph.edges)) {
        return null;
      }
      for (const n of item.graph.nodes) {
        if (!n.data) return null;
        n.data.itemId = item.id;
        n.type = 'nodeCard';
      }
    }
    const hasLegacyContour = rawItems.some((i) => i.kind === 'construction' && !i.simpleContour);
    const items = hasLegacyContour
      ? rawItems.map((item) => {
          if (item.kind !== 'construction' || item.simpleContour) return item;
          const verts =
            extractLoopVertices(rawItems, item.id) ??
            DEFAULT_CAPBEAM_VERTICES.map((v) => ({ ...v }));
          return {
            ...item,
            simpleContour: { vertices: verts },
            graph: {
              nodes: buildSimpleContourParamNodes(verts, item.graph.nodes),
              edges: [],
            },
          };
        })
      : rawItems;
    return {
      items: cleanItems(items).map((item) => ({ ...item, graph: pruneGraph(item.graph) })),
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
    diameter: cleaned.diameter,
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
      const props = { ...node.data.props };
      let nodeChanged = false;
      if (kind.startsWith('ref.') && kind !== 'ref.construction') {
        if (kind === 'ref.guideLine') {
          const targetId = String(props.targetItemId ?? '');
          const valid = items.some((i) => i.id === targetId && i.kind === 'guide');
          if (targetId && !valid) {
            props.targetItemId = '';
            nodeChanged = true;
          }
        } else if (kind === 'ref.rebarGroups') {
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
          const isParamRef = kind === 'ref.param' || kind === 'ref.point';
          const valid = isParamRef ? isEarlier(targetId, currentIndex) : isEarlierRebar(targetId, currentIndex);
          if (targetId && !valid) {
            props.targetItemId = '';
            if (isParamRef) props.paramKey = '';
            nodeChanged = true;
          }
        }
      }
      if (props.directTargets && typeof props.directTargets === 'object') {
        const prevMap = props.directTargets as Record<string, unknown>;
        const nextMap: Record<string, string[]> = {};
        let directChanged = false;
        for (const [portName, rawList] of Object.entries(prevMap)) {
          const ids = Array.isArray(rawList) ? rawList.map((id) => String(id)).filter(Boolean) : [];
          const valid = ids.filter((id) => {
            const target = items.find((i) => i.id === id);
            if (!target) return false;
            if (target.kind === 'construction' || target.kind === 'guide') return true;
            return isEarlierRebar(id, currentIndex);
          });
          nextMap[portName] = valid;
          if (valid.length !== ids.length) directChanged = true;
        }
        if (directChanged) {
          props.directTargets = nextMap;
          nodeChanged = true;
        }
      }
      if (!nodeChanged) return node;
      itemChanged = true;
      return { ...node, data: { ...node.data, props } };
    });
    let nextMirror = item.mirror;
    if (nextMirror?.axisKind === 'guide' && nextMirror.guideItemId) {
      const validGuide = items.some((i) => i.id === nextMirror!.guideItemId && i.kind === 'guide');
      if (!validGuide) {
        nextMirror = { ...nextMirror, guideItemId: '' };
        itemChanged = true;
      }
    }
    return itemChanged
      ? { ...item, ...(nextMirror ? { mirror: nextMirror } : {}), graph: { ...item.graph, nodes } }
      : item;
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
        .flatMap((n) => {
          const ids: string[] = [];
          if (n.data.kind === 'ref.construction') {
            ids.push(constructionId);
          } else if (n.data.kind.startsWith('ref.')) {
            const single = String(n.data.props.targetItemId ?? '');
            if (single) ids.push(single);
            const multi = n.data.props.targetItemIds;
            if (Array.isArray(multi)) ids.push(...multi.map((id: unknown) => String(id)));
          }
          ids.push(...getAllDirectTargetItemIds(n, item.graph.edges));
          return ids;
        })
        .filter(Boolean);
      if (item.mirror && item.mirror.mode !== 'off') {
        if (item.mirror.axisKind === 'guide' && item.mirror.guideItemId) {
          targets.push(item.mirror.guideItemId);
        } else if (
          (item.mirror.axisKind === 'contourCenterX' ||
            item.mirror.axisKind === 'contourCenterY') &&
          constructionId
        ) {
          targets.push(constructionId);
        }
      }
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

  if (kind === 'param.boolean') {
    const current = items.find((i) => i.id === itemId);
    const count = current
      ? current.graph.nodes.filter((n) => n.data.kind === 'param.boolean').length
      : 0;
    props.key = `B${count + 1}_${uid().slice(0, 4)}`;
    props.label = `开关 ${count + 1}`;
    props.value = false;
    props.exposed = true;
  }

  if (kind === 'param.pass') {
    const current = items.find((i) => i.id === itemId);
    const count = current
      ? current.graph.nodes.filter((n) => n.data.kind === 'param.pass').length
      : 0;
    props.key = `T${count + 1}_${uid().slice(0, 4)}`;
    props.label = `传递参数 ${count + 1}`;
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
      const params = exposedParamNodesFor(item.graph.nodes, 'number');
      if (params.length) {
        props.targetItemId = item.id;
        props.paramKey = String(params[0].data.props.key ?? '');
        break;
      }
    }
  }

  if (kind === 'ref.point') {
    const current = items.find((i) => i.id === itemId);
    const count = current
      ? current.graph.nodes.filter((n) => n.data.kind === 'ref.point').length
      : 0;
    props.label = `引用控制点 ${count + 1}`;
    const currentIndex = items.findIndex((i) => i.id === itemId);
    const candidates = items.slice(0, Math.max(0, currentIndex));
    for (const item of candidates) {
      const points = exposedParamNodesFor(item.graph.nodes, 'point');
      if (points.length) {
        props.targetItemId = item.id;
        props.paramKey = String(points[0].data.props.key ?? '');
        break;
      }
    }
  }

  if (kind === 'ref.guideLine') {
    const current = items.find((i) => i.id === itemId);
    const count = current
      ? current.graph.nodes.filter((n) => n.data.kind === 'ref.guideLine').length
      : 0;
    props.label = `辅助线 ${count + 1}`;
    const guides = items.filter((i) => i.kind === 'guide');
    if (guides.length) props.targetItemId = guides[guides.length - 1].id;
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
const defaultFreeItems = createDefaultSimpleFreeItems();
const initialItems = saved?.items ?? defaultFreeItems;
const initialMode: EvalMode = saved?.evaluationMode ?? 'auto';
const initialThemeMode = loadThemeMode();
const initialConstructionId =
  initialItems.find((i) => i.kind === 'construction')?.id ?? initialItems[0]?.id ?? '';
const initialFreeResults = evaluateAll(initialItems);
const initialFreeSnapshot: FreeSnapshot = {
  items: initialItems,
  evaluationMode: initialMode,
  results: initialFreeResults,
  dirty: {},
  selectedItemId: initialConstructionId,
  selectedNodeId: null,
  view: 'canvas',
  history: {},
};

const initialLibraryItems = loadSavedLibraryScene();
const initialLibraryResults = evaluateAll(initialLibraryItems);
const initialLibraryDetailId =
  initialLibraryItems[initialLibraryItems.length - 1]?.id ?? initialConstructionId;
const initialLibrarySnapshot: FreeSnapshot = {
  items: initialLibraryItems,
  evaluationMode: 'auto',
  results: initialLibraryResults,
  dirty: {},
  selectedItemId: initialLibraryDetailId,
  selectedNodeId: null,
  view: 'canvas',
  history: {},
};

const initialCapBeam = loadSavedCapBeam() ?? createDefaultCapBeamProject();
const initialCapBeamEvaluated = evaluateCapBeamProject(initialCapBeam);

function getCapBeamOverrideConstruction(
  project: CapBeamProject,
  editing: CapBeamEditingTarget,
): Construction | undefined {
  if (!editing) return undefined;
  return {
    outer:
      editing.kind === 'skeleton'
        ? buildCapBeamElevationLoop(project.params)
        : buildCapBeamSectionLoop(project.params, project.sectionX),
    cover: Math.max(0, Number(project.params.cover ?? 40)),
  };
}

function getCapBeamVirtualConstructionItem(
  project: CapBeamProject,
  editing: NonNullable<CapBeamEditingTarget>,
): Item {
  return editing.kind === 'skeleton'
    ? makeCapBeamElevationConstructionItem(project.params)
    : makeCapBeamSectionConstructionItem(project.params, project.sectionX);
}

function syncGroupsIntoCapBeam(
  project: CapBeamProject,
  editing: NonNullable<CapBeamEditingTarget>,
  items: Item[],
): CapBeamProject {
  const groups = items.filter((i) => i.kind === 'rebar' || i.kind === 'guide');
  if (editing.kind === 'skeleton') {
    return {
      ...project,
      skeletons: project.skeletons.map((s) =>
        s.id === editing.id ? { ...s, rebarGroups: groups } : s,
      ),
    };
  }
  return {
    ...project,
    stirrups: project.stirrups.map((st) =>
      st.id === editing.id ? { ...st, rebarGroups: groups } : st,
    ),
  };
}

export const useAppStore = create<AppState>((set, get) => {
  const isLibraryDetailEdited = (state: AppState, items: Item[], itemId: string): boolean => {
    if (state.appMode !== 'library') return false;
    const item = items.find((i) => i.id === itemId);
    return Boolean(item && item.kind === 'rebar' && !item.simpleRebar);
  };

  const commit = (items: Item[], editedId: string, evaluate = true, markDirty = true) => {
    const state = get();
    const editing = state.appMode === 'capbeam' ? state.capBeamEditing : null;
    const nextCapBeam = editing ? syncGroupsIntoCapBeam(state.capBeam, editing, items) : state.capBeam;
    const detailDirty =
      state.libraryDetailDirty ||
      (markDirty && isLibraryDetailEdited(state, items, editedId));

    if (!evaluate) {
      set({ items, capBeam: nextCapBeam, libraryDetailDirty: detailDirty });
      return;
    }

    if (state.evaluationMode === 'auto') {
      const override = editing ? getCapBeamOverrideConstruction(nextCapBeam, editing) : undefined;
      const results = evaluateAll(items, override);
      if (editing) {
        set({
          items,
          capBeam: nextCapBeam,
          capBeamEvaluated: evaluateCapBeamProject(nextCapBeam),
          capBeamDirty: false,
          results,
          dirty: {},
        });
      } else {
        set({ items, results, dirty: {}, libraryDetailDirty: detailDirty });
      }
    } else {
      set({
        items,
        capBeam: nextCapBeam,
        capBeamDirty: editing ? true : state.capBeamDirty,
        dirty: computeDirty(items, editedId, state.dirty),
        libraryDetailDirty: detailDirty,
      });
    }
  };

  const applyGraph = (itemId: string, graph: GraphSnapshot) => {
    const state = get();
    const items = state.items.map((item) => (item.id === itemId ? { ...item, graph } : item));
    const selectedNodeId =
      state.selectedNodeId && graph.nodes.some((n) => n.id === state.selectedNodeId)
        ? state.selectedNodeId
        : null;
    const editing = state.appMode === 'capbeam' ? state.capBeamEditing : null;
    const nextCapBeam = editing ? syncGroupsIntoCapBeam(state.capBeam, editing, items) : state.capBeam;
    const detailDirty =
      state.libraryDetailDirty || isLibraryDetailEdited(state, items, itemId);

    if (state.evaluationMode === 'auto') {
      const override = editing ? getCapBeamOverrideConstruction(nextCapBeam, editing) : undefined;
      const results = evaluateAll(items, override);
      if (editing) {
        set({
          items,
          capBeam: nextCapBeam,
          capBeamEvaluated: evaluateCapBeamProject(nextCapBeam),
          capBeamDirty: false,
          selectedNodeId,
          results,
          dirty: {},
        });
      } else {
        set({
          items,
          selectedNodeId,
          results,
          dirty: {},
          libraryDetailDirty: detailDirty,
        });
      }
    } else {
      set({
        items,
        capBeam: nextCapBeam,
        capBeamDirty: editing ? true : state.capBeamDirty,
        selectedNodeId,
        dirty: computeDirty(items, itemId, state.dirty),
        libraryDetailDirty: detailDirty,
      });
    }
  };

  const commitCapBeam = (nextCapBeam: CapBeamProject, forceEvaluate = false) => {
    const state = get();
    const shouldEval = forceEvaluate || nextCapBeam.evaluationMode === 'auto';
    if (shouldEval) {
      const capBeamEvaluated = evaluateCapBeamProject(nextCapBeam);
      if (state.appMode === 'capbeam' && state.capBeamEditing) {
        const cItem = getCapBeamVirtualConstructionItem(nextCapBeam, state.capBeamEditing);
        const groups = state.items.filter((i) => i.kind === 'rebar' || i.kind === 'guide');
        const nextItems = [cItem, ...groups];
        const override = getCapBeamOverrideConstruction(nextCapBeam, state.capBeamEditing);
        const results = evaluateAll(nextItems, override);
        set({
          capBeam: nextCapBeam,
          capBeamEvaluated,
          capBeamDirty: false,
          items: nextItems,
          results,
          dirty: {},
        });
      } else {
        set({ capBeam: nextCapBeam, capBeamEvaluated, capBeamDirty: false });
      }
    } else {
      if (state.appMode === 'capbeam' && state.capBeamEditing) {
        const cItem = getCapBeamVirtualConstructionItem(nextCapBeam, state.capBeamEditing);
        const groups = state.items.filter((i) => i.kind === 'rebar' || i.kind === 'guide');
        const nextItems = [cItem, ...groups];
        set({
          capBeam: nextCapBeam,
          capBeamDirty: true,
          items: nextItems,
          dirty: computeDirty(nextItems, 'construction', state.dirty),
        });
      } else {
        set({ capBeam: nextCapBeam, capBeamDirty: true });
      }
    }
  };

  const applyEditPickIds = (
    session: Extract<GeometryPickSession, { mode: 'edit' }>,
    ids: string[],
  ) => {
    if (session.targetKind === 'directGeometry') {
      get().updateNodeDirectTargets(session.itemId, session.nodeId, session.portName, ids);
    } else if (session.targetKind === 'refRebarGroup' || session.targetKind === 'refGuideLine') {
      get().updateNodeProps(session.itemId, session.nodeId, {
        targetItemId: ids[0] ?? '',
      });
    } else if (session.targetKind === 'refRebarGroups') {
      get().updateNodeProps(session.itemId, session.nodeId, {
        targetItemIds: ids,
      });
    } else if (session.targetKind === 'mirrorGuide') {
      get().updateItemMirror(session.itemId, {
        axisKind: 'guide',
        guideItemId: ids[0] ?? '',
      });
    }
  };

  const finalizeImportRebarGroup = (
    parsed: Partial<RebarGroupExport> & { kind?: string },
    slotBindings?: Array<{
      slotKind: ImportPickSlotKind;
      nodeId: string;
      portName: string;
      selectedIds: string[];
    }>,
  ): boolean => {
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

    const bound = autoBindGraphRefs(parsed.graph!, existing, newId, {
      autoBindDirectTargets: !slotBindings?.length,
    });

    const clonedNodes: GraphNode[] = bound.graph.nodes.map((n) => {
      const nextProps: Record<string, any> = { ...(n.data.props ?? {}) };
      const matching = (slotBindings ?? []).filter((b) => b.nodeId === n.id);
      if (matching.length) {
        let directTouched = false;
        const nextDirect: Record<string, string[]> = {
          ...(nextProps.directTargets && typeof nextProps.directTargets === 'object'
            ? (nextProps.directTargets as Record<string, string[]>)
            : {}),
        };
        const nextLabels: Record<string, string[]> = {
          ...(nextProps.directTargetLabels && typeof nextProps.directTargetLabels === 'object'
            ? (nextProps.directTargetLabels as Record<string, string[]>)
            : {}),
        };
        for (const b of matching) {
          if (b.slotKind === 'directGeometry') {
            nextDirect[b.portName] = b.selectedIds;
            nextLabels[b.portName] = b.selectedIds
              .map((id) => existing.find((item) => item.id === id)?.name)
              .filter((name): name is string => Boolean(name));
            directTouched = true;
          } else if (b.slotKind === 'refRebarGroup' || b.slotKind === 'refGuideLine') {
            nextProps.targetItemId = b.selectedIds[0] ?? '';
          } else if (b.slotKind === 'refRebarGroups') {
            nextProps.targetItemIds = b.selectedIds;
          }
        }
        if (directTouched) {
          nextProps.directTargets = nextDirect;
          nextProps.directTargetLabels = nextLabels;
        }
      }
      return {
        ...n,
        position: { x: Number(n.position?.x ?? 0), y: Number(n.position?.y ?? 0) },
        data: {
          ...n.data,
          props: nextProps,
        },
      };
    });

    const clonedEdges: GraphEdge[] = bound.graph.edges.map((e) => ({
      id: e.id,
      source: e.source,
      sourceHandle: e.sourceHandle,
      target: e.target,
      targetHandle: e.targetHandle,
    }));

    const inferredDiameter =
      Number(parsed.diameter) > 0
        ? Number(parsed.diameter)
        : resolveItemDiameter({
            id: newId,
            kind: 'rebar',
            name: uniqueName,
            visible: true,
            graph: { nodes: clonedNodes, edges: clonedEdges },
          });
    const newItem: Item = {
      id: newId,
      kind: 'rebar',
      name: uniqueName,
      color: parsed.color ?? REBAR_COLORS[rebarCount % REBAR_COLORS.length],
      diameter: inferredDiameter,
      visible: true,
      graph: pruneGraph({ nodes: clonedNodes, edges: clonedEdges }),
    };
    const next = [...existing, newItem];
    commit(next, newId);
    set({
      selectedItemId: newId,
      selectedNodeId: null,
      selectedSegmentNodeId: null,
      geometryPickSession: null,
      view: 'canvas',
    });
    get().setNotice(
      bound.unboundCount > 0
        ? `已导入钢筋「${uniqueName}」，有 ${bound.unboundCount} 处引用需在右侧属性栏重新选择`
        : `已导入钢筋「${uniqueName}」`,
    );
    return true;
  };

  return {
    appMode: 'home',
    freeSnapshot: initialFreeSnapshot,
    librarySnapshot: initialLibrarySnapshot,
    items: initialItems,
    evaluationMode: initialMode,
    themeMode: initialThemeMode,
    resolvedTheme: resolveTheme(initialThemeMode),
    results: initialFreeResults,
    dirty: {},
    selectedItemId: initialConstructionId,
    selectedNodeId: null,
    selectedSegmentNodeId: null,
    geometryPickSession: null,
    view: 'canvas',
    canvasTool: 'select',
    fitTick: 0,
    notice: null,
    toast: null,
    templatesOpen: false,

    libraryEditing: false,
    libraryActiveTemplateId: null,
    libraryDetailGroup: '',
    libraryDetailDescription: '',
    libraryDetailDirty: false,
    libraryTemplates: [],
    libraryGroups: [],
    libraryLoading: false,

    history: {},
    clipboard: null,
    pasteCount: 0,

    capBeam: initialCapBeam,
    capBeamEvaluated: initialCapBeamEvaluated,
    capBeamSelected: { kind: 'outline' },
    capBeamEditing: null,
    capBeamFitTick: 0,
    capBeamDirty: false,

    setAppMode: (mode) => {
      const state = get();
      if (mode === state.appMode) return;
      let freeSnapshot = state.freeSnapshot;
      let librarySnapshot = state.librarySnapshot;
      if (state.appMode === 'free') {
        freeSnapshot = {
          items: state.items,
          evaluationMode: state.evaluationMode,
          results: state.results,
          dirty: state.dirty,
          selectedItemId: state.selectedItemId,
          selectedNodeId: null,
          view: 'canvas',
          history: state.history,
        };
      } else if (state.appMode === 'library') {
        librarySnapshot = {
          items: state.items,
          evaluationMode: state.evaluationMode,
          results: state.results,
          dirty: state.dirty,
          selectedItemId: state.selectedItemId,
          selectedNodeId: state.selectedNodeId,
          view: state.view,
          history: state.history,
        };
      }

      if (mode === 'free') {
        set({
          appMode: 'free',
          freeSnapshot,
          librarySnapshot,
          capBeamEditing: null,
          libraryEditing: false,
          items: freeSnapshot.items,
          evaluationMode: freeSnapshot.evaluationMode,
          results: freeSnapshot.results,
          dirty: freeSnapshot.dirty,
          selectedItemId: freeSnapshot.selectedItemId,
          selectedNodeId: null,
          selectedSegmentNodeId: null,
          geometryPickSession: null,
          view: 'canvas',
          canvasTool: 'select',
          history: freeSnapshot.history,
        });
      } else if (mode === 'capbeam') {
        const evaluated = state.capBeamDirty
          ? state.capBeamEvaluated
          : evaluateCapBeamProject(state.capBeam);
        set({
          appMode: 'capbeam',
          freeSnapshot,
          librarySnapshot,
          capBeamEditing: null,
          libraryEditing: false,
          capBeamEvaluated: evaluated,
          evaluationMode: state.capBeam.evaluationMode,
          selectedNodeId: null,
          selectedSegmentNodeId: null,
          geometryPickSession: null,
          view: 'canvas',
          canvasTool: 'select',
        });
      } else if (mode === 'library') {
        set({
          appMode: 'library',
          freeSnapshot,
          librarySnapshot,
          capBeamEditing: null,
          libraryEditing: false,
          items: librarySnapshot.items,
          evaluationMode: librarySnapshot.evaluationMode,
          results: librarySnapshot.results,
          dirty: librarySnapshot.dirty,
          selectedItemId: librarySnapshot.selectedItemId,
          selectedNodeId: null,
          selectedSegmentNodeId: null,
          geometryPickSession: null,
          view: 'canvas',
          canvasTool: 'select',
          history: librarySnapshot.history,
        });
        void get().refreshLibrary();
      } else {
        set({
          appMode: 'home',
          freeSnapshot,
          librarySnapshot,
          capBeamEditing: null,
          libraryEditing: false,
          selectedNodeId: null,
          selectedSegmentNodeId: null,
          geometryPickSession: null,
          view: 'canvas',
          canvasTool: 'select',
        });
      }
    },

    setCanvasTool: (tool) =>
      set((s) => ({
        canvasTool: tool,
        ...(tool !== 'select' ? { geometryPickSession: null } : {}),
        ...(tool !== 'select' ? { selectedSegmentNodeId: null } : { selectedSegmentNodeId: s.selectedSegmentNodeId }),
      })),

    updateCapBeamParams: (patch) => {
      const state = get();
      const nextParams = { ...state.capBeam.params, ...patch };
      const maxLen = Math.max(1, Number(nextParams.length) || 1);
      const nextSectionX = Math.max(0, Math.min(maxLen, state.capBeam.sectionX));
      commitCapBeam({
        ...state.capBeam,
        params: nextParams,
        sectionX: nextSectionX,
      });
    },

    updateCapBeamMeta: (patch) => {
      set({ capBeam: { ...get().capBeam, ...patch } });
    },

    setCapBeamSectionX: (x) => {
      const state = get();
      const clamped = Math.max(0, Math.min(Math.max(1, state.capBeam.params.length), x));
      const nextCapBeam = { ...state.capBeam, sectionX: clamped };
      const capBeamEvaluated = evaluateCapBeamProject(nextCapBeam);
      if (state.appMode === 'capbeam' && state.capBeamEditing?.kind === 'stirrup') {
        const cItem = getCapBeamVirtualConstructionItem(nextCapBeam, state.capBeamEditing);
        const groups = state.items.filter((i) => i.kind === 'rebar' || i.kind === 'guide');
        const nextItems = [cItem, ...groups];
        const override = getCapBeamOverrideConstruction(nextCapBeam, state.capBeamEditing);
        set({
          capBeam: nextCapBeam,
          capBeamEvaluated,
          items: nextItems,
          results: evaluateAll(nextItems, override),
        });
      } else {
        set({ capBeam: nextCapBeam, capBeamEvaluated });
      }
    },

    selectCapBeamTarget: (target) => set({ capBeamSelected: target }),

    addCapBeamSkeleton: () => {
      const state = get();
      const list = state.capBeam.skeletons;
      const color = REBAR_COLORS[(list.length + 1) % REBAR_COLORS.length];
      const entity = createStarterSkeleton(list.length + 1, color);
      const nextCapBeam: CapBeamProject = {
        ...state.capBeam,
        skeletons: [...list, entity],
      };
      commitCapBeam(nextCapBeam);
      set({ capBeamSelected: { kind: 'skeleton', id: entity.id } });
    },

    addCapBeamStirrup: () => {
      const state = get();
      const list = state.capBeam.stirrups;
      const color = REBAR_COLORS[list.length % REBAR_COLORS.length];
      const entity = createStarterStirrup(list.length + 1, color);
      const nextCapBeam: CapBeamProject = {
        ...state.capBeam,
        stirrups: [...list, entity],
      };
      commitCapBeam(nextCapBeam);
      set({ capBeamSelected: { kind: 'stirrup', id: entity.id } });
    },

    duplicateCapBeamEntity: (kind, id) => {
      const state = get();
      const sourceList = kind === 'skeleton' ? state.capBeam.skeletons : state.capBeam.stirrups;
      const src = sourceList.find((e) => e.id === id);
      if (!src) return;
      const newId = `${kind === 'skeleton' ? 'sk' : 'st'}_${uid().slice(0, 8)}`;
      const cleanedSrcGroups = cleanItems(src.rebarGroups);
      const idMap = new Map<string, string>();
      for (const g of cleanedSrcGroups) {
        idMap.set(
          g.id,
          g.kind === 'guide' ? `guide_${uid().slice(0, 8)}` : `g_${uid().slice(0, 8)}`,
        );
      }
      const remapId = (oldId: string) => idMap.get(oldId) ?? oldId;
      const clonedGroups: Item[] = cleanedSrcGroups.map((g) => {
        const gid = idMap.get(g.id)!;
        return {
          ...g,
          id: gid,
          ...(g.mirror
            ? {
                mirror: {
                  ...g.mirror,
                  ...(g.mirror.guideItemId
                    ? { guideItemId: remapId(g.mirror.guideItemId) }
                    : {}),
                },
              }
            : {}),
          graph: {
            ...g.graph,
            nodes: g.graph.nodes.map((n) => {
              const nextProps: Record<string, any> = { ...n.data.props };
              if (typeof nextProps.targetItemId === 'string' && idMap.has(nextProps.targetItemId)) {
                nextProps.targetItemId = remapId(nextProps.targetItemId);
              }
              if (Array.isArray(nextProps.targetItemIds)) {
                nextProps.targetItemIds = nextProps.targetItemIds.map((tid: unknown) =>
                  remapId(String(tid)),
                );
              }
              if (nextProps.directTargets && typeof nextProps.directTargets === 'object') {
                const remapped: Record<string, string[]> = {};
                for (const [k, list] of Object.entries(
                  nextProps.directTargets as Record<string, unknown>,
                )) {
                  remapped[k] = Array.isArray(list)
                    ? list.map((tid) => remapId(String(tid)))
                    : [];
                }
                nextProps.directTargets = remapped;
              }
              return { ...n, data: { ...n.data, props: nextProps, itemId: gid } };
            }),
          },
        };
      });
      const copy: CapBeamEntity = {
        ...src,
        id: newId,
        name: `${src.name} 副本`,
        color: REBAR_COLORS[(sourceList.length + 2) % REBAR_COLORS.length],
        rebarGroups: clonedGroups,
        placement: { ...src.placement },
      };
      const nextCapBeam: CapBeamProject =
        kind === 'skeleton'
          ? { ...state.capBeam, skeletons: [...state.capBeam.skeletons, copy] }
          : { ...state.capBeam, stirrups: [...state.capBeam.stirrups, copy] };
      commitCapBeam(nextCapBeam);
      set({ capBeamSelected: { kind, id: newId } });
    },

    deleteCapBeamEntity: (kind, id) => {
      const state = get();
      const nextCapBeam: CapBeamProject =
        kind === 'skeleton'
          ? { ...state.capBeam, skeletons: state.capBeam.skeletons.filter((s) => s.id !== id) }
          : { ...state.capBeam, stirrups: state.capBeam.stirrups.filter((s) => s.id !== id) };
      commitCapBeam(nextCapBeam);
      if (state.capBeamSelected.kind === kind && state.capBeamSelected.id === id) {
        set({ capBeamSelected: { kind: 'outline' } });
      }
      if (state.capBeamEditing?.kind === kind && state.capBeamEditing.id === id) {
        set({ capBeamEditing: null });
      }
    },

    updateCapBeamEntityMeta: (kind, id, patch) => {
      const state = get();
      const mapList = (list: CapBeamEntity[]) =>
        list.map((e) => (e.id === id ? { ...e, ...patch } : e));
      const nextCapBeam: CapBeamProject =
        kind === 'skeleton'
          ? { ...state.capBeam, skeletons: mapList(state.capBeam.skeletons) }
          : { ...state.capBeam, stirrups: mapList(state.capBeam.stirrups) };
      if ('visible' in patch) {
        commitCapBeam(nextCapBeam);
      } else {
        // 颜色/名称等外观属性不影响几何，直接同步到已评估结果，避免视图停留在旧颜色
        const patchEvaluated = <T extends { entity: CapBeamEntity }>(list: T[]): T[] =>
          list.map((e) =>
            e.entity.id === id ? { ...e, entity: { ...e.entity, ...patch } } : e,
          );
        const evaluated = state.capBeamEvaluated;
        set({
          capBeam: nextCapBeam,
          capBeamEvaluated:
            kind === 'skeleton'
              ? { ...evaluated, skeletons: patchEvaluated(evaluated.skeletons) }
              : { ...evaluated, stirrups: patchEvaluated(evaluated.stirrups) },
        });
      }
    },

    updateCapBeamEntityPlacement: (kind, id, patch) => {
      const state = get();
      const mapList = (list: CapBeamEntity[]) =>
        list.map((e) => (e.id === id ? { ...e, placement: { ...e.placement, ...patch } } : e));
      const nextCapBeam: CapBeamProject =
        kind === 'skeleton'
          ? { ...state.capBeam, skeletons: mapList(state.capBeam.skeletons) }
          : { ...state.capBeam, stirrups: mapList(state.capBeam.stirrups) };
      commitCapBeam(nextCapBeam);
    },

    enterCapBeamEntityEdit: (kind, id, initialGroupId, _openGraphView = false) => {
      const state = get();
      const entity =
        kind === 'skeleton'
          ? state.capBeam.skeletons.find((s) => s.id === id)
          : state.capBeam.stirrups.find((s) => s.id === id);
      if (!entity) return;
      const editing: NonNullable<CapBeamEditingTarget> = { kind, id };
      const cItem = getCapBeamVirtualConstructionItem(state.capBeam, editing);
      const nextItems = [cItem, ...entity.rebarGroups];
      const override = getCapBeamOverrideConstruction(state.capBeam, editing);
      const results = evaluateAll(nextItems, override);
      const selectedItemId =
        initialGroupId && entity.rebarGroups.some((g) => g.id === initialGroupId)
          ? initialGroupId
          : entity.rebarGroups[0]?.id ?? cItem.id;
      set({
        appMode: 'capbeam',
        capBeamSelected: { kind, id },
        capBeamEditing: editing,
        items: nextItems,
        results,
        dirty: {},
        selectedItemId,
        selectedNodeId: null,
        selectedSegmentNodeId: null,
        geometryPickSession: null,
        view: 'canvas',
        canvasTool: 'select',
        evaluationMode: state.capBeam.evaluationMode,
        history: {},
      });
    },

    exitCapBeamEntityEdit: () => {
      const state = get();
      if (!state.capBeamEditing) return;
      const capBeamEvaluated = state.capBeamDirty
        ? state.capBeamEvaluated
        : evaluateCapBeamProject(state.capBeam);
      set({
        capBeamEditing: null,
        capBeamEvaluated,
        selectedNodeId: null,
        selectedSegmentNodeId: null,
        geometryPickSession: null,
        view: 'canvas',
        history: {},
      });
    },

    requestCapBeamFit: () => set({ capBeamFitTick: get().capBeamFitTick + 1 }),

    resetCapBeamSample: () => {
      const fresh = createDefaultCapBeamProject();
      const evaluated = evaluateCapBeamProject(fresh);
      set({
        capBeam: fresh,
        capBeamEvaluated: evaluated,
        capBeamSelected: { kind: 'outline' },
        capBeamEditing: null,
        capBeamDirty: false,
        evaluationMode: fresh.evaluationMode,
        selectedNodeId: null,
        view: 'canvas',
        capBeamFitTick: get().capBeamFitTick + 1,
      });
      get().setNotice('已恢复默认盖梁工程');
    },

    importCapBeamState: (raw) => {
      try {
        const parsed = raw as Partial<CapBeamProjectExport> & Partial<CapBeamProject>;
        const proj = parsed?.kind === 'capbeam-project' ? parsed.project : (parsed as CapBeamProject);
        if (!proj || !proj.params || !Array.isArray(proj.skeletons) || !Array.isArray(proj.stirrups)) {
          throw new Error('不是有效的盖梁工程文件');
        }
        const L = Number(proj.params.length) || 12100;
        const cleanProj: CapBeamProject = {
          version: 1,
          name: String(proj.name || '盖梁布筋'),
          evaluationMode: proj.evaluationMode === 'manual' ? 'manual' : 'auto',
          params: {
            length: Number(proj.params.length),
            height: Number(proj.params.height),
            chamferWidth: Number(proj.params.chamferWidth),
            chamferHeight: Number(proj.params.chamferHeight),
            width: Number(proj.params.width),
            cover: Math.max(0, Number(proj.params.cover ?? 40)),
          },
          sectionX: Math.max(0, Math.min(L, Number(proj.sectionX ?? L / 2))),
          skeletons: proj.skeletons.map((s) => ({
            ...s,
            kind: 'skeleton',
            rebarGroups: cleanItems(s.rebarGroups ?? []).map((g) => ({
              ...g,
              kind: g.kind === 'guide' ? 'guide' : 'rebar',
              graph: pruneGraph(g.graph),
            })),
          })),
          stirrups: proj.stirrups.map((s) => ({
            ...s,
            kind: 'stirrup',
            rebarGroups: cleanItems(s.rebarGroups ?? []).map((g) => ({
              ...g,
              kind: g.kind === 'guide' ? 'guide' : 'rebar',
              graph: pruneGraph(g.graph),
            })),
          })),
        };
        const evaluated = evaluateCapBeamProject(cleanProj);
        set({
          capBeam: cleanProj,
          capBeamEvaluated: evaluated,
          capBeamSelected: { kind: 'outline' },
          capBeamEditing: null,
          capBeamDirty: false,
          evaluationMode: cleanProj.evaluationMode,
          selectedNodeId: null,
          view: 'canvas',
          capBeamFitTick: get().capBeamFitTick + 1,
        });
        get().setNotice('盖梁工程导入成功');
        return true;
      } catch (e) {
        get().setNotice(`导入失败：${e instanceof Error ? e.message : String(e)}`);
        return false;
      }
    },

    selectItem: (id) =>
      set((s) => ({
        selectedItemId: id,
        selectedNodeId: null,
        selectedSegmentNodeId: s.selectedItemId === id ? s.selectedSegmentNodeId : null,
        geometryPickSession: null,
        view: 'canvas',
      })),
    openGraph: (id) => {
      const state = get();
      if (state.appMode !== 'library') return;
      const target = state.items.find((i) => i.id === id);
      if (!target || target.simpleContour || target.simpleRebar) return;
      set({
        selectedItemId: id,
        selectedNodeId: null,
        selectedSegmentNodeId: null,
        geometryPickSession: null,
        view: 'graph',
        canvasTool: 'select',
      });
    },
    selectNode: (nodeId) => {
      const state = get();
      if (state.appMode !== 'library') return;
      const active = state.items.find((i) => i.id === state.selectedItemId);
      if (!active || active.simpleContour || active.simpleRebar) return;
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
    selectSegmentNode: (nodeId) => set({ selectedSegmentNodeId: nodeId }),
    updateNodeDirectTargets: (itemId, nodeId, portName, targetIds) => {
      const state = get();
      const deduped = Array.from(new Set(targetIds.map((id) => String(id)).filter(Boolean)));
      const labels = deduped
        .map((id) => state.items.find((i) => i.id === id)?.name)
        .filter((name): name is string => Boolean(name));
      get().updateGraph(
        itemId,
        (graph) => ({
          ...graph,
          nodes: graph.nodes.map((n) => {
            if (n.id !== nodeId) return n;
            const prevDirect =
              n.data.props?.directTargets && typeof n.data.props.directTargets === 'object'
                ? (n.data.props.directTargets as Record<string, string[]>)
                : {};
            const prevLabels =
              n.data.props?.directTargetLabels &&
              typeof n.data.props.directTargetLabels === 'object'
                ? (n.data.props.directTargetLabels as Record<string, string[]>)
                : {};
            return {
              ...n,
              data: {
                ...n.data,
                props: {
                  ...n.data.props,
                  directTargets: { ...prevDirect, [portName]: deduped },
                  directTargetLabels: { ...prevLabels, [portName]: labels },
                },
              },
            };
          }),
        }),
        { coalesceKey: `direct:${nodeId}:${portName}` },
      );
    },
    startEditGeometryPick: (itemId, nodeId, portName) => {
      const state = get();
      const item = state.items.find((i) => i.id === itemId);
      const node = item?.graph.nodes.find((n) => n.id === nodeId);
      if (!item || !node) return;
      const def = getNodeDef(node.data.kind);
      const port = def ? getNodeInputs(def, node).find((p) => p.name === portName) : undefined;
      if (!port) return;
      const allowedKinds: AllowedTargetKind[] = ['construction', 'guide', 'rebar'];
      const candidates = getCandidateGeometryItems(state.items, itemId, allowedKinds);
      if (!candidates.length) {
        get().showToast('当前图中没有可选的轮廓、钢筋或参考线');
        return;
      }
      const currentIds = getDirectTargetIds(node, portName).filter((id) =>
        candidates.some((c) => c.id === id),
      );
      set({
        selectedItemId: itemId,
        view: 'canvas',
        canvasTool: 'select',
        geometryPickSession: {
          mode: 'edit',
          targetKind: 'directGeometry',
          itemId,
          nodeId,
          portName,
          variadic: Boolean(port.variadic),
          allowedKinds,
          label: `${formatSegmentNodeWithCode(node)} · ${port.label}`,
          selectedIds: currentIds,
          initialIds: currentIds,
          multiSelect: false,
          returnToGraph: state.view === 'graph',
        },
      });
    },
    startEditRefPick: (itemId, nodeId) => {
      const state = get();
      const item = state.items.find((i) => i.id === itemId);
      const node = item?.graph.nodes.find((n) => n.id === nodeId);
      if (!item || !node) return;
      const kind = node.data.kind;
      const def = getNodeDef(kind);
      const customLabel = String(node.data.props?.label ?? '').trim();
      const displayLabel = customLabel || def?.label || kind;

      let targetKind: ImportPickSlotKind;
      let allowedKinds: AllowedTargetKind[];
      let variadic: boolean;
      let portName: string;
      let rawCurrentIds: string[];

      if (kind === 'ref.rebarGroup') {
        targetKind = 'refRebarGroup';
        allowedKinds = ['rebar'];
        variadic = false;
        portName = 'targetItemId';
        const cur = String(node.data.props?.targetItemId ?? '');
        rawCurrentIds = cur ? [cur] : [];
      } else if (kind === 'ref.rebarGroups') {
        targetKind = 'refRebarGroups';
        allowedKinds = ['rebar'];
        variadic = true;
        portName = 'targetItemIds';
        rawCurrentIds = Array.isArray(node.data.props?.targetItemIds)
          ? node.data.props.targetItemIds.map((id: unknown) => String(id)).filter(Boolean)
          : [];
      } else if (kind === 'ref.guideLine') {
        targetKind = 'refGuideLine';
        allowedKinds = ['guide'];
        variadic = false;
        portName = 'targetItemId';
        const cur = String(node.data.props?.targetItemId ?? '');
        rawCurrentIds = cur ? [cur] : [];
      } else {
        return;
      }

      const candidates = getCandidateGeometryItems(state.items, itemId, allowedKinds);
      if (!candidates.length) {
        get().showToast(
          kind === 'ref.guideLine'
            ? '当前图中没有可选的辅助线/参考线'
            : '当前图中没有排在此钢筋之前的可选钢筋组',
        );
        return;
      }
      const currentIds = rawCurrentIds.filter((id) => candidates.some((c) => c.id === id));
      set({
        selectedItemId: itemId,
        view: 'canvas',
        canvasTool: 'select',
        geometryPickSession: {
          mode: 'edit',
          targetKind,
          itemId,
          nodeId,
          portName,
          variadic,
          allowedKinds,
          label: displayLabel,
          selectedIds: currentIds,
          initialIds: currentIds,
          multiSelect: kind === 'ref.rebarGroups',
          returnToGraph: state.view === 'graph',
        },
      });
    },
    startEditMirrorGuidePick: (itemId) => {
      const state = get();
      const item = state.items.find((i) => i.id === itemId && i.kind === 'rebar');
      if (!item) return;
      const guides = state.items.filter((i) => i.kind === 'guide');
      if (!guides.length) {
        get().showToast('当前图中没有可选的辅助线/参考线，请先在左侧添加辅助线');
        return;
      }
      const curId =
        item.mirror?.axisKind === 'guide' &&
        item.mirror.guideItemId &&
        guides.some((g) => g.id === item.mirror?.guideItemId)
          ? item.mirror.guideItemId
          : '';
      const currentIds = curId ? [curId] : [];
      set({
        selectedItemId: itemId,
        view: 'canvas',
        canvasTool: 'select',
        geometryPickSession: {
          mode: 'edit',
          targetKind: 'mirrorGuide',
          itemId,
          nodeId: '__mirror__',
          portName: 'guideItemId',
          variadic: false,
          allowedKinds: ['guide'],
          label: '镜像对称轴（辅助线）',
          selectedIds: currentIds,
          initialIds: currentIds,
          multiSelect: false,
        },
      });
    },
    pickGeometryTargetOnCanvas: (targetItemId, options) => {
      const state = get();
      const session = state.geometryPickSession;
      if (!session) return;

      if (session.mode === 'edit') {
        const candidates = getCandidateGeometryItems(
          state.items,
          session.itemId,
          session.allowedKinds,
        );
        const picked = candidates.find((c) => c.id === targetItemId);
        if (!picked) {
          get().showToast(
            session.allowedKinds.length === 1 && session.allowedKinds[0] === 'rebar'
              ? '该对象不可作为引用钢筋（仅支持排在当前钢筋之前的前序钢筋组）'
              : session.allowedKinds.length === 1 && session.allowedKinds[0] === 'guide'
                ? '请选择图上的辅助线 / 参考线'
                : '该对象不可作为此处的目标几何（钢筋目标须排在当前钢筋之前）',
          );
          return;
        }
        const useMulti = Boolean(session.variadic && (session.multiSelect || options?.toggle));
        if (!useMulti) {
          applyEditPickIds(session, [picked.id]);
          set({
            geometryPickSession: null,
            ...(session.returnToGraph ? { view: 'graph' } : {}),
          });
          get().setNotice(`已选择「${picked.name}」`);
          return;
        }
        const exists = session.selectedIds.includes(picked.id);
        const nextIds = exists
          ? session.selectedIds.filter((id) => id !== picked.id)
          : [...session.selectedIds, picked.id];
        set({
          geometryPickSession: {
            ...session,
            selectedIds: nextIds,
          },
        });
        if (nextIds.length) {
          applyEditPickIds(session, nextIds);
        }
        return;
      }

      // mode === 'import'
      const curSlot = session.slots[session.activeSlotIndex];
      if (!curSlot) return;
      const candidates = getCandidateGeometryItems(state.items, undefined, curSlot.allowedKinds);
      const picked = candidates.find((c) => c.id === targetItemId);
      if (!picked) {
        get().showToast(
          curSlot.allowedKinds.length === 1 && curSlot.allowedKinds[0] === 'rebar'
            ? '此处需在图上选择钢筋组'
            : curSlot.allowedKinds.length === 1 && curSlot.allowedKinds[0] === 'guide'
              ? '此处需在图上选择参考线 / 辅助线'
              : '该对象不可作为此处的目标几何',
        );
        return;
      }
      const slotMulti = Boolean(curSlot.variadic && (session.multiSelect || options?.toggle));
      const nextSlotIds = slotMulti
        ? curSlot.selectedIds.includes(picked.id)
          ? curSlot.selectedIds.filter((id) => id !== picked.id)
          : [...curSlot.selectedIds, picked.id]
        : [picked.id];

      const nextSlots = session.slots.map((slot, idx) =>
        idx === session.activeSlotIndex ? { ...slot, selectedIds: nextSlotIds } : slot,
      );

      if (!slotMulti) {
        let nextUnfilled = -1;
        for (let i = session.activeSlotIndex + 1; i < nextSlots.length; i++) {
          if (!nextSlots[i].selectedIds.length) {
            nextUnfilled = i;
            break;
          }
        }
        if (nextUnfilled < 0) {
          for (let i = 0; i < session.activeSlotIndex; i++) {
            if (!nextSlots[i].selectedIds.length) {
              nextUnfilled = i;
              break;
            }
          }
        }
        if (nextUnfilled >= 0) {
          set({
            geometryPickSession: {
              ...session,
              slots: nextSlots,
              activeSlotIndex: nextUnfilled,
              multiSelect: nextSlots[nextUnfilled].defaultMulti,
            },
          });
        } else {
          finalizeImportRebarGroup(session.template, nextSlots);
        }
      } else {
        set({
          geometryPickSession: {
            ...session,
            slots: nextSlots,
          },
        });
      }
    },
    selectAllGeometryPickTargets: () => {
      const state = get();
      const session = state.geometryPickSession;
      if (!session) return;
      if (session.mode === 'edit') {
        if (!session.variadic) return;
        const ids = getCandidateGeometryItems(state.items, session.itemId, session.allowedKinds).map(
          (c) => c.id,
        );
        set({
          geometryPickSession: { ...session, selectedIds: ids },
        });
        if (ids.length) applyEditPickIds(session, ids);
        return;
      }
      const curSlot = session.slots[session.activeSlotIndex];
      if (!curSlot || !curSlot.variadic) return;
      const ids = getCandidateGeometryItems(state.items, undefined, curSlot.allowedKinds).map(
        (c) => c.id,
      );
      const nextSlots = session.slots.map((slot, idx) =>
        idx === session.activeSlotIndex ? { ...slot, selectedIds: ids } : slot,
      );
      set({
        geometryPickSession: { ...session, slots: nextSlots },
      });
    },
    setGeometryPickSlotIndex: (index) => {
      const session = get().geometryPickSession;
      if (!session || session.mode !== 'import') return;
      if (index < 0 || index >= session.slots.length) return;
      set({
        geometryPickSession: {
          ...session,
          activeSlotIndex: index,
          multiSelect: session.slots[index].defaultMulti,
        },
      });
    },
    setGeometryPickMultiSelect: (multi) => {
      const session = get().geometryPickSession;
      if (!session) return;
      set({
        geometryPickSession: {
          ...session,
          multiSelect: multi,
        },
      });
    },
    removeGeometryPickTarget: (slotIndex, targetId) => {
      const session = get().geometryPickSession;
      if (!session) return;
      if (session.mode === 'edit') {
        const nextIds = session.selectedIds.filter((id) => id !== targetId);
        set({
          geometryPickSession: {
            ...session,
            selectedIds: nextIds,
          },
        });
        if (nextIds.length) {
          applyEditPickIds(session, nextIds);
        }
        return;
      }
      const nextSlots = session.slots.map((slot, idx) =>
        idx === slotIndex
          ? { ...slot, selectedIds: slot.selectedIds.filter((id) => id !== targetId) }
          : slot,
      );
      set({
        geometryPickSession: {
          ...session,
          slots: nextSlots,
        },
      });
    },
    confirmGeometryPickStep: () => {
      const session = get().geometryPickSession;
      if (!session) return;
      if (session.mode === 'edit') {
        if (!session.selectedIds.length) {
          get().showToast('请至少选择一个目标对象');
          return;
        }
        applyEditPickIds(session, session.selectedIds);
        set({
          geometryPickSession: null,
          ...(session.returnToGraph ? { view: 'graph' } : {}),
        });
        return;
      }
      const curSlot = session.slots[session.activeSlotIndex];
      if (!curSlot?.selectedIds.length) {
        get().showToast(`请先在图上点击选择「${curSlot?.label ?? '目标几何'}」`);
        return;
      }
      const nextUnfilled = session.slots.findIndex((s) => !s.selectedIds.length);
      if (nextUnfilled >= 0) {
        set({
          geometryPickSession: {
            ...session,
            activeSlotIndex: nextUnfilled,
            multiSelect: session.slots[nextUnfilled].defaultMulti,
          },
        });
        return;
      }
      finalizeImportRebarGroup(session.template, session.slots);
    },
    cancelGeometryPick: () => {
      const session = get().geometryPickSession;
      if (!session) return;
      if (session.mode === 'edit') {
        const same =
          session.initialIds.length === session.selectedIds.length &&
          session.initialIds.every((id, idx) => id === session.selectedIds[idx]);
        if (!same) {
          applyEditPickIds(session, session.initialIds);
        }
        set({
          geometryPickSession: null,
          ...(session.returnToGraph ? { view: 'graph' } : {}),
        });
        return;
      }
      set({ geometryPickSession: null });
      get().setNotice('已取消导入钢筋大样');
    },
    setView: (view) => {
      const state = get();
      if (view === 'graph') {
        if (state.appMode !== 'library') return;
        const active = state.items.find((i) => i.id === state.selectedItemId);
        if (!active || active.simpleContour || active.simpleRebar) return;
        set({ view: 'graph', canvasTool: 'select', geometryPickSession: null });
      } else {
        set({ view: 'canvas' });
      }
    },
    setMode: (mode) => {
      const state = get();
      if (state.appMode === 'capbeam') {
        const nextCapBeam = { ...state.capBeam, evaluationMode: mode };
        if (mode === 'auto') {
          commitCapBeam(nextCapBeam, true);
          set({ evaluationMode: 'auto' });
        } else {
          set({ evaluationMode: 'manual', capBeam: nextCapBeam });
        }
        return;
      }
      if (mode === 'auto') {
        const results = evaluateAll(state.items);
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
      const state = get();
      if (state.appMode === 'capbeam') {
        const capBeamEvaluated = evaluateCapBeamProject(state.capBeam);
        if (state.capBeamEditing) {
          const override = getCapBeamOverrideConstruction(state.capBeam, state.capBeamEditing);
          const results = evaluateAll(state.items, override);
          set({ results, dirty: {}, capBeamEvaluated, capBeamDirty: false });
        } else {
          set({ capBeamEvaluated, capBeamDirty: false });
        }
        return;
      }
      const results = evaluateAll(state.items);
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
      const { evaluate = true, history = true, coalesceKey, markDirty = true } = options;
      const item = get().items.find((i) => i.id === itemId);
      if (!item) return;
      if (history) get().pushHistory(itemId, item.graph, coalesceKey);
      const items = get().items.map((i) => {
        if (i.id !== itemId) return i;
        return { ...i, graph: pruneGraph(updater(i.graph)) };
      });
      commit(items, itemId, evaluate, markDirty);
    },

    onNodesChange: (itemId, changes) => {
      const structural = changes.some((c) => c.type === 'remove');
      const dirtyChange = changes.some(
        (c) => c.type !== 'dimensions' && c.type !== 'select',
      );
      const removedIds = changes.filter((c) => c.type === 'remove').map((c) => c.id);
      get().updateGraph(
        itemId,
        (graph) => ({
          ...graph,
          nodes: applyNodeChanges(changes, graph.nodes),
        }),
        { evaluate: structural, history: structural, markDirty: dirtyChange },
      );
      if (get().selectedNodeId && removedIds.includes(get().selectedNodeId as string)) {
        set({ selectedNodeId: null });
      }
    },

    onEdgesChange: (itemId, changes) => {
      const structural = changes.some((c) => c.type === 'remove');
      const dirtyChange = changes.some((c) => c.type !== 'select');
      get().updateGraph(
        itemId,
        (graph) => ({
          ...graph,
          edges: applyEdgeChanges(changes, graph.edges),
        }),
        { evaluate: structural, history: structural, markDirty: dirtyChange },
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
          .filter(
            (n) =>
              n.data.kind === 'param.number' ||
              n.data.kind === 'param.point' ||
              n.data.kind === 'param.boolean' ||
              n.data.kind === 'param.pass',
          )
          .map((n) => String(n.data.props.key ?? '')),
      );
      const idMap = new Map<string, string>();
      const clonedNodes: GraphNode[] = clipboard.nodes.map((n) => {
        const id = `${n.data.kind.replace(/\./g, '_')}_${uid().slice(0, 8)}`;
        idMap.set(n.id, id);
        const props = { ...n.data.props };
        if (
          (n.data.kind === 'param.number' ||
            n.data.kind === 'param.point' ||
            n.data.kind === 'param.boolean' ||
            n.data.kind === 'param.pass') &&
          props.key
        ) {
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
        diameter: 16,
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

    duplicateItem: (id) => {
      const state = get();
      const srcIdx = state.items.findIndex((i) => i.id === id);
      if (srcIdx < 0) return;
      const target = state.items[srcIdx];
      if (target.kind === 'construction') return;
      if (state.appMode === 'library' && !target.simpleRebar && target.kind !== 'guide') return;

      const baseName = target.name.replace(/\s*\(\d+\)$/, '').trim() || target.name;
      const usedNames = new Set(state.items.map((i) => i.name));
      let uniqueName = baseName;
      let suffix = 2;
      while (usedNames.has(uniqueName)) {
        uniqueName = `${baseName} (${suffix++})`;
      }

      const [cleaned] = cleanItems([target]);
      const newId =
        target.kind === 'guide'
          ? `guide_${uid().slice(0, 8)}`
          : target.simpleRebar
            ? `test_${uid().slice(0, 8)}`
            : `g_${uid().slice(0, 8)}`;

      const clonedGraph = JSON.parse(JSON.stringify(cleaned.graph)) as {
        nodes: GraphNode[];
        edges: GraphEdge[];
      };
      const nextNodes: GraphNode[] = clonedGraph.nodes.map((n) => ({
        ...n,
        selected: false,
        data: {
          ...n.data,
          itemId: newId,
        },
      }));

      const clonedItem: Item = {
        ...cleaned,
        id: newId,
        name: uniqueName,
        visible: true,
        graph: pruneGraph({ nodes: nextNodes, edges: clonedGraph.edges }),
      };

      const next = [
        ...state.items.slice(0, srcIdx + 1),
        clonedItem,
        ...state.items.slice(srcIdx + 1),
      ];
      commit(next, newId);
      set({
        selectedItemId: newId,
        selectedNodeId: null,
        selectedSegmentNodeId: null,
        geometryPickSession: null,
        view: 'canvas',
      });
      get().setNotice(`已复制「${uniqueName}」`);
    },

    deleteItem: (id) => {
      const state = get();
      const target = state.items.find((i) => i.id === id);
      if (!target || target.kind === 'construction') return;
      if (state.appMode === 'library' && !target.simpleRebar && target.kind !== 'guide') return;
      const dependents = state.items.filter(
        (item) =>
          item.id !== id &&
          ((item.mirror &&
            item.mirror.mode !== 'off' &&
            item.mirror.axisKind === 'guide' &&
            item.mirror.guideItemId === id) ||
            item.graph.nodes.some((n) => {
              if (n.data.kind.startsWith('ref.')) {
                if (n.data.props.targetItemId === id) return true;
                const ids = n.data.props.targetItemIds;
                if (Array.isArray(ids) && ids.includes(id)) return true;
              }
              return getAllDirectTargetItemIds(n, item.graph.edges).includes(id);
            })),
      );
      if (dependents.length) {
        const ok = window.confirm(
          `${target.name} 被 ${dependents.map((i) => i.name).join('、')} 引用。删除后这些引用会失效，仍要删除吗？`,
        );
        if (!ok) return;
      }
      const items = clearInvalidRefs(state.items.filter((i) => i.id !== id));
      const editing = state.appMode === 'capbeam' ? state.capBeamEditing : null;
      const nextCapBeam = editing ? syncGroupsIntoCapBeam(state.capBeam, editing, items) : state.capBeam;
      const override = editing ? getCapBeamOverrideConstruction(nextCapBeam, editing) : undefined;
      const results = evaluateAll(items, override);
      const fallbackId =
        state.appMode === 'library'
          ? items.find((i) => i.kind === 'rebar' && !i.simpleRebar)?.id ?? constructionId(items)
          : constructionId(items);
      set({
        items,
        capBeam: nextCapBeam,
        capBeamEvaluated: editing ? evaluateCapBeamProject(nextCapBeam) : state.capBeamEvaluated,
        capBeamDirty: editing ? false : state.capBeamDirty,
        results,
        dirty: {},
        selectedItemId: fallbackId,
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
      const state = get();
      const target = state.items.find((i) => i.id === id);
      const nextPatch = { ...patch };
      if ('diameter' in nextPatch) {
        nextPatch.diameter = Math.max(2, Number(nextPatch.diameter) || 16);
      }
      const nextItems = state.items.map((item) => {
        if (item.id !== id) return item;
        const updated: Item = { ...item, ...nextPatch };
        if ('diameter' in nextPatch && item.simpleRebar) {
          updated.simpleRebar = {
            ...item.simpleRebar,
            diameter: nextPatch.diameter as number,
          };
        }
        return updated;
      });
      if ('diameter' in nextPatch) {
        commit(nextItems, id);
        return;
      }
      const editing = state.appMode === 'capbeam' ? state.capBeamEditing : null;
      const detailDirty =
        state.libraryDetailDirty ||
        (state.appMode === 'library' &&
          Boolean(target && target.kind === 'rebar' && !target.simpleRebar));
      if (editing) {
        const nextCapBeam = syncGroupsIntoCapBeam(state.capBeam, editing, nextItems);
        set({
          items: nextItems,
          capBeam: nextCapBeam,
          capBeamEvaluated:
            'visible' in patch && state.evaluationMode === 'auto'
              ? evaluateCapBeamProject(nextCapBeam)
              : state.capBeamEvaluated,
        });
      } else {
        set({ items: nextItems, libraryDetailDirty: detailDirty });
      }
    },

    updateItemMirror: (itemId, patch) => {
      const state = get();
      const target = state.items.find(
        (i) => i.id === itemId && i.kind === 'rebar' && !i.simpleRebar,
      );
      if (!target) return;

      let nextMirror: ItemMirrorConfig | undefined;
      if (patch === null || patch.mode === 'off') {
        nextMirror = undefined;
      } else {
        const prev = target.mirror;
        const mode = patch.mode ?? prev?.mode ?? 'pair';
        const axisKind: ItemMirrorAxisKind =
          patch.axisKind ?? prev?.axisKind ?? 'contourCenterX';
        let guideItemId =
          'guideItemId' in patch ? patch.guideItemId : prev?.guideItemId;
        let axisValue =
          'axisValue' in patch ? patch.axisValue : prev?.axisValue;

        if (axisKind === 'guide' && !guideItemId) {
          const guides = state.items.filter((i) => i.kind === 'guide');
          const preferred =
            [...guides].reverse().find((g) => g.guideLine?.mode === 'vertical') ??
            guides[guides.length - 1];
          guideItemId = preferred?.id ?? '';
        }

        if (
          (axisKind === 'customX' || axisKind === 'customY') &&
          !Number.isFinite(axisValue)
        ) {
          const cItem = state.items.find((i) => i.kind === 'construction');
          const cOuter = cItem ? state.results[cItem.id]?.construction?.outer : undefined;
          const box = cOuter ? bboxOfLoop(cOuter) : null;
          axisValue = box
            ? Math.round(
                axisKind === 'customX'
                  ? (box.minX + box.maxX) / 2
                  : (box.minY + box.maxY) / 2,
              )
            : 0;
        }

        nextMirror = {
          mode,
          axisKind,
          ...(axisKind === 'guide' ? { guideItemId: guideItemId ?? '' } : {}),
          ...(axisKind === 'customX' || axisKind === 'customY'
            ? { axisValue: Number.isFinite(axisValue) ? Number(axisValue) : 0 }
            : {}),
        };
      }

      const nextItems = state.items.map((item) => {
        if (item.id !== itemId) return item;
        if (!nextMirror) {
          const { mirror: _removed, ...rest } = item;
          return rest;
        }
        return { ...item, mirror: nextMirror };
      });
      commit(nextItems, itemId);
    },

    resetSample: () => {
      const items = createDefaultSimpleFreeItems();
      set({
        items,
        results: evaluateAll(items),
        dirty: {},
        evaluationMode: 'auto',
        selectedItemId: constructionId(items),
        selectedNodeId: null,
        view: 'canvas',
        canvasTool: 'select',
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
        const rawItems = parsed.items;
        if (!rawItems.some((i) => i.kind === 'construction')) throw new Error('缺少构造线');
        for (const item of rawItems) {
          if (!item.graph || !Array.isArray(item.graph.nodes) || !Array.isArray(item.graph.edges)) {
            throw new Error('节点图数据不完整');
          }
          for (const n of item.graph.nodes) {
            n.type = 'nodeCard';
            n.data.itemId = item.id;
          }
        }
        const items = cleanItems(
          rawItems.map((item) => {
            if (item.kind !== 'construction' || item.simpleContour) return item;
            const verts =
              extractLoopVertices(rawItems, item.id) ??
              DEFAULT_CAPBEAM_VERTICES.map((v) => ({ ...v }));
            return {
              ...item,
              simpleContour: { vertices: verts },
              graph: {
                nodes: buildSimpleContourParamNodes(verts, item.graph.nodes),
                edges: [],
              },
            };
          }),
        );
        const mode: EvalMode = parsed.evaluationMode === 'manual' ? 'manual' : 'auto';
        set({
          items,
          evaluationMode: mode,
          results: evaluateAll(items),
          dirty: {},
          selectedItemId: constructionId(items),
          selectedNodeId: null,
          view: 'canvas',
          canvasTool: 'select',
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
          throw new Error('不是有效的钢筋大样文件');
        }
        const state = get();
        const existing = state.items;
        const slots = findImportPickSlots(
          parsed.graph.nodes,
          parsed.graph.edges,
          existing,
          'rebar',
        );
        if (slots.length > 0 && state.appMode !== 'library') {
          const rebarCount = existing.filter((i) => i.kind === 'rebar').length;
          const baseName = String(parsed.name ?? '').trim() || `钢筋组 ${rebarCount + 1}`;
          const usedNames = new Set(existing.map((i) => i.name));
          let uniqueName = baseName;
          let suffix = 2;
          while (usedNames.has(uniqueName)) {
            uniqueName = `${baseName} (${suffix++})`;
          }
          set({
            templatesOpen: false,
            view: 'canvas',
            canvasTool: 'select',
            selectedSegmentNodeId: null,
            geometryPickSession: {
              mode: 'import',
              template: parsed as RebarGroupExport,
              uniqueName,
              slots: slots.map((s) => ({
                slotKind: s.slotKind,
                nodeId: s.nodeId,
                portName: s.portName,
                variadic: s.variadic,
                defaultMulti: s.defaultMulti,
                allowedKinds: s.allowedKinds,
                label: s.label,
                hint: s.hint,
                selectedIds: [],
              })),
              activeSlotIndex: 0,
              multiSelect: slots[0].defaultMulti,
            },
          });
          get().setNotice(
            `导入「${uniqueName}」：请先在图上点击选择 ${slots.length} 处目标`,
          );
          return true;
        }
        return finalizeImportRebarGroup(parsed);
      } catch (e) {
        get().setNotice(`导入钢筋失败：${e instanceof Error ? e.message : String(e)}`);
        return false;
      }
    },

    updateSimpleContourVertices: (itemId, vertices) => {
      const state = get();
      const target = state.items.find((i) => i.id === itemId && i.kind === 'construction');
      if (!target) return;
      const cleanVerts = vertices.map((v) => ({
        x: Math.round(Number(v.x) * 100) / 100,
        y: Math.round(Number(v.y) * 100) / 100,
      }));
      const next = state.items.map((item) =>
        item.id === itemId
          ? {
              ...item,
              simpleContour: {
                vertices: cleanVerts,
                cover: Math.max(0, Number(item.simpleContour?.cover ?? 40)),
              },
              graph: {
                nodes: buildSimpleContourParamNodes(
                  cleanVerts,
                  item.graph.nodes,
                  Math.max(0, Number(item.simpleContour?.cover ?? 40)),
                ),
                edges: [],
              },
            }
          : item,
      );
      commit(next, itemId);
    },

    updateSimpleContourCover: (itemId, cover) => {
      const state = get();
      const target = state.items.find((i) => i.id === itemId && i.kind === 'construction');
      if (!target?.simpleContour) return;
      const safeCover = Math.max(0, Math.round(Number(cover) * 100) / 100 || 0);
      const next = state.items.map((item) =>
        item.id === itemId && item.simpleContour
          ? {
              ...item,
              simpleContour: { ...item.simpleContour, cover: safeCover },
              graph: {
                nodes: buildSimpleContourParamNodes(
                  item.simpleContour.vertices,
                  item.graph.nodes,
                  safeCover,
                ),
                edges: [],
              },
            }
          : item,
      );
      commit(next, itemId);
    },

    insertSimpleContourVertex: (itemId, afterIndex, point) => {
      const target = get().items.find((i) => i.id === itemId && i.simpleContour);
      if (!target?.simpleContour) return;
      const verts = [...target.simpleContour.vertices];
      const idx = Math.max(0, Math.min(verts.length, afterIndex + 1));
      verts.splice(idx, 0, {
        x: Math.round(point.x * 100) / 100,
        y: Math.round(point.y * 100) / 100,
      });
      get().updateSimpleContourVertices(itemId, verts);
    },

    removeSimpleContourVertex: (itemId, index) => {
      const target = get().items.find((i) => i.id === itemId && i.simpleContour);
      if (!target?.simpleContour) return;
      const verts = target.simpleContour.vertices;
      if (verts.length <= 3) {
        get().showToast('外轮廓至少需要保留 3 个顶点');
        return;
      }
      if (index < 0 || index >= verts.length) return;
      const next = verts.filter((_, i) => i !== index);
      get().updateSimpleContourVertices(itemId, next);
    },

    setSimpleContourPreset: (itemId, preset) => {
      const verts: Vec2[] =
        preset === 'capbeam'
          ? DEFAULT_CAPBEAM_VERTICES.map((v) => ({ ...v }))
          : preset === 'section'
            ? [
                { x: 0, y: 0 },
                { x: 2400, y: 0 },
                { x: 2400, y: 2000 },
                { x: 0, y: 2000 },
              ]
            : [
                { x: 0, y: 0 },
                { x: 12000, y: 0 },
                { x: 12000, y: 2200 },
                { x: 0, y: 2200 },
              ];
      get().updateSimpleContourVertices(itemId, verts);
      get().requestFit();
    },

    addSimpleTestRebar: (vertices, name, diameter = 20, closed = false) => {
      const state = get();
      const existing = state.items;
      const testCount = existing.filter((i) => i.simpleRebar).length;
      const id = `test_${uid().slice(0, 8)}`;
      const cleanVerts = vertices.map((v) => ({
        x: Math.round(v.x * 100) / 100,
        y: Math.round(v.y * 100) / 100,
      }));
      const item: Item = {
        id,
        kind: 'rebar',
        name: name?.trim() || `测试钢筋 ${testCount + 1}`,
        color: REBAR_COLORS[(testCount + 3) % REBAR_COLORS.length],
        diameter,
        visible: true,
        simpleRebar: {
          vertices: cleanVerts,
          diameter,
          closed,
        },
        graph: { nodes: [], edges: [] },
      };
      const detailIdx = existing.findIndex(
        (i) => i.kind === 'rebar' && !i.simpleRebar,
      );
      const next =
        detailIdx >= 0
          ? [...existing.slice(0, detailIdx), item, ...existing.slice(detailIdx)]
          : [...existing, item];
      commit(next, id);
      set({ selectedItemId: id, selectedNodeId: null, view: 'canvas' });
    },

    updateSimpleRebar: (itemId, patch) => {
      const state = get();
      const target = state.items.find((i) => i.id === itemId && i.simpleRebar);
      if (!target?.simpleRebar) return;
      const nextRebar = {
        ...target.simpleRebar,
        ...patch,
        ...(patch.vertices
          ? {
              vertices: patch.vertices.map((v) => ({
                x: Math.round(Number(v.x) * 100) / 100,
                y: Math.round(Number(v.y) * 100) / 100,
              })),
            }
          : {}),
      };
      const next = state.items.map((item) =>
        item.id === itemId
          ? { ...item, diameter: nextRebar.diameter, simpleRebar: nextRebar }
          : item,
      );
      commit(next, itemId);
    },

    insertSimpleRebarVertex: (itemId, afterIndex, point) => {
      const target = get().items.find((i) => i.id === itemId && i.simpleRebar);
      if (!target?.simpleRebar) return;
      const verts = [...target.simpleRebar.vertices];
      const idx = Math.max(0, Math.min(verts.length, afterIndex + 1));
      verts.splice(idx, 0, {
        x: Math.round(point.x * 100) / 100,
        y: Math.round(point.y * 100) / 100,
      });
      get().updateSimpleRebar(itemId, { vertices: verts });
    },

    removeSimpleRebarVertex: (itemId, index) => {
      const target = get().items.find((i) => i.id === itemId && i.simpleRebar);
      if (!target?.simpleRebar) return;
      const verts = target.simpleRebar.vertices;
      if (verts.length <= 2) {
        get().showToast('测试钢筋至少需要保留 2 个顶点');
        return;
      }
      if (index < 0 || index >= verts.length) return;
      const next = verts.filter((_, i) => i !== index);
      get().updateSimpleRebar(itemId, { vertices: next });
    },

    addGuideLine: (p0, p1, name, mode = 'segment', value) => {
      const state = get();
      const existing = state.items;
      const guideCount = existing.filter((i) => i.kind === 'guide').length;
      const id = `guide_${uid().slice(0, 8)}`;
      const round2 = (n: number) => Math.round(Number(n) * 100) / 100;
      const defaultName =
        mode === 'horizontal'
          ? `水平辅助线 ${guideCount + 1}`
          : mode === 'vertical'
            ? `竖直辅助线 ${guideCount + 1}`
            : `辅助线 ${guideCount + 1}`;
      const resolvedValue =
        value !== undefined
          ? round2(value)
          : mode === 'horizontal'
            ? round2((p0.y + p1.y) / 2)
            : mode === 'vertical'
              ? round2((p0.x + p1.x) / 2)
              : undefined;
      const item: Item = {
        id,
        kind: 'guide',
        name: name?.trim() || defaultName,
        color: '#c084fc',
        visible: true,
        guideLine: {
          mode,
          p0: { x: round2(p0.x), y: round2(p0.y) },
          p1: { x: round2(p1.x), y: round2(p1.y) },
          ...(resolvedValue !== undefined ? { value: resolvedValue } : {}),
        },
        graph: { nodes: [], edges: [] },
      };
      const firstRebarIdx = existing.findIndex((i) => i.kind === 'rebar');
      const next =
        firstRebarIdx >= 0
          ? [...existing.slice(0, firstRebarIdx), item, ...existing.slice(firstRebarIdx)]
          : [...existing, item];
      commit(next, id);
      set({ selectedItemId: id, selectedNodeId: null, view: 'canvas' });
    },

    addAxisGuideLine: (mode, value) => {
      const state = get();
      const cItem = state.items.find((i) => i.kind === 'construction');
      const outer = cItem ? state.results[cItem.id]?.construction?.outer : undefined;
      const box = outer ? bboxOfLoop(outer) : null;
      const minX = box ? box.minX : 0;
      const maxX = box ? box.maxX : 12000;
      const minY = box ? box.minY : 0;
      const maxY = box ? box.maxY : 2200;
      if (mode === 'horizontal') {
        const y = value !== undefined ? value : Math.round((minY + maxY) / 2);
        get().addGuideLine({ x: minX, y }, { x: maxX, y }, undefined, 'horizontal', y);
      } else {
        const x = value !== undefined ? value : Math.round((minX + maxX) / 2);
        get().addGuideLine({ x, y: minY }, { x, y: maxY }, undefined, 'vertical', x);
      }
    },

    updateGuideLine: (itemId, patch) => {
      const state = get();
      const target = state.items.find((i) => i.id === itemId && i.kind === 'guide');
      if (!target?.guideLine) return;
      const round2 = (n: number) => Math.round(Number(n) * 100) / 100;
      const prev = target.guideLine;
      const prevMode: GuideLineMode = prev.mode ?? 'segment';
      const nextMode: GuideLineMode = patch.mode ?? prevMode;
      const evaluated = state.results[itemId]?.guideLine;

      let nextP0 = patch.p0 ? { x: round2(patch.p0.x), y: round2(patch.p0.y) } : prev.p0;
      let nextP1 = patch.p1 ? { x: round2(patch.p1.x), y: round2(patch.p1.y) } : prev.p1;
      let nextValue =
        patch.value !== undefined
          ? round2(patch.value)
          : prev.value;

      if (patch.mode && patch.mode !== prevMode) {
        const cItem = state.items.find((i) => i.kind === 'construction');
        const outer = cItem ? state.results[cItem.id]?.construction?.outer : undefined;
        const box = outer ? bboxOfLoop(outer) : null;
        if (nextMode === 'horizontal') {
          const y =
            patch.value !== undefined
              ? round2(patch.value)
              : prevMode === 'segment'
                ? round2((prev.p0.y + prev.p1.y) / 2)
                : box
                  ? round2((box.minY + box.maxY) / 2)
                  : round2(prev.p0.y);
          nextValue = y;
          nextP0 = { x: box ? round2(box.minX) : prev.p0.x, y };
          nextP1 = { x: box ? round2(box.maxX) : prev.p1.x, y };
        } else if (nextMode === 'vertical') {
          const x =
            patch.value !== undefined
              ? round2(patch.value)
              : prevMode === 'segment'
                ? round2((prev.p0.x + prev.p1.x) / 2)
                : box
                  ? round2((box.minX + box.maxX) / 2)
                  : round2(prev.p0.x);
          nextValue = x;
          nextP0 = { x, y: box ? round2(box.minY) : prev.p0.y };
          nextP1 = { x, y: box ? round2(box.maxY) : prev.p1.y };
        } else if (nextMode === 'segment' && evaluated) {
          const minX = box ? box.minX : evaluated.p0.x;
          const maxX = box ? box.maxX : evaluated.p1.x;
          const minY = box ? box.minY : evaluated.p0.y;
          const maxY = box ? box.maxY : evaluated.p1.y;
          if (prevMode === 'horizontal') {
            const y = round2(prev.value ?? prev.p0.y);
            nextP0 = { x: round2(minX), y };
            nextP1 = { x: round2(maxX), y };
          } else if (prevMode === 'vertical') {
            const x = round2(prev.value ?? prev.p0.x);
            nextP0 = { x, y: round2(minY) };
            nextP1 = { x, y: round2(maxY) };
          }
        }
      } else if (patch.value !== undefined) {
        if (nextMode === 'horizontal') {
          nextP0 = { ...nextP0, y: round2(patch.value) };
          nextP1 = { ...nextP1, y: round2(patch.value) };
        } else if (nextMode === 'vertical') {
          nextP0 = { ...nextP0, x: round2(patch.value) };
          nextP1 = { ...nextP1, x: round2(patch.value) };
        }
      }

      const nextGuide: GuideLineData = {
        mode: nextMode,
        p0: nextP0,
        p1: nextP1,
        ...(nextValue !== undefined ? { value: nextValue } : {}),
      };
      const next = state.items.map((item) =>
        item.id === itemId ? { ...item, guideLine: nextGuide } : item,
      );
      commit(next, itemId);
    },

    refreshLibrary: async () => {
      set({ libraryLoading: true });
      try {
        const [templates, groups] = await Promise.all([
          listTemplates(),
          listTemplateGroups(),
        ]);
        set({ libraryTemplates: templates, libraryGroups: groups });
      } catch (e) {
        get().showToast(`大样库加载失败：${e instanceof Error ? e.message : String(e)}`);
      } finally {
        set({ libraryLoading: false });
      }
    },

    loadLibraryDetail: async (id, openGraphView = false) => {
      try {
        const detail = await fetchTemplate(id);
        const state = get();
        const baseItems = state.items.filter(
          (i) => i.kind === 'construction' || i.kind === 'guide' || Boolean(i.simpleRebar),
        );
        const detailId = `lib_${uid().slice(0, 8)}`;
        const bound = autoBindGraphRefs(detail.graph, baseItems, detailId);
        const detailDiameter =
          Number(detail.diameter) > 0
            ? Number(detail.diameter)
            : resolveItemDiameter({
                id: detailId,
                kind: 'rebar',
                name: detail.name || '未命名大样',
                visible: true,
                graph: bound.graph,
              });
        const detailItem: Item = {
          id: detailId,
          kind: 'rebar',
          name: detail.name || '未命名大样',
          color: detail.color ?? '#f97316',
          diameter: detailDiameter,
          visible: true,
          graph: pruneGraph(bound.graph),
        };
        const nextItems = [...baseItems, detailItem];
        const results = evaluateAll(nextItems);
        set({
          items: nextItems,
          results,
          dirty: {},
          selectedItemId: detailId,
          selectedNodeId: null,
          view: openGraphView ? 'graph' : 'canvas',
          canvasTool: 'select',
          history: {},
          libraryEditing: true,
          libraryActiveTemplateId: detail.id,
          libraryDetailGroup: String(detail.group ?? ''),
          libraryDetailDescription: String(detail.description ?? ''),
          libraryDetailDirty: false,
        });
        if (bound.unboundCount > 0) {
          get().setNotice(`已加载「${detailItem.name}」，有 ${bound.unboundCount} 处引用请在右侧调整`);
        } else {
          get().setNotice(`已加载大样「${detailItem.name}」`);
        }
      } catch (e) {
        get().showToast(`加载大样失败：${e instanceof Error ? e.message : String(e)}`);
      }
    },

    newLibraryDetail: () => {
      const state = get();
      const baseItems = state.items.filter(
        (i) => i.kind === 'construction' || i.kind === 'guide' || Boolean(i.simpleRebar),
      );
      const blank = makeBlankDetailItem();
      const nextItems = [...baseItems, blank];
      const results = evaluateAll(nextItems);
      set({
        items: nextItems,
        results,
        dirty: {},
        selectedItemId: blank.id,
        selectedNodeId: blank.graph.nodes[0]?.id ?? null,
        view: 'graph',
        canvasTool: 'select',
        history: {},
        libraryEditing: true,
        libraryActiveTemplateId: null,
        libraryDetailGroup: '',
        libraryDetailDescription: '',
        libraryDetailDirty: false,
      });
    },

    exitLibraryDetail: () => {
      set({
        libraryEditing: false,
        selectedNodeId: null,
        view: 'canvas',
        canvasTool: 'select',
      });
      void get().refreshLibrary();
    },

    setLibraryDetailMeta: (patch) => {
      set((s) => ({
        libraryDetailGroup: patch.group !== undefined ? patch.group : s.libraryDetailGroup,
        libraryDetailDescription:
          patch.description !== undefined ? patch.description : s.libraryDetailDescription,
        libraryDetailDirty: true,
      }));
    },

    saveLibraryDetail: async (asNew = false, customName) => {
      const state = get();
      const detail = state.items.find(
        (i) => i.kind === 'rebar' && !i.simpleRebar,
      );
      if (!detail) {
        state.showToast('当前没有可保存的大样');
        return false;
      }
      const name = (customName ?? detail.name).trim() || '未命名大样';
      const [cleaned] = cleanItems([{ ...detail, name }]);
      const results =
        state.evaluationMode === 'manual' ? evaluateAll(state.items) : state.results;
      const preview = buildPreviewFromEvaluation(state.items, results, detail.id);
      try {
        if (!asNew && state.libraryActiveTemplateId) {
          const meta = await updateTemplate(state.libraryActiveTemplateId, {
            name: cleaned.name,
            color: cleaned.color ?? null,
            diameter: cleaned.diameter,
            group: state.libraryDetailGroup,
            description: state.libraryDetailDescription,
            graph: cleaned.graph,
            preview: preview ?? null,
          });
          set({
            items: state.items.map((i) => (i.id === detail.id ? { ...i, name: meta.name } : i)),
            libraryDetailDirty: false,
          });
          await get().refreshLibrary();
          get().showToast(`已更新大样「${meta.name}」`);
        } else {
          const meta = await saveTemplate({
            version: 1,
            kind: 'rebar-group',
            name: cleaned.name,
            color: cleaned.color,
            diameter: cleaned.diameter,
            group: state.libraryDetailGroup,
            description: state.libraryDetailDescription,
            preview,
            graph: cleaned.graph,
          });
          set({
            items: state.items.map((i) => (i.id === detail.id ? { ...i, name: meta.name } : i)),
            libraryActiveTemplateId: meta.id,
            libraryDetailDirty: false,
          });
          await get().refreshLibrary();
          get().showToast(`已保存到钢筋大样库「${meta.name}」`);
        }
        return true;
      } catch (e) {
        get().showToast(`保存大样失败：${e instanceof Error ? e.message : String(e)}`);
        return false;
      }
    },

    deleteLibraryDetail: async (id) => {
      try {
        await deleteTemplate(id);
        if (get().libraryActiveTemplateId === id) {
          set({ libraryActiveTemplateId: null, libraryDetailDirty: true });
        }
        await get().refreshLibrary();
        get().showToast('已删除大样');
      } catch (e) {
        get().showToast(`删除大样失败：${e instanceof Error ? e.message : String(e)}`);
      }
    },

    updateLibraryGroups: async (payload) => {
      try {
        const groups = await saveTemplateGroups(payload);
        set({ libraryGroups: groups });
        await get().refreshLibrary();
      } catch (e) {
        get().showToast(`更新分组失败：${e instanceof Error ? e.message : String(e)}`);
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
