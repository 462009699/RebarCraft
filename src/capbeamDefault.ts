import type { GraphEdge, GraphNode, Item } from './model';
import type { CapBeamEntity, CapBeamProject, PlacementConfig } from './capbeamModel';

const uid = () =>
  globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2, 12);

function makeNode(
  id: string,
  itemId: string,
  kind: string,
  x: number,
  y: number,
  props: Record<string, any> = {},
  values: Record<string, any> = {},
): GraphNode {
  return {
    id,
    type: 'nodeCard',
    position: { x, y },
    data: { kind, props, values, itemId },
  };
}

function makeEdge(
  source: string,
  sourceHandle: string,
  target: string,
  targetHandle: string,
): GraphEdge {
  return {
    id: `e_${source}_${sourceHandle}_${target}_${targetHandle}`.slice(0, 48) + '_' + uid().slice(0, 4),
    source,
    sourceHandle,
    target,
    targetHandle,
  };
}

export function defaultPlacementFor(kind: 'skeleton' | 'stirrup'): PlacementConfig {
  if (kind === 'skeleton') {
    return {
      mode: 'uniformCount',
      count: 6,
      startMargin: 120,
      endMargin: 120,
      spacing: 200,
      centerRemainder: true,
      startOffset: 100,
      spec: '5*200',
      symmetric: false,
      explicitText: '120, 600, 1200, 1800, 2280',
      mirrorExplicit: false,
    };
  }
  return {
    mode: 'uniformSpacing',
    count: 20,
    startMargin: 100,
    endMargin: 100,
    spacing: 200,
    centerRemainder: true,
    startOffset: 100,
    spec: '21*150 + 28*200 + 21*150',
    symmetric: false,
    explicitText: '100, 500, 1000, 3000',
    mirrorExplicit: true,
  };
}

/** 骨架 A - N1 顶筋（跟随盖梁长度与高度） */
function createTopBarGroup(id: string): Item {
  const nLen = 'ref_len';
  const nH = 'ref_h';
  const nCov = 'p_cov';
  const nDia = 'p_dia';
  const nX0 = 'e_x0';
  const nX1 = 'e_x1';
  const nY = 'e_y';
  const nP0 = 'pt_p0';
  const nP1 = 'pt_p1';
  const nBar = 'rb_line';
  const nOut = 'out_rebar';

  return {
    id,
    kind: 'rebar',
    name: 'N1 顶层通长筋',
    color: '#22c55e',
    visible: true,
    graph: {
      nodes: [
        makeNode(nLen, id, 'ref.param', 40, 40, { label: '盖梁长度', targetItemId: 'construction', paramKey: 'cap_length' }),
        makeNode(nH, id, 'ref.param', 40, 180, { label: '盖梁高度', targetItemId: 'construction', paramKey: 'cap_height' }),
        makeNode(nCov, id, 'param.number', 40, 320, { key: 'top_cover', label: '保护层中心距', value: 65, unit: 'mm', min: 15, max: 300, step: 5, exposed: true }),
        makeNode(nDia, id, 'param.number', 40, 460, { key: 'top_dia', label: '钢筋直径', value: 25, unit: 'mm', min: 6, max: 50, step: 1, exposed: true }),
        makeNode(nX0, id, 'math.expr', 310, 20, { expression: 'a', inputCount: 1 }),
        makeNode(nX1, id, 'math.expr', 310, 140, { expression: 'a - b', inputCount: 2 }),
        makeNode(nY, id, 'math.expr', 310, 270, { expression: 'a - b', inputCount: 2 }),
        makeNode(nP0, id, 'point.xy', 580, 70),
        makeNode(nP1, id, 'point.xy', 580, 230),
        makeNode(nBar, id, 'rebar.line', 840, 150, {}, { diameter: 25 }),
        makeNode(nOut, id, 'output.rebar', 1090, 150),
      ],
      edges: [
        makeEdge(nCov, 'value', nX0, 'a'),
        makeEdge(nLen, 'value', nX1, 'a'),
        makeEdge(nCov, 'value', nX1, 'b'),
        makeEdge(nH, 'value', nY, 'a'),
        makeEdge(nCov, 'value', nY, 'b'),
        makeEdge(nX0, 'result', nP0, 'x'),
        makeEdge(nY, 'result', nP0, 'y'),
        makeEdge(nX1, 'result', nP1, 'x'),
        makeEdge(nY, 'result', nP1, 'y'),
        makeEdge(nP0, 'point', nBar, 'p0'),
        makeEdge(nP1, 'point', nBar, 'p1'),
        makeEdge(nDia, 'value', nBar, 'diameter'),
        makeEdge(nBar, 'rebar', nOut, 'rebars'),
      ],
    },
  };
}

/** 骨架 A - N2 底筋（沿斜底倒角与底平段弯折） */
function createBottomBarGroup(id: string): Item {
  const nLen = 'ref_len';
  const nCw = 'ref_cw';
  const nCh = 'ref_ch';
  const nCov = 'p_cov';
  const nDia = 'p_dia';
  const nX0 = 'e_x0';
  const nY0 = 'e_y0';
  const nX1 = 'e_x1';
  const nX2 = 'e_x2';
  const nX3 = 'e_x3';
  const nP0 = 'pt_p0';
  const nP1 = 'pt_p1';
  const nP2 = 'pt_p2';
  const nP3 = 'pt_p3';
  const nStart = 'seg_start';
  const nS1 = 'seg_1';
  const nS2 = 'seg_2';
  const nS3 = 'seg_3';
  const nOut = 'out_rebar';

  return {
    id,
    kind: 'rebar',
    name: 'N2 底层弯折主筋',
    color: '#16a34a',
    visible: true,
    graph: {
      nodes: [
        makeNode(nLen, id, 'ref.param', 20, 20, { label: '盖梁长度', targetItemId: 'construction', paramKey: 'cap_length' }),
        makeNode(nCw, id, 'ref.param', 20, 150, { label: '倒角宽度', targetItemId: 'construction', paramKey: 'cap_chamfer_w' }),
        makeNode(nCh, id, 'ref.param', 20, 280, { label: '倒角高度', targetItemId: 'construction', paramKey: 'cap_chamfer_h' }),
        makeNode(nCov, id, 'param.number', 20, 410, { key: 'bot_cover', label: '底保护层中心距', value: 75, unit: 'mm', min: 20, max: 300, step: 5, exposed: true }),
        makeNode(nDia, id, 'param.number', 20, 540, { key: 'bot_dia', label: '钢筋直径', value: 25, unit: 'mm', min: 6, max: 50, step: 1, exposed: true }),

        makeNode(nX0, id, 'math.expr', 280, 20, { expression: '70', inputCount: 1 }),
        makeNode(nY0, id, 'math.expr', 280, 140, { expression: 'b * (1 - min(70, a) / max(a, 1)) + c * hypot(max(a, 1), b) / max(a, 1)', inputCount: 3 }),
        makeNode(nX1, id, 'math.expr', 280, 290, { expression: 'max(220, a + c * (hypot(a, b) - a) / max(b, 1))', inputCount: 3 }),
        makeNode(nX2, id, 'math.expr', 540, 290, { expression: 'a - b', inputCount: 2 }),
        makeNode(nX3, id, 'math.expr', 540, 20, { expression: 'a - 70', inputCount: 1 }),

        makeNode(nP0, id, 'point.xy', 790, 20),
        makeNode(nP1, id, 'point.xy', 790, 150),
        makeNode(nP2, id, 'point.xy', 790, 280),
        makeNode(nP3, id, 'point.xy', 790, 410),

        makeNode(nStart, id, 'seg.start', 1040, 120, { dirMode: 'angle' }, { angle: 0, diameter: 25, bendRadius: 65 }),
        makeNode(nS1, id, 'seg.straight', 1290, 120, { mode: 'toPoint' }),
        makeNode(nS2, id, 'seg.straight', 1540, 120, { mode: 'toPoint' }),
        makeNode(nS3, id, 'seg.straight', 1790, 120, { mode: 'toPoint' }),
        makeNode(nOut, id, 'output.rebar', 2050, 120),
      ],
      edges: [
        makeEdge(nCw, 'value', nY0, 'a'),
        makeEdge(nCh, 'value', nY0, 'b'),
        makeEdge(nCov, 'value', nY0, 'c'),

        makeEdge(nCw, 'value', nX1, 'a'),
        makeEdge(nCh, 'value', nX1, 'b'),
        makeEdge(nCov, 'value', nX1, 'c'),

        makeEdge(nLen, 'value', nX2, 'a'),
        makeEdge(nX1, 'result', nX2, 'b'),
        makeEdge(nLen, 'value', nX3, 'a'),

        makeEdge(nX0, 'result', nP0, 'x'),
        makeEdge(nY0, 'result', nP0, 'y'),
        makeEdge(nX1, 'result', nP1, 'x'),
        makeEdge(nCov, 'value', nP1, 'y'),
        makeEdge(nX2, 'result', nP2, 'x'),
        makeEdge(nCov, 'value', nP2, 'y'),
        makeEdge(nX3, 'result', nP3, 'x'),
        makeEdge(nY0, 'result', nP3, 'y'),

        makeEdge(nP0, 'point', nStart, 'origin'),
        makeEdge(nDia, 'value', nStart, 'diameter'),
        makeEdge(nStart, 'path', nS1, 'path'),
        makeEdge(nP1, 'point', nS1, 'target'),
        makeEdge(nS1, 'path', nS2, 'path'),
        makeEdge(nP2, 'point', nS2, 'target'),
        makeEdge(nS2, 'path', nS3, 'path'),
        makeEdge(nP3, 'point', nS3, 'target'),
        makeEdge(nS3, 'path', nOut, 'rebars'),
      ],
    },
  };
}

/** 骨架 A - N3 弯起筋（对称双峰弯起筋） */
function createBentUpBarGroup(id: string): Item {
  const nLen = 'ref_len';
  const nH = 'ref_h';
  const nCw = 'ref_cw';
  const nCh = 'ref_ch';
  const nDia = 'p_dia';
  const nHalf = 'e_half';
  const nX0 = 'e_x0';
  const nY0 = 'e_y0';
  const nX1 = 'e_x1';
  const nX2 = 'e_x2';
  const nX3 = 'e_x3';
  const nYTop = 'e_ytop';
  const nP0 = 'pt_p0';
  const nP1 = 'pt_p1';
  const nP2 = 'pt_p2';
  const nP3 = 'pt_p3';
  const nP4 = 'pt_p4';
  const nStart = 'seg_start';
  const nS1 = 'seg_1';
  const nS2 = 'seg_2';
  const nS3 = 'seg_3';
  const nS4 = 'seg_4';
  const nMirror = 'seg_mirror';
  const nOut = 'out_rebar';

  return {
    id,
    kind: 'rebar',
    name: 'N3 对称弯起筋',
    color: '#4ade80',
    visible: true,
    graph: {
      nodes: [
        makeNode(nLen, id, 'ref.param', 20, 20, { label: '盖梁长度', targetItemId: 'construction', paramKey: 'cap_length' }),
        makeNode(nH, id, 'ref.param', 20, 150, { label: '盖梁高度', targetItemId: 'construction', paramKey: 'cap_height' }),
        makeNode(nCw, id, 'ref.param', 20, 280, { label: '倒角宽度', targetItemId: 'construction', paramKey: 'cap_chamfer_w' }),
        makeNode(nCh, id, 'ref.param', 20, 410, { label: '倒角高度', targetItemId: 'construction', paramKey: 'cap_chamfer_h' }),
        makeNode(nDia, id, 'param.number', 20, 540, { key: 'bent_dia', label: '弯起筋直径', value: 22, unit: 'mm', min: 6, max: 50, step: 1, exposed: true }),

        makeNode(nHalf, id, 'math.expr', 280, 20, { expression: 'a * 0.5', inputCount: 1 }),
        makeNode(nX0, id, 'math.expr', 280, 130, { expression: 'max(b + 120, a * 0.12)', inputCount: 2 }),
        makeNode(nY0, id, 'math.expr', 280, 250, { expression: 'min(d - 160, c * (1 - min(a, b) / max(b, 1)) + 140)', inputCount: 4 }),
        makeNode(nX1, id, 'math.expr', 280, 380, { expression: 'a * 0.24', inputCount: 1 }),
        makeNode(nX2, id, 'math.expr', 280, 490, { expression: 'a * 0.34', inputCount: 1 }),
        makeNode(nX3, id, 'math.expr', 280, 600, { expression: 'a * 0.45', inputCount: 1 }),
        makeNode(nYTop, id, 'math.expr', 540, 250, { expression: 'a - 120', inputCount: 1 }),

        makeNode(nP0, id, 'point.xy', 790, 20),
        makeNode(nP1, id, 'point.xy', 790, 140),
        makeNode(nP2, id, 'point.xy', 790, 260),
        makeNode(nP3, id, 'point.xy', 790, 380, {}, { y: 130 }),
        makeNode(nP4, id, 'point.xy', 790, 500, {}, { y: 130 }),

        makeNode(nStart, id, 'seg.start', 1050, 140, { dirMode: 'angle' }, { angle: 45, diameter: 22, bendRadius: 80 }),
        makeNode(nS1, id, 'seg.straight', 1290, 140, { mode: 'toPoint' }),
        makeNode(nS2, id, 'seg.straight', 1530, 140, { mode: 'toPoint' }),
        makeNode(nS3, id, 'seg.straight', 1770, 140, { mode: 'toPoint' }),
        makeNode(nS4, id, 'seg.straight', 2010, 140, { mode: 'toPoint' }),
        makeNode(nMirror, id, 'seg.mirrorComplete', 2250, 140, { axisMode: 'vertical', joinAt: 'end' }),
        makeNode(nOut, id, 'output.rebar', 2500, 140),
      ],
      edges: [
        makeEdge(nLen, 'value', nHalf, 'a'),
        makeEdge(nLen, 'value', nX0, 'a'),
        makeEdge(nCw, 'value', nX0, 'b'),

        makeEdge(nX0, 'result', nY0, 'a'),
        makeEdge(nCw, 'value', nY0, 'b'),
        makeEdge(nCh, 'value', nY0, 'c'),
        makeEdge(nH, 'value', nY0, 'd'),

        makeEdge(nLen, 'value', nX1, 'a'),
        makeEdge(nLen, 'value', nX2, 'a'),
        makeEdge(nLen, 'value', nX3, 'a'),
        makeEdge(nH, 'value', nYTop, 'a'),

        makeEdge(nX0, 'result', nP0, 'x'),
        makeEdge(nY0, 'result', nP0, 'y'),
        makeEdge(nX1, 'result', nP1, 'x'),
        makeEdge(nYTop, 'result', nP1, 'y'),
        makeEdge(nX2, 'result', nP2, 'x'),
        makeEdge(nYTop, 'result', nP2, 'y'),
        makeEdge(nX3, 'result', nP3, 'x'),
        makeEdge(nHalf, 'result', nP4, 'x'),

        makeEdge(nP0, 'point', nStart, 'origin'),
        makeEdge(nDia, 'value', nStart, 'diameter'),
        makeEdge(nStart, 'path', nS1, 'path'),
        makeEdge(nP1, 'point', nS1, 'target'),
        makeEdge(nS1, 'path', nS2, 'path'),
        makeEdge(nP2, 'point', nS2, 'target'),
        makeEdge(nS2, 'path', nS3, 'path'),
        makeEdge(nP3, 'point', nS3, 'target'),
        makeEdge(nS3, 'path', nS4, 'path'),
        makeEdge(nP4, 'point', nS4, 'target'),
        makeEdge(nS4, 'path', nMirror, 'path'),
        makeEdge(nHalf, 'result', nMirror, 'axisX'),
        makeEdge(nMirror, 'path', nOut, 'rebars'),
      ],
    },
  };
}

/** 骨架 B - 侧面边框通长封闭筋 */
function createSideFrameGroup(id: string): Item {
  return {
    id,
    kind: 'rebar',
    name: '侧面构造环筋',
    color: '#38bdf8',
    visible: true,
    graph: {
      nodes: [
        makeNode('ref_c', id, 'ref.construction', 60, 120),
        makeNode('p_cov', id, 'param.number', 60, 280, {
          key: 'side_cov',
          label: '边筋内缩距离',
          value: 75,
          unit: 'mm',
          min: 20,
          max: 300,
          step: 5,
          exposed: true,
        }),
        makeNode('p_dia', id, 'param.number', 60, 420, {
          key: 'side_dia',
          label: '钢筋直径',
          value: 16,
          unit: 'mm',
          min: 6,
          max: 40,
          step: 1,
          exposed: true,
        }),
        makeNode('off', id, 'contour.offset', 360, 140, {}, { distance: 75 }),
        makeNode('chain', id, 'rebar.chain', 660, 160, {}, { diameter: 16, closed: true }),
        makeNode('out', id, 'output.rebar', 960, 160),
      ],
      edges: [
        makeEdge('ref_c', 'outer', 'off', 'contour'),
        makeEdge('p_cov', 'value', 'off', 'distance'),
        makeEdge('off', 'loop', 'chain', 'path'),
        makeEdge('p_dia', 'value', 'chain', 'diameter'),
        makeEdge('chain', 'rebar', 'out', 'rebars'),
      ],
    },
  };
}

/** 箍筋 1 - 外闭合箍（跟随当前截面自适应高度） */
function createOuterStirrupGroup(id: string): Item {
  return {
    id,
    kind: 'rebar',
    name: '外闭合箍筋',
    color: '#f97316',
    visible: true,
    graph: {
      nodes: [
        makeNode('ref_c', id, 'ref.construction', 60, 100),
        makeNode('p_cov', id, 'param.number', 60, 250, {
          key: 'st_cover',
          label: '箍筋保护层',
          value: 45,
          unit: 'mm',
          min: 15,
          max: 200,
          step: 5,
          exposed: true,
        }),
        makeNode('p_dia', id, 'param.number', 60, 390, {
          key: 'st_dia',
          label: '箍筋直径',
          value: 12,
          unit: 'mm',
          min: 6,
          max: 32,
          step: 1,
          exposed: true,
        }),
        makeNode('stirrup', id, 'seg.stirrup', 390, 150, { jointType: 'hook135' }, {
          cover: 45,
          diameter: 12,
          bendRadius: 30,
          hookLength: 80,
          cornerIndex: 2,
        }),
        makeNode('out', id, 'output.rebar', 720, 150),
      ],
      edges: [
        makeEdge('ref_c', 'outer', 'stirrup', 'contour'),
        makeEdge('p_cov', 'value', 'stirrup', 'cover'),
        makeEdge('p_dia', 'value', 'stirrup', 'diameter'),
        makeEdge('stirrup', 'rebar', 'out', 'rebars'),
      ],
    },
  };
}

/** 箍筋 2 - 内肢箍（跟随截面宽与当前截面高度） */
function createInnerStirrupGroup(id: string): Item {
  return {
    id,
    kind: 'rebar',
    name: '内肢闭合箍筋',
    color: '#eab308',
    visible: true,
    graph: {
      nodes: [
        makeNode('ref_w', id, 'ref.param', 40, 40, { label: '盖梁宽度', targetItemId: 'construction', paramKey: 'cap_width' }),
        makeNode('ref_h', id, 'ref.param', 40, 170, { label: '盖梁高度', targetItemId: 'construction', paramKey: 'cap_height' }),
        makeNode('ref_bot', id, 'ref.param', 40, 300, { label: '截面底标高', targetItemId: 'construction', paramKey: 'section_bottom' }),
        makeNode('ref_sh', id, 'ref.param', 40, 430, { label: '截面高度', targetItemId: 'construction', paramKey: 'section_height' }),
        makeNode('p_inset', id, 'param.number', 40, 560, {
          key: 'inner_inset',
          label: '两侧内缩距',
          value: 460,
          unit: 'mm',
          min: 80,
          max: 1000,
          step: 10,
          exposed: true,
        }),

        makeNode('e_cx', id, 'math.expr', 310, 40, { expression: 'a * 0.5', inputCount: 1 }),
        makeNode('e_cy', id, 'math.expr', 310, 180, { expression: '(a + b) * 0.5', inputCount: 2 }),
        makeNode('e_rw', id, 'math.expr', 310, 320, { expression: 'max(220, a - 2 * b)', inputCount: 2 }),

        makeNode('pt_c', id, 'point.xy', 560, 90),
        makeNode('rect', id, 'contour.rect', 800, 140),
        makeNode('stirrup', id, 'seg.stirrup', 1070, 140, { jointType: 'hook135' }, {
          cover: 58,
          diameter: 12,
          bendRadius: 30,
          hookLength: 75,
          cornerIndex: 2,
        }),
        makeNode('out', id, 'output.rebar', 1370, 140),
      ],
      edges: [
        makeEdge('ref_w', 'value', 'e_cx', 'a'),
        makeEdge('ref_h', 'value', 'e_cy', 'a'),
        makeEdge( 'ref_bot', 'value', 'e_cy', 'b'),
        makeEdge('ref_w', 'value', 'e_rw', 'a'),
        makeEdge('p_inset', 'value', 'e_rw', 'b'),

        makeEdge('e_cx', 'result', 'pt_c', 'x'),
        makeEdge('e_cy', 'result', 'pt_c', 'y'),

        makeEdge('pt_c', 'point', 'rect', 'center'),
        makeEdge('e_rw', 'result', 'rect', 'width'),
        makeEdge('ref_sh', 'value', 'rect', 'height'),

        makeEdge('rect', 'loop', 'stirrup', 'contour'),
        makeEdge('stirrup', 'rebar', 'out', 'rebars'),
      ],
    },
  };
}

export function createStarterSkeleton(index: number, color: string): CapBeamEntity {
  const id = `sk_${uid().slice(0, 8)}`;
  const gId = `g_${uid().slice(0, 8)}`;
  const group: Item = {
    id: gId,
    kind: 'rebar',
    name: '主筋 1',
    color,
    visible: true,
    graph: {
      nodes: [
        makeNode('ref_len', gId, 'ref.param', 60, 80, { label: '盖梁长度', targetItemId: 'construction', paramKey: 'cap_length' }),
        makeNode('ref_h', gId, 'ref.param', 60, 220, { label: '盖梁高度', targetItemId: 'construction', paramKey: 'cap_height' }),
        makeNode('e_x0', gId, 'math.expr', 310, 40, { expression: '80', inputCount: 1 }),
        makeNode('e_x1', gId, 'math.expr', 310, 160, { expression: 'a - 80', inputCount: 1 }),
        makeNode('e_y', gId, 'math.expr', 310, 280, { expression: 'a - 80', inputCount: 1 }),
        makeNode('p0', gId, 'point.xy', 560, 80),
        makeNode('p1', gId, 'point.xy', 560, 220),
        makeNode('bar', gId, 'rebar.line', 810, 140, {}, { diameter: 20 }),
        makeNode('out', gId, 'output.rebar', 1050, 140),
      ],
      edges: [
        makeEdge('ref_len', 'value', 'e_x1', 'a'),
        makeEdge('ref_h', 'value', 'e_y', 'a'),
        makeEdge('e_x0', 'result', 'p0', 'x'),
        makeEdge('e_y', 'result', 'p0', 'y'),
        makeEdge('e_x1', 'result', 'p1', 'x'),
        makeEdge('e_y', 'result', 'p1', 'y'),
        makeEdge('p0', 'point', 'bar', 'p0'),
        makeEdge('p1', 'point', 'bar', 'p1'),
        makeEdge('bar', 'rebar', 'out', 'rebars'),
      ],
    },
  };
  return {
    id,
    kind: 'skeleton',
    name: `骨架 ${index}`,
    color,
    visible: true,
    rebarGroups: [group],
    placement: {
      ...defaultPlacementFor('skeleton'),
      mode: 'explicit',
      explicitText: '1200',
    },
  };
}

export function createStarterStirrup(index: number, color: string): CapBeamEntity {
  const id = `st_${uid().slice(0, 8)}`;
  const gId = `g_${uid().slice(0, 8)}`;
  const group: Item = {
    id: gId,
    kind: 'rebar',
    name: '闭合箍筋',
    color,
    visible: true,
    graph: {
      nodes: [
        makeNode('ref_c', gId, 'ref.construction', 60, 120),
        makeNode('stirrup', gId, 'seg.stirrup', 340, 120, { jointType: 'hook135' }, {
          cover: 45,
          diameter: 12,
          bendRadius: 30,
          hookLength: 75,
          cornerIndex: 2,
        }),
        makeNode('out', gId, 'output.rebar', 640, 120),
      ],
      edges: [
        makeEdge('ref_c', 'outer', 'stirrup', 'contour'),
        makeEdge('stirrup', 'rebar', 'out', 'rebars'),
      ],
    },
  };
  return {
    id,
    kind: 'stirrup',
    name: `箍筋 ${index}`,
    color,
    visible: true,
    rebarGroups: [group],
    placement: defaultPlacementFor('stirrup'),
  };
}

export function createDefaultCapBeamProject(): CapBeamProject {
  const skA: CapBeamEntity = {
    id: 'sk_a',
    kind: 'skeleton',
    name: '骨架 A（主骨架）',
    color: '#22c55e',
    visible: true,
    rebarGroups: [
      createTopBarGroup('sk_a_n1'),
      createBottomBarGroup('sk_a_n2'),
      createBentUpBarGroup('sk_a_n3'),
    ],
    placement: {
      ...defaultPlacementFor('skeleton'),
      mode: 'uniformCount',
      count: 8,
      startMargin: 280,
      endMargin: 280,
    },
  };

  const skB: CapBeamEntity = {
    id: 'sk_b',
    kind: 'skeleton',
    name: '骨架 B（边侧骨架）',
    color: '#38bdf8',
    visible: true,
    rebarGroups: [createSideFrameGroup('sk_b_frame')],
    placement: {
      ...defaultPlacementFor('skeleton'),
      mode: 'explicit',
      explicitText: '90, 2310',
    },
  };

  const stMain: CapBeamEntity = {
    id: 'st_main',
    kind: 'stirrup',
    name: '外闭合箍筋',
    color: '#f97316',
    visible: true,
    rebarGroups: [createOuterStirrupGroup('st_main_g1')],
    placement: {
      ...defaultPlacementFor('stirrup'),
      mode: 'segmented',
      startOffset: 100,
      spec: '21*150 + 28*200 + 21*150',
      symmetric: false,
    },
  };

  const stInner: CapBeamEntity = {
    id: 'st_inner',
    kind: 'stirrup',
    name: '内肢箍筋',
    color: '#eab308',
    visible: true,
    rebarGroups: [createInnerStirrupGroup('st_inner_g1')],
    placement: {
      ...defaultPlacementFor('stirrup'),
      mode: 'uniformSpacing',
      startMargin: 1500,
      endMargin: 1500,
      spacing: 300,
      centerRemainder: true,
    },
  };

  return {
    version: 1,
    name: '标准倒角盖梁',
    evaluationMode: 'auto',
    params: {
      length: 12100,
      height: 1800,
      chamferWidth: 1300,
      chamferHeight: 1000,
      width: 2400,
    },
    sectionX: 6050,
    skeletons: [skA, skB],
    stirrups: [stMain, stInner],
  };
}
