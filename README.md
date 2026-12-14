# 桥梁钢筋布置原型（rebar-node-prototype）

参数化 + 节点化的钢筋布置 Web 原型：用「参数 → 节点图 → 几何 → 校验 → 画布/三维」这条链路验证布筋工作流。
技术栈：Vite 5 + React 18 + TypeScript + @xyflow/react（节点图）+ Zustand（状态）+ three.js（仅三维窗格，懒加载）。

> 设计背景见 [`方案.md`](./方案.md)（框架 v0.3/v0.7）与 [`1.md`](./1.md)（架构与两种工作模式）。

---

## 1. 快速开始

```bash
npm install
npm run dev      # 开发服务器 http://localhost:5173（0.0.0.0 监听）
npm run build    # tsc -b && vite build，输出到 dist/
npm run preview  # 预览构建产物 http://localhost:4173
npx tsc -b       # 只做类型检查（改完代码先跑这个，比 build 快）
```

- 钢筋大样库依赖本地文件系统：`vite.config.ts` 里的 `templateApiPlugin` 把 `/api/templates` 挂到中间件上，**dev 和 preview 都有**，纯静态部署时会失效。
- 入口页（`HomePortal`）选模式：**自由布筋**（简化外轮廓顶点编辑 + 从大样库导入钢筋）/ **盖梁布筋**（工程专项四视图 + 从大样库导入骨架/箍筋）/ **钢筋大样库**（高级工作台：分组管理、节点图编辑与测试场景调试）。
- 数据存在浏览器 `localStorage`，见 §7。

---

## 2. 目录地图（先看这张表定位功能）

### 2.1 应用骨架

| 功能 | 位置 |
|---|---|
| 路由/模式切换（home、free、capbeam、library、实体编辑） | `src/App.tsx` |
| 全局状态、所有 action、持久化、撤销重做 | `src/store.ts`（`useAppStore`） |
| 顶栏（模式、求值模式、视图切换、导入导出、主题） | `src/components/TopBar.tsx` |
| 底部状态栏（错误/警告/同步状态/toast） | `src/components/StatusBar.tsx` |
| 首页模式选择卡片（三场景入口） | `src/components/HomePortal.tsx` |
| 钢筋大样导入弹窗（分组筛选、形状预览、参数摘要） | `src/components/TemplateLibrary.tsx` + `src/components/RebarPreviewSvg.tsx` |
| 大样库 API 与合成预览工具 | `src/templates.ts` + `src/templatePreview.ts` |
| 全局样式（含主题变量） | `src/styles.css` |

### 2.2 自由布筋与钢筋大样库工作台

| 功能 | 位置 |
|---|---|
| 节点图编辑器（仅在「钢筋大样库」模式下可用） | `src/components/GraphEditor.tsx` |
| 节点卡片渲染（端口、内联参数、菜单） | `src/components/NodeCard.tsx` |
| 节点图结果的浮动预览 | `src/components/GraphPreview.tsx` |
| 大样库第一层：分组管理与大样预览选择页 | `src/components/LibraryBrowser.tsx` |
| 大样库第二层：当前编辑大样与测试场景侧栏 | `src/components/LibrarySidebar.tsx` |
| 右侧属性面板（顶点坐标/对象参数/大样归档/引用/检查/底部保存大样） | `src/components/Inspector.tsx` |
| 左侧对象列表（外轮廓 + 直线辅助线 + 导入的钢筋组，排序/显隐/重命名） | `src/components/ObjectList.tsx` |
| 二维画布（缩放平移、顶点拖拽/插删、拖绘外轮廓、直线辅助线与测试钢筋） | `src/components/CanvasView.tsx` |
| **节点注册表（新增节点改这里）** | `src/nodes.ts`（`NODE_LIST` / `NODE_DEFS`） |
| 求值引擎（按项目内顺序求值、汇总问题） | `src/engine.ts`（`evaluateAll`） |
| 表达式节点求值 | `src/expr.ts` |

### 2.3 盖梁布筋模式

| 功能 | 位置 |
|---|---|
| 四视图总览（立面/侧面/平面/三维，窗格最大化） | `src/components/CapBeamQuadView.tsx`（`ElevationPane` / `SectionPane` / `PlanPane`） |
| 三维窗格（React 壳 + HUD 交互 + 导出菜单） | `src/components/CapBeam3DView.tsx` |
| 左侧构件树（骨架/箍筋、增删、进入编辑） | `src/components/CapBeamObjectList.tsx` |
| 右侧面板（尺寸参数、剖切位置 I-I、汇总、空间布置、检查） | `src/components/CapBeamInspector.tsx` |
| 盖梁几何与求值（外轮廓、截面、布置位置、截面求交） | `src/capbeamGeometry.ts` |
| 盖梁数据模型 | `src/capbeamModel.ts` |
| 默认工程（初始两套骨架 + 两套箍筋） | `src/capbeamDefault.ts` |

### 2.4 三维与导出（最近重构过，重点）

| 功能 | 位置 |
|---|---|
| three.js 渲染器 + OrbitControls + **全部导出格式** | `src/capbeam3dThree.ts`（`CapBeamThreeRenderer`） |
| 场景构建（钢筋→管、混凝土实体、2D 兜底、轴指示器） | `src/capbeam3d.ts` |
| IFC4 几何导出（纯手写 STEP，无第三方依赖） | `src/ifcExport.ts`（`buildIfc`） |
| 极简 ZIP 打包（STL 分包用） | `src/zipStore.ts`（`createStoreZip`） |
| 三维窗格样式 | `src/styles.css` → `/* ---------- 3D viewport ---------- */` |

### 2.5 通用几何与数据模型

| 功能 | 位置 |
|---|---|
| 几何基础类型（Vec2/Curve/Chain/Loop/Rebar/Construction） | `src/model.ts` |
| 几何工具（弧、采样、包围盒、求交等，1000+ 行） | `src/geometry.ts` |
| 钢筋分段行走（直段/弯钩/弧段/绕行/阵列等分段语义） | `src/rebarSegments.ts` |
| 世界坐标 ↔ 屏幕坐标、SVG path 生成 | `src/path.ts` |

---

## 3. 数据流

```
参数（param.number / param.point 节点）
   ↓ 节点图（每对象一张，React Flow）
NODE_DEFS[kind].evaluate()
   ↓
Item.rebars: Rebar[]（Chain + 直径 + 来源节点）
   ↓                         ↓
engine.evaluateAll()      CanvasView / GraphPreview（2D 绘制）
   ↓
Issue[]（状态栏错误/警告 + Inspector 检查区）
```

盖梁模式是同一套思路的专项版：`evaluateCapBeamProject(project)` 先由 `params` 造外轮廓（`buildCapBeamElevationLoop`），再把每个骨架/箍筋实体的**节点图**在对应位置实例化（骨架沿 Z 布置、箍筋沿 X 布置），产出 `CapBeamEvaluation`，供四视图与三维消费。

---

## 4. 三种模式要点

**自由布筋**：面向设计人员，隐藏节点图编辑。1 个简化多边形外轮廓（支持画布拖绘、顶点拖拽、边中点插点、右键/属性栏增删顶点）+ 若干从「钢筋大样库」导入的钢筋组；右侧仅展示可调参数、控制点与引用绑定。

**盖梁布筋**：尺寸参数（长/高/宽/倒角）驱动轮廓；立面图上点箍筋投影线或拖动剖切滑块改变**侧面剖切位置 I-I**；进入骨架/箍筋编辑后同样隐藏节点图，只保留从钢筋大样库导入与参数调节，退出后回到四视图。

**钢筋大样库**：采用两层工作流——第一层（`LibraryBrowser`）集中进行分组管理、大样预览浏览、拖拽排序与新建/上传；点击大样进入第二层编辑工作台（`LibrarySidebar` + 画布/节点图 + `Inspector`），在画布拖绘或调整测试外轮廓与测试参考钢筋（`simpleContour` / `simpleRebar`），实时调试大样节点图并通过右侧属性面板底部的「保存大样 / 另存为」保存到服务端。

---

## 5. 三维窗格（改之前请先读完）

### 5.1 三层结构

```
CapBeam3DView.tsx           ← React 壳：尺寸监听、主题、工具条、导出菜单、HUD 坐标轴
  └─ 动态 import('capbeam3dThree')  ← three 在独立 chunk，首屏不加载
       └─ CapBeamThreeRenderer ← WebGLRenderer / 材质 / OrbitControls / 导出
  └─ capbeam3d.ts            ← 与 three 无关：buildCapBeamScene、2D 兜底、轴指示器、相机数学
```

**为什么要 `glStatus: loading | ready | fallback` 状态机**：three 是异步 chunk，若在它就绪前调用 `glCanvas.getContext('2d')` 画兜底图，canvas 类型会被锁死，three 之后只能报
`Canvas has an existing context of a different type` 并永久退化为 2D。**因此 loading 阶段绝不绘制主画布**，只有明确失败才进 fallback。改这块时务必保留这个约束。

- 叠了两个 canvas：`cap3d-canvas`（WebGL，three 持有）+ `cap3d-hud`（2D，轴指示器 + 承接指针事件）。OrbitControls 绑在 **HUD canvas** 上。
- 交互：左键旋转、右键/中键平移、Shift+左键平移（捕获阶段改 `mouseButtons.LEFT`）、滚轮缩放、双击回等轴测；工具条有等轴测/正/侧/顶预设。
- 渲染按需触发（`controls` 的 `change` 事件 → `drawNow`），静止时零 GPU 占用。

### 5.2 坐标系（两套，别混）

| 场景 | 轴向 |
|---|---|
| 屏幕预览 / 四视图 | X 长、**Y 高（竖向）**、Z 宽 |
| **导出文件** | X 长、**Y 宽**、**Z 竖向（Z 向上）** ← 工程习惯 |

导出时由 `bakeEngineeringAxes(geometry, width)` 把顶点从渲染系烘焙到工程系：`(x, y, z) → (x, width − z, y)`（绕 X 轴 +90° 再沿 Y 平移，正交变换，不镜像），法向同步 `(nx, −nz, ny)`。

### 5.3 导出格式

入口：三维窗格右下角「导出」→ 菜单（`CapBeam3DView.handleExport` → `CapBeamThreeRenderer.exportModel`）。

| 格式 | 实现 | 单位 | 备注 |
|---|---|---|---|
| `.glb` | `GLTFExporter`（binary） | **米**（根节点 0.001 缩放矩阵） | 保留钢筋顶点色 `COLOR_0`、混凝土半透明 |
| `.gltf` | `GLTFExporter`（json） | 米 | 同上，文本格式 |
| `.stl` | `STLExporter` | 毫米 | 只有三角面；勾选拆分时 → **zip**，每对象一个 stl + README.txt |
| `.obj` | `OBJExporter` | 毫米 | 每个对象一个 `o`；**OBJ 不写顶点色** |
| `.ifc` | 自研 `buildIfc` | 毫米（IFC 单位声明 mm） | IFC4，只写几何：`IfcBuildingElementProxy` + `IfcTriangulatedFaceSet` + 颜色样式 |

菜单里两个开关：**按钢筋分类拆分对象**（每类骨架/箍筋一个命名对象，glTF 节点树为 `盖梁 → 钢筋 → 骨架 A…`，OBJ 为独立 `o`）、**含混凝土外框**（关掉可只导钢筋）。

三个容易踩的点：
1. **导出用 `EXPORT_TUBE_SIDES = 16`**（`capbeam3dThree.ts` 顶部常量）。预览为了性能用 4/6 边，导出必须在 CAD 里看得像圆。
2. **IFC 样式统一用 `IfcSurfaceStyleRendering`**，不要用 `IfcSurfaceStyleShading`——web-ifc 及不少 CAD 不认后者，颜色会变白。
3. 导出器的 import 都是**动态 import**，所以 `three/addons/exporters/*` 会各自成 chunk，别改成顶层 import，否则首屏变大。

### 5.4 想加一种导出格式

1. `CapBeamExportFormat` 加字面量；
2. `exportModel` 里加分支（几何对象已经建好在 `group` 里，IFC 走 `ifcParts` 数组）；
3. `CapBeam3DView` 的菜单加一个按钮；
4. 注意单位/轴向：glTF 系用米，其余用毫米；几何在进入 `group` 前已经烘焙成工程轴向。

---

## 6. 节点系统

- 注册表：`src/nodes.ts` 的 `NODE_LIST`（当前 63 种节点，`category` 六类：输入 11（含 `param.diameter` 本筋直径）/ 几何 16 / 钢筋 9 / 引用 9（含 `ref.guideLine` 辅助线引用、`point.pick` 点筛选）/ 钢筋段落 15 / 输出 2；`kind` 前缀分别是 `param.*`、`math.*`+`point.*`+`vector.*`+`curve.*`+`contour.*`+`geom.*`、`rebar.*`、`ref.*`、`seg.*`、`output.*`）。钢筋直径挂在钢筋大样（`Item.diameter`）上，外轮廓保护层厚度挂在轮廓（`simpleContour.cover` / `CapBeamParams.cover`）上，撞停与投影节点支持自动叠加「本筋半径 + 目标筋半径 + 外轮廓保护层」。
- 加节点：往 `NODE_LIST` 里加一项（`kind/label/category/inputs/outputs/defaultProps/evaluate`），`Inspector` 与 `NodeCard` 自动支持；若需要自定义属性面板，在 `Inspector.tsx` 里按 `kind` 加分支（对应「参数设置/控制点设置/引用设置/投影设置」等 section）。
- 求值纯函数化：`evaluate(inputs, node)` 返回输出 Map，节点间只通过端口传值。
- 钢筋分段类节点（`seg.*`）依赖 `src/rebarSegments.ts` 的「按方向走一步」模型：直段、弯钩、弧段、沿边绕行、嵌套/分段阵列等。

---

## 7. 持久化与文件格式

| 项 | 值 |
|---|---|
| 自由模式工程 | `localStorage['rebar-node-proto-v4']` |
| 大样库测试场景 | `localStorage['rebar-library-scene-v1']` |
| 盖梁工程 | `localStorage['rebar-capbeam-v1']` |
| 主题 | `localStorage['rebar-node-theme']`（dark / light / system） |
| 默认工程（首启） | `src/defaultProject.json`（被 `store.ts` import） |
| 工程导出文件名 | 顶栏「导出」→ `rebar-layout.json` / `cap-beam-layout.json`（`TopBar.tsx`） |
| 根目录示例/备份 | `rebar-layout.json`（自由模式工程样本，不参与运行时） |
| 钢筋大样库 | `templates/<uuid>.json` 与 `templates/_meta.json`（分组列表），经 `/api/templates` 读写 |

大样文件结构（`vite.config.ts` 写入）：

```json
{ "version": 1, "kind": "rebar-group", "id": "<uuid>", "name": "…", "color": "#…",
  "group": "骨架主筋", "description": "…", "preview": { "rebars": [...] },
  "graph": { "nodes": [...], "edges": [...] }, "order": 0, "createdAt": "…", "updatedAt": "…" }
```

接口：`GET /api/templates`（列表，含 `exposedParams`/`refSummary`）、`POST`（新建）、`GET|PUT /api/templates/groups`（分组读取/增改删）、`PUT /api/templates/order`（排序）、`GET|PATCH|DELETE /api/templates/:id`。

---

## 8. 样式与主题

`src/styles.css` 用注释分段，按注释定位即可：
`top bar / workspace / object list / inspector / multi select / status bar / canvas / graph editor / graph result preview overlay / react flow node card / object drag reorder / template library / top toast / home portal / topbar back & capbeam / capbeam quad view / section position controls / 3D viewport / capbeam inspector`

- 主题由 `document.documentElement.dataset.theme` 驱动，颜色全部走 CSS 变量（`--surface-bar`、`--border`、`--text-dim`、`--accent`、`--seg-active-bg` 等）。
- 三维窗格内部颜色不读 CSS 变量：在 `capbeam3dThree.ts`/`capbeam3d.ts` 里按 `theme` 分支写死（`DARK_BG`、`CONCRETE_COLOR_*`、`EDGE_COLOR_*`）。

---

## 9. 交互速查

| 操作 | 说明 |
|---|---|
| `Ctrl/Cmd + Enter` | 手动求值模式下「运行全部」（`App.tsx`） |
| 节点图内 `Delete/Backspace` | 删除选中节点/连线 |
| `Ctrl/Cmd + Z` / `Shift+Z` / `Y` | 撤销 / 重做 / 重做 |
| `Ctrl/Cmd + C` / `V` | 复制 / 粘贴节点 |
| 三维：左键拖 / 右键或 Shift+左键 / 滚轮 / 双击 | 旋转 / 平移 / 缩放 / 回等轴测 |
| 立面图点箍筋投影线 | 把侧面剖切位置移到该箍筋 |

---

## 10. 约定与已知坑

- **单位毫米、Y 轴向上**（自由模式 2D）；三维预览 Y 竖向，导出为 Z 竖向（见 §5.2）。
- **three 必须懒加载**：`capbeam3dThree.ts` 只能被 `import()` 引入，否则主 bundle 会多 ~130 KB gzip。
- **别在 three 就绪前对主画布取 2D 上下文**（会永久锁死 canvas 类型，见 §5.1）。
- 大量节点图逻辑是纯函数，改几何算法优先动 `geometry.ts` / `rebarSegments.ts`，不要在组件里算。
- `dist/` 是**被 git 跟踪的构建产物**，`npm run build` 会改动它；不想提交就 `git checkout -- dist`。
- 开发模式开着 `React.StrictMode`，effect 会双执行——涉及 WebGL/事件监听的初始化必须能安全重复（当前实现靠 `cancelled` 标志 + `dispose()`）。
- `.trae/` 是本地工具目录，未跟踪。

---

## 11. 排查入口

- 三维问题：控制台搜前缀 `[capbeam3d]`（初始化失败/chunk 加载失败/导出失败都会带这个前缀）。
- 求值/校验问题：底部状态栏「错误 / 警告」计数 → 右侧 Inspector 的「检查」区。
- 模板库 404：确认跑的是 `npm run dev` 或 `npm run preview`（API 是 vite 中间件，静态托管不提供）。
- 状态丢了：清 `localStorage` 会回到 `defaultProject.json` + `createDefaultCapBeamProject()`。
