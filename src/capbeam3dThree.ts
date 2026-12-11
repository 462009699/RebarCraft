import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { capBeamBottomYAt } from './capbeamGeometry';
import type { CapBeamParams } from './capbeamModel';
import {
  buildTubeGeometry,
  type CapBeamSceneData,
  type OrbitCamera,
  type RebarPolyline3D,
} from './capbeam3d';
import { createStoreZip, type ZipEntry } from './zipStore';
import { buildIfc, type IfcPart } from './ifcExport';

/**
 * 盖梁三维预览的 three.js 渲染器。
 *
 * 几何数据仍然来自 `buildCapBeamScene()`（pos/norm/color 交错数组），
 * 这里只负责把同样的数据换成 three 的 BufferGeometry + 材质来绘制，
 * 同时用 OrbitControls 取代原先手写的 OrbitCamera 交互。
 * 该模块通过动态 import 引入，three 会被单独打包成一个 chunk。
 */

// 关闭 three 的色彩管理，保证 shader 里的颜色值与旧手写渲染器逐像素一致
THREE.ColorManagement.enabled = false;

/** 钢筋管：沿用原先 progSolid 的两点光照公式 */
const REBAR_VS = `
attribute vec3 aColor;
varying vec3 vNorm;
varying vec3 vColor;
void main() {
  vNorm = normal;
  vColor = aColor;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const REBAR_FS = `
varying vec3 vNorm;
varying vec3 vColor;
void main() {
  vec3 n = normalize(vNorm);
  vec3 l1 = normalize(vec3(0.45, 0.8, 0.55));
  vec3 l2 = normalize(vec3(-0.6, -0.35, -0.45));
  float diff = max(dot(n, l1), 0.0) * 0.68 + max(dot(n, l2), 0.0) * 0.25;
  vec3 col = vColor * (0.36 + diff);
  gl_FragColor = vec4(col, 1.0);
}
`;

/** 混凝土：沿用原先 progFlat 的柔和光照 + 半透明 */
const CONCRETE_VS = `
varying vec3 vNorm;
void main() {
  vNorm = normal;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const CONCRETE_FS = `
varying vec3 vNorm;
uniform vec4 uColor;
void main() {
  vec3 n = normalize(vNorm);
  vec3 l1 = normalize(vec3(0.45, 0.85, 0.55));
  float diff = max(abs(dot(n, l1)), 0.0) * 0.45 + 0.55;
  gl_FragColor = vec4(uColor.rgb * diff, uColor.a);
}
`;

const DARK_BG = new THREE.Color(0.043, 0.055, 0.075);
const LIGHT_BG = new THREE.Color(0.955, 0.965, 0.98);

const CONCRETE_COLOR_DARK = new THREE.Vector4(0.38, 0.65, 0.98, 0.12);
const CONCRETE_COLOR_LIGHT = new THREE.Vector4(0.35, 0.56, 0.85, 0.14);
const EDGE_COLOR_DARK = new THREE.Vector4(0.38, 0.65, 0.98, 0.65);
const EDGE_COLOR_LIGHT = new THREE.Vector4(0.22, 0.45, 0.78, 0.72);
const SECTION_COLOR = new THREE.Vector4(0.08, 0.72, 0.65, 0.22);
const SECTION_EDGE_COLOR = new THREE.Vector4(0.12, 0.85, 0.75, 0.95);

const SECTION_PAD = 120;
const CAMERA_NEAR = 50;
const CAMERA_FAR = 200000;
const MIN_DISTANCE = 800;
const MAX_DISTANCE = 120000;

/** 释放导出用临时副本的几何与材质 */
function disposeObject(root: THREE.Object3D) {
  root.traverse((obj) => {
    const holder = obj as unknown as {
      geometry?: THREE.BufferGeometry;
      material?: THREE.Material | THREE.Material[];
    };
    holder.geometry?.dispose();
    if (Array.isArray(holder.material)) holder.material.forEach((m) => m.dispose());
    else holder.material?.dispose();
  });
}


export interface CapBeamRenderOptions {
  theme: 'dark' | 'light';
  showConcrete: boolean;
  showSectionPlane: boolean;
  sectionX: number;
  params: CapBeamParams;
}

export type CapBeamExportFormat = 'glb' | 'gltf' | 'stl' | 'obj' | 'ifc';

export interface CapBeamExportOptions {
  /** 是否把半透明混凝土外框一并导出（默认 true） */
  includeConcrete?: boolean;
  /** 是否导出混凝土棱线（默认 true；STL 等只支持三角面的格式会自动忽略） */
  includeEdges?: boolean;
  /** 是否按实体拆分对象/图层（默认 true）；STL 拆分时会打包成 zip */
  splitObjects?: boolean;
}

export interface CapBeamExportResult {
  blob: Blob;
  fileName: string;
}

type ExportPart = readonly [name: string, offset: number, size: number];

/** 把 pos/norm/color 交错数组拆成独立的 BufferAttribute，便于各类导出器消费 */
function deinterleave(
  src: Float32Array,
  stride: number,
  count: number,
  parts: readonly ExportPart[],
): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  for (const [name, offset, size] of parts) {
    const arr = new Float32Array(count * size);
    for (let i = 0; i < count; i++) {
      const base = i * stride + offset;
      const dst = i * size;
      for (let k = 0; k < size; k++) arr[dst + k] = src[base + k];
    }
    geometry.setAttribute(name, new THREE.BufferAttribute(arr, size));
  }
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * 把渲染用的坐标系（X 长 / Y 高 / Z 宽）转成工程习惯的坐标系：
 * X 沿盖梁长、Y 沿盖梁宽、Z 竖向（Z 向上）。
 *
 * 变换为绕 X 轴 +90° 再沿 Y 平移 +width，即 (x, y, z) → (x, width - z, y)，
 * 是正交变换（行列式为 +1），不会镜像，法向按 (nx, -nz, ny) 同步旋转。
 */
function bakeEngineeringAxes(geometry: THREE.BufferGeometry, width: number) {
  const position = geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (position) {
    const arr = position.array as Float32Array;
    for (let i = 0; i < arr.length; i += 3) {
      const y = arr[i + 1];
      const z = arr[i + 2];
      arr[i + 1] = width - z;
      arr[i + 2] = y;
    }
    position.needsUpdate = true;
  }
  const normal = geometry.getAttribute('normal') as THREE.BufferAttribute | undefined;
  if (normal) {
    const arr = normal.array as Float32Array;
    for (let i = 0; i < arr.length; i += 3) {
      const y = arr[i + 1];
      const z = arr[i + 2];
      arr[i + 1] = -z;
      arr[i + 2] = y;
    }
    normal.needsUpdate = true;
  }
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
}

/** 去掉对象名里不适合做文件名/节点名的字符 */
function sanitizeName(name: string): string {
  return (name || '未命名').replace(/[\\/:*?"<>|]/g, '_').trim() || '未命名';
}

/**
 * 导出时钢筋管的截面边数。
 * 屏幕预览用 4/6 边省性能，但导出文件会被 CAD/BIM 放大查看，
 * 边数太少钢筋截面就是六边形，这里统一用 16 边近似圆。
 */
const EXPORT_TUBE_SIDES = 16;

/** 一批钢筋折线的平均颜色，用于 IFC 的逐对象单色 */
function averageColor(polylines: RebarPolyline3D[]): [number, number, number] {
  if (polylines.length === 0) return [0.85, 0.45, 0.15];
  let r = 0;
  let g = 0;
  let b = 0;
  for (const pl of polylines) {
    r += pl.color[0];
    g += pl.color[1];
    b += pl.color[2];
  }
  return [r / polylines.length, g / polylines.length, b / polylines.length];
}

export class CapBeamThreeRenderer {
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;

  private readonly rebarMaterial: THREE.ShaderMaterial;
  private readonly concreteMaterial: THREE.ShaderMaterial;
  private readonly edgeMaterial: THREE.LineBasicMaterial;
  private readonly sectionMaterial: THREE.MeshBasicMaterial;
  private readonly sectionEdgeMaterial: THREE.LineBasicMaterial;

  private readonly sectionGeometry: THREE.BufferGeometry;
  private readonly sectionEdgeGeometry: THREE.BufferGeometry;

  private readonly rebarMesh: THREE.Mesh;
  private readonly concreteMesh: THREE.Mesh;
  private readonly edgeLines: THREE.LineSegments;
  private readonly sectionMesh: THREE.Mesh;
  private readonly sectionEdges: THREE.LineSegments;

  private sectionKey = '';
  private sceneData: CapBeamSceneData | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    interactionElement: HTMLElement,
    options: { onChange?: () => void } = {},
  ) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.setClearColor(DARK_BG, 1);

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(38, 1, CAMERA_NEAR, CAMERA_FAR);
    this.camera.up.set(0, 1, 0);
    this.camera.position.set(6000, 5000, 14000);

    this.rebarMaterial = new THREE.ShaderMaterial({
      vertexShader: REBAR_VS,
      fragmentShader: REBAR_FS,
      transparent: false,
      depthWrite: true,
      depthTest: true,
    });

    this.concreteMaterial = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: CONCRETE_COLOR_DARK.clone() } },
      vertexShader: CONCRETE_VS,
      fragmentShader: CONCRETE_FS,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.FrontSide,
    });

    this.edgeMaterial = new THREE.LineBasicMaterial({
      transparent: true,
      depthWrite: true,
      depthTest: true,
    });

    this.sectionMaterial = new THREE.MeshBasicMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
    });

    this.sectionEdgeMaterial = new THREE.LineBasicMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
    });

    this.sectionGeometry = new THREE.BufferGeometry();
    this.sectionGeometry.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(18), 3),
    );
    this.sectionEdgeGeometry = new THREE.BufferGeometry();
    this.sectionEdgeGeometry.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(24), 3),
    );

    this.rebarMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.rebarMaterial);
    this.rebarMesh.frustumCulled = false;
    this.rebarMesh.renderOrder = 0;

    this.concreteMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.concreteMaterial);
    this.concreteMesh.frustumCulled = false;
    this.concreteMesh.renderOrder = 1;

    this.edgeLines = new THREE.LineSegments(new THREE.BufferGeometry(), this.edgeMaterial);
    this.edgeLines.frustumCulled = false;
    this.edgeLines.renderOrder = 2;

    this.sectionMesh = new THREE.Mesh(this.sectionGeometry, this.sectionMaterial);
    this.sectionMesh.frustumCulled = false;
    this.sectionMesh.renderOrder = 3;

    this.sectionEdges = new THREE.LineSegments(this.sectionEdgeGeometry, this.sectionEdgeMaterial);
    this.sectionEdges.frustumCulled = false;
    this.sectionEdges.renderOrder = 4;

    this.scene.add(this.rebarMesh, this.concreteMesh, this.edgeLines, this.sectionMesh, this.sectionEdges);

    this.controls = new OrbitControls(this.camera, interactionElement);
    this.controls.enableDamping = false;
    this.controls.screenSpacePanning = true;
    this.controls.minDistance = MIN_DISTANCE;
    this.controls.maxDistance = MAX_DISTANCE;
    this.controls.minPolarAngle = 0.05;
    this.controls.maxPolarAngle = Math.PI - 0.05;
    // 与旧交互手感对齐：约 0.0075 rad/px 旋转、距离×0.0014 /px 平移
    this.controls.rotateSpeed = 0.62;
    this.controls.panSpeed = 0.4;
    this.controls.zoomSpeed = 1;
    this.controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.PAN,
    };
    if (options.onChange) {
      const onChange = options.onChange;
      this.controls.addEventListener('change', () => onChange());
    }

    // Shift + 左键 = 平移（OrbitControls 默认不支持，这里在捕获阶段改按键映射）
    interactionElement.addEventListener(
      'pointerdown',
      (e) => {
        this.controls.mouseButtons.LEFT = e.shiftKey ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
      },
      true,
    );
  }

  /** 上传/重建几何（参数或选中项变化时调用） */
  uploadScene(scene: CapBeamSceneData) {
    this.sceneData = scene;
    const nextRebar = new THREE.BufferGeometry();
    if (scene.rebarVertCount > 0) {
      // pos(3) + norm(3) + color(3) 交错布局，与旧渲染器完全一致
      const buffer = new THREE.InterleavedBuffer(scene.rebarVerts, 9);
      nextRebar.setAttribute('position', new THREE.InterleavedBufferAttribute(buffer, 3, 0));
      nextRebar.setAttribute('normal', new THREE.InterleavedBufferAttribute(buffer, 3, 3));
      nextRebar.setAttribute('aColor', new THREE.InterleavedBufferAttribute(buffer, 3, 6));
    }

    const nextConcrete = new THREE.BufferGeometry();
    if (scene.concreteVertCount > 0) {
      const buffer = new THREE.InterleavedBuffer(scene.concreteVerts, 6);
      nextConcrete.setAttribute('position', new THREE.InterleavedBufferAttribute(buffer, 3, 0));
      nextConcrete.setAttribute('normal', new THREE.InterleavedBufferAttribute(buffer, 3, 3));
    }

    const nextEdges = new THREE.BufferGeometry();
    if (scene.concreteEdgeVerts.length > 0) {
      nextEdges.setAttribute('position', new THREE.BufferAttribute(scene.concreteEdgeVerts, 3));
    }

    this.rebarMesh.geometry.dispose();
    this.concreteMesh.geometry.dispose();
    this.edgeLines.geometry.dispose();

    this.rebarMesh.geometry = nextRebar;
    this.concreteMesh.geometry = nextConcrete;
    this.edgeLines.geometry = nextEdges;

    this.rebarMesh.visible = scene.rebarVertCount > 0;
    this.sectionKey = '';
  }

  setSize(width: number, height: number, dpr: number) {
    const ratio = Math.max(0.5, Math.min(dpr, 2));
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
  }

  /** 由预设视角（等轴测/正/侧/顶）或复位操作驱动相机 */
  setOrbitCamera(cam: OrbitCamera) {
    const target = new THREE.Vector3(cam.target.x, cam.target.y, cam.target.z);
    const cp = Math.cos(cam.pitch);
    const sp = Math.sin(cam.pitch);
    this.camera.up.set(0, 1, 0);
    this.camera.position.set(
      cam.target.x + cam.distance * cp * Math.cos(cam.yaw),
      cam.target.y + cam.distance * sp,
      cam.target.z + cam.distance * cp * Math.sin(cam.yaw),
    );
    if (Math.abs(this.camera.fov - cam.fovDeg) > 0.001) {
      this.camera.fov = cam.fovDeg;
      this.camera.updateProjectionMatrix();
    }
    this.controls.target.copy(target);
    this.camera.lookAt(target);
    this.controls.update();
  }

  /** 从 three 相机反算 OrbitCamera（供 HUD 坐标轴指示器使用） */
  getOrbitCamera(): OrbitCamera {
    const target = this.controls.target;
    const pos = this.camera.position;
    const dx = pos.x - target.x;
    const dy = pos.y - target.y;
    const dz = pos.z - target.z;
    const distance = Math.hypot(dx, dy, dz) || 1;
    const pitch = Math.asin(Math.max(-1, Math.min(1, dy / distance)));
    const yaw = Math.atan2(dz, dx);
    return {
      target: { x: target.x, y: target.y, z: target.z },
      yaw,
      pitch,
      distance,
      fovDeg: this.camera.fov,
    };
  }

  render(options: CapBeamRenderOptions) {
    this.applyTheme(options.theme);

    this.concreteMesh.visible = options.showConcrete;
    this.edgeLines.visible = options.showConcrete;
    this.sectionMesh.visible = options.showSectionPlane;
    this.sectionEdges.visible = options.showSectionPlane;

    if (options.showSectionPlane) {
      this.updateSectionGeometry(options.params, options.sectionX);
    }

    this.renderer.render(this.scene, this.camera);
  }

  private applyTheme(theme: 'dark' | 'light') {
    this.renderer.setClearColor(theme === 'light' ? LIGHT_BG : DARK_BG, 1);

    const concrete = theme === 'light' ? CONCRETE_COLOR_LIGHT : CONCRETE_COLOR_DARK;
    (this.concreteMaterial.uniforms.uColor.value as THREE.Vector4).copy(concrete);

    const edge = theme === 'light' ? EDGE_COLOR_LIGHT : EDGE_COLOR_DARK;
    this.edgeMaterial.color.setRGB(edge.x, edge.y, edge.z);
    this.edgeMaterial.opacity = edge.w;

    this.sectionMaterial.color.setRGB(SECTION_COLOR.x, SECTION_COLOR.y, SECTION_COLOR.z);
    this.sectionMaterial.opacity = SECTION_COLOR.w;

    this.sectionEdgeMaterial.color.setRGB(
      SECTION_EDGE_COLOR.x,
      SECTION_EDGE_COLOR.y,
      SECTION_EDGE_COLOR.z,
    );
    this.sectionEdgeMaterial.opacity = SECTION_EDGE_COLOR.w;
  }

  private updateSectionGeometry(params: CapBeamParams, sectionX: number) {
    const sx = Math.max(0, Math.min(params.length, sectionX));
    const key = `${params.length}|${params.height}|${params.width}|${params.chamferWidth}|${params.chamferHeight}|${sx}`;
    if (key === this.sectionKey) return;
    this.sectionKey = key;

    const y0 = capBeamBottomYAt(params, sx);
    const y1 = params.height;
    const W = params.width;
    const pad = SECTION_PAD;

    const quad = this.sectionGeometry.getAttribute('position') as THREE.BufferAttribute;
    quad.setXYZ(0, sx, y0 - pad, -pad);
    quad.setXYZ(1, sx, y0 - pad, W + pad);
    quad.setXYZ(2, sx, y1 + pad, W + pad);
    quad.setXYZ(3, sx, y0 - pad, -pad);
    quad.setXYZ(4, sx, y1 + pad, W + pad);
    quad.setXYZ(5, sx, y1 + pad, -pad);
    quad.needsUpdate = true;
    this.sectionGeometry.computeBoundingSphere();

    const edges = this.sectionEdgeGeometry.getAttribute('position') as THREE.BufferAttribute;
    const pts: Array<[number, number, number]> = [
      [sx, y0 - pad, -pad],
      [sx, y0 - pad, W + pad],
      [sx, y0 - pad, W + pad],
      [sx, y1 + pad, W + pad],
      [sx, y1 + pad, W + pad],
      [sx, y1 + pad, -pad],
      [sx, y1 + pad, -pad],
      [sx, y0 - pad, -pad],
    ];
    pts.forEach((p, i) => edges.setXYZ(i, p[0], p[1], p[2]));
    edges.needsUpdate = true;
    this.sectionEdgeGeometry.computeBoundingSphere();
  }

  /**
   * 导出当前三维模型。
   *
   * - 坐标系：工程习惯 X 沿长、Y 沿宽、Z 竖向（Z 向上），见 bakeEngineeringAxes。
   * - 材质：渲染用的自定义 ShaderMaterial 无法写进 glTF，导出时改用通用材质副本。
   * - 单位：glTF 按规范以米计（mm → m 缩放 0.001）；STL/OBJ 无单位约定，保持毫米。
   * - 拆分：每类钢筋实体、混凝土各自成为独立命名对象（glTF 节点 / OBJ o），
   *   STL 不支持多对象，拆分时打包成 zip，每个对象一个 .stl。
   */
  async exportModel(
    format: CapBeamExportFormat,
    options: CapBeamExportOptions = {},
  ): Promise<CapBeamExportResult> {
    const scene = this.sceneData;
    if (!scene) throw new Error('三维场景尚未就绪');

    const width = scene.params.width;
    const splitObjects = options.splitObjects !== false;
    const includeConcrete = options.includeConcrete !== false;
    const includeEdges = options.includeEdges !== false;

    const group = new THREE.Group();
    group.name = '盖梁';
    if (format === 'glb' || format === 'gltf') group.scale.setScalar(0.001);

    const rebarGroup = new THREE.Group();
    rebarGroup.name = '钢筋';
    group.add(rebarGroup);

    const rebarMaterial = new THREE.MeshStandardMaterial({
      name: 'RebarSteel',
      vertexColors: true,
      metalness: 0.35,
      roughness: 0.45,
    });

    // IFC 需要逐对象的单色 + 透明度，几何直接从 polylines 重件并登记到这里
    const ifcParts: IfcPart[] = [];

    if (splitObjects) {
      // 按实体（骨架 / 箍筋类型）分桶，每桶一个独立网格
      const buckets = new Map<string, RebarPolyline3D[]>();
      for (const polyline of scene.polylines) {
        const key = polyline.owner || '钢筋';
        const list = buckets.get(key);
        if (list) list.push(polyline);
        else buckets.set(key, [polyline]);
      }
      for (const [owner, polylines] of buckets) {
        const tubes = buildTubeGeometry(polylines, { sides: EXPORT_TUBE_SIDES });
        if (tubes.vertCount <= 0) continue;
        const geometry = deinterleave(tubes.verts, 9, tubes.vertCount, [
          ['position', 0, 3],
          ['normal', 3, 3],
          ['color', 6, 3],
        ]);
        bakeEngineeringAxes(geometry, width);
        const mesh = new THREE.Mesh(geometry, rebarMaterial);
        mesh.name = sanitizeName(owner);
        rebarGroup.add(mesh);
        ifcParts.push({
          name: mesh.name,
          positions: geometry.getAttribute('position').array as Float32Array,
          color: averageColor(polylines),
        });
      }
    } else if (scene.polylines.length > 0) {
      const tubes = buildTubeGeometry(scene.polylines, { sides: EXPORT_TUBE_SIDES });
      if (tubes.vertCount > 0) {
        const geometry = deinterleave(tubes.verts, 9, tubes.vertCount, [
          ['position', 0, 3],
          ['normal', 3, 3],
          ['color', 6, 3],
        ]);
        bakeEngineeringAxes(geometry, width);
        const mesh = new THREE.Mesh(geometry, rebarMaterial);
        mesh.name = '钢筋';
        rebarGroup.add(mesh);
        ifcParts.push({
          name: mesh.name,
          positions: geometry.getAttribute('position').array as Float32Array,
          color: averageColor(scene.polylines),
        });
      }
    }

    const concreteGroup = new THREE.Group();
    concreteGroup.name = '混凝土';
    group.add(concreteGroup);

    if (includeConcrete && scene.concreteVertCount > 0) {
      const geometry = deinterleave(scene.concreteVerts, 6, scene.concreteVertCount, [
        ['position', 0, 3],
        ['normal', 3, 3],
      ]);
      bakeEngineeringAxes(geometry, width);
      const material = new THREE.MeshStandardMaterial({
        name: 'Concrete',
        color: new THREE.Color(0.62, 0.72, 0.86),
        metalness: 0.02,
        roughness: 0.9,
        transparent: true,
        opacity: 0.25,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = '混凝土';
      concreteGroup.add(mesh);
      ifcParts.push({
        name: mesh.name,
        positions: geometry.getAttribute('position').array as Float32Array,
        color: [0.62, 0.72, 0.86],
        transparency: 0.75,
      });

      if (includeEdges && scene.concreteEdgeVerts.length > 0) {
        const edgeGeometry = new THREE.BufferGeometry();
        edgeGeometry.setAttribute(
          'position',
          new THREE.BufferAttribute(scene.concreteEdgeVerts.slice(), 3),
        );
        bakeEngineeringAxes(edgeGeometry, width);
        const lines = new THREE.LineSegments(
          edgeGeometry,
          new THREE.LineBasicMaterial({
            name: 'ConcreteEdge',
            color: new THREE.Color(0.25, 0.5, 0.85),
          }),
        );
        lines.name = '混凝土轮廓';
        concreteGroup.add(lines);
      }
    }

    group.updateMatrixWorld(true);

    const baseName = `盖梁三维模型-${scene.params.length}x${scene.params.height}x${scene.params.width}`;

    try {
      if (format === 'glb' || format === 'gltf') {
        const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
        const binary = format === 'glb';
        const result = await new GLTFExporter().parseAsync(group, { binary, onlyVisible: true });
        const blob = binary
          ? new Blob([result as ArrayBuffer], { type: 'model/gltf-binary' })
          : new Blob([JSON.stringify(result, null, 2)], { type: 'model/gltf+json' });
        return { blob, fileName: `${baseName}.${format}` };
      }

      if (format === 'stl') {
        const { STLExporter } = await import('three/addons/exporters/STLExporter.js');
        const exporter = new STLExporter();
        const meshes: THREE.Mesh[] = [];
        group.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) meshes.push(obj as THREE.Mesh);
        });

        // STL 格式本身没有对象/图层概念：拆分时每个对象单独一个 .stl 并打包成 zip
        if (splitObjects && meshes.length > 1) {
          const entries: ZipEntry[] = [];
          for (const mesh of meshes) {
            const holder = new THREE.Group();
            holder.add(mesh.clone(false));
            holder.updateMatrixWorld(true);
            const data = exporter.parse(holder, { binary: true }) as unknown as DataView;
            entries.push({
              name: `${sanitizeName(mesh.name)}.stl`,
              data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
            });
          }
          const readme = [
            '盖梁三维模型（按对象拆分）',
            `外形：长 ${scene.params.length} × 高 ${scene.params.height} × 宽 ${scene.params.width}（单位 mm）`,
            '坐标系：X 沿盖梁长、Y 沿盖梁宽、Z 竖向（Z 向上）',
            '每个 .stl 对应一个对象，可单独导入后按需合并。',
          ].join('\r\n');
          entries.push({
            name: 'README.txt',
            data: new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(readme)]),
          });
          return { blob: createStoreZip(entries), fileName: `${baseName}-stl.zip` };
        }

        const data = exporter.parse(group, { binary: true }) as unknown as DataView;
        return {
          blob: new Blob([data.buffer as ArrayBuffer], { type: 'model/stl' }),
          fileName: `${baseName}.stl`,
        };
      }

      if (format === 'ifc') {
        // 只导几何：每个 Mesh 一个 IfcBuildingElementProxy，线对象（混凝土轮廓）不参与
        const text = buildIfc(ifcParts, {
          projectName: '盖梁三维模型',
          fileName: `${baseName}.ifc`,
        });
        return {
          blob: new Blob([text], { type: 'application/x-step' }),
          fileName: `${baseName}.ifc`,
        };
      }

      const { OBJExporter } = await import('three/addons/exporters/OBJExporter.js');
      const text = new OBJExporter().parse(group);
      return {
        blob: new Blob([text], { type: 'text/plain;charset=utf-8' }),
        fileName: `${baseName}.obj`,
      };
    } finally {
      disposeObject(group);
    }
  }

  dispose() {
    this.controls.dispose();
    this.sectionGeometry.dispose();
    this.sectionEdgeGeometry.dispose();
    this.rebarMesh.geometry.dispose();
    this.concreteMesh.geometry.dispose();
    this.edgeLines.geometry.dispose();
    this.rebarMaterial.dispose();
    this.concreteMaterial.dispose();
    this.edgeMaterial.dispose();
    this.sectionMaterial.dispose();
    this.sectionEdgeMaterial.dispose();
    this.renderer.dispose();
  }
}
