import {
  NodeError,
  type Chain,
  type ClearanceTarget,
  type Construction,
  type Curve,
  type EvalContext,
  type Geometry,
  type GraphNode,
  type Loop,
  type NodeDef,
  type PortDef,
  type RayClearanceMode,
  type RayTangentSide,
  type Rebar,
  type RebarPath,
  type Vec2,
  type ValueType,
} from './model';
import { evaluateMathExpression } from './expr';
import {
  arcCount,
  arcFrom3Points,
  chainLength,
  curveLength,
  dist,
  intersectGeometries,
  isChainContinuous,
  isLoopClosed,
  isRebarPath,
  loopChords,
  loopSelfIntersects,
  mirrorChain,
  normalizeLoop,
  offsetLoop,
  orderCurves,
  parseNum,
  parsePoint,
  rayProjectTargets,
  rectLoop,
  translateChain,
} from './geometry';
import {
  appendArcSegment,
  appendCrankSegment,
  appendDetourSegment,
  appendStraightSegment,
  appendTangentBendSegment,
  applyStandardHook,
  buildNestedOffsetArray,
  buildSegmentedArray,
  buildStirrupFromLoop,
  closeRebarPath,
  followContourEdge,
  joinRebarPaths,
  mirrorCompletePath,
  rebarPathToRebar,
  startRebarPath,
  startRebarPathOnEdge,
  type AfterHitTangentMode,
  type ArcSegmentMode,
  type CloseType,
  type CrankPattern,
  type DetourShape,
  type EdgeDirection,
  type EdgeOffsetMode,
  type FollowStopMode,
  type HookPosition,
  type HookType,
  type JoinPathsMode,
  type MirrorAxisMode,
  type MirrorJoinAt,
  type StirrupJointType,
  type StraightMode,
  type TangentBendExitMode,
  type TurnSide,
} from './rebarSegments';

const asList = <T>(value: T | T[] | undefined | null): T[] => {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
};

const numberInput = (inputs: Record<string, any>, name: string, label: string): number =>
  parseNum(inputs[name], label);

const pointInput = (inputs: Record<string, any>, name: string, label: string): Vec2 =>
  parsePoint(inputs[name], label);

const vectorInput = (inputs: Record<string, any>, name: string, label: string): Vec2 => {
  const v = inputs[name] as Vec2 | undefined;
  if (!v || typeof v !== 'object' || !Number.isFinite(v.x) || !Number.isFinite(v.y)) {
    throw new Error(`${label} 缺少向量输入`);
  }
  return { x: v.x, y: v.y };
};

const curveInput = (inputs: Record<string, any>, name: string, label: string): Curve => {
  const c = inputs[name] as Curve | undefined;
  if (!c || (c.kind !== 'line' && c.kind !== 'arc')) throw new Error(`${label} 缺少曲线输入`);
  return c;
};

const loopInput = (inputs: Record<string, any>, name: string, label: string): Loop => {
  const l = inputs[name] as Loop | undefined;
  if (!l || !Array.isArray(l.curves)) throw new Error(`${label} 缺少闭合轮廓输入`);
  return l;
};

const rebarPathInput = (inputs: Record<string, any>, name: string, label: string): RebarPath => {
  const v = inputs[name];
  if (!isRebarPath(v)) throw new Error(`${label} 缺少钢筋路径输入`);
  return v;
};

const normalizeRebarEntry = (item: Rebar | RebarPath, sourceNodeId?: string): Rebar =>
  isRebarPath(item) ? rebarPathToRebar(item, sourceNodeId) : item;

const rebarListInput = (
  inputs: Record<string, any>,
  name: string,
  label: string,
  sourceNodeId?: string,
): Rebar[] => {
  const v = inputs[name] as Rebar | RebarPath | Array<Rebar | RebarPath> | undefined;
  if (!v) throw new Error(`${label} 缺少钢筋输入`);
  return asList(v).map((item) => normalizeRebarEntry(item, sourceNodeId));
};

const numberListInput = (
  inputs: Record<string, any>,
  name: string,
  label: string,
): number[] => {
  const v = inputs[name];
  if (v === undefined || v === null) throw new Error(`${label} 缺少数组输入`);
  const list = Array.isArray(v) ? v : [v];
  const nums = list.map((item) => parseNum(item, label));
  if (!nums.length) throw new Error(`${label} 为空`);
  return nums;
};

const paramValue = (node: GraphNode): number => {
  const v = parseNum(node.data.props.value, '参数值');
  return v;
};

export type ParamRefType = 'number' | 'point';

export type PointPickMode =
  | 'minX'
  | 'maxX'
  | 'minY'
  | 'maxY'
  | 'sortXAsc'
  | 'sortXDesc'
  | 'sortYAsc'
  | 'sortYDesc'
  | 'alongDir'
  | 'nearest'
  | 'farthest';

export const POINT_PICK_OPTIONS: Array<{ value: PointPickMode; label: string }> = [
  { value: 'minX', label: '最左点 (X 最小)' },
  { value: 'maxX', label: '最右点 (X 最大)' },
  { value: 'minY', label: '最下点 (Y 最小)' },
  { value: 'maxY', label: '最上点 (Y 最大)' },
  { value: 'sortXAsc', label: '按 X 从左到右取第 N 个' },
  { value: 'sortXDesc', label: '按 X 从右到左取第 N 个' },
  { value: 'sortYAsc', label: '按 Y 从下到上取第 N 个' },
  { value: 'sortYDesc', label: '按 Y 从上到下取第 N 个' },
  { value: 'alongDir', label: '沿方向排序取第 N 个' },
  { value: 'nearest', label: '距参考点最近' },
  { value: 'farthest', label: '距参考点最远' },
];

/**
 * 收集可作为跨对象引用目标的参数节点。
 * - number：数值参数 + 传递参数（中间计算结果）
 * - point：控制点参数
 */
export function exposedParamNodesFor(
  nodes: GraphNode[],
  type: ParamRefType,
): GraphNode[] {
  return nodes.filter((n) => {
    if (n.data.kind === 'param.pass') return type === 'number';
    if (type === 'number') {
      return n.data.kind === 'param.number' && n.data.props.exposed !== false;
    }
    return n.data.kind === 'param.point' && n.data.props.exposed !== false;
  });
}

/** 读取传递参数节点在前序对象中已计算出的数值 */
export function passNodeValue(
  results: Record<string, { nodeOutputs?: Record<string, Record<string, any>> }>,
  itemId: string,
  nodeId: string,
): number | undefined {
  const raw = results[itemId]?.nodeOutputs?.[nodeId]?.value;
  const value = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

const EXPR_VAR_NAMES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'] as const;

export function exprInputCount(node?: GraphNode): number {
  const raw = Number(node?.data?.props?.inputCount ?? 2);
  if (!Number.isFinite(raw)) return 2;
  return Math.max(1, Math.min(EXPR_VAR_NAMES.length, Math.floor(raw)));
}

function buildExprInputs(count: number): PortDef[] {
  return EXPR_VAR_NAMES.slice(0, count).map((name) => ({
    name,
    label: name,
    type: 'number',
    default: 0,
  }));
}

export function resolveHitOffsetFlags(node: GraphNode): {
  includeSelfRadius: boolean;
  includeTargetRadius: boolean;
  includeContourCover: boolean;
} {
  const props = node.data?.props ?? {};
  const values = node.data?.values ?? {};
  const isTangentBend = node.data?.kind === 'seg.tangentBend';
  const includeSelfRadius =
    props.includeSelfRadius !== undefined
      ? Boolean(props.includeSelfRadius)
      : values.includeSelfRadius !== undefined
        ? Boolean(values.includeSelfRadius)
        : isTangentBend;
  const includeTargetRadius = Boolean(props.includeTargetRadius ?? false);
  const includeContourCover = Boolean(props.includeContourCover ?? false);
  return { includeSelfRadius, includeTargetRadius, includeContourCover };
}

const NODE_LIST: NodeDef[] = [
  {
    kind: 'param.diameter',
    label: '本筋直径',
    category: '输入',
    inputs: [],
    outputs: [
      { name: 'diameter', label: '直径 d', type: 'number' },
      { name: 'radius', label: '半径 d/2', type: 'number' },
    ],
    evaluate: (_inputs, _node, ctx) => ({
      diameter: ctx.diameter,
      radius: ctx.diameter / 2,
    }),
  },
  {
    kind: 'param.number',
    label: '数值参数',
    category: '输入',
    inputs: [],
    outputs: [{ name: 'value', label: '数值', type: 'number' }],
    defaultProps: {
      key: '',
      label: '参数',
      value: 100,
      unit: 'mm',
      min: 0,
      max: 10000,
      step: 1,
      exposed: true,
    },
    evaluate: (_inputs, node) => ({ value: paramValue(node) }),
  },
  {
    kind: 'param.point',
    label: '控制点参数',
    category: '输入',
    inputs: [],
    outputs: [{ name: 'point', label: '点', type: 'point' }],
    defaultProps: {
      key: '',
      label: '控制点',
      x: 0,
      y: 0,
      unit: 'mm',
      step: 1,
      exposed: true,
    },
    evaluate: (_inputs, node) => ({
      point: {
        x: parseNum(node.data.props.x, '控制点 X'),
        y: parseNum(node.data.props.y, '控制点 Y'),
      },
    }),
  },
  {
    kind: 'param.boolean',
    label: '开关参数',
    category: '输入',
    inputs: [],
    outputs: [{ name: 'value', label: '开关', type: 'boolean' }],
    defaultProps: {
      key: '',
      label: '开关',
      value: false,
      exposed: true,
    },
    evaluate: (_inputs, node) => ({
      value: Boolean(node.data.props.value),
    }),
  },
  {
    kind: 'param.pass',
    label: '传递参数',
    category: '输入',
    inputs: [{ name: 'value', label: '数值', type: 'number' }],
    outputs: [{ name: 'value', label: '数值', type: 'number' }],
    defaultProps: {
      key: '',
      label: '传递参数',
    },
    evaluate: (inputs) => ({
      value: parseNum(inputs.value, '传递参数'),
    }),
  },
  {
    kind: 'math.arith',
    label: '数值运算',
    category: '输入',
    inputs: [
      { name: 'a', label: 'A', type: 'number', default: 0 },
      { name: 'b', label: 'B', type: 'number', default: 0 },
    ],
    outputs: [{ name: 'result', label: '结果', type: 'number' }],
    defaultProps: { op: '+' },
    evaluate: (inputs, node) => {
      const a = numberInput(inputs, 'a', 'A');
      const b = numberInput(inputs, 'b', 'B');
      const op = String(node.data.props.op ?? '+');
      let result = 0;
      if (op === '+') result = a + b;
      else if (op === '-') result = a - b;
      else if (op === '×') result = a * b;
      else if (op === '÷') {
        if (Math.abs(b) < 1e-12) throw new Error('除数不能为 0');
        result = a / b;
      } else throw new Error(`未知运算：${op}`);
      return { result };
    },
  },
  {
    kind: 'math.expr',
    label: '表达式运算',
    category: '输入',
    inputs: buildExprInputs(2),
    getInputs: (node) => buildExprInputs(exprInputCount(node)),
    outputs: [{ name: 'result', label: '结果', type: 'number' }],
    defaultProps: {
      expression: 'a + b',
      inputCount: 2,
    },
    evaluate: (inputs, node) => {
      const count = exprInputCount(node);
      const vars: Record<string, number> = {};
      for (const name of EXPR_VAR_NAMES.slice(0, count)) {
        vars[name] = numberInput(inputs, name, `变量 ${name}`);
      }
      const expression = String(node.data.props?.expression ?? '');
      return { result: evaluateMathExpression(expression, vars) };
    },
  },
  {
    kind: 'logic.compare',
    label: '条件比较',
    category: '输入',
    inputs: [
      { name: 'a', label: 'A', type: 'number', default: 0 },
      { name: 'b', label: 'B', type: 'number', default: 0 },
    ],
    outputs: [{ name: 'result', label: '条件', type: 'boolean' }],
    defaultProps: { op: '>' },
    evaluate: (inputs, node) => {
      const a = numberInput(inputs, 'a', 'A');
      const b = numberInput(inputs, 'b', 'B');
      const op = String(node.data.props?.op ?? '>');
      const tol = 1e-6;
      let result = false;
      if (op === '>') result = a > b + tol;
      else if (op === '>=') result = a >= b - tol;
      else if (op === '<') result = a < b - tol;
      else if (op === '<=') result = a <= b + tol;
      else if (op === '==') result = Math.abs(a - b) <= tol;
      else if (op === '!=') result = Math.abs(a - b) > tol;
      else throw new Error(`未知比较符：${op}`);
      return { result };
    },
  },
  {
    kind: 'logic.select',
    label: '条件选择',
    category: '输入',
    inputs: [
      { name: 'cond', label: '条件', type: 'boolean', default: false },
      { name: 'whenTrue', label: '真 (是)', type: 'number', default: 0 },
      { name: 'whenFalse', label: '假 (否)', type: 'number', default: 0 },
    ],
    getInputs: (node) => {
      const mode = String(node.data.props?.mode ?? 'number');
      if (mode === 'any') {
        return [
          { name: 'cond', label: '条件', type: 'boolean', default: false },
          { name: 'whenTrue', label: '真 (是)', type: 'any' },
          { name: 'whenFalse', label: '假 (否)', type: 'any' },
        ];
      }
      return [
        { name: 'cond', label: '条件', type: 'boolean', default: false },
        { name: 'whenTrue', label: '真 (是)', type: 'number', default: 0 },
        { name: 'whenFalse', label: '假 (否)', type: 'number', default: 0 },
      ];
    },
    outputs: [{ name: 'result', label: '结果', type: 'any' }],
    defaultProps: { mode: 'number' },
    evaluate: (inputs) => {
      const cond = Boolean(inputs.cond);
      const chosen = cond ? inputs.whenTrue : inputs.whenFalse;
      if (chosen === undefined) {
        throw new Error(cond ? '条件为真，但缺少「真 (是)」输入' : '条件为假，但缺少「假 (否)」输入');
      }
      return { result: chosen };
    },
  },
  {
    kind: 'array.divide',
    label: '定距等分数组',
    category: '输入',
    inputs: [
      { name: 'min', label: '最小值', type: 'number', default: 0 },
      { name: 'max', label: '最大值', type: 'number', default: 1000 },
      { name: 'spacing', label: '间距', type: 'number', default: 100 },
    ],
    outputs: [{ name: 'values', label: '数组', type: 'numberList' }],
    evaluate: (inputs, node, ctx) => {
      const min = numberInput(inputs, 'min', '最小值');
      const max = numberInput(inputs, 'max', '最大值');
      const spacing = numberInput(inputs, 'spacing', '间距');
      if (spacing <= 0) throw new Error('间距必须大于 0');
      const lo = Math.min(min, max);
      const hi = Math.max(min, max);
      if (hi - lo <= 1e-9) throw new Error('最大值与最小值相同');
      const values: number[] = [];
      for (let value = lo + spacing; value < hi - 1e-9; value += spacing) {
        values.push(Number(value.toFixed(6)));
      }
      if (!values.length) {
        ctx.issue('warning', 'A01', '间距大于区间，未生成中间值', node.id);
      }
      return { values };
    },
  },
  {
    kind: 'array.divideByCount',
    label: '定数等分数组',
    category: '输入',
    inputs: [
      { name: 'min', label: '最小值', type: 'number', default: 0 },
      { name: 'max', label: '最大值', type: 'number', default: 1000 },
      { name: 'segments', label: '等分段数', type: 'number', default: 5 },
    ],
    outputs: [{ name: 'values', label: '数组', type: 'numberList' }],
    evaluate: (inputs) => {
      const min = numberInput(inputs, 'min', '最小值');
      const max = numberInput(inputs, 'max', '最大值');
      const segments = Math.floor(numberInput(inputs, 'segments', '等分段数'));
      if (segments < 2) throw new Error('等分段数至少为 2');
      const lo = Math.min(min, max);
      const hi = Math.max(min, max);
      if (hi - lo <= 1e-9) throw new Error('最大值与最小值相同');
      const step = (hi - lo) / segments;
      const values: number[] = [];
      for (let i = 1; i < segments; i++) {
        values.push(Number((lo + step * i).toFixed(6)));
      }
      return { values };
    },
  },
  {
    kind: 'array.combine',
    label: '数组合并',
    category: '输入',
    inputs: [{ name: 'items', label: '数组/数值', type: 'numberList', variadic: true }],
    outputs: [{ name: 'values', label: '数组', type: 'numberList' }],
    evaluate: (inputs) => {
      const raw = inputs.items;
      const list =
        raw === undefined || raw === null ? [] : Array.isArray(raw) ? raw : [raw];
      const values = list
        .flatMap((item) => (Array.isArray(item) ? item : [item]))
        .map((item) => Number(item))
        .filter((n) => Number.isFinite(n));
      return { values };
    },
  },
  {
    kind: 'point.xy',
    label: '点',
    category: '输入',
    inputs: [
      { name: 'x', label: 'X', type: 'number', default: 0 },
      { name: 'y', label: 'Y', type: 'number', default: 0 },
    ],
    outputs: [{ name: 'point', label: '点', type: 'point' }],
    evaluate: (inputs) => ({
      point: {
        x: numberInput(inputs, 'x', 'X'),
        y: numberInput(inputs, 'y', 'Y'),
      },
    }),
  },
  {
    kind: 'vector.xy',
    label: '向量',
    category: '输入',
    inputs: [
      { name: 'x', label: 'X', type: 'number', default: 1 },
      { name: 'y', label: 'Y', type: 'number', default: 0 },
    ],
    outputs: [{ name: 'vector', label: '向量', type: 'vector' }],
    evaluate: (inputs) => ({
      vector: {
        x: numberInput(inputs, 'x', 'X'),
        y: numberInput(inputs, 'y', 'Y'),
      },
    }),
  },
  {
    kind: 'curve.line',
    label: '直线',
    category: '几何',
    inputs: [
      { name: 'p0', label: '起点', type: 'point' },
      { name: 'p1', label: '终点', type: 'point' },
    ],
    outputs: [{ name: 'curve', label: '直线', type: 'curve' }],
    evaluate: (inputs) => {
      const p0 = pointInput(inputs, 'p0', '起点');
      const p1 = pointInput(inputs, 'p1', '终点');
      if (dist(p0, p1) < 1e-6) throw new Error('直线长度为零');
      return { curve: { kind: 'line', p0, p1 } };
    },
  },
  {
    kind: 'curve.arc3p',
    label: '三点圆弧',
    category: '几何',
    inputs: [
      { name: 'p0', label: '起点', type: 'point' },
      { name: 'p1', label: '弧上点', type: 'point' },
      { name: 'p2', label: '终点', type: 'point' },
    ],
    outputs: [{ name: 'curve', label: '圆弧', type: 'curve' }],
    evaluate: (inputs) => ({
      curve: arcFrom3Points(
        pointInput(inputs, 'p0', '起点'),
        pointInput(inputs, 'p1', '弧上点'),
        pointInput(inputs, 'p2', '终点'),
      ),
    }),
  },
  {
    kind: 'curve.join',
    label: '多段线',
    category: '几何',
    inputs: [{ name: 'curves', label: '曲线', type: 'curve', variadic: true }],
    outputs: [{ name: 'chain', label: '链', type: 'chain' }],
    evaluate: (inputs) => {
      const curves = asList(inputs.curves as Curve | Curve[] | undefined);
      if (!curves.length) throw new Error('至少需要一条曲线');
      const ordered = orderCurves(curves);
      const chain: Chain = { curves: ordered, closed: false };
      if (!isChainContinuous(chain, 0.05)) throw new Error('曲线首尾不连续');
      return { chain };
    },
  },
  {
    kind: 'point.addVector',
    label: '点加向量',
    category: '几何',
    inputs: [
      { name: 'point', label: '点', type: 'point' },
      { name: 'vector', label: '向量', type: 'vector' },
    ],
    outputs: [{ name: 'point', label: '新点', type: 'point' }],
    evaluate: (inputs) => {
      const p = pointInput(inputs, 'point', '点');
      const v = vectorInput(inputs, 'vector', '向量');
      return { point: { x: p.x + v.x, y: p.y + v.y } };
    },
  },
  {
    kind: 'point.offsetAlong',
    label: '点沿方向偏移',
    category: '几何',
    inputs: [
      { name: 'point', label: '点', type: 'point' },
      { name: 'direction', label: '方向', type: 'vector' },
      { name: 'distance', label: '距离', type: 'number', default: 100 },
    ],
    outputs: [{ name: 'point', label: '新点', type: 'point' }],
    evaluate: (inputs) => {
      const p = pointInput(inputs, 'point', '点');
      const v = vectorInput(inputs, 'direction', '方向');
      const d = numberInput(inputs, 'distance', '距离');
      if (Math.abs(d) < 1e-9) return { point: { x: p.x, y: p.y } };
      const l = Math.hypot(v.x, v.y);
      if (l < 1e-9) throw new Error('方向向量长度为零，无法偏移');
      const k = d / l;
      return { point: { x: p.x + v.x * k, y: p.y + v.y * k } };
    },
  },
  {
    kind: 'point.distance',
    label: '两点距离',
    category: '几何',
    inputs: [
      { name: 'a', label: '点 A', type: 'point' },
      { name: 'b', label: '点 B', type: 'point' },
    ],
    outputs: [{ name: 'distance', label: '距离', type: 'number' }],
    evaluate: (inputs) => {
      const a = pointInput(inputs, 'a', '点 A');
      const b = pointInput(inputs, 'b', '点 B');
      return { distance: dist(a, b) };
    },
  },
  {
    kind: 'point.splitXY',
    label: '取点 X/Y',
    category: '几何',
    inputs: [{ name: 'point', label: '点', type: 'point' }],
    outputs: [
      { name: 'x', label: 'X', type: 'number' },
      { name: 'y', label: 'Y', type: 'number' },
    ],
    evaluate: (inputs) => {
      const p = pointInput(inputs, 'point', '点');
      return { x: p.x, y: p.y };
    },
  },
  {
    kind: 'vector.add',
    label: '向量相加',
    category: '几何',
    inputs: [
      { name: 'a', label: '向量 A', type: 'vector' },
      { name: 'b', label: '向量 B', type: 'vector' },
    ],
    outputs: [{ name: 'vector', label: '和向量', type: 'vector' }],
    evaluate: (inputs) => {
      const a = vectorInput(inputs, 'a', '向量 A');
      const b = vectorInput(inputs, 'b', '向量 B');
      return { vector: { x: a.x + b.x, y: a.y + b.y } };
    },
  },
  {
    kind: 'vector.dot',
    label: '向量点乘',
    category: '几何',
    inputs: [
      { name: 'a', label: '向量 A', type: 'vector' },
      { name: 'b', label: '向量 B', type: 'vector' },
    ],
    outputs: [{ name: 'result', label: '点积', type: 'number' }],
    evaluate: (inputs) => {
      const a = vectorInput(inputs, 'a', '向量 A');
      const b = vectorInput(inputs, 'b', '向量 B');
      return { result: a.x * b.x + a.y * b.y };
    },
  },
  {
    kind: 'vector.scale',
    label: '向量乘数值',
    category: '几何',
    inputs: [
      { name: 'vector', label: '向量', type: 'vector' },
      { name: 'factor', label: '倍数', type: 'number', default: 2 },
    ],
    outputs: [{ name: 'vector', label: '缩放后', type: 'vector' }],
    evaluate: (inputs) => {
      const v = vectorInput(inputs, 'vector', '向量');
      const k = numberInput(inputs, 'factor', '倍数');
      return { vector: { x: v.x * k, y: v.y * k } };
    },
  },
  {
    kind: 'vector.rotate',
    label: '向量旋转',
    category: '几何',
    inputs: [
      { name: 'vector', label: '向量', type: 'vector' },
      { name: 'angle', label: '角度(°)', type: 'number', default: 90 },
    ],
    outputs: [{ name: 'vector', label: '旋转后', type: 'vector' }],
    evaluate: (inputs) => {
      const v = vectorInput(inputs, 'vector', '向量');
      const deg = numberInput(inputs, 'angle', '旋转角');
      const rad = (deg * Math.PI) / 180;
      const c = Math.cos(rad);
      const s = Math.sin(rad);
      return { vector: { x: v.x * c - v.y * s, y: v.x * s + v.y * c } };
    },
  },
  {
    kind: 'vector.setLength',
    label: '调整向量长度',
    category: '几何',
    inputs: [
      { name: 'vector', label: '向量', type: 'vector' },
      { name: 'length', label: '目标长度', type: 'number', default: 100 },
    ],
    outputs: [{ name: 'vector', label: '调整后', type: 'vector' }],
    evaluate: (inputs) => {
      const v = vectorInput(inputs, 'vector', '向量');
      const target = numberInput(inputs, 'length', '目标长度');
      if (target < 0) throw new Error('目标长度不能为负数');
      const current = Math.hypot(v.x, v.y);
      if (current < 1e-9) {
        if (target < 1e-9) return { vector: { x: 0, y: 0 } };
        throw new Error('零向量没有方向，无法调整长度');
      }
      const k = target / current;
      return { vector: { x: v.x * k, y: v.y * k } };
    },
  },
  {
    kind: 'contour.rect',
    label: '矩形轮廓',
    category: '几何',
    inputs: [
      { name: 'center', label: '中心', type: 'point' },
      { name: 'width', label: '宽', type: 'number', default: 1200 },
      { name: 'height', label: '高', type: 'number', default: 800 },
    ],
    outputs: [{ name: 'loop', label: '轮廓', type: 'loop' }],
    evaluate: (inputs) => ({
      loop: rectLoop(
        pointInput(inputs, 'center', '中心'),
        numberInput(inputs, 'width', '宽'),
        numberInput(inputs, 'height', '高'),
      ),
    }),
  },
  {
    kind: 'contour.closed',
    label: '闭合轮廓',
    category: '几何',
    inputs: [{ name: 'curves', label: '曲线', type: 'curve', variadic: true }],
    outputs: [{ name: 'loop', label: '轮廓', type: 'loop' }],
    evaluate: (inputs) => {
      const curves = asList(inputs.curves as Curve | Curve[] | undefined);
      if (!curves.length) throw new Error('至少需要一条曲线');
      const ordered = orderCurves(curves);
      const loop: Loop = { curves: ordered };
      if (!isLoopClosed(loop, 0.05)) throw new Error('轮廓未闭合');
      if (arcCount(loop) > 1) throw new Error('轮廓最多允许 1 段圆弧');
      if (loopSelfIntersects(loop)) throw new Error('轮廓存在自交');
      for (const c of loop.curves) {
        if (curveLength(c) < 1e-6) throw new Error('存在零长度边');
      }
      // 用户可能顺时针连线；内部统一为逆时针，方向本身不是错误
      return { loop: normalizeLoop(loop) };
    },
  },
  {
    kind: 'contour.offset',
    label: '轮廓内偏移',
    category: '钢筋',
    inputs: [
      { name: 'contour', label: '轮廓', type: 'loop' },
      { name: 'distance', label: '距离', type: 'number', default: 40 },
    ],
    outputs: [{ name: 'loop', label: '偏移轮廓', type: 'loop' }],
    evaluate: (inputs) => ({
      loop: offsetLoop(
        loopInput(inputs, 'contour', '轮廓'),
        numberInput(inputs, 'distance', '偏移距离'),
      ),
    }),
  },
  {
    kind: 'output.construction',
    label: '构造线输出',
    category: '输出',
    inputs: [{ name: 'outer', label: '外轮廓', type: 'loop' }],
    outputs: [{ name: 'construction', label: '构造线', type: 'construction' }],
    evaluate: (inputs) => {
      const outer = normalizeLoop(loopInput(inputs, 'outer', '外轮廓'));
      const construction: Construction = { outer };
      return { construction };
    },
  },
  {
    kind: 'ref.construction',
    label: '构造线引用',
    category: '引用',
    inputs: [],
    outputs: [
      { name: 'outer', label: '外轮廓', type: 'loop' },
      { name: 'construction', label: '构造线', type: 'construction' },
      { name: 'cover', label: '保护层', type: 'number' },
    ],
    evaluate: (_inputs, _node, ctx) => {
      if (!ctx.construction) throw new NodeError('G06', '构造线尚未生成或无效');
      const cover = Math.max(
        0,
        Number(ctx.construction.cover ?? ctx.construction.outer.cover ?? 40),
      );
      const outer: Loop = { ...ctx.construction.outer, cover };
      return {
        outer,
        construction: { ...ctx.construction, outer, cover },
        cover,
      };
    },
  },
  {
    kind: 'ref.guideLine',
    label: '辅助线引用',
    category: '引用',
    inputs: [],
    outputs: [
      { name: 'curve', label: '直线', type: 'curve' },
      { name: 'p0', label: '起点', type: 'point' },
      { name: 'p1', label: '终点', type: 'point' },
      { name: 'direction', label: '方向', type: 'vector' },
      { name: 'length', label: '长度', type: 'number' },
    ],
    defaultProps: { label: '', targetItemId: '' },
    evaluate: (_inputs, node, ctx) => {
      const targetId = String(node.data.props.targetItemId ?? '');
      const target = ctx.items.find((i) => i.id === targetId && i.kind === 'guide');
      if (!target) throw new NodeError('G06', '未选择或找不到引用的辅助线');
      const result = ctx.results[targetId];
      if (!result || !result.guideLine || !result.valid) {
        throw new NodeError('G06', '引用的辅助线无效');
      }
      const line = result.guideLine;
      const dx = line.p1.x - line.p0.x;
      const dy = line.p1.y - line.p0.y;
      const length = Math.hypot(dx, dy);
      if (length < 1e-6) throw new NodeError('G06', '引用的辅助线长度为零');
      return {
        curve: line,
        p0: line.p0,
        p1: line.p1,
        direction: { x: dx / length, y: dy / length },
        length,
      };
    },
  },
  {
    kind: 'ref.param',
    label: '参数引用',
    category: '引用',
    inputs: [],
    outputs: [{ name: 'value', label: '数值', type: 'number' }],
    defaultProps: { label: '', targetItemId: '', paramKey: '' },
    evaluate: (_inputs, node, ctx) => {
      const targetId = String(node.data.props.targetItemId ?? '');
      const paramKey = String(node.data.props.paramKey ?? '');
      const targetIndex = ctx.items.findIndex((i) => i.id === targetId);
      const currentIndex = ctx.items.findIndex((i) => i.id === ctx.item.id);
      if (targetIndex < 0) throw new NodeError('G06', '引用的对象不存在');
      if (targetIndex >= currentIndex) throw new NodeError('G07', '只能引用列表中更靠前的对象');
      const target = ctx.items[targetIndex];
      const paramNode = exposedParamNodesFor(target.graph.nodes, 'number').find(
        (n) => String(n.data.props.key ?? '') === paramKey,
      );
      if (!paramNode) {
        throw new NodeError('G08', '引用的参数不存在或未暴露');
      }
      if (paramNode.data.kind === 'param.pass') {
        const value = passNodeValue(ctx.results, targetId, paramNode.id);
        if (value === undefined) {
          throw new NodeError('G08', '引用的传递参数尚未计算或无效');
        }
        return { value };
      }
      return { value: paramValue(paramNode) };
    },
  },
  {
    kind: 'ref.point',
    label: '控制点引用',
    category: '引用',
    inputs: [],
    outputs: [{ name: 'point', label: '点', type: 'point' }],
    defaultProps: { label: '', targetItemId: '', paramKey: '' },
    evaluate: (_inputs, node, ctx) => {
      const targetId = String(node.data.props.targetItemId ?? '');
      const paramKey = String(node.data.props.paramKey ?? '');
      const targetIndex = ctx.items.findIndex((i) => i.id === targetId);
      const currentIndex = ctx.items.findIndex((i) => i.id === ctx.item.id);
      if (targetIndex < 0) throw new NodeError('G06', '引用的对象不存在');
      if (targetIndex >= currentIndex) throw new NodeError('G07', '只能引用列表中更靠前的对象');
      const target = ctx.items[targetIndex];
      const pointNode = exposedParamNodesFor(target.graph.nodes, 'point').find(
        (n) => String(n.data.props.key ?? '') === paramKey,
      );
      if (!pointNode) {
        throw new NodeError('G08', '引用的控制点不存在或未暴露');
      }
      return {
        point: {
          x: parseNum(pointNode.data.props.x, '控制点 X'),
          y: parseNum(pointNode.data.props.y, '控制点 Y'),
        },
      };
    },
  },
  {
    kind: 'ref.rebarGroup',
    label: '钢筋组引用',
    category: '引用',
    inputs: [],
    outputs: [{ name: 'rebars', label: '钢筋列表', type: 'rebarList' }],
    defaultProps: { label: '', targetItemId: '' },
    evaluate: (_inputs, node, ctx) => {
      const targetId = String(node.data.props.targetItemId ?? '');
      const targetIndex = ctx.items.findIndex((i) => i.id === targetId);
      const currentIndex = ctx.items.findIndex((i) => i.id === ctx.item.id);
      if (targetIndex < 0) throw new NodeError('G06', '引用的钢筋组不存在');
      if (targetIndex >= currentIndex) throw new NodeError('G07', '只能引用列表中更靠前的对象');
      const target = ctx.items[targetIndex];
      if (target.kind !== 'rebar') throw new NodeError('G06', '引用目标不是钢筋组');
      const result = ctx.results[targetId];
      if (!result || !result.rebars) throw new NodeError('G06', '前序钢筋组尚未生成有效结果');
      if (!result.valid) throw new NodeError('G06', '前序钢筋组存在错误，不能作为引用输入');
      return { rebars: result.rebars };
    },
  },
  {
    kind: 'ref.rebarGroups',
    label: '多重钢筋组引用',
    category: '引用',
    inputs: [],
    outputs: [{ name: 'rebars', label: '钢筋列表', type: 'rebarList' }],
    defaultProps: { label: '', targetItemIds: [] },
    evaluate: (_inputs, node, ctx) => {
      const raw = node.data.props.targetItemIds;
      const ids = Array.isArray(raw) ? raw.map((id) => String(id)).filter(Boolean) : [];
      if (!ids.length) throw new NodeError('G06', '未选择任何前序钢筋组');
      const currentIndex = ctx.items.findIndex((i) => i.id === ctx.item.id);
      const merged: Rebar[] = [];
      for (const id of ids) {
        const targetIndex = ctx.items.findIndex((i) => i.id === id);
        if (targetIndex < 0) throw new NodeError('G06', '引用的钢筋组不存在');
        if (targetIndex >= currentIndex) throw new NodeError('G07', '只能引用列表中更靠前的对象');
        const target = ctx.items[targetIndex];
        if (target.kind !== 'rebar') throw new NodeError('G06', '引用目标不是钢筋组');
        const result = ctx.results[id];
        if (!result || !result.rebars) {
          throw new NodeError('G06', `前序钢筋组「${target.name}」尚未生成有效结果`);
        }
        if (!result.valid) {
          throw new NodeError('G06', `前序钢筋组「${target.name}」存在错误，不能作为引用输入`);
        }
        merged.push(...result.rebars);
      }
      return { rebars: merged };
    },
  },
  {
    kind: 'geom.intersect',
    label: '求交',
    category: '引用',
    inputs: [
      { name: 'a', label: '几何 A', type: 'geometry' },
      { name: 'b', label: '几何 B', type: 'geometry' },
    ],
    outputs: [
      { name: 'points', label: '交点', type: 'pointList' },
      { name: 'count', label: '数量', type: 'number' },
    ],
    evaluate: (inputs, node, ctx) => {
      const a = inputs.a as any;
      const b = inputs.b as any;
      if (!a || !b) throw new Error('求交需要两个几何输入');
      const points = intersectGeometries(a, b);
      if (!points.length) {
        ctx.issue('warning', 'G09', '两组几何没有交点', node.id);
      }
      return { points: { points }, count: points.length };
    },
  },
  {
    kind: 'geom.clearanceTarget',
    label: '净距目标',
    category: '几何',
    inputs: [
      { name: 'geometry', label: '几何体', type: 'geometry' },
      { name: 'clearance', label: '额外净距', type: 'number', default: 0 },
      { name: 'includeRebarRadius', label: '含目标筋半径', type: 'boolean', default: false },
      { name: 'includeContourCover', label: '含保护层', type: 'boolean', default: false },
    ],
    outputs: [{ name: 'geometry', label: '几何体', type: 'geometry' }],
    evaluate: (inputs) => {
      const geometry = inputs.geometry as Geometry | undefined;
      if (!geometry) throw new Error('缺少几何体输入');
      const clearance = numberInput(inputs, 'clearance', '额外净距');
      if (clearance < -1e-9) throw new Error('净距不能为负数');
      const includeRebarRadius = Boolean(inputs.includeRebarRadius);
      const includeContourCover = Boolean(inputs.includeContourCover);
      const target: ClearanceTarget = {
        kind: 'clearanceTarget',
        geometry,
        clearance: Math.max(0, clearance),
        includeRebarRadius,
        includeContourCover,
      };
      return { geometry: target };
    },
  },
  {
    kind: 'geom.rayFirstHit',
    label: '沿向量投影',
    category: '几何',
    inputs: [
      { name: 'point', label: '起点', type: 'point' },
      { name: 'vector', label: '方向', type: 'vector' },
      { name: 'geometry', label: '几何体', type: 'geometry', variadic: true },
      { name: 'clearance', label: '净距/退距', type: 'number', default: 0 },
    ],
    outputs: [
      { name: 'point', label: '投影点', type: 'point' },
      { name: 'tangent', label: '切向', type: 'vector' },
      { name: 'normal', label: '法向', type: 'vector' },
    ],
    defaultProps: {
      clearanceMode: 'normal',
      tangentSide: 'right',
      includeSelfRadius: true,
      includeTargetRadius: true,
      includeContourCover: true,
    },
    evaluate: (inputs, node, ctx) => {
      const origin = pointInput(inputs, 'point', '起点');
      const direction = vectorInput(inputs, 'vector', '方向');
      const targets = asList(inputs.geometry as Geometry | Geometry[] | undefined);
      if (!targets.length) throw new Error('缺少几何体输入');
      const clearance = numberInput(inputs, 'clearance', '净距/退距');
      const clearanceMode = (node.data.props?.clearanceMode ?? 'normal') as RayClearanceMode;
      const tangentSide = (node.data.props?.tangentSide ?? 'right') as RayTangentSide;
      const flags = resolveHitOffsetFlags(node);
      const hit = rayProjectTargets(origin, direction, targets, {
        clearance,
        clearanceMode,
        tangentSide,
        selfRadius: flags.includeSelfRadius ? ctx.diameter / 2 : 0,
        includeTargetRebarRadius: flags.includeTargetRadius,
        includeContourCover: flags.includeContourCover,
      });
      return {
        point: hit.point,
        tangent: hit.tangent,
        normal: hit.normal,
      };
    },
  },
  {
    kind: 'point.pick',
    label: '点筛选',
    category: '引用',
    inputs: [{ name: 'points', label: '点列表', type: 'pointList' }],
    getInputs: (node) => {
      const mode = String(node.data.props?.mode ?? 'minX') as PointPickMode;
      const ports: PortDef[] = [{ name: 'points', label: '点列表', type: 'pointList' }];
      if (mode === 'alongDir') {
        ports.push({ name: 'direction', label: '方向', type: 'vector', default: { x: 1, y: 0 } });
      }
      if (mode === 'nearest' || mode === 'farthest') {
        ports.push({ name: 'refPoint', label: '参考点', type: 'point', default: { x: 0, y: 0 } });
      }
      if (
        mode === 'sortXAsc' ||
        mode === 'sortXDesc' ||
        mode === 'sortYAsc' ||
        mode === 'sortYDesc' ||
        mode === 'alongDir'
      ) {
        ports.push({ name: 'index', label: '序号', type: 'number', default: 0 });
      }
      return ports;
    },
    outputs: [
      { name: 'point', label: '选中点', type: 'point' },
      { name: 'sorted', label: '排序列表', type: 'pointList' },
      { name: 'count', label: '数量', type: 'number' },
    ],
    defaultProps: { mode: 'minX' },
    evaluate: (inputs, node) => {
      const list = inputs.points as { points: Vec2[] } | undefined;
      if (!list || !Array.isArray(list.points)) throw new Error('缺少点列表输入');
      if (!list.points.length) throw new NodeError('G09', '点列表为空，没有可筛选的点');
      const mode = String(node.data.props?.mode ?? 'minX') as PointPickMode;
      const pts = [...list.points];

      const cmpNum = (a: number, b: number) => (Math.abs(a - b) <= 1e-6 ? 0 : a - b);

      let sorted = pts;
      let pickIndex = 0;

      if (mode === 'minX' || mode === 'sortXAsc') {
        sorted = pts.sort((a, b) => cmpNum(a.x, b.x) || cmpNum(a.y, b.y));
      } else if (mode === 'maxX' || mode === 'sortXDesc') {
        sorted = pts.sort((a, b) => cmpNum(b.x, a.x) || cmpNum(a.y, b.y));
      } else if (mode === 'minY' || mode === 'sortYAsc') {
        sorted = pts.sort((a, b) => cmpNum(a.y, b.y) || cmpNum(a.x, b.x));
      } else if (mode === 'maxY' || mode === 'sortYDesc') {
        sorted = pts.sort((a, b) => cmpNum(b.y, a.y) || cmpNum(a.x, b.x));
      } else if (mode === 'alongDir') {
        const dir = vectorInput(inputs, 'direction', '方向');
        const l = Math.hypot(dir.x, dir.y);
        if (l < 1e-9) throw new Error('方向向量长度为零');
        const ux = dir.x / l;
        const uy = dir.y / l;
        const px = -uy;
        const py = ux;
        sorted = pts.sort(
          (a, b) =>
            cmpNum(a.x * ux + a.y * uy, b.x * ux + b.y * uy) ||
            cmpNum(a.x * px + a.y * py, b.x * px + b.y * py),
        );
      } else if (mode === 'nearest' || mode === 'farthest') {
        const ref = pointInput(inputs, 'refPoint', '参考点');
        const d2 = (p: Vec2) => (p.x - ref.x) ** 2 + (p.y - ref.y) ** 2;
        sorted = pts.sort((a, b) =>
          mode === 'nearest'
            ? cmpNum(d2(a), d2(b)) || cmpNum(a.x, b.x)
            : cmpNum(d2(b), d2(a)) || cmpNum(a.x, b.x),
        );
      }

      if (
        mode === 'sortXAsc' ||
        mode === 'sortXDesc' ||
        mode === 'sortYAsc' ||
        mode === 'sortYDesc' ||
        mode === 'alongDir'
      ) {
        const rawIdx = Math.floor(numberInput(inputs, 'index', '序号'));
        const resolved = rawIdx < 0 ? sorted.length + rawIdx : rawIdx;
        if (resolved < 0 || resolved >= sorted.length) {
          throw new Error(`点序号越界：${rawIdx}，共 ${sorted.length} 个点`);
        }
        pickIndex = resolved;
      }

      return {
        point: sorted[pickIndex],
        sorted: { points: sorted },
        count: sorted.length,
      };
    },
  },
  {
    kind: 'point.listAt',
    label: '列表中取点',
    category: '引用',
    inputs: [
      { name: 'points', label: '点列表', type: 'pointList' },
      { name: 'index', label: '索引', type: 'number', default: 0 },
    ],
    outputs: [{ name: 'point', label: '点', type: 'point' }],
    evaluate: (inputs) => {
      const list = inputs.points as { points: Vec2[] } | undefined;
      if (!list || !Array.isArray(list.points)) throw new Error('缺少点列表');
      const index = Math.floor(numberInput(inputs, 'index', '索引'));
      if (index < 0 || index >= list.points.length) {
        throw new Error(`点索引越界：${index}，共 ${list.points.length} 个点`);
      }
      return { point: list.points[index] };
    },
  },
  {
    kind: 'rebar.line',
    label: '直筋',
    category: '钢筋',
    inputs: [
      { name: 'p0', label: '起点', type: 'point' },
      { name: 'p1', label: '终点', type: 'point' },
    ],
    outputs: [{ name: 'rebar', label: '钢筋', type: 'rebar' }],
    evaluate: (inputs, node, ctx) => {
      const p0 = pointInput(inputs, 'p0', '起点');
      const p1 = pointInput(inputs, 'p1', '终点');
      const diameter = ctx.diameter;
      if (diameter <= 0) throw new Error('钢筋直径必须大于 0');
      if (dist(p0, p1) < 1e-6) throw new Error('钢筋长度为零');
      const rebar: Rebar = {
        id: '',
        chain: { curves: [{ kind: 'line', p0, p1 }], closed: false },
        diameter,
        sourceNodeId: node.id,
      };
      return { rebar };
    },
  },
  {
    kind: 'rebar.arc3p',
    label: '圆弧筋',
    category: '钢筋',
    inputs: [
      { name: 'p0', label: '起点', type: 'point' },
      { name: 'p1', label: '弧上点', type: 'point' },
      { name: 'p2', label: '终点', type: 'point' },
    ],
    outputs: [{ name: 'rebar', label: '钢筋', type: 'rebar' }],
    evaluate: (inputs, node, ctx) => {
      const diameter = ctx.diameter;
      if (diameter <= 0) throw new Error('钢筋直径必须大于 0');
      const arc = arcFrom3Points(
        pointInput(inputs, 'p0', '起点'),
        pointInput(inputs, 'p1', '弧上点'),
        pointInput(inputs, 'p2', '终点'),
      );
      const rebar: Rebar = {
        id: '',
        chain: { curves: [arc], closed: false },
        diameter,
        sourceNodeId: node.id,
      };
      return { rebar };
    },
  },
  {
    kind: 'rebar.chain',
    label: '钢筋路径',
    category: '钢筋',
    inputs: [
      { name: 'path', label: '路径', type: 'chain' },
      { name: 'closed', label: '闭合', type: 'boolean', default: false },
    ],
    outputs: [{ name: 'rebar', label: '钢筋', type: 'rebar' }],
    evaluate: (inputs, node, ctx) => {
      const path = inputs.path as Chain | Loop | undefined;
      if (!path || !Array.isArray((path as any).curves)) throw new Error('缺少路径输入');
      const diameter = ctx.diameter;
      if (diameter <= 0) throw new Error('钢筋直径必须大于 0');
      const pathClosed = Boolean((path as any).closed);
      const closed = pathClosed || Boolean(inputs.closed);
      const chain: Chain = {
        curves: (path as any).curves as Curve[],
        closed,
      };
      if (closed && !isChainContinuous({ ...chain, closed: true }, 0.05)) {
        throw new Error('闭合钢筋路径首尾不接');
      }
      if (!isChainContinuous(chain, 0.05)) throw new Error('钢筋路径不连续');
      if (chainLength(chain) < 1e-6) throw new Error('钢筋长度为零');
      const rebar: Rebar = { id: '', chain, diameter, sourceNodeId: node.id };
      return { rebar };
    },
  },
  {
    kind: 'rebar.group',
    label: '钢筋组',
    category: '钢筋',
    inputs: [{ name: 'rebars', label: '钢筋', type: 'rebarList', variadic: true }],
    outputs: [{ name: 'rebars', label: '钢筋列表', type: 'rebarList' }],
    evaluate: (inputs, node) => {
      const raw = asList(
        inputs.rebars as Rebar | RebarPath | Array<Rebar | RebarPath> | undefined,
      );
      const rebars = raw
        .flatMap((r) => (Array.isArray(r) ? r : [r]))
        .map((r) => normalizeRebarEntry(r, node.id));
      return { rebars };
    },
  },
  {
    kind: 'rebar.array',
    label: '线性阵列',
    category: '钢筋',
    inputs: [
      { name: 'rebars', label: '钢筋', type: 'rebarList' },
      { name: 'dx', label: 'X 间距', type: 'number', default: 100 },
      { name: 'dy', label: 'Y 间距', type: 'number', default: 0 },
      { name: 'count', label: '数量', type: 'number', default: 2 },
    ],
    outputs: [{ name: 'rebars', label: '钢筋列表', type: 'rebarList' }],
    evaluate: (inputs) => {
      const source = rebarListInput(inputs, 'rebars', '钢筋');
      const dx = numberInput(inputs, 'dx', 'X 间距');
      const dy = numberInput(inputs, 'dy', 'Y 间距');
      const count = Math.floor(numberInput(inputs, 'count', '数量'));
      if (count < 1) throw new Error('阵列数量至少为 1');
      const out: Rebar[] = [];
      for (let k = 0; k < count; k++) {
        const offset = { x: dx * k, y: dy * k };
        for (const r of source) {
          out.push({
            ...r,
            id: '',
            chain: translateChain(r.chain, offset),
            index: out.length,
          });
        }
      }
      return { rebars: out };
    },
  },
  {
    kind: 'rebar.meshLongitudinal',
    label: '纵向钢筋',
    category: '钢筋',
    inputs: [
      { name: 'xs', label: 'X 坐标组', type: 'numberList' },
      { name: 'contour', label: '轮廓', type: 'loop' },
    ],
    outputs: [{ name: 'rebars', label: '钢筋列表', type: 'rebarList' }],
    evaluate: (inputs, node, ctx) => {
      const xs = numberListInput(inputs, 'xs', 'X 坐标组');
      const contour = loopInput(inputs, 'contour', '轮廓');
      const diameter = ctx.diameter;
      if (diameter <= 0) throw new Error('钢筋直径必须大于 0');
      const rebars: Rebar[] = [];
      for (const x of xs) {
        for (const seg of loopChords(contour, 'x', x)) {
          rebars.push({
            id: '',
            chain: { curves: [{ kind: 'line', p0: seg.p0, p1: seg.p1 }], closed: false },
            diameter,
            sourceNodeId: node.id,
          });
        }
      }
      return { rebars };
    },
  },
  {
    kind: 'rebar.meshTransverse',
    label: '横向钢筋',
    category: '钢筋',
    inputs: [
      { name: 'ys', label: 'Y 坐标组', type: 'numberList' },
      { name: 'contour', label: '轮廓', type: 'loop' },
    ],
    outputs: [{ name: 'rebars', label: '钢筋列表', type: 'rebarList' }],
    evaluate: (inputs, node, ctx) => {
      const ys = numberListInput(inputs, 'ys', 'Y 坐标组');
      const contour = loopInput(inputs, 'contour', '轮廓');
      const diameter = ctx.diameter;
      if (diameter <= 0) throw new Error('钢筋直径必须大于 0');
      const rebars: Rebar[] = [];
      for (const y of ys) {
        for (const seg of loopChords(contour, 'y', y)) {
          rebars.push({
            id: '',
            chain: { curves: [{ kind: 'line', p0: seg.p0, p1: seg.p1 }], closed: false },
            diameter,
            sourceNodeId: node.id,
          });
        }
      }
      return { rebars };
    },
  },
  {
    kind: 'rebar.mirror',
    label: '镜像',
    category: '钢筋',
    inputs: [
      { name: 'rebars', label: '钢筋', type: 'rebarList' },
      { name: 'axisP0', label: '轴线起点', type: 'point' },
      { name: 'axisP1', label: '轴线终点', type: 'point' },
    ],
    outputs: [{ name: 'rebars', label: '钢筋列表', type: 'rebarList' }],
    evaluate: (inputs) => {
      const source = rebarListInput(inputs, 'rebars', '钢筋');
      const a = pointInput(inputs, 'axisP0', '轴线起点');
      const b = pointInput(inputs, 'axisP1', '轴线终点');
      if (dist(a, b) < 1e-6) throw new Error('镜像轴线长度为零');
      return {
        rebars: source.map((r, i) => ({
          ...r,
          id: '',
          chain: mirrorChain(r.chain, a, b),
          index: i,
        })),
        _mirrorAxis: { p0: { x: a.x, y: a.y }, p1: { x: b.x, y: b.y } },
      };
    },
  },
  {
    kind: 'seg.start',
    label: '路径起点',
    category: '钢筋段落',
    inputs: [
      { name: 'origin', label: '起点', type: 'point', default: { x: 0, y: 0 } },
      { name: 'angle', label: '起始角(°)', type: 'number', default: 0 },
      { name: 'bendRadius', label: '弯弧半径', type: 'number', default: 40 },
    ],
    getInputs: (node) => {
      const dirMode = String(node.data.props?.dirMode ?? 'angle');
      const dirPort: PortDef =
        dirMode === 'vector'
          ? { name: 'direction', label: '初始方向', type: 'vector', default: { x: 1, y: 0 } }
          : { name: 'angle', label: '起始角(°)', type: 'number', default: 0 };
      return [
        { name: 'origin', label: '起点', type: 'point', default: { x: 0, y: 0 } },
        dirPort,
        { name: 'bendRadius', label: '弯弧半径', type: 'number', default: 40 },
      ];
    },
    outputs: [
      { name: 'path', label: '路径', type: 'rebarPath' },
      { name: 'endPoint', label: '末端点', type: 'point' },
    ],
    defaultProps: { dirMode: 'angle' },
    evaluate: (inputs, node, ctx) => {
      const origin = pointInput(inputs, 'origin', '起点');
      const diameter = ctx.diameter;
      const bendRadius = numberInput(inputs, 'bendRadius', '弯弧半径');
      const dirMode = String(node.data.props?.dirMode ?? 'angle');
      const path =
        dirMode === 'vector'
          ? startRebarPath({
              origin,
              direction: vectorInput(inputs, 'direction', '初始方向'),
              diameter,
              bendRadius,
            })
          : startRebarPath({
              origin,
              angleDeg: numberInput(inputs, 'angle', '起始角'),
              diameter,
              bendRadius,
            });
      return { path, endPoint: path.endPoint };
    },
  },
  {
    kind: 'seg.straight',
    label: '直线段',
    category: '钢筋段落',
    inputs: [
      { name: 'path', label: '路径', type: 'rebarPath' },
      { name: 'turnAngle', label: '转角(°)', type: 'number', default: 0 },
      { name: 'length', label: '长度', type: 'number', default: 500 },
    ],
    getInputs: (node) => {
      const mode = String(node.data.props?.mode ?? 'length') as StraightMode;
      const base: PortDef[] = [{ name: 'path', label: '路径', type: 'rebarPath' }];
      if (mode === 'toPoint') {
        return [...base, { name: 'target', label: '目标点', type: 'point' }];
      }
      if (mode === 'hit') {
        return [
          ...base,
          { name: 'turnAngle', label: '转角(°)', type: 'number', default: 0 },
          { name: 'geometry', label: '目标几何', type: 'geometry', variadic: true },
          { name: 'clearance', label: '净距/退距', type: 'number', default: 0 },
        ];
      }
      if (mode === 'alignX') {
        return [
          ...base,
          { name: 'turnAngle', label: '转角(°)', type: 'number', default: 0 },
          { name: 'targetX', label: '目标 X', type: 'number', default: 0 },
        ];
      }
      if (mode === 'alignY') {
        return [
          ...base,
          { name: 'turnAngle', label: '转角(°)', type: 'number', default: 0 },
          { name: 'targetY', label: '目标 Y', type: 'number', default: 0 },
        ];
      }
      return [
        ...base,
        { name: 'turnAngle', label: '转角(°)', type: 'number', default: 0 },
        { name: 'length', label: '长度', type: 'number', default: 500 },
      ];
    },
    outputs: [
      { name: 'path', label: '路径', type: 'rebarPath' },
      { name: 'endPoint', label: '末端点', type: 'point' },
    ],
    defaultProps: {
      mode: 'length',
      clearanceMode: 'normal',
      afterHitTangent: 'keep',
      includeSelfRadius: true,
      includeTargetRadius: true,
      includeContourCover: true,
    },
    evaluate: (inputs, node) => {
      const path = rebarPathInput(inputs, 'path', '路径');
      const mode = String(node.data.props?.mode ?? 'length') as StraightMode;
      const clearanceMode = String(node.data.props?.clearanceMode ?? 'normal') as RayClearanceMode;
      const afterHitTangent = String(
        node.data.props?.afterHitTangent ?? 'keep',
      ) as AfterHitTangentMode;
      const flags = mode === 'hit' ? resolveHitOffsetFlags(node) : undefined;
      const next = appendStraightSegment(path, {
        mode,
        turnAngle: mode === 'toPoint' ? 0 : numberInput(inputs, 'turnAngle', '转角'),
        length: mode === 'length' ? numberInput(inputs, 'length', '长度') : undefined,
        target: mode === 'toPoint' ? pointInput(inputs, 'target', '目标点') : undefined,
        geometry: mode === 'hit' ? asList(inputs.geometry as Geometry | Geometry[] | undefined) : undefined,
        clearance: mode === 'hit' ? numberInput(inputs, 'clearance', '净距/退距') : undefined,
        includeSelfRadius: flags?.includeSelfRadius,
        includeTargetRadius: flags?.includeTargetRadius,
        includeContourCover: flags?.includeContourCover,
        clearanceMode,
        afterHitTangent,
        targetX: mode === 'alignX' ? numberInput(inputs, 'targetX', '目标 X') : undefined,
        targetY: mode === 'alignY' ? numberInput(inputs, 'targetY', '目标 Y') : undefined,
      });
      return { path: next, endPoint: next.endPoint };
    },
  },
  {
    kind: 'seg.crank',
    label: '弯起段',
    category: '钢筋段落',
    inputs: [
      { name: 'path', label: '路径', type: 'rebarPath' },
      { name: 'angle', label: '弯起角(°)', type: 'number', default: 45 },
      { name: 'height', label: '抬升高度', type: 'number', default: 300 },
      { name: 'topLength', label: '顶平段长', type: 'number', default: 600 },
    ],
    outputs: [
      { name: 'path', label: '路径', type: 'rebarPath' },
      { name: 'endPoint', label: '末端点', type: 'point' },
    ],
    defaultProps: { pattern: 'hat', side: 'left' },
    evaluate: (inputs, node) => {
      const path = rebarPathInput(inputs, 'path', '路径');
      const pattern = String(node.data.props?.pattern ?? 'hat') as CrankPattern;
      const side = String(node.data.props?.side ?? 'left') as TurnSide;
      const next = appendCrankSegment(path, {
        pattern,
        side,
        angleDeg: numberInput(inputs, 'angle', '弯起角'),
        height: numberInput(inputs, 'height', '抬升高度'),
        topLength: numberInput(inputs, 'topLength', '顶平段长'),
      });
      return { path: next, endPoint: next.endPoint };
    },
  },
  {
    kind: 'seg.arc',
    label: '圆弧段',
    category: '钢筋段落',
    inputs: [
      { name: 'path', label: '路径', type: 'rebarPath' },
      { name: 'radius', label: '半径', type: 'number', default: 200 },
      { name: 'sweepAngle', label: '圆心角(°)', type: 'number', default: 90 },
    ],
    getInputs: (node) => {
      const mode = String(node.data.props?.mode ?? 'tangent') as ArcSegmentMode;
      const base: PortDef[] = [{ name: 'path', label: '路径', type: 'rebarPath' }];
      if (mode === 'chordSagitta') {
        return [
          ...base,
          { name: 'chord', label: '弦长', type: 'number', default: 1000 },
          { name: 'sagitta', label: '矢高', type: 'number', default: 100 },
        ];
      }
      if (mode === 'threePoint') {
        return [
          ...base,
          { name: 'midPoint', label: '弧上点', type: 'point' },
          { name: 'endPoint', label: '终点', type: 'point' },
        ];
      }
      return [
        ...base,
        { name: 'radius', label: '半径', type: 'number', default: 200 },
        { name: 'sweepAngle', label: '圆心角(°)', type: 'number', default: 90 },
      ];
    },
    outputs: [
      { name: 'path', label: '路径', type: 'rebarPath' },
      { name: 'endPoint', label: '末端点', type: 'point' },
    ],
    defaultProps: { mode: 'tangent', side: 'left' },
    evaluate: (inputs, node) => {
      const path = rebarPathInput(inputs, 'path', '路径');
      const mode = String(node.data.props?.mode ?? 'tangent') as ArcSegmentMode;
      const side = String(node.data.props?.side ?? 'left') as TurnSide;
      const next = appendArcSegment(path, {
        mode,
        side,
        radius: mode === 'tangent' ? numberInput(inputs, 'radius', '半径') : undefined,
        sweepAngle: mode === 'tangent' ? numberInput(inputs, 'sweepAngle', '圆心角') : undefined,
        chord: mode === 'chordSagitta' ? numberInput(inputs, 'chord', '弦长') : undefined,
        sagitta: mode === 'chordSagitta' ? numberInput(inputs, 'sagitta', '矢高') : undefined,
        midPoint: mode === 'threePoint' ? pointInput(inputs, 'midPoint', '弧上点') : undefined,
        endPoint: mode === 'threePoint' ? pointInput(inputs, 'endPoint', '终点') : undefined,
      });
      return { path: next, endPoint: next.endPoint };
    },
  },
  {
    kind: 'seg.hook',
    label: '标准弯钩',
    category: '钢筋段落',
    inputs: [
      { name: 'path', label: '路径', type: 'rebarPath' },
      { name: 'straightLength', label: '平直段(0=自动)', type: 'number', default: 0 },
      { name: 'hookRadius', label: '弯弧半径(0=自动)', type: 'number', default: 0 },
    ],
    outputs: [{ name: 'path', label: '路径', type: 'rebarPath' }],
    defaultProps: { hookType: '180', position: 'both', side: 'left' },
    evaluate: (inputs, node) => {
      const path = rebarPathInput(inputs, 'path', '路径');
      const hookType = String(node.data.props?.hookType ?? '180') as HookType;
      const position = String(node.data.props?.position ?? 'both') as HookPosition;
      const side = String(node.data.props?.side ?? 'left') as TurnSide;
      const next = applyStandardHook(path, {
        hookType,
        position,
        side,
        straightLength: numberInput(inputs, 'straightLength', '平直段长度'),
        hookRadius: numberInput(inputs, 'hookRadius', '弯弧半径'),
      });
      return { path: next };
    },
  },
  {
    kind: 'seg.mirrorComplete',
    label: '对称补全',
    category: '钢筋段落',
    inputs: [
      { name: 'path', label: '路径', type: 'rebarPath' },
      { name: 'axisX', label: '对称轴 X', type: 'number', default: 0 },
    ],
    getInputs: (node) => {
      const axisMode = String(node.data.props?.axisMode ?? 'vertical') as MirrorAxisMode;
      const base: PortDef[] = [{ name: 'path', label: '路径', type: 'rebarPath' }];
      if (axisMode === 'horizontal') {
        return [...base, { name: 'axisY', label: '对称轴 Y', type: 'number', default: 0 }];
      }
      if (axisMode === 'twoPoints') {
        return [
          ...base,
          { name: 'axisP0', label: '轴起点', type: 'point' },
          { name: 'axisP1', label: '轴终点', type: 'point' },
        ];
      }
      return [...base, { name: 'axisX', label: '对称轴 X', type: 'number', default: 0 }];
    },
    outputs: [{ name: 'path', label: '路径', type: 'rebarPath' }],
    defaultProps: { axisMode: 'vertical', joinAt: 'start' },
    evaluate: (inputs, node) => {
      const path = rebarPathInput(inputs, 'path', '路径');
      const axisMode = String(node.data.props?.axisMode ?? 'vertical') as MirrorAxisMode;
      const joinAt = String(node.data.props?.joinAt ?? 'start') as MirrorJoinAt;
      const next = mirrorCompletePath(path, {
        axisMode,
        joinAt,
        axisX: axisMode === 'vertical' ? numberInput(inputs, 'axisX', '对称轴 X') : undefined,
        axisY: axisMode === 'horizontal' ? numberInput(inputs, 'axisY', '对称轴 Y') : undefined,
        axisP0: axisMode === 'twoPoints' ? pointInput(inputs, 'axisP0', '轴起点') : undefined,
        axisP1: axisMode === 'twoPoints' ? pointInput(inputs, 'axisP1', '轴终点') : undefined,
      });
      return { path: next };
    },
  },
  {
    kind: 'seg.close',
    label: '闭合收口',
    category: '钢筋段落',
    inputs: [{ name: 'path', label: '路径', type: 'rebarPath' }],
    getInputs: (node) => {
      const closeType = String(node.data.props?.closeType ?? 'direct') as CloseType;
      const base: PortDef[] = [{ name: 'path', label: '路径', type: 'rebarPath' }];
      if (closeType === 'hook135') {
        return [
          ...base,
          { name: 'hookLength', label: '弯钩长(0=自动)', type: 'number', default: 0 },
        ];
      }
      if (closeType === 'crossOverlap') {
        return [...base, { name: 'overlapLength', label: '出头长度', type: 'number', default: 100 }];
      }
      return base;
    },
    outputs: [{ name: 'path', label: '路径', type: 'rebarPath' }],
    defaultProps: { closeType: 'direct', hookSide: 'inward' },
    evaluate: (inputs, node) => {
      const path = rebarPathInput(inputs, 'path', '路径');
      const closeType = String(node.data.props?.closeType ?? 'direct') as CloseType;
      const hookSide = String(node.data.props?.hookSide ?? 'inward') as 'inward' | 'outward';
      const next = closeRebarPath(path, {
        closeType,
        hookSide,
        hookLength: closeType === 'hook135' ? numberInput(inputs, 'hookLength', '弯钩长') : undefined,
        overlapLength:
          closeType === 'crossOverlap' ? numberInput(inputs, 'overlapLength', '出头长度') : undefined,
      });
      return { path: next };
    },
  },
  {
    kind: 'seg.stirrup',
    label: '轮廓箍筋',
    category: '钢筋段落',
    inputs: [
      { name: 'contour', label: '轮廓', type: 'loop' },
      { name: 'cover', label: '保护层', type: 'number', default: 40 },
      { name: 'bendRadius', label: '弯折圆角', type: 'number', default: 30 },
      { name: 'hookLength', label: '弯钩/脚长', type: 'number', default: 75 },
      { name: 'cornerIndex', label: '接头索引', type: 'number', default: 0 },
    ],
    getInputs: (node) => {
      const jointType = String(node.data.props?.jointType ?? 'hook135') as StirrupJointType;
      const base: PortDef[] = [
        { name: 'contour', label: '轮廓', type: 'loop' },
        { name: 'cover', label: '保护层', type: 'number', default: 40 },
        { name: 'bendRadius', label: '弯折圆角', type: 'number', default: 30 },
      ];
      if (jointType === 'closed') return base;
      return [
        ...base,
        {
          name: 'hookLength',
          label: jointType === 'crossOverlap' ? '出头长度' : '弯钩/脚长',
          type: 'number',
          default: 75,
        },
        { name: 'cornerIndex', label: '接头索引', type: 'number', default: 0 },
      ];
    },
    outputs: [
      { name: 'rebar', label: '钢筋', type: 'rebar' },
      { name: 'path', label: '路径', type: 'rebarPath' },
    ],
    defaultProps: { jointType: 'hook135' },
    evaluate: (inputs, node, ctx) => {
      const contour = loopInput(inputs, 'contour', '轮廓');
      const cover = numberInput(inputs, 'cover', '保护层');
      const diameter = ctx.diameter;
      const bendRadius = numberInput(inputs, 'bendRadius', '弯折圆角');
      const jointType = String(node.data.props?.jointType ?? 'hook135') as StirrupJointType;
      const hookLength =
        jointType === 'closed' ? 0 : numberInput(inputs, 'hookLength', '弯钩/脚长');
      const cornerIndex =
        jointType === 'closed' ? 0 : numberInput(inputs, 'cornerIndex', '接头索引');
      return buildStirrupFromLoop({
        contour,
        cover,
        diameter,
        bendRadius,
        jointType,
        hookLength,
        cornerIndex,
        sourceNodeId: node.id,
      });
    },
  },
  {
    kind: 'seg.startOnEdge',
    label: '贴边起笔',
    category: '钢筋段落',
    inputs: [
      { name: 'contour', label: '轮廓', type: 'loop' },
      { name: 'cover', label: '保护层', type: 'number', default: 40 },
      { name: 'edgeIndex', label: '边索引', type: 'number', default: 0 },
      { name: 'startOffset', label: '距起端距离', type: 'number', default: 0 },
      { name: 'bendRadius', label: '弯弧半径', type: 'number', default: 40 },
    ],
    getInputs: (node) => {
      const offsetMode = String(node.data.props?.offsetMode ?? 'distance') as EdgeOffsetMode;
      return [
        { name: 'contour', label: '轮廓', type: 'loop' },
        { name: 'cover', label: '保护层', type: 'number', default: 40 },
        { name: 'edgeIndex', label: '边索引', type: 'number', default: 0 },
        {
          name: 'startOffset',
          label: offsetMode === 'ratio' ? '起笔比例(0~1)' : '距起端距离',
          type: 'number',
          default: 0,
        },
        { name: 'bendRadius', label: '弯弧半径', type: 'number', default: 40 },
      ];
    },
    outputs: [
      { name: 'path', label: '路径', type: 'rebarPath' },
      { name: 'endPoint', label: '末端点', type: 'point' },
      { name: 'tangent', label: '切向', type: 'vector' },
    ],
    defaultProps: { direction: 'ccw', offsetMode: 'distance' },
    evaluate: (inputs, node, ctx) => {
      const contour = loopInput(inputs, 'contour', '轮廓');
      const direction = String(node.data.props?.direction ?? 'ccw') as EdgeDirection;
      const offsetMode = String(node.data.props?.offsetMode ?? 'distance') as EdgeOffsetMode;
      return startRebarPathOnEdge({
        contour,
        cover: numberInput(inputs, 'cover', '保护层'),
        edgeIndex: numberInput(inputs, 'edgeIndex', '边索引'),
        direction,
        offsetMode,
        startOffset: numberInput(inputs, 'startOffset', offsetMode === 'ratio' ? '起笔比例' : '距起端距离'),
        diameter: ctx.diameter,
        bendRadius: numberInput(inputs, 'bendRadius', '弯弧半径'),
      });
    },
  },
  {
    kind: 'seg.followEdge',
    label: '沿轮廓贴边段',
    category: '钢筋段落',
    inputs: [
      { name: 'path', label: '路径', type: 'rebarPath' },
      { name: 'contour', label: '轮廓', type: 'loop' },
      { name: 'cover', label: '保护层', type: 'number', default: 40 },
      { name: 'edgeCount', label: '走过边数', type: 'number', default: 2 },
      { name: 'endTrim', label: '末边退距', type: 'number', default: 0 },
    ],
    getInputs: (node) => {
      const stopMode = String(node.data.props?.stopMode ?? 'edges') as FollowStopMode;
      const base: PortDef[] = [
        { name: 'path', label: '路径', type: 'rebarPath' },
        { name: 'contour', label: '轮廓', type: 'loop' },
        { name: 'cover', label: '保护层', type: 'number', default: 40 },
      ];
      if (stopMode === 'distance') {
        return [...base, { name: 'distance', label: '沿边长度', type: 'number', default: 1000 }];
      }
      if (stopMode === 'toPoint') {
        return [...base, { name: 'target', label: '目标点', type: 'point' }];
      }
      return [
        ...base,
        { name: 'edgeCount', label: '走过边数', type: 'number', default: 2 },
        { name: 'endTrim', label: '末边退距', type: 'number', default: 0 },
      ];
    },
    outputs: [
      { name: 'path', label: '路径', type: 'rebarPath' },
      { name: 'endPoint', label: '末端点', type: 'point' },
    ],
    defaultProps: { direction: 'ccw', stopMode: 'edges' },
    evaluate: (inputs, node) => {
      const path = rebarPathInput(inputs, 'path', '路径');
      const contour = loopInput(inputs, 'contour', '轮廓');
      const direction = String(node.data.props?.direction ?? 'ccw') as EdgeDirection;
      const stopMode = String(node.data.props?.stopMode ?? 'edges') as FollowStopMode;
      const next = followContourEdge(path, {
        contour,
        cover: numberInput(inputs, 'cover', '保护层'),
        direction,
        stopMode,
        edgeCount: stopMode === 'edges' ? numberInput(inputs, 'edgeCount', '走过边数') : undefined,
        endTrim: stopMode === 'edges' ? numberInput(inputs, 'endTrim', '末边退距') : undefined,
        distance: stopMode === 'distance' ? numberInput(inputs, 'distance', '沿边长度') : undefined,
        target: stopMode === 'toPoint' ? pointInput(inputs, 'target', '目标点') : undefined,
      });
      return { path: next, endPoint: next.endPoint };
    },
  },
  {
    kind: 'seg.detour',
    label: '避让凹槽段',
    category: '钢筋段落',
    inputs: [
      { name: 'path', label: '路径', type: 'rebarPath' },
      { name: 'width', label: '避让总宽', type: 'number', default: 240 },
      { name: 'depth', label: '侧移深度', type: 'number', default: 60 },
      { name: 'angle', label: '过渡斜角(°)', type: 'number', default: 45 },
      { name: 'leadIn', label: '前导直段', type: 'number', default: 0 },
    ],
    getInputs: (node) => {
      const shape = String(node.data.props?.shape ?? 'trapezoid') as DetourShape;
      const base: PortDef[] = [
        { name: 'path', label: '路径', type: 'rebarPath' },
        { name: 'width', label: '避让总宽', type: 'number', default: 240 },
        { name: 'depth', label: '侧移深度', type: 'number', default: 60 },
      ];
      if (shape === 'arc') {
        return [...base, { name: 'leadIn', label: '前导直段', type: 'number', default: 0 }];
      }
      return [
        ...base,
        { name: 'angle', label: '过渡斜角(°)', type: 'number', default: 45 },
        { name: 'leadIn', label: '前导直段', type: 'number', default: 0 },
      ];
    },
    outputs: [
      { name: 'path', label: '路径', type: 'rebarPath' },
      { name: 'endPoint', label: '末端点', type: 'point' },
    ],
    defaultProps: { shape: 'trapezoid', side: 'right' },
    evaluate: (inputs, node) => {
      const path = rebarPathInput(inputs, 'path', '路径');
      const shape = String(node.data.props?.shape ?? 'trapezoid') as DetourShape;
      const side = String(node.data.props?.side ?? 'right') as TurnSide;
      const next = appendDetourSegment(path, {
        shape,
        side,
        width: numberInput(inputs, 'width', '避让总宽'),
        depth: numberInput(inputs, 'depth', '侧移深度'),
        angleDeg: shape === 'trapezoid' ? numberInput(inputs, 'angle', '过渡斜角') : undefined,
        leadIn: numberInput(inputs, 'leadIn', '前导直段'),
      });
      return { path: next, endPoint: next.endPoint };
    },
  },
  {
    kind: 'seg.nestedArray',
    label: '偏移嵌套阵列',
    category: '钢筋段落',
    inputs: [
      { name: 'rebars', label: '钢筋 / 路径', type: 'rebarList' },
      { name: 'layerSpacing', label: '层间距', type: 'number', default: 50 },
      { name: 'count', label: '层数', type: 'number', default: 3 },
      { name: 'endTrimStep', label: '逐层端缩', type: 'number', default: 0 },
    ],
    outputs: [{ name: 'rebars', label: '钢筋列表', type: 'rebarList' }],
    defaultProps: { side: 'right' },
    evaluate: (inputs, node) => {
      const source = rebarListInput(inputs, 'rebars', '钢筋', node.id);
      const side = String(node.data.props?.side ?? 'right') as TurnSide;
      const rebars = buildNestedOffsetArray({
        source,
        layerSpacing: numberInput(inputs, 'layerSpacing', '层间距'),
        count: numberInput(inputs, 'count', '层数'),
        endTrimStep: numberInput(inputs, 'endTrimStep', '逐层端缩'),
        side,
        sourceNodeId: node.id,
      });
      return { rebars };
    },
  },
  {
    kind: 'seg.segmentedArray',
    label: '分段间距阵列',
    category: '钢筋段落',
    inputs: [
      { name: 'rebars', label: '钢筋 / 路径', type: 'rebarList' },
      { name: 'angle', label: '排布角(°)', type: 'number', default: 0 },
      { name: 'startOffset', label: '起始端距', type: 'number', default: 0 },
    ],
    getInputs: (node) => {
      const dirMode = String(node.data.props?.dirMode ?? 'angle');
      const dirPort: PortDef =
        dirMode === 'vector'
          ? { name: 'direction', label: '排布方向', type: 'vector', default: { x: 1, y: 0 } }
          : { name: 'angle', label: '排布角(°)', type: 'number', default: 0 };
      return [
        { name: 'rebars', label: '钢筋 / 路径', type: 'rebarList' },
        dirPort,
        { name: 'startOffset', label: '起始端距', type: 'number', default: 0 },
      ];
    },
    outputs: [
      { name: 'rebars', label: '钢筋列表', type: 'rebarList' },
      { name: 'count', label: '总道数', type: 'number' },
      { name: 'totalSpan', label: '总跨度', type: 'number' },
    ],
    defaultProps: {
      spec: '5*100 + 10*150 + 5*100',
      symmetric: false,
      dirMode: 'angle',
    },
    evaluate: (inputs, node) => {
      const source = rebarListInput(inputs, 'rebars', '钢筋', node.id);
      const spec = String(node.data.props?.spec ?? '');
      const symmetric = Boolean(node.data.props?.symmetric);
      const dirMode = String(node.data.props?.dirMode ?? 'angle');
      const startOffset = numberInput(inputs, 'startOffset', '起始端距');
      return buildSegmentedArray({
        source,
        spec,
        symmetric,
        startOffset,
        angleDeg: dirMode === 'vector' ? undefined : numberInput(inputs, 'angle', '排布角'),
        direction: dirMode === 'vector' ? vectorInput(inputs, 'direction', '排布方向') : undefined,
        sourceNodeId: node.id,
      });
    },
  },
  {
    kind: 'seg.tangentBend',
    label: '贴靠弯弧段',
    category: '钢筋段落',
    inputs: [
      { name: 'path', label: '路径', type: 'rebarPath' },
      { name: 'geometry', label: '目标几何', type: 'geometry', variadic: true },
      { name: 'turnAngle', label: '来向转角(°)', type: 'number', default: 0 },
      { name: 'clearance', label: '额外净距', type: 'number', default: 0 },
      { name: 'bendRadius', label: '弯弧半径(0=继承)', type: 'number', default: 0 },
      { name: 'contactLength', label: '贴靠平段长', type: 'number', default: 0 },
    ],
    getInputs: (node) => {
      const exitMode = String(node.data.props?.exitMode ?? 'symmetric') as TangentBendExitMode;
      const base: PortDef[] = [
        { name: 'path', label: '路径', type: 'rebarPath' },
        { name: 'geometry', label: '目标几何', type: 'geometry', variadic: true },
        { name: 'turnAngle', label: '来向转角(°)', type: 'number', default: 0 },
        { name: 'clearance', label: '额外净距', type: 'number', default: 0 },
        { name: 'bendRadius', label: '弯弧半径(0=继承)', type: 'number', default: 0 },
        { name: 'contactLength', label: '贴靠平段长', type: 'number', default: 0 },
      ];
      if (exitMode === 'angle') {
        return [...base, { name: 'exitAngle', label: '折离角(°)', type: 'number', default: 45 }];
      }
      return base;
    },
    outputs: [
      { name: 'path', label: '路径', type: 'rebarPath' },
      { name: 'touchPoint', label: '贴靠点', type: 'point' },
      { name: 'endPoint', label: '末端点', type: 'point' },
    ],
    defaultProps: {
      exitMode: 'symmetric',
      tangentSide: 'alongRay',
      includeSelfRadius: true,
      includeTargetRadius: true,
      includeContourCover: true,
    },
    evaluate: (inputs, node) => {
      const path = rebarPathInput(inputs, 'path', '路径');
      const geometry = asList(inputs.geometry as Geometry | Geometry[] | undefined);
      const exitMode = String(node.data.props?.exitMode ?? 'symmetric') as TangentBendExitMode;
      const tangentSide = String(node.data.props?.tangentSide ?? 'alongRay') as RayTangentSide;
      const flags = resolveHitOffsetFlags(node);
      return appendTangentBendSegment(path, {
        geometry,
        turnAngle: numberInput(inputs, 'turnAngle', '来向转角'),
        clearance: numberInput(inputs, 'clearance', '额外净距'),
        includeSelfRadius: flags.includeSelfRadius,
        includeTargetRadius: flags.includeTargetRadius,
        includeContourCover: flags.includeContourCover,
        bendRadius: numberInput(inputs, 'bendRadius', '弯弧半径'),
        contactLength: numberInput(inputs, 'contactLength', '贴靠平段长'),
        exitMode,
        exitAngle: exitMode === 'angle' ? numberInput(inputs, 'exitAngle', '折离角') : undefined,
        tangentSide,
      });
    },
  },
  {
    kind: 'seg.joinPaths',
    label: '路径合并',
    category: '钢筋段落',
    inputs: [
      { name: 'pathA', label: '路径 A', type: 'rebarPath' },
      { name: 'pathB', label: '路径 B', type: 'rebarPath' },
    ],
    outputs: [{ name: 'path', label: '合并路径', type: 'rebarPath' }],
    defaultProps: { mode: 'auto' },
    evaluate: (inputs, node) => {
      const pathA = rebarPathInput(inputs, 'pathA', '路径 A');
      const pathB = rebarPathInput(inputs, 'pathB', '路径 B');
      const mode = String(node.data.props?.mode ?? 'auto') as JoinPathsMode;
      return { path: joinRebarPaths(pathA, pathB, mode) };
    },
  },
  {
    kind: 'output.rebar',
    label: '钢筋组输出',
    category: '输出',
    inputs: [{ name: 'rebars', label: '钢筋列表', type: 'rebarList' }],
    outputs: [{ name: 'result', label: '结果', type: 'rebarList' }],
    evaluate: (inputs, node, ctx) => {
      const source = rebarListInput(inputs, 'rebars', '钢筋', node.id);
      const rebars = source.map((r, i) => ({
        ...r,
        diameter: ctx.diameter,
        id: `${ctx.item.id}:${node.id}:${i}`,
        index: i,
        sourceNodeId: r.sourceNodeId ?? node.id,
      }));
      return { result: rebars };
    },
  },
];

export const NODE_DEFS: Record<string, NodeDef> = Object.fromEntries(
  NODE_LIST.map((d) => [d.kind, d]),
);

export function getNodeDef(kind: string): NodeDef | undefined {
  return NODE_DEFS[kind];
}

export function getNodeInputs(def: NodeDef, node?: GraphNode): PortDef[] {
  return def.getInputs && node ? def.getInputs(node) : def.inputs;
}

export function canConnect(sourceType: ValueType, targetType: ValueType): boolean {
  if (sourceType === 'any' || targetType === 'any') return true;
  if (sourceType === targetType) return true;
  if (sourceType === 'loop' && targetType === 'chain') return true;
  if (sourceType === 'number' && targetType === 'numberList') return true;
  if (sourceType === 'rebar' && targetType === 'rebarList') return true;
  if (
    sourceType === 'rebarPath' &&
    ['rebar', 'rebarList', 'chain'].includes(targetType)
  ) {
    return true;
  }
  if (
    targetType === 'geometry' &&
    ['construction', 'loop', 'chain', 'curve', 'rebar', 'rebarList', 'rebarPath'].includes(
      sourceType,
    )
  ) {
    return true;
  }
  return false;
}

export function nodesForItem(kind: 'construction' | 'guide' | 'rebar'): NodeDef[] {
  return NODE_LIST.filter((def) => {
    if (def.kind === 'output.construction') return kind === 'construction';
    if (def.kind === 'output.rebar') return kind === 'rebar';
    if (kind === 'construction') {
      return def.category === '输入' || def.category === '几何';
    }
    return def.category !== '构造线';
  });
}

export function defaultValuesFor(def: NodeDef): Record<string, any> {
  const values: Record<string, any> = {};
  for (const p of def.inputs) {
    if (p.default !== undefined) values[p.name] = p.default;
  }
  return { ...values, ...(def.defaultValues ?? {}) };
}

export function defaultPropsFor(def: NodeDef): Record<string, any> {
  return { ...(def.defaultProps ?? {}) };
}
