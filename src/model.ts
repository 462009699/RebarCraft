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
}

export interface PointList {
  points: Vec2[];
}

export type SegmentKind = 'start' | 'straight' | 'arc' | 'tangentBend' | 'close';

export interface StartSegment {
  id: string;
  kind: 'start';
  origin: Vec2;
  angleDeg: number;
  diameter: number;
  bendRadius: number;
}

export type StraightSegmentMode = 'length' | 'toPoint' | 'hit' | 'alignX' | 'alignY';

export interface StraightSegment {
  id: string;
  kind: 'straight';
  mode: StraightSegmentMode;
  /** 正值左转、负值右转 */
  turnAngle: number;
  length: number;
  /** 到目标点模式 */
  target: Vec2;
  /** 对齐 X 模式 */
  targetX: number;
  /** 对齐 Y 模式 */
  targetY: number;
  /** 撞停目标模式 */
  clearance: number;
  includeSelfRadius: boolean;
  clearanceMode: 'normal' | 'alongRay';
  afterHitTangent: 'keep' | 'left' | 'right' | 'alongRay';
  /** 目标几何来源：空字符串表示构造线，否则为前序钢筋组 id */
  targetItemId: string;
  /** 作为辅助线：参与定位，但不计入钢筋、不参与倒圆 */
  auxiliary?: boolean;
}

export type ArcSegmentMode = 'tangent' | 'chordSagitta' | 'threePoint';

export interface ArcSegment {
  id: string;
  kind: 'arc';
  mode: ArcSegmentMode;
  /** 相切圆弧模式 */
  radius: number;
  sweepAngle: number;
  side: 'left' | 'right';
  /** 弦长+矢高模式 */
  chord: number;
  sagitta: number;
  /** 三点圆弧模式 */
  midPoint: Vec2;
  endPoint: Vec2;
  /** 作为辅助线：参与定位，但不计入钢筋、不参与倒圆 */
  auxiliary?: boolean;
}

export type TangentBendExitMode = 'symmetric' | 'angle' | 'follow';

export interface TangentBendSegment {
  id: string;
  kind: 'tangentBend';
  /** 目标几何来源：空字符串表示构造线，否则为前序钢筋组 id */
  targetItemId: string;
  turnAngle: number;
  clearance: number;
  includeSelfRadius: boolean;
  bendRadius: number;
  contactLength: number;
  exitMode: TangentBendExitMode;
  exitAngle: number;
  tangentSide: 'alongRay' | 'left' | 'right';
  /** 作为辅助线：参与定位，但不计入钢筋、不参与倒圆 */
  auxiliary?: boolean;
}

export interface CloseSegment {
  id: string;
  kind: 'close';
  mode: 'open' | 'direct';
}

export type SegmentStep =
  | StartSegment
  | StraightSegment
  | ArcSegment
  | TangentBendSegment
  | CloseSegment;

/** 段落求值产物，供画布高亮与命中测试 */
export interface SegmentSpan {
  segmentId: string;
  index: number;
  kind: SegmentKind;
  start: Vec2;
  end: Vec2;
  curves: Curve[];
  /** 辅助线段：曲线仅用于虚线显示，不计入钢筋 */
  auxiliary?: boolean;
}

export type RayClearanceMode = 'normal' | 'alongRay';
export type RayTangentSide = 'right' | 'left' | 'alongRay';

export interface ClearanceTarget {
  kind: 'clearanceTarget';
  geometry: Geometry;
  clearance: number;
  includeRebarRadius: boolean;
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

export interface Item {
  id: string;
  kind: 'construction' | 'rebar';
  name: string;
  color?: string;
  visible: boolean;
  graph: {
    nodes: GraphNode[];
    edges: GraphEdge[];
  };
  /** 存在时表示该钢筋组使用简化段落编辑，不使用节点图 */
  segments?: SegmentStep[];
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
  segmentId?: string;
}

export interface ItemResult {
  itemId: string;
  construction?: Construction;
  rebars?: Rebar[];
  nodeOutputs?: Record<string, Record<string, any>>;
  segmentSpans?: SegmentSpan[];
  issues: Issue[];
  valid: boolean;
  evaluated: boolean;
}

export interface EvalContext {
  item: Item;
  items: Item[];
  results: Record<string, ItemResult>;
  construction?: Construction;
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
