import type { Edge, Node } from '@xyflow/react';

export type Vec2 = { x: number; y: number };
export type Vector = Vec2;

export type LineCurve = { kind: 'line'; p0: Vec2; p1: Vec2 };
export type ArcCurve = {
  kind: 'arc';
  center: Vec2;
  radius: number;
  start: number;
  sweep: number;
};
export type Curve = LineCurve | ArcCurve;

export interface Chain {
  curves: Curve[];
  closed: boolean;
}

export interface Loop {
  curves: Curve[];
  cover?: number;
}

export interface Rebar {
  id: string;
  chain: Chain;
  diameter: number;
  sourceNodeId?: string;
  index?: number;
}

export interface RebarPath {
  kind: 'rebarPath';
  curves: Curve[];
  endPoint: Vec2;
  tangent: Vec2;
  diameter: number;
  bendRadius: number;
  closed: boolean;
}

export interface Construction {
  outer: Loop;
  cover?: number;
}

export interface PointList {
  points: Vec2[];
}

export type RayClearanceMode = 'normal' | 'alongRay';
export type RayTangentSide = 'right' | 'left' | 'alongRay';

export interface ClearanceTarget {
  kind: 'clearanceTarget';
  geometry: Geometry;
  clearance: number;
  includeRebarRadius: boolean;
  includeContourCover?: boolean;
}

export type Geometry =
  | Construction
  | Loop
  | Chain
  | Curve
  | Rebar
  | Rebar[]
  | RebarPath
  | ClearanceTarget;

export type ValueType =
  | 'number'
  | 'numberList'
  | 'point'
  | 'vector'
  | 'curve'
  | 'chain'
  | 'loop'
  | 'pointList'
  | 'rebar'
  | 'rebarList'
  | 'rebarPath'
  | 'construction'
  | 'geometry'
  | 'boolean'
  | 'text'
  | 'any';

export interface PortDef {
  name: string;
  label: string;
  type: ValueType;
  variadic?: boolean;
  default?: unknown;
}

export type NodeCategory = '输入' | '几何' | '构造线' | '钢筋' | '钢筋段落' | '引用' | '输出';

export interface NodeDef {
  kind: string;
  label: string;
  category: NodeCategory;
  inputs: PortDef[];
  getInputs?: (node: GraphNode) => PortDef[];
  outputs: PortDef[];
  defaultProps?: Record<string, unknown>;
  defaultValues?: Record<string, unknown>;
  evaluate: (
    inputs: Record<string, any>,
    node: GraphNode,
    ctx: EvalContext,
  ) => Record<string, any>;
}

export type GraphNodeData = {
  kind: string;
  props: Record<string, any>;
  values: Record<string, any>;
  itemId: string;
};

export type GraphNode = Node<GraphNodeData>;
export type GraphEdge = Edge;

export interface PolygonContourData {
  vertices: Vec2[];
  cover?: number;
}

export interface PolylineRebarData {
  vertices: Vec2[];
  diameter: number;
  closed?: boolean;
}

export type GuideLineMode = 'segment' | 'horizontal' | 'vertical';

export interface GuideLineData {
  mode?: GuideLineMode;
  p0: Vec2;
  p1: Vec2;
  /** mode === 'horizontal' 时的 Y 坐标，mode === 'vertical' 时的 X 坐标 */
  value?: number;
}

export type ItemMirrorMode = 'off' | 'pair' | 'only';

export type ItemMirrorAxisKind =
  | 'contourCenterX'
  | 'contourCenterY'
  | 'guide'
  | 'customX'
  | 'customY';

export interface ItemMirrorConfig {
  mode: ItemMirrorMode;
  axisKind: ItemMirrorAxisKind;
  guideItemId?: string;
  axisValue?: number;
}

export interface Item {
  id: string;
  kind: 'construction' | 'guide' | 'rebar';
  name: string;
  color?: string;
  diameter?: number;
  visible: boolean;
  simpleContour?: PolygonContourData;
  simpleRebar?: PolylineRebarData;
  guideLine?: GuideLineData;
  mirror?: ItemMirrorConfig;
  graph: {
    nodes: GraphNode[];
    edges: GraphEdge[];
  };
}

export type Severity = 'error' | 'warning';

export interface Issue {
  id: string;
  severity: Severity;
  code: string;
  message: string;
  itemId: string;
  nodeId?: string;
  rebarId?: string;
}

export interface ItemResult {
  itemId: string;
  construction?: Construction;
  guideLine?: LineCurve;
  rebars?: Rebar[];
  /** 解析后的布局镜像对称轴（仅在开启镜像时存在） */
  mirrorAxis?: LineCurve;
  /** 存在条件分支节点时，实际命中的活跃节点 ID 集合 */
  activeNodeIds?: string[];
  /** 存在条件选择节点时，每个节点命中的输入端口（whenTrue / whenFalse） */
  takenBranches?: Record<string, 'whenTrue' | 'whenFalse'>;
  nodeOutputs?: Record<string, Record<string, any>>;
  issues: Issue[];
  valid: boolean;
  evaluated: boolean;
}

export interface EvalContext {
  item: Item;
  items: Item[];
  results: Record<string, ItemResult>;
  construction?: Construction;
  diameter: number;
  issue: (severity: Severity, code: string, message: string, nodeId?: string) => void;
}

export class NodeError extends Error {
  code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export const EPS = 1e-3;
export const CLOSE_TOL = 0.01;
