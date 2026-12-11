/**
 * 极简 IFC4（ISO-10303-21）几何导出。
 *
 * 只写几何实体，不写属性集 / 材质 / 分类：
 *   IfcProject → IfcSite → IfcBuilding → IfcBuildingStorey
 *   每个构件一个 IfcBuildingElementProxy，形体用 IfcTriangulatedFaceSet 三角网表达。
 * 单位为毫米，坐标系按调用方传入（本项目导出前已烘焙成 X 长 / Y 宽 / Z 竖向）。
 *
 * 之所以自己写而不是引第三方库：只需要几何，web-ifc 之类要带 wasm（数 MB），
 * 而 IfcTriangulatedFaceSet 的 STEP 表达非常短，几十行就能生成合规文件。
 */

export interface IfcPart {
  name: string;
  /** 三角网顶点坐标（每 9 个数一个三角形，单位 mm） */
  positions: Float32Array;
  /** 0~1 的 RGB 表面色，省略则不写样式 */
  color?: [number, number, number];
  /** 0 = 不透明，1 = 全透明 */
  transparency?: number;
}

export interface IfcBuildOptions {
  projectName?: string;
  /** 写入 FILE_NAME 的文件名 */
  fileName?: string;
  /** 构件所属楼层/容器名 */
  storeyName?: string;
}

const IFC_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';

/** 生成 22 位 IfcGloballyUniqueId（128 bit 随机数按 6 bit 一组编码） */
function newIfcGuid(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = '';
  for (let i = 0; i < 22; i++) {
    out = IFC_CHARS[Number(n & 63n)] + out;
    n >>= 6n;
  }
  return out;
}

/** STEP 实数：保留 2 位小数并确保带小数点，如 12 → 12.、0.9 → 0.9 */
function num(value: number): string {
  if (!Number.isFinite(value)) return '0.';
  const rounded = Math.round(value * 100) / 100;
  const text = rounded.toFixed(2).replace(/0+$/, '');
  return text.includes('.') ? text : `${text}.`;
}

/** STEP 字符串：单引号转义 */
function str(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export function buildIfc(parts: IfcPart[], options: IfcBuildOptions = {}): string {
  const projectName = options.projectName ?? '盖梁三维模型';
  const storeyName = options.storeyName ?? '默认楼层';
  const fileName = options.fileName ?? `${projectName}.ifc`;
  const timestamp = new Date().toISOString().slice(0, 19);

  const lines: string[] = [];
  let seq = 0;
  const nextId = () => {
    seq += 1;
    return `#${seq}`;
  };

  const header = [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');",
    `FILE_NAME(${str(fileName)},'${timestamp}',(''),(''),'capbeam-ifc-exporter','rebar-node-prototype','');`,
    "FILE_SCHEMA(('IFC4'));",
    'ENDSEC;',
    'DATA;',
  ];

  // ---- 单位：毫米 / 平方米 / 立方米 ----
  const uLength = nextId();
  const uArea = nextId();
  const uVolume = nextId();
  const units = nextId();
  lines.push(`${uLength}=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);`);
  lines.push(`${uArea}=IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.);`);
  lines.push(`${uVolume}=IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.);`);
  lines.push(`${units}=IFCUNITASSIGNMENT((${uLength},${uArea},${uVolume}));`);

  // ---- 几何表达上下文 ----
  const origin = nextId();
  const zDir = nextId();
  const xDir = nextId();
  const axis = nextId();
  const ctx = nextId();
  lines.push(`${origin}=IFCCARTESIANPOINT((0.,0.,0.));`);
  lines.push(`${zDir}=IFCDIRECTION((0.,0.,1.));`);
  lines.push(`${xDir}=IFCDIRECTION((1.,0.,0.));`);
  lines.push(`${axis}=IFCAXIS2PLACEMENT3D(${origin},${zDir},${xDir});`);
  lines.push(`${ctx}=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${axis},$);`);

  // ---- 空间结构 ----
  const placement = nextId();
  lines.push(`${placement}=IFCLOCALPLACEMENT($,${axis});`);

  const project = nextId();
  const site = nextId();
  const building = nextId();
  const storey = nextId();
  lines.push(
    `${project}=IFCPROJECT(${str(newIfcGuid())},$,'${projectName}',$,$,$,$,(${ctx}),${units});`,
  );
  lines.push(
    `${site}=IFCSITE(${str(newIfcGuid())},$,'场地',$,$,${placement},$,$,.ELEMENT.,$,$,$,$,$);`,
  );
  lines.push(
    `${building}=IFCBUILDING(${str(newIfcGuid())},$,'${projectName}',$,$,${placement},$,$,.ELEMENT.,$,$,$);`,
  );
  lines.push(
    `${storey}=IFCBUILDINGSTOREY(${str(newIfcGuid())},$,'${storeyName}',$,$,${placement},$,$,.ELEMENT.,0.);`,
  );

  const aggSite = nextId();
  const aggBuilding = nextId();
  const aggStorey = nextId();
  lines.push(`${aggSite}=IFCRELAGGREGATES(${str(newIfcGuid())},$,$,$,${project},(${site}));`);
  lines.push(`${aggBuilding}=IFCRELAGGREGATES(${str(newIfcGuid())},$,$,$,${site},(${building}));`);
  lines.push(`${aggStorey}=IFCRELAGGREGATES(${str(newIfcGuid())},$,$,$,${building},(${storey}));`);

  // ---- 几何体 ----
  const products: string[] = [];
  for (const part of parts) {
    const positions = part.positions;
    const vertexCount = Math.floor(positions.length / 3);
    if (vertexCount < 3) continue;

    const coordList = nextId();
    const faceSet = nextId();
    const shapeRep = nextId();
    const productShape = nextId();
    const product = nextId();

    const points: string[] = [];
    for (let i = 0; i < vertexCount; i++) {
      const b = i * 3;
      points.push(`(${num(positions[b])},${num(positions[b + 1])},${num(positions[b + 2])})`);
    }
    lines.push(`${coordList}=IFCCARTESIANPOINTLIST3D((${points.join(',')}));`);

    const faces: string[] = [];
    for (let i = 0; i + 2 < vertexCount; i += 3) {
      faces.push(`(${i + 1},${i + 2},${i + 3})`);
    }
    if (faces.length === 0) continue;
    lines.push(`${faceSet}=IFCTRIANGULATEDFACESET(${coordList},$,.F.,(${faces.join(',')}),$);`);

    // 表面样式（颜色 / 透明度）：IfcStyledItem → IfcPresentationStyleAssignment → IfcSurfaceStyle
    if (part.color) {
      const colour = nextId();
      const shading = nextId();
      const surfaceStyle = nextId();
      const styleAssignment = nextId();
      const styledItem = nextId();
      lines.push(
        `${colour}=IFCCOLOURRGB($,${num(part.color[0])},${num(part.color[1])},${num(part.color[2])});`,
      );
      const transparency = Math.min(1, Math.max(0, part.transparency ?? 0));
      // 统一用 IfcSurfaceStyleRendering：CAD/查看器（含 web-ifc）普遍只认这一种
      lines.push(
        `${shading}=IFCSURFACESTYLERENDERING(${colour},${num(transparency)},$,$,$,$,$,$,.NOTDEFINED.);`,
      );
      lines.push(`${surfaceStyle}=IFCSURFACESTYLE('材质',.BOTH.,(${shading}));`);
      lines.push(`${styleAssignment}=IFCPRESENTATIONSTYLEASSIGNMENT((${surfaceStyle}));`);
      lines.push(`${styledItem}=IFCSTYLEDITEM(${faceSet},(${styleAssignment}),$);`);
    }

    lines.push(
      `${shapeRep}=IFCSHAPEREPRESENTATION(${ctx},'Body','Tessellation',(${faceSet}));`,
    );
    lines.push(`${productShape}=IFCPRODUCTDEFINITIONSHAPE($,$,(${shapeRep}));`);
    lines.push(
      `${product}=IFCBUILDINGELEMENTPROXY(${str(newIfcGuid())},$,'${part.name.replace(/'/g, "''")}',$,$,${placement},${productShape},$,$);`,
    );
    products.push(product);
  }

  if (products.length > 0) {
    const contain = nextId();
    lines.push(
      `${contain}=IFCRELCONTAINEDINSPATIALSTRUCTURE(${str(newIfcGuid())},$,$,$,(${products.join(',')}),${storey});`,
    );
  }

  return [...header, ...lines, 'ENDSEC;', 'END-ISO-10303-21;'].join('\n');
}
