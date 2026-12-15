/**
 * 三维实体与闭合多面体动作编译器（含模板几何体、棱柱、球体、面片与自动绕向修正）。
 */
import { type PrimitiveSpec, type Vector3 } from "@draw/dsl"
import {
  areCoplanar,
  buildFromPoints,
  buildOpenSurface,
  buildPrismTopology,
  buildSolidTemplate,
  DEFAULT_SOLID_SEGMENTS,
  prismEdgeLabel,
  prismPointLabel,
  regularPyramidShape,
  regularTetrahedronShape,
  roundFrustumShape,
  solveCircumsphere3,
  solveInsphere3,
  templateEdgeLabel,
  templatePointLabel,
  validatePrismInput,
  type BuilderContext,
  type SolidBoundary,
  type SolidBuildResult,
  type TemplateSolidPrimitive
} from "@draw/geometry-kernel"
import { solidTopology3 } from "../sectionRecompute"
import { type ActionContext, type ActionDiagnostic, type CompileResult, type DraftAction } from "./types"
import { diagnostic } from "./actionHelpers"

export function compileTemplateSolid(solidId: string, primitive: TemplateSolidPrimitive): SolidBuildResult {
  /**
   * **刻意不传自定义 `BuilderContext`**：这里必须与"事后重算子对象坐标"的那一处
   * （`operations.ts` 的 `syncTemplateTopology`）**逐字同一套命名**。
   *
   * 两者都走 `buildSolidTemplate` 的默认上下文 `createBuilderContext(primitive.id)`，
   * 名字形如 `<solidId>-point-1` / `-edge-15` / `-face-9`，多面体是 `<solidId>-polyhedron-27`。
   * 重算那一步是**按 id 回填**顶点坐标的：两套命名一旦分叉，顶点就永远回填不上，
   * 表现就是"值改了、画布不动"。曾经动作层自己发明过一套 `<solidId>:v0`，正是那个坑。
   */
  return buildSolidTemplate({ ...primitive, id: solidId })
}

/** 动作层与文档层是两套词汇，翻译只发生在这一个地方（导出是为了让这条"唯一入口"能被单测直接钉住）。 */
export function templatePrimitiveFor(inputs: Extract<DraftAction, { actionId: "solid.create_template" }>["inputs"], id: string): TemplateSolidPrimitive {
  const label = inputs.label === undefined ? {} : { label: inputs.label }
  /**
   * 动作层（模型看到的那一层）是模板无关的：`origin` + `size`（`@draw/agent-core` 的 `schemas.ts` 里
   * `size` 的 `appliesWhen` 就是 `["cube", "pyramid"]`）。文档层却是**每个模板一套形状**
   *（`@draw/dsl` 的 `validateDocument`）：立方体 `origin` + `size`、棱锥 `baseCenter` + `baseSize` + `height`、
   * 圆柱 / 圆锥 `center` + `radius` + `height` + `segments`。
   *
   * 以前立方体与棱锥共用第一支，于是 Agent 造出来的棱锥带着**立方体的形状**进提交，被 schema 判成
   * `pyramid geometry is invalid` —— 每个由 Agent 创建的棱锥都必然失败。手工路径
   *（`App.tsx` 的 `addDefaultSolid("pyramid")`）一直用的是 `baseCenter` / `baseSize` / `height`，
   * 两条路从来不一致。`size.x` / `size.y` 是底面两条边、`size.z` 是高，与立方体"三个棱长"的读法一致。
   */
  if (inputs.template === "cube") return { id, type: "cube", origin: inputs.origin, size: inputs.size!, ...label }
  if (inputs.template === "pyramid") return { id, type: "pyramid", baseCenter: inputs.origin, baseSize: { x: inputs.size!.x, y: inputs.size!.y }, height: inputs.size!.z, ...label }
  return { id, type: inputs.template, center: inputs.origin, radius: inputs.radius!, height: inputs.height!, segments: DEFAULT_SOLID_SEGMENTS, ...label }
}

/**
 * **点集 / 模板构造共用的确定性子对象 id**：`<solidId>:v0` / `:e0` / `:f0`（规格 §3.3）。
 *
 * 名字是**纯函数**（Solid ID + 下标），所以重算任意多次、在任何一台机器上，同一个 Solid 的子对象
 * 名字都一模一样 —— 下游引用（截面 / 交线 / 绑上去的动点）因此不会因为一次重算而集体失效。
 *
 * `polyhedron` 这一格映射回 `solidId` 自己：多面体**就是**那只实体，别名指向它。
 */
export function solidChildIds(solidId: string): BuilderContext {
  const counters = new Map<string, number>()
  return {
    allocateId(namespace) {
      const index = counters.get(namespace) ?? 0
      counters.set(namespace, index + 1)
      if (namespace === "polyhedron") return solidId
      return `${solidId}:${namespace === "point" ? "v" : namespace.charAt(0)}${index}`
    }
  }
}

export function compileSolidTemplate(action: Extract<DraftAction, { actionId: "solid.create_template" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  // §7.3：模板属于立体几何；在平面工作区里画立方体是"工作区不匹配"，不是"参数错误"。
  if (context.targetWorkspace !== "geometry3d") {
    return { operations: [], diagnostics: [diagnostic(actionKey, "workspace_mismatch", `${inputs.template} can only be created in the solid workspace`)], aliasToId: {} }
  }
  const positive = (value: number | undefined) => value !== undefined && Number.isFinite(value) && value > 0
  if (inputs.template === "cube" || inputs.template === "pyramid") {
    const size = inputs.size
    if (!size || !positive(size.x) || !positive(size.y) || !positive(size.z)) {
      // 文案按模板取名：原来一律说"a cube"，棱锥缺尺寸时读起来驴唇不对马嘴。
      return { operations: [], diagnostics: [diagnostic(actionKey, "invalid_size", `a ${inputs.template} needs positive finite x/y/z`)], aliasToId: {} }
    }
  }
  if (inputs.template === "cylinder" || inputs.template === "cone") {
    if (!positive(inputs.radius) || !positive(inputs.height)) {
      return { operations: [], diagnostics: [diagnostic(actionKey, "invalid_size", "a round solid needs a positive radius and height")], aliasToId: {} }
    }
  }
  const id = context.idAllocator.allocate("solid", inputs.alias)
  const primitive = templatePrimitiveFor(inputs, id)
  // 参数校验过了不代表几何成立（例如尺寸合法但内核判退化）：内核的诊断原样上报，**一条操作都不产出**。
  const built = compileTemplateSolid(id, primitive)
  if (built.diagnostics.length > 0) return { operations: [], diagnostics: built.diagnostics.map((entry) => diagnostic(actionKey, entry.code, entry.message)), aliasToId: {} }
  /**
   * 一次 `addPrimitives` 落盘整族：模板图元 + 物化拓扑。
   *
   * `built.primitives` 里**没有**模板图元自己（内核只造点 / 棱 / 面 / 多面体），
   * 所以要显式排在前面 —— 与手工路径 `App.tsx` 的 `addSolidTemplate`
   *（`apply({ op: "addPrimitives", primitives: [primitive, ...result.primitives] })`）逐字同序。
   * 一步撤销、整族一起走。
   */
  return { operations: [{ op: "addPrimitives", primitives: [primitive, ...built.primitives] }], diagnostics: [], aliasToId: { [inputs.alias]: id } }
}

/**
 * 棱柱的**派生拓扑**：`<solidId>:v<i>` / `<solidId>:e<i>` / `<solidId>:f<i>`（规格 §3.3）。
 *
 * 名字是**纯函数**（Solid ID + 下标），所以重算任意多次、在任何一台机器上，同一个 Solid 的子对象
 * 名字都一模一样 —— 下游引用（截面 / 交线 / 绑上去的动点）因此不会因为一次重算而集体失效。
 *
 * 返回给构造器一份 `SolidTopology` + 三组 id，是因为调用方还要读写棱 / 面里的下标关系，
 * 而几何层只给下标（命名属于文档层，见 `@draw/geometry-kernel` 的 `prism.ts`）。
 */
export interface SolidPrismBuildResult {
  primitives: PrimitiveSpec[]
  vertexIds: string[]
  edgeIds: string[]
  faceIds: string[]
  solidId: string
  diagnostics: ActionDiagnostic[]
}

/** 外观键（`label`/`style`…）一律**不写 `undefined`**：JSON 往返会丢这种键，内存与磁盘就成了两份数据。 */
export function compileSolidPrism(solidId: string, basePolygon: readonly Vector3[], vector: Vector3, label?: string, vertexNames?: readonly string[]): SolidPrismBuildResult {
  const validation = validatePrismInput(basePolygon, vector)
  if (!validation.ok) {
    return { primitives: [], vertexIds: [], edgeIds: [], faceIds: [], solidId, diagnostics: validation.diagnostics.map((entry) => diagnostic(solidId, "degenerate_prism", entry.message)) }
  }
  const topology = buildPrismTopology(basePolygon, vector)
  if (!topology) return { primitives: [], vertexIds: [], edgeIds: [], faceIds: [], solidId, diagnostics: [diagnostic(solidId, "degenerate_prism", "棱柱底面与拉伸向量无法构成实体。")] }

  const vertexIds = topology.vertices.map((_, index) => `${solidId}:v${index}`)
  const edgeIds = topology.edges.map((_, index) => `${solidId}:e${index}`)
  const faceIds = topology.faces.map((_, index) => `${solidId}:f${index}`)
  /**
   * 面环上"相邻两点"对应的棱下标。
   *
   * 只找**这两个点之间**的棱：`topology.edges` 里那条棱的两个端点就是这两个下标，
   * 所以这一跳是精确的，不需要按坐标去猜（猜错会让面的边界与棱的索引对不上，
   * 而 `face3` 的闭合性校验恰好会因此拒绝整份文档）。
   */
  const edgeIndexBetween = (first: number, second: number) => topology.edges.findIndex((edge) =>
    (edge.pointIndexes[0] === first && edge.pointIndexes[1] === second) || (edge.pointIndexes[1] === first && edge.pointIndexes[0] === second))

  /** 点名：题面写 `ABC-A′B′C′` 时，棱柱的顶点就该叫这些名字。 */
  if (vertexNames !== undefined && vertexNames.length !== topology.vertices.length) {
    return {
      primitives: [],
      vertexIds: [],
      edgeIds: [],
      faceIds: [],
      solidId,
      diagnostics: [diagnostic(solidId, "vertex_names_mismatch", `点名有 ${vertexNames.length} 个，而这只棱柱有 ${topology.vertices.length} 个顶点（底面 + 顶面，逐一对应）。`)]
    }
  }
  const points: PrimitiveSpec[] = topology.vertices.map((position, index) => ({ id: vertexIds[index], type: "point3", position, binding: { kind: "free" }, label: vertexNames?.[index] ?? prismPointLabel(index) }))
  const edges: PrimitiveSpec[] = topology.edges.map((edge, index) => ({ id: edgeIds[index], type: "edge3", pointIds: [vertexIds[edge.pointIndexes[0]], vertexIds[edge.pointIndexes[1]]], faceIds: edge.faceIndexes.map((faceIndex) => faceIds[faceIndex]), label: prismEdgeLabel(index) }))
  const faces: PrimitiveSpec[] = topology.faces.map((ring, index) => ({
    id: faceIds[index],
    type: "face3",
    pointIds: ring.map((vertexIndex) => vertexIds[vertexIndex]),
    edgeIds: ring.map((vertexIndex, ringIndex) => edgeIds[edgeIndexBetween(vertexIndex, ring[(ringIndex + 1) % ring.length])]),
    label: `面 ${index + 1}`
  }))
  const solid: PrimitiveSpec = {
    id: solidId,
    type: "polyhedron3",
    vertexIds,
    edgeIds,
    faceIds,
    // 构造描述是**真源**：顶点 / 棱 / 面只是它这一趟派生出来的几何事实（规格 §1.2）。
    construction: { kind: "prism", base: { polygon: topology.vertices.slice(0, topology.baseCount) }, vector: { ...vector } },
    ...(label ? { label } : {})
  }
  return { primitives: [...points, ...edges, ...faces, solid], vertexIds, edgeIds, faceIds, solidId, diagnostics: [] }
}

/**
 * `solid.create_prism`：底面多边形 + 拉伸向量 → 一只 `polyhedron3` 与它的全部子对象。
 *
 * 两条与模板动作一致的纪律：工作区必须是立体几何；输入不合法时**一条操作都不产出**
 * （宁可不做，也不做一半）。第三条是棱柱特有的：**侧面永远由内核生成**，
 * 动作层没有"传面进来"的入口（规格 §7 禁止把散面拼成 Prism）。
 */
export function compileSolidPrismAction(action: Extract<DraftAction, { actionId: "solid.create_prism" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  if (context.targetWorkspace !== "geometry3d") {
    return { operations: [], diagnostics: [diagnostic(actionKey, "workspace_mismatch", "a prism can only be created in the solid workspace")], aliasToId: {} }
  }
  const id = context.idAllocator.allocate("solid", inputs.alias)
  const built = compileSolidPrism(id, inputs.basePolygon, inputs.vector, inputs.label, inputs.vertexNames)
  if (built.diagnostics.length > 0) return { operations: [], diagnostics: built.diagnostics.map((entry) => diagnostic(actionKey, entry.code, entry.message)), aliasToId: {} }
  return { operations: [{ op: "addPrimitives", primitives: built.primitives }], diagnostics: [], aliasToId: { [inputs.alias]: id } }
}

/**
 * 这类实体的子对象自动标签：顶点 **A / B / C …**、棱 `棱 n`、面 `面 n`。
 *
 * 顶点用 A… 而不是棱柱那套 `P1…`：用户说的就是"正四面体 **ABCD**"、"正五棱锥 ABCDE"。
 * 而"这个标签是不是自动生成的"那条判据（`apps/web/src/solidTemplates.ts` 的 `isTemplateSource`）
 * 看的是 `construction.kind === "template"`，这些实体的构造是 `fromPoints`，
 * **不会被模板迁移当成自己的子对象**重命名。
 */
export function labelSolidChildren(primitives: PrimitiveSpec[], label?: string, vertexNames?: readonly string[]): PrimitiveSpec[] {
  let vertices = 0
  let edges = 0
  let faces = 0
  return primitives.map((primitive) => {
    /**
     * 给了点名就用点名：顶点标签与 `vertexNames` 是两套东西，曾经整体错位一格：题面把顶点写在前面（`P-ABCD` /
     * `P-ABCDE`）时，画布上那个 `A` 其实是顶点，而题设核验器说的 `A`是底面上那个点 ——
     * "核验通过"因此与用户读到的名字不是同一批顶点。
     */
    if (primitive.type === "point3") {
      const index = vertices++
      return { ...primitive, label: vertexNames?.[index] ?? templatePointLabel(index) }
    }
    if (primitive.type === "edge3") return { ...primitive, label: templateEdgeLabel(edges++) }
    if (primitive.type === "face3") return { ...primitive, label: `面 ${(faces += 1)}` }
    return label === undefined ? primitive : { ...primitive, label }
  })
}

/** 点集构造的实体交给动作层的那一份结果（正四面体与正 N 棱锥共用）。 */
export interface ActionSolidBuildResult {
  primitives: PrimitiveSpec[]
  vertexIds: string[]
  edgeIds: string[]
  faceIds: string[]
  solidId: string
  diagnostics: ActionDiagnostic[]
}

/** 由**底面中心 + 棱长**造一只正四面体：几何来自内核，id 与标签在这一层。 */
export function compileSolidTetrahedron(solidId: string, input: { baseCenter: Vector3; edge: number }, label?: string): ActionSolidBuildResult {
  const shape = regularTetrahedronShape(input)
  if (!shape) {
    return { primitives: [], vertexIds: [], edgeIds: [], faceIds: [], solidId, diagnostics: [diagnostic(solidId, "invalid_tetrahedron", "正四面体需要一个有限的底面中心与一个正的棱长。")] }
  }
  const built = buildFromPoints(shape, solidChildIds(solidId))
  if (built.diagnostics.length > 0) {
    return { primitives: [], vertexIds: built.vertexIds, edgeIds: built.edgeIds, faceIds: built.faceIds, solidId, diagnostics: built.diagnostics.map((entry) => diagnostic(solidId, "degenerate_tetrahedron", entry.message)) }
  }
  return { primitives: labelSolidChildren(built.primitives, label), vertexIds: built.vertexIds, edgeIds: built.edgeIds, faceIds: built.faceIds, solidId, diagnostics: [] }
}

/**
 * 由**底面中心 + 边数 + 外接圆半径 + 高**造一只**正 N 棱锥**（第 1 层）。
 *
 * 正四面体是它 `sides = 3` 的特例（前者现在就走这个构造器），而"正五棱锥 / 正六棱锥…"不必各写一套 ——
 * 形状只有内核一处定义（`regularPyramidShape`），这里只负责 id、标签与包装。
 */
export function compileSolidRegularPyramid(solidId: string, input: { baseCenter: Vector3; sides: number; radius: number; height: number }, label?: string): ActionSolidBuildResult {
  const shape = regularPyramidShape(input)
  if (!shape) {
    return { primitives: [], vertexIds: [], edgeIds: [], faceIds: [], solidId, diagnostics: [diagnostic(solidId, "invalid_regular_pyramid", "正 N 棱锥需要一个有限的底面中心、3 以上的整数边数，以及正的外接圆半径与高。")] }
  }
  const built = buildFromPoints(shape, solidChildIds(solidId))
  if (built.diagnostics.length > 0) {
    return { primitives: [], vertexIds: built.vertexIds, edgeIds: built.edgeIds, faceIds: built.faceIds, solidId, diagnostics: built.diagnostics.map((entry) => diagnostic(solidId, "degenerate_regular_pyramid", entry.message)) }
  }
  return { primitives: labelSolidChildren(built.primitives, label), vertexIds: built.vertexIds, edgeIds: built.edgeIds, faceIds: built.faceIds, solidId, diagnostics: [] }
}

/**
 * `solid.create_sphere`：**球心 + 半径** → **一个** `sphere` 图元。
 *
 * 与另外几个立体动作最不一样的地方：球**不物化子对象**（没有点 / 棱 / 面 / `polyhedron3`），
 * 所以这里没有 `buildFromPoints` 那一套 —— 文档里就是那只球自己，与手工路径
 *（`buildTeachingSolid` 的球分支）产出**同一种文档**。
 *
 * 纪律与其它立体动作一致：工作区必须是立体几何；输入不合法时**一条操作都不产出**。
 */
export function compileSolidSphereAction(action: Extract<DraftAction, { actionId: "solid.create_sphere" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  if (context.targetWorkspace !== "geometry3d") {
    return { operations: [], diagnostics: [diagnostic(actionKey, "workspace_mismatch", "a sphere can only be created in the solid workspace")], aliasToId: {} }
  }
  const { center, radius } = inputs
  if (![center.x, center.y, center.z].every(Number.isFinite) || !Number.isFinite(radius) || radius <= 0) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "invalid_sphere", "球需要一个有限的球心与一个严格大于 0 的有限半径。")], aliasToId: {} }
  }
  const id = context.idAllocator.allocate("sphere", inputs.alias)
  const primitive: Extract<PrimitiveSpec, { type: "sphere" }> = { id, type: "sphere", center: { ...center }, radius, ...(inputs.label === undefined ? {} : { label: inputs.label }) }
  return { operations: [{ op: "addPrimitives", primitives: [primitive] }], diagnostics: [], aliasToId: { [inputs.alias]: id } }
}

/**
 * `derived.create_circumsphere` / `derived.create_insphere`：**由宿主实体算出球**（S5）。
 *
 * 与 `solid.create_sphere` 的分工是"谁决定几何"：那只球的球心与半径由调用方给；
 * 这一族的两个数**只能由宿主算出来**，用的是 `solveCircumsphere3` / `solveInsphere3` ——
 * 与 `solidStatusReport` 给模型看的那两条读数**同一个求解器**（否则面板与画布会是两个结论）。
 *
 * **解不出来就拒绝整条动作**（设计 §4.1："解不出来时如实报'没有外接球/内切球'，不编一个球"）。
 * 这与"已经存在的球在宿主动了、但一时算不出来时保留旧几何"不冲突：那是**跟踪**（有旧值可留），
 * 这里是**新造** —— 新造没有旧几何，编一个出来就是给用户一句错话。
 *
 * 落盘的球带 `derivedFrom` 绑定，所以它以后会跟着宿主重算；这条动作只负责"第一次算出来"。
 */
export function compileDerivedSphereAction(
  action: Extract<DraftAction, { actionId: "derived.create_circumsphere" | "derived.create_insphere" }>,
  context: ActionContext
): CompileResult {
  const { actionKey, inputs } = action
  if (context.targetWorkspace !== "geometry3d") {
    return { operations: [], diagnostics: [diagnostic(actionKey, "workspace_mismatch", "a derived sphere can only be created in the solid workspace")], aliasToId: {} }
  }
  const what = action.actionId === "derived.create_circumsphere" ? "外接球" : "内切球"
  /**
   * 宿主引用是**已解析的 `{documentId, entityId}`**（与 `dynamic.create_bound_point` 的 `host` 同一套）。
   * 先核文档身份再找实体：拿另一份文档的 id 算球，会算出一只与眼前这张图无关的球。
   */
  if (inputs.solidId.documentId !== context.targetDocument.metadata.id) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "host_not_found", `派生${what}的宿主不在目标文档里（${inputs.solidId.documentId}）。`)], aliasToId: {} }
  }
  const host = context.targetDocument.primitives.find((primitive) => primitive.id === inputs.solidId.entityId)
  if (host === undefined || host.type !== "polyhedron3") {
    return { operations: [], diagnostics: [diagnostic(actionKey, "missing_host", `派生${what}的宿主必须是一只已有多面体（收到 ${inputs.solidId.entityId}）。`)], aliasToId: {} }
  }
  const primitiveMap = new Map(context.targetDocument.primitives.map((primitive) => [primitive.id, primitive]))
  const topology = solidTopology3(host, primitiveMap)
  // 拓扑还没长齐（缺顶点 / 缺面环）时那不是"没有球"，而是"还算不出来"：两种理由要分得开。
  if (topology === null) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "incomplete_host_topology", `宿主实体的拓扑还没长齐，算不出${what}。`)], aliasToId: {} }
  }
  const boundary: SolidBoundary = { vertices: topology.vertices, faces: topology.faces }
  const solved = action.actionId === "derived.create_circumsphere" ? solveCircumsphere3(boundary) : solveInsphere3(boundary)
  if (solved.status !== "exact") {
    const reason = "reason" in solved ? solved.reason : "解不存在"
    return { operations: [], diagnostics: [diagnostic(actionKey, "no_derived_sphere", `这只实体没有${what}：${reason}`)], aliasToId: {} }
  }
  const id = context.idAllocator.allocate("sphere", inputs.alias)
  const sphere: Extract<PrimitiveSpec, { type: "sphere" }> = {
    id,
    type: "sphere",
    center: { ...solved.value.center },
    radius: solved.value.radius,
    derivedFrom: { kind: action.actionId === "derived.create_circumsphere" ? "circumsphere" : "insphere", solidId: host.id },
    ...(inputs.label === undefined ? {} : { label: inputs.label })
  }
  return { operations: [{ op: "addPrimitives", primitives: [sphere] }], diagnostics: [], aliasToId: { [inputs.alias]: id } }
}

/**
 * `solid.create_tetrahedron`：**底面中心 + 棱长** → 一只 `polyhedron3` 与它的全部子对象。
 *
 * 与棱柱动作同一套纪律：工作区必须是立体几何；输入不合法时**一条操作都不产出**（宁可不做，也不做一半）。
 * 形状走内核既有的 `fromPoints` 通道，所以下游（渲染 / 测量 / 截面 / 平移旋转）全都是现成的。
 */
export function compileSolidTetrahedronAction(action: Extract<DraftAction, { actionId: "solid.create_tetrahedron" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  if (context.targetWorkspace !== "geometry3d") {
    return { operations: [], diagnostics: [diagnostic(actionKey, "workspace_mismatch", "a tetrahedron can only be created in the solid workspace")], aliasToId: {} }
  }
  const id = context.idAllocator.allocate("solid", inputs.alias)
  const built = compileSolidTetrahedron(id, { baseCenter: inputs.baseCenter, edge: inputs.edge }, inputs.label)
  if (built.diagnostics.length > 0) return { operations: [], diagnostics: built.diagnostics.map((entry) => diagnostic(actionKey, entry.code, entry.message)), aliasToId: {} }
  return { operations: [{ op: "addPrimitives", primitives: built.primitives }], diagnostics: [], aliasToId: { [inputs.alias]: id } }
}

/**
 * `solid.create_round_frustum`：**两个半径 + 高 + 分段数** → 一只 `polyhedron3` 与它的全部子对象。
 *
 * 形状来自内核的 `roundFrustumShape`（**多边形近似**，与圆柱 / 圆锥同一套分段口径）——
 * 于是"圆台长什么样"只有一处定义，动作层只负责 id、标签与包装（与正四面体 / 正 N 棱锥同一条纪律）。
 *
 * 三条口径：
 * 1. 工作区必须是立体几何；
 * 2. 输入不合法时**一条操作都不产出** —— 形状算不出来就拒绝，而不是硬画一个；
 * 3. **两个半径相等 ⇒ 内核返回 null ⇒ 拒绝**（那是圆柱，不是圆台）。
 */
export function compileSolidRoundFrustum(solidId: string, input: { center: Vector3; radiusBottom: number; radiusTop: number; height: number; segments: number }, label?: string): ActionSolidBuildResult {
  const shape = roundFrustumShape(input)
  if (!shape) {
    return { primitives: [], vertexIds: [], edgeIds: [], faceIds: [], solidId, diagnostics: [diagnostic(solidId, "invalid_round_frustum", "圆台需要两个**不同**的正半径、一个正的高，以及 3..256 的分段数（两个半径相等时那是圆柱）。")] }
  }
  const built = buildFromPoints(shape, solidChildIds(solidId))
  if (built.diagnostics.length > 0) {
    return { primitives: [], vertexIds: built.vertexIds, edgeIds: built.edgeIds, faceIds: built.faceIds, solidId, diagnostics: built.diagnostics.map((entry) => diagnostic(solidId, "degenerate_round_frustum", entry.message)) }
  }
  return { primitives: labelSolidChildren(built.primitives, label), vertexIds: built.vertexIds, edgeIds: built.edgeIds, faceIds: built.faceIds, solidId, diagnostics: [] }
}

export function compileSolidRoundFrustumAction(action: Extract<DraftAction, { actionId: "solid.create_round_frustum" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  if (context.targetWorkspace !== "geometry3d") {
    return { operations: [], diagnostics: [diagnostic(actionKey, "workspace_mismatch", "a round frustum can only be created in the solid workspace")], aliasToId: {} }
  }
  const id = context.idAllocator.allocate("solid", inputs.alias)
  const built = compileSolidRoundFrustum(id, {
    center: inputs.center,
    radiusBottom: inputs.radiusBottom,
    radiusTop: inputs.radiusTop,
    height: inputs.height,
    segments: inputs.segments ?? DEFAULT_SOLID_SEGMENTS
  }, inputs.label)
  if (built.diagnostics.length > 0) return { operations: [], diagnostics: built.diagnostics.map((entry) => diagnostic(actionKey, entry.code, entry.message)), aliasToId: {} }
  return { operations: [{ op: "addPrimitives", primitives: built.primitives }], diagnostics: [], aliasToId: { [inputs.alias]: id } }
}

/**
 * `solid.create_regular_pyramid`：**底面中心 + 边数 + 外接圆半径 + 高** → 一只 `polyhedron3` 与它的全部子对象。
 *
 * 第 1 层要解决的问题就是"一个形状一个动作"：`pyramid` 模板的底面是矩形（只能四棱锥），
 * 而正三 / 五 / 六…棱锥都落在这一族里 —— 一个动作 + 四个数，正四面体则是 `sides = 3` 的特例。
 * 与另外两个立体动作同一套纪律：工作区必须是立体几何；输入不合法时**一条操作都不产出**。
 */
export function compileSolidRegularPyramidAction(action: Extract<DraftAction, { actionId: "solid.create_regular_pyramid" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  if (context.targetWorkspace !== "geometry3d") {
    return { operations: [], diagnostics: [diagnostic(actionKey, "workspace_mismatch", "a regular pyramid can only be created in the solid workspace")], aliasToId: {} }
  }
  const id = context.idAllocator.allocate("solid", inputs.alias)
  const built = compileSolidRegularPyramid(id, { baseCenter: inputs.baseCenter, sides: inputs.sides, radius: inputs.radius, height: inputs.height }, inputs.label)
  if (built.diagnostics.length > 0) return { operations: [], diagnostics: built.diagnostics.map((entry) => diagnostic(actionKey, entry.code, entry.message)), aliasToId: {} }
  return { operations: [{ op: "addPrimitives", primitives: built.primitives }], diagnostics: [], aliasToId: { [inputs.alias]: id } }
}

/**
 * 由**顶点 + 面环**造一只**任意多面体**：几何与合法性**全部**交给内核的 `buildFromPoints`。
 *
 * 这一支刻意不做任何自己的几何判断：共面、自交、非零体积、绕向一致、未用顶点、连通性都由内核
 * 逐条报诊断（`degenerate_polyhedron`），于是"模型把面环写错了"的结局是**一次修复**，
 * 而不是一份画不出来的文档。
 */
export function compileSolidPolyhedron(solidId: string, input: { vertices: Vector3[]; faces: number[][]; vertexNames?: readonly string[]; open?: boolean }, label?: string): ActionSolidBuildResult {
  if (input.open === true && input.faces.length >= 2) {
    const built = buildOpenSurface({ vertices: input.vertices, faces: input.faces }, solidChildIds(solidId))
    if (built.diagnostics.length === 0) {
      const labeled = labelSolidChildren(built.primitives, label, input.vertexNames).map((primitive) =>
        primitive.type === "polyhedron3" ? { ...primitive, open: true } : primitive
      )
      return { primitives: labeled, vertexIds: built.vertexIds, edgeIds: built.edgeIds, faceIds: built.faceIds, solidId, diagnostics: [] }
    }
    return { primitives: [], vertexIds: built.vertexIds, edgeIds: built.edgeIds, faceIds: built.faceIds, solidId, diagnostics: built.diagnostics.map((entry) => diagnostic(solidId, "degenerate_polyhedron", entry.message)) }
  }
  /**
   * 1 个面 = 平面多边形（2026-10-17 用户现场）。 模型现场两轮都用 `solid.create_polyhedron` 去表达平面四边形 / 三角形片，而内核的
   * `buildFromPoints` 只建闭合体（“至少四个面环”），于是整轮停在信封上。
   */
  if (input.faces.length === 1) return compileSingleFacePolyhedron(solidId, input, label)
  /**
   * 2–3 个面是**开放壳**：既不是平面多边形（1 个面），也围不出闭合体（≥4 个面）。
   * 内核只会回一句笼统的“至少四个面环”，这里明确说清两条合法形态，模型下一轮能改对。
   */
  if (input.faces.length > 1 && input.faces.length < 4) {
    return {
      primitives: [],
      vertexIds: [],
      edgeIds: [],
      faceIds: [],
      solidId,
      diagnostics: [diagnostic(solidId, "unsupported_face_count", `多面体只有两种合法形态：**1 个面**（平面多边形，例如四边形 / 三角形片）或**至少 4 个面**（闭合多面体）；收到 ${input.faces.length} 个面。`)]
    }
  }
  const built = buildFromPoints({ vertices: input.vertices, faces: input.faces }, solidChildIds(solidId))
  if (built.diagnostics.length === 0) {
    return { primitives: labelSolidChildren(built.primitives, label, input.vertexNames), vertexIds: built.vertexIds, edgeIds: built.edgeIds, faceIds: built.faceIds, solidId, diagnostics: [] }
  }

  /**
   * 绕向可以机械地推出来，所以不该因此拒掉一份几何正确的多面体：用户现场的模型给了正确的三棱锥顶点与四个面，四个面的顶点顺序却有正有反，
   * 内核按"相邻面必须以相反方向走同一条棱"直接拒 —— 于是只差这一步就成的计划作废。
   */
  const normalized = normalizeFaceWinding(input.vertices, input.faces)
  if (normalized !== null) {
    const retried = buildFromPoints({ vertices: input.vertices, faces: normalized }, solidChildIds(solidId))
    if (retried.diagnostics.length === 0) {
      return { primitives: labelSolidChildren(retried.primitives, label, input.vertexNames), vertexIds: retried.vertexIds, edgeIds: retried.edgeIds, faceIds: retried.faceIds, solidId, diagnostics: [] }
    }
  }

  return { primitives: [], vertexIds: built.vertexIds, edgeIds: built.edgeIds, faceIds: built.faceIds, solidId, diagnostics: built.diagnostics.map((entry) => diagnostic(solidId, "degenerate_polyhedron", entry.message)) }
}

/** 单面多面体 → 一只平面多边形。 */
export function compileSingleFacePolyhedron(
  solidId: string,
  input: { vertices: Vector3[]; faces: number[][]; vertexNames?: readonly string[] },
  label?: string
): ActionSolidBuildResult {
  const refuse = (message: string): ActionSolidBuildResult => ({
    primitives: [],
    vertexIds: [],
    edgeIds: [],
    faceIds: [],
    solidId,
    diagnostics: [diagnostic(solidId, "degenerate_face", message)]
  })
  const ring = input.faces[0]!
  if (ring.length !== input.vertices.length) {
    return refuse(`一个面环的多面体就是平面多边形：这个环必须用上每一个顶点（环上有 ${ring.length} 个下标，顶点有 ${input.vertices.length} 个）。`)
  }
  const seen = new Set<number>()
  for (const index of ring) {
    if (!Number.isInteger(index) || index < 0 || index >= input.vertices.length) {
      return refuse(`一个面环的多面体就是平面多边形：环里的下标必须是 0..${input.vertices.length - 1} 的整数（收到 ${String(index)}）。`)
    }
    if (seen.has(index)) return refuse(`一个面环的多面体就是平面多边形：环里不许重复同一个顶点（下标 ${index} 出现了两次）。`)
    seen.add(index)
  }
  if (input.vertexNames !== undefined && input.vertexNames.length !== input.vertices.length) {
    return refuse(`vertexNames 必须与 vertices 一一对应：收到 ${input.vertexNames.length} 个名字、${input.vertices.length} 个顶点。`)
  }
  const orderedVertices = ring.map((index) => input.vertices[index]!)
  const orderedNames = input.vertexNames === undefined ? undefined : ring.map((index) => input.vertexNames![index]!)
  const built = compileSolidFace(solidId, orderedVertices, label, orderedNames)
  if (built.diagnostics.length > 0) {
    return { primitives: [], vertexIds: built.pointIds, edgeIds: built.edgeIds, faceIds: [], solidId, diagnostics: built.diagnostics }
  }
  return { primitives: built.primitives, vertexIds: built.pointIds, edgeIds: built.edgeIds, faceIds: [solidId], solidId, diagnostics: [] }
}

/**
 * 把面环的绕向整理成**自洽且朝外**的一版；做不到就返回 `null`（交给内核如实报错）。
 *
 * 做法（纯拓扑，不看几何细节）：
 * 1. 从第一个面出发做广度优先传播：沿共享棱走到相邻面时，若两边走这条棱的**方向相同**，
 *    就把相邻面翻转 —— 这正是内核要求的"相邻面共享棱方向相反"；
 * 2. 用有向体积定正负：负则**整体翻转**，得到朝外的法向。
 *
 * 边只被两个面共用是"封闭壳"的前提；这里遇到一条棱出现在 2 个以上面（或少于 2 个）时
 * 不做假设，返回 `null` 让内核按它自己的诊断报（开口边界 / 非流形是**真问题**，不该我们掩盖）。
 */
export function normalizeFaceWinding(vertices: Vector3[], faces: number[][]): number[][] | null {
  if (faces.length === 0) return null

  /** 棱 → 用到它的所有 (面下标, 该面内这条棱是否按 index→index+1 方向走)。 */
  const edges = new Map<string, { face: number; forward: boolean }[]>()
  faces.forEach((ring, face) => {
    for (let i = 0; i < ring.length; i += 1) {
      const a = ring[i]
      const b = ring[(i + 1) % ring.length]
      const key = a < b ? `${a}:${b}` : `${b}:${a}`
      const list = edges.get(key) ?? []
      list.push({ face, forward: a < b })
      edges.set(key, list)
    }
  })
  // 每条棱恰好属于两个面，否则不是我们能推的封闭壳。
  for (const list of edges.values()) if (list.length !== 2) return null

  const flipped = faces.map(() => false)
  const seen = faces.map(() => false)
  const queue = [0]
  seen[0] = true
  while (queue.length > 0) {
    const face = queue.shift() as number
    const ring = faces[face]
    for (let i = 0; i < ring.length; i += 1) {
      const a = ring[i]
      const b = ring[(i + 1) % ring.length]
      const key = a < b ? `${a}:${b}` : `${b}:${a}`
      const owners = edges.get(key)
      if (!owners) continue
      const other = owners[0].face === face ? owners[1] : owners[0]
      if (seen[other.face]) continue
      // 本面走这条棱的有效方向（考虑自身是否已被翻转）。
      const mine = (a < b) !== flipped[face]
      const theirs = owners.find((entry) => entry.face === other.face)!.forward
      // 要求相反：相同则翻转相邻面。
      flipped[other.face] = mine === theirs
      seen[other.face] = true
      queue.push(other.face)
    }
  }
  // 有不连通的面 → 交给内核报"不连通"，不在这里猜。
  if (seen.some((value) => !value)) return null

  const oriented = faces.map((ring, face) => (flipped[face] ? [...ring].reverse() : [...ring]))
  return signedVolume(vertices, oriented) < 0 ? oriented.map((ring) => [...ring].reverse()) : oriented
}

/**
 * 有向体积（散度定理：`Σ (a × b) · c / 6`）—— 只用来定整体朝向的符号。
 *
 * 负值意味着全部面朝内，整体翻转即可得到朝外的法向（内核要的正是这个）。
 */
export function signedVolume(vertices: Vector3[], faces: number[][]): number {
  let total = 0
  for (const ring of faces) {
    for (let i = 1; i < ring.length - 1; i += 1) {
      const a = vertices[ring[0]]
      const b = vertices[ring[i]]
      const c = vertices[ring[i + 1]]
      if (!a || !b || !c) continue
      total += (a.x * (b.y * c.z - b.z * c.y) - a.y * (b.x * c.z - b.z * c.x) + a.z * (b.x * c.y - b.y * c.x)) / 6
    }
  }
  return total
}

export function compileSolidFace(
  faceId: string,
  vertices: readonly Vector3[],
  label?: string,
  vertexNames?: readonly string[],
  existingPointIds?: readonly (string | undefined)[]
): { primitives: PrimitiveSpec[]; pointIds: string[]; edgeIds: string[]; diagnostics: ActionDiagnostic[] } {
  const refuse = (message: string) => ({ primitives: [] as PrimitiveSpec[], pointIds: [] as string[], edgeIds: [] as string[], diagnostics: [diagnostic(faceId, "degenerate_face", message)] })
  if (vertices.length < 3) return refuse("空间面至少需要三个顶点。")
  if (vertices.some((vertex) => !Number.isFinite(vertex.x) || !Number.isFinite(vertex.y) || !Number.isFinite(vertex.z))) return refuse("空间面的顶点坐标必须是有限数。")
  if (new Set(vertices.map((vertex) => `${vertex.x},${vertex.y},${vertex.z}`)).size !== vertices.length) return refuse("空间面的顶点必须互异。")
  if (!areCoplanar([...vertices])) return refuse("空间面的顶点必须共面。")
  const hasArea = vertices.some((_, index) => {
    const a = vertices[index]!
    const b = vertices[(index + 1) % vertices.length]!
    const c = vertices[(index + 2) % vertices.length]!
    const ab = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z }
    const ac = { x: c.x - a.x, y: c.y - a.y, z: c.z - a.z }
    const cross = { x: ab.y * ac.z - ab.z * ac.y, y: ab.z * ac.x - ab.x * ac.z, z: ab.x * ac.y - ab.y * ac.x }
    return Math.hypot(cross.x, cross.y, cross.z) > 1e-9
  })
  if (!hasArea) return refuse("空间面的顶点不能共线。")

  const pointIds = vertices.map((_, index) => existingPointIds?.[index] ?? `${faceId}:v${index}`)
  const edgeIds = vertices.map((_, index) => `${faceId}:e${index}`)
  const points: PrimitiveSpec[] = vertices.flatMap((position, index) => {
    if (existingPointIds?.[index]) return []
    const name = vertexNames?.[index]
    return [{ id: pointIds[index]!, type: "point3", position: { ...position }, binding: { kind: "free" }, ...(name === undefined || name.length === 0 ? {} : { label: name }) }]
  })
  const edges: PrimitiveSpec[] = vertices.map((_, index) => ({ id: edgeIds[index]!, type: "edge3", pointIds: [pointIds[index]!, pointIds[(index + 1) % pointIds.length]!], faceIds: [faceId] }))
  const face: PrimitiveSpec = { id: faceId, type: "face3", pointIds, edgeIds, ...(label === undefined ? {} : { label }) }
  return { primitives: [...points, ...edges, face], pointIds, edgeIds, diagnostics: [] }
}
