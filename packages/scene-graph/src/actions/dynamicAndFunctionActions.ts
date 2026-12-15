/**
 * 动态绑定点、参数滑块、函数图像、导数与切线类场景动作编译器。
 */
import { type GeometryDocument, type PrimitiveSpec, type Vector3 } from "@draw/dsl"
import { commonTangents, compileExpression, faceHost3 } from "@draw/geometry-kernel"
import { type DomainOperation } from "../operations"
import { tangentThroughPoint } from "../analysisRecompute"
import { type ActionContext, type CompileResult, type DraftAction } from "./types"
import { diagnostic, findPrimitive, SOLID_TYPES, UPDATABLE_INPUT_FIELDS } from "./actionHelpers"

export function compileBindPoint(action: Extract<DraftAction, { actionId: "dynamic.bind_point" }>, context: ActionContext): CompileResult {  const { actionKey, inputs } = action
  // 跨文档只作为**已授权读取来源**，写入批次只能有一个目标文档（§6）。
  if (inputs.target.documentId !== context.targetDocument.metadata.id || inputs.host.documentId !== context.targetDocument.metadata.id) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "cross_document_reference", "a binding must stay inside the target document")], aliasToId: {} }
  }
  if (!findPrimitive(context.targetDocument, inputs.target.entityId)) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "target_not_found", `no object ${inputs.target.entityId}`)], aliasToId: {} }
  }
  if (!findPrimitive(context.targetDocument, inputs.host.entityId)) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "host_not_found", `no host ${inputs.host.entityId}`)], aliasToId: {} }
  }
  if (inputs.target.entityId === inputs.host.entityId) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "self_binding", "a point cannot be bound to itself")], aliasToId: {} }
  }
  return {
    operations: [{ op: "updatePrimitive", id: inputs.target.entityId, patch: { binding3: { kind: "onHost", hostId: inputs.host.entityId, parameter: inputs.parameter ?? 0 } } }],
    diagnostics: [],
    aliasToId: {}
  }
}

/**
 * 切线。两种定位方式（对应属性栏里的两条真实路径）：
 * - `anchor.kind === "point"`：**跟随动点** —— 定位写成对点的引用，所以点一动切线就跟着转；
 * - `anchor.kind === "parameter"`：沿曲线自然参数定位；
 * - 都不给：函数来源按 `x` 定位（历史行为）。
 */
export function compileTangent(action: Extract<DraftAction, { actionId: "function.create_tangent" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  const wanted = findPrimitive(context.targetDocument, inputs.sourceId)
  if (!wanted) return { operations: [], diagnostics: [diagnostic(actionKey, "source_not_found", `no source ${inputs.sourceId}`)], aliasToId: {} }

  const anchorInput = inputs.anchor
  let sourceId = inputs.sourceId
  let anchor: Record<string, unknown>
  let x = inputs.x ?? 0

  /**
   * 过曲线外一点：与另外两条锚法不同：切点不在题面里，要由内核解出来 ⇒ 这里必须先解一次，解不出来就当场拒绝（"这个点作不出第 N 条切线"），
   * 而不是先落一个空图元再等重算报错。
   */
  if (anchorInput?.kind === "common") {
    const other = findPrimitive(context.targetDocument, anchorInput.otherSourceId)
    if (wanted.type !== "function" || other?.type !== "function") {
      return { operations: [], diagnostics: [diagnostic(actionKey, "unsupported_source", "common tangents currently require two function sources")], aliasToId: {} }
    }
    if (other.id === wanted.id) {
      return { operations: [], diagnostics: [diagnostic(actionKey, "invalid_anchor", "a common tangent needs two different function sources")], aliasToId: {} }
    }
    const branch = anchorInput.branch ?? 0
    if (branch !== 0 && branch !== 1) {
      return { operations: [], diagnostics: [diagnostic(actionKey, "invalid_anchor", "common tangent branch must be 0 or 1")], aliasToId: {} }
    }
    const solved = commonTangents(wanted.expression, other.expression, wanted.domain, other.domain)
    const candidate = solved.tangents[branch]
    if (!candidate) {
      return { operations: [], diagnostics: [diagnostic(actionKey, solved.status === "unsupported" ? "unsupported_source" : "no_tangent", solved.diagnostic ?? ("no common tangent branch " + (branch + 1)))], aliasToId: {} }
    }
    const id = context.idAllocator.allocate("tangent", inputs.alias)
    return {
      operations: [{
        op: "addPrimitive",
        primitive: {
          id,
          type: "tangent",
          sourceId: inputs.sourceId,
          x: candidate.first.parameter,
          point: { x: candidate.first.x, y: candidate.first.y },
          slope: candidate.slope,
          a: { x: candidate.first.x - 1, y: candidate.first.y - candidate.slope },
          b: { x: candidate.first.x + 1, y: candidate.first.y + candidate.slope },
          status: "approximate",
          anchor: { kind: "common", otherSourceId: anchorInput.otherSourceId, branch }
        } as unknown as PrimitiveSpec
      }],
      diagnostics: [],
      aliasToId: { [inputs.alias]: id }
    }
  }

  if (anchorInput?.kind === "through") {
    const point = findPrimitive(context.targetDocument, anchorInput.pointId)
    if (point?.type !== "point") {
      return { operations: [], diagnostics: [diagnostic(actionKey, "anchor_not_found", `no plane point ${anchorInput.pointId} to pass through`)], aliasToId: {} }
    }
    const branch = anchorInput.branch ?? 0
    const solved = tangentThroughPoint(wanted, { x: point.x, y: point.y }, branch)
    if (!solved.ok) {
      return { operations: [], diagnostics: [diagnostic(actionKey, solved.status === "failed" ? "unsupported_source" : "no_tangent", solved.diagnostic)], aliasToId: {} }
    }
    const id = context.idAllocator.allocate("tangent", inputs.alias)
    return {
      operations: [{
        op: "addPrimitive",
        primitive: {
          id,
          type: "tangent",
          sourceId: inputs.sourceId,
          x: solved.parameter,
          point: { x: solved.parameter, y: 0 },
          slope: 0,
          a: { x: 0, y: 0 },
          b: { x: 1, y: 0 },
          status: "approximate",
          anchor: { kind: "through", pointId: anchorInput.pointId, branch }
        } as unknown as PrimitiveSpec
      }],
      diagnostics: [],
      aliasToId: { [inputs.alias]: id }
    }
  }

  if (anchorInput?.kind === "point") {
    // 动点定位：来源必须是**那条轨道**，而不是点本身；点必须已经绑在轨道上。
    if (wanted.type !== "point") {
      return { operations: [], diagnostics: [diagnostic(actionKey, "source_not_curve", "a point anchor needs the point id in sourceId")], aliasToId: {} }
    }
    const binding = wanted.binding
    if (binding?.kind !== "onPath") {
      return { operations: [], diagnostics: [diagnostic(actionKey, "point_not_bound", "a point anchor needs a point already bound to a path")], aliasToId: {} }
    }
    sourceId = binding.pathId
    anchor = { kind: "point", pointId: anchorInput.pointId }
    x = wanted.x
  } else if (anchorInput?.kind === "parameter") {
    if (!Number.isFinite(anchorInput.parameter)) {
      return { operations: [], diagnostics: [diagnostic(actionKey, "invalid_anchor", "the tangent parameter must be finite")], aliasToId: {} }
    }
    anchor = { kind: "parameter", parameter: anchorInput.parameter, branch: anchorInput.branch ?? 0 }
  } else {
    if (!Number.isFinite(x)) return { operations: [], diagnostics: [diagnostic(actionKey, "invalid_anchor", "the tangent anchor must be finite")], aliasToId: {} }
    anchor = { kind: "parameter", parameter: x, branch: 0 }
  }

  const curve = anchorInput?.kind === "point" ? findPrimitive(context.targetDocument, sourceId) : wanted
  const supportsTangent = curve !== undefined && (curve.type === "function" || curve.type === "parabola" || curve.type === "ellipse" || curve.type === "hyperbola" || curve.type === "circle" || curve.type === "arc")
  if (!supportsTangent) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "unsupported_source", `a tangent needs a curve, got ${curve?.type ?? "nothing"}`)], aliasToId: {} }
  }

  const id = context.idAllocator.allocate("tangent", inputs.alias)
  // 几何留空、只写 anchor：重算会把真正的切点与切向填进去（与属性栏同一条路径）。
  return {
    operations: [{ op: "addPrimitive", primitive: { id, type: "tangent", sourceId, x, point: { x, y: 0 }, slope: 0, a: { x, y: 0 }, b: { x, y: 0 }, status: "approximate", anchor } as unknown as PrimitiveSpec }],
    diagnostics: [],
    aliasToId: { [inputs.alias]: id }
  }
}

/** `function.create_graph`：表达式 + 有界定义域 → 一条 `function` 图元。 */
export function compileCreateGraph(action: Extract<DraftAction, { actionId: "function.create_graph" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  const domain = inputs.domain
  /**
   * 定义域必须**有界且递增**：无界定义域画不出来（也积不了分），倒过来的区间是空集。
   * 这两条都不是"难看"，是"画不出东西"，所以是拒绝而不是纠正。
   */
  if (!Array.isArray(domain) || domain.length !== 2 || !domain.every((value) => Number.isFinite(value)) || !(domain[0] < domain[1])) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "invalid_domain", "a function graph needs a finite, increasing domain")], aliasToId: {} }
  }
  try {
    compileExpression(inputs.expression)
  } catch {
    return { operations: [], diagnostics: [diagnostic(actionKey, "invalid_expression", `cannot parse the expression ${inputs.expression}`)], aliasToId: {} }
  }
  const id = context.idAllocator.allocate("function", inputs.alias)
  const primitive = {
    id,
    type: "function" as const,
    expression: inputs.expression,
    domain: [domain[0], domain[1]] as [number, number],
    // 外观键**不写 `undefined`**（与 `compileSolidPrism` 同一条纪律）：JSON 往返会丢这种键。
    ...(inputs.label === undefined ? {} : { label: inputs.label })
  }
  return { operations: [{ op: "addPrimitive", primitive }], diagnostics: [], aliasToId: { [inputs.alias]: id } }
}

/** 函数分析：导函数 / 切线 / 积分区域。三者都"几何留空、由内核重算填"。 */
export function compileFunctionAnalyze(action: Extract<DraftAction, { actionId: "function.analyze" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  const source = findPrimitive(context.targetDocument, inputs.sourceId)
  if (!source) return { operations: [], diagnostics: [diagnostic(actionKey, "source_not_found", `no function ${inputs.sourceId}`)], aliasToId: {} }
  if (source.type !== "function") return { operations: [], diagnostics: [diagnostic(actionKey, "source_not_function", `analysis needs a function, got ${source.type}`)], aliasToId: {} }
  const [low, high] = source.domain
  // 无界定义域上谈"积分区域"没有意义：拒绝，而不是给一个假的有限结果。
  if (!Number.isFinite(low) || !Number.isFinite(high)) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "unbounded_domain", "analysis needs a bounded domain")], aliasToId: {} }
  }
  const samples = source.samples ?? 128
  /**
   * `analysis` 是闭集，兜底分支不再"默默当成切线"：原先最后一个 `else` 对任何无法识别的字符串都建一颗 tangent，
   * 并用那个字符串当 id 前缀：用户要"定积分"、文档里多出一条切线 —— 规格 §7 明令不许这种静默错误。
   */
  if (inputs.analysis !== "derivative" && inputs.analysis !== "integral" && inputs.analysis !== "tangent") {
    return { operations: [], diagnostics: [diagnostic(actionKey, "unknown_analysis", `unknown analysis '${String(inputs.analysis)}'`)], aliasToId: {} }
  }
  const id = context.idAllocator.allocate(inputs.analysis, inputs.alias)
  const primitive = inputs.analysis === "derivative"
    ? { id, type: "derivative", sourceId: source.id, order: 1, domain: [low, high], samples, points: [], status: "approximate" }
    : inputs.analysis === "integral"
      ? { id, type: "integral", sourceId: source.id, domain: [low, high], steps: 256, points: [], area: null, status: "approximate" }
      : { id, type: "tangent", sourceId: source.id, x: (low + high) / 2, point: { x: (low + high) / 2, y: 0 }, slope: 0, a: { x: low, y: 0 }, b: { x: high, y: 0 }, status: "approximate" }
  return { operations: [{ op: "addPrimitive", primitive: primitive as unknown as PrimitiveSpec }], diagnostics: [], aliasToId: { [inputs.alias]: id } }
}

/** 把平面点绑到一条曲线上（自然参数定位）：绑定之后点沿曲线滑动，坐标由参数算出。 */
export function compileBindCurve(action: Extract<DraftAction, { actionId: "dynamic.bind_curve" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  if (inputs.target.documentId !== context.targetDocument.metadata.id) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "cross_document_reference", "a binding must stay inside the target document")], aliasToId: {} }
  }
  const target = findPrimitive(context.targetDocument, inputs.target.entityId)
  if (!target) return { operations: [], diagnostics: [diagnostic(actionKey, "target_not_found", `no object ${inputs.target.entityId}`)], aliasToId: {} }
  if (target.type !== "point") return { operations: [], diagnostics: [diagnostic(actionKey, "target_not_point", `only a planar point can be bound to a path, got ${target.type}`)], aliasToId: {} }
  if (!findPrimitive(context.targetDocument, inputs.pathId)) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "path_not_found", `no path ${inputs.pathId}`)], aliasToId: {} }
  }
  if (!Number.isFinite(inputs.parameter)) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "invalid_parameter", "the natural parameter must be finite")], aliasToId: {} }
  }
  return {
    operations: [{ op: "updatePrimitive", id: inputs.target.entityId, patch: { binding: { kind: "onPath", pathId: inputs.pathId, parameter: inputs.parameter } as never } }],
    diagnostics: [],
    aliasToId: {}
  }
}

/** 圆的半径规则：半径由某个驱动点算出（`factor` 是比例）。 */
export function compileSetRadiusRule(action: Extract<DraftAction, { actionId: "dynamic.set_radius_rule" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  const circle = findPrimitive(context.targetDocument, inputs.circleId)
  if (!circle) return { operations: [], diagnostics: [diagnostic(actionKey, "circle_not_found", `no circle ${inputs.circleId}`)], aliasToId: {} }
  if (circle.type !== "circle") return { operations: [], diagnostics: [diagnostic(actionKey, "source_not_circle", `a radius rule needs a circle, got ${circle.type}`)], aliasToId: {} }
  const driver = findPrimitive(context.targetDocument, inputs.pointId)
  if (!driver) return { operations: [], diagnostics: [diagnostic(actionKey, "driver_not_found", `no driving point ${inputs.pointId}`)], aliasToId: {} }
  if (driver.type !== "point") return { operations: [], diagnostics: [diagnostic(actionKey, "driver_not_point", `the radius driver must be a planar point, got ${driver.type}`)], aliasToId: {} }
  const factor = inputs.factor ?? 1
  if (!Number.isFinite(factor)) return { operations: [], diagnostics: [diagnostic(actionKey, "invalid_factor", "the radius factor must be finite")], aliasToId: {} }
  return { operations: [{ op: "updatePrimitive", id: circle.id, patch: { radiusFrom: { pointId: driver.id, factor } } }], diagnostics: [], aliasToId: {} }
}

/** 参数：只改数值与表达式，**参数本身不存在就拒绝**（不做隐式新建）。 */
export function compileParameterSet(action: Extract<DraftAction, { actionId: "parameter.set" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  if (!context.targetDocument.parameters[inputs.id]) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "parameter_not_found", `no parameter ${inputs.id}`)], aliasToId: {} }
  }
  if (!Number.isFinite(inputs.value)) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "invalid_value", "a parameter value must be finite")], aliasToId: {} }
  }
  const patch: Record<string, number | string> = {}
  for (const key of ["min", "max", "step"] as const) {
    const value = inputs[key]
    if (value !== undefined) {
      if (!Number.isFinite(value)) return { operations: [], diagnostics: [diagnostic(actionKey, "invalid_value", `${key} must be finite`)], aliasToId: {} }
      patch[key] = value
    }
  }
  if (inputs.label !== undefined) patch.label = inputs.label
  return { operations: [{ op: "setParameter", id: inputs.id, value: inputs.value, ...patch } as DomainOperation], diagnostics: [], aliasToId: {} }
}

/**
 * **新建参数**（Agent DSL 切片，规格 §4.1）：`parameter.set` 拒绝"参数不存在"，
 * 所以符号参数必须有自己的创建动作。写入走 `setParameter`（该操作在参数不存在时**创建**它，
 * 在存在时覆盖 value 与元数据），因此新参数与既有参数**只有一条写入路径**。
 */
export function compileParameterCreate(action: Extract<DraftAction, { actionId: "parameter.create" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  if (typeof inputs.id !== "string" || inputs.id.trim().length === 0) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "invalid_parameter_id", "a parameter needs a non-empty id")], aliasToId: {} }
  }
  if (!Number.isFinite(inputs.value)) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "invalid_value", "a parameter value must be finite")], aliasToId: {} }
  }
  const patch: Record<string, number | string> = {}
  for (const key of ["min", "max", "step"] as const) {
    const value = inputs[key]
    if (value === undefined) continue
    if (!Number.isFinite(value)) return { operations: [], diagnostics: [diagnostic(actionKey, "invalid_value", `${key} must be finite`)], aliasToId: {} }
    patch[key] = value
  }
  if (typeof inputs.label === "string") patch.label = inputs.label
  /**
   * **已经存在的参数不许被"创建"覆盖**：那是 `parameter.set` 的活。
   * 两级语义分开之后，"新建"永远只新建，"改"永远只改 —— 模型不会因为用错动作
   * 而把一个用户正在拖动的参数静默改回初值。
   */
  if (context.targetDocument.parameters[inputs.id]) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "parameter_exists", `parameter ${inputs.id} already exists; use parameter.set`)], aliasToId: {} }
  }
  return { operations: [{ op: "setParameter", id: inputs.id, value: inputs.value, ...patch } as DomainOperation], diagnostics: [], aliasToId: {} }
}

const PLANAR_HOST_TYPES = new Set(["line", "segment", "ray", "circle", "arc", "polyline", "ellipse", "parabola", "hyperbola", "function"])
/** 能作为**空间**点宿主的一维对象（棱 / 线 / 圆轨道），参数是仿射比例或圆周角。 */
const SPATIAL_HOST_TYPES = new Set(["edge3", "line3", "segment3", "ray3", "circle3"])

/**
 * **新建宿主驱动的动点**（Agent DSL 切片，规格 §3.3/§8.1）。
 *
 * 三条判据，每条都对应一次真实会踩的坑：
 * 1. **宿主必须存在**（在工作文档里找，而编译是按依赖顺序逐笔推进的，所以同一批里
 *    刚建的棱柱已经在了）—— 找不到就报 `host_not_found`，绝不"先建一个自由点顶着"；
 * 2. **宿主类型决定点的维度**：曲线宿主 → 平面点（`onPath` 绑定），棱 / 线 / 圆轨道
 *    → 空间点（`onHost` 绑定）。维度猜错的症状是"点建出来了但不在那条棱上"；
 * 3. **`parameterId` 必须指向真实参数**：悬空引用会让点静默冻在最后一次算出的位置
 *    （DSL 校验同样拒绝它，这里是编译期更早的一道）。
 *
 * 坐标先填占位值（有限即可）：真正的坐标由**重算**按宿主与参数算出 —— 与属性栏里
 * "点绑到棱上"是同一条路径，不存在第二份几何。
 */
/** 按两端点名找那条棱：`{ from, to }` 是两个点名（顶点 label）。 */
function resolveEdgeByNames(document: GeometryDocument, hostEntityId: string, edge: { from: string; to: string }): string | { code: string; detail: string } {
  const labelOf = (id: string): string | undefined => {
    const primitive = findPrimitive(document, id)
    return primitive?.type === "point3" ? (primitive as { label?: string }).label : undefined
  }
  const wanted = new Set([edge.from, edge.to])
  const edges = document.primitives.filter((primitive): primitive is Extract<PrimitiveSpec, { type: "edge3" }> =>
    primitive.type === "edge3" && primitive.id.startsWith(`${hostEntityId}:e`) && primitive.pointIds.length === 2)
  const matches = edges.filter((candidate) => {
    const labels = candidate.pointIds.map(labelOf)
    if (labels.some((label) => label === undefined)) return false
    if (new Set(labels).size !== 2) return false
    return [...new Set(labels)].every((label) => wanted.has(label as string)) && wanted.size === new Set(labels).size
  })
  if (matches.length === 1) return matches[0]!.id
  const known = [...new Set(edges.flatMap((candidate) => candidate.pointIds.map(labelOf)).filter((label): label is string => label !== undefined))]
  if (matches.length === 0) return { code: "edge_not_found", detail: `no edge between ${edge.from} and ${edge.to} on ${hostEntityId}; known names: ${known.join(", ") || "(none)"}` }
  return { code: "ambiguous_edge", detail: `more than one edge joins ${edge.from} and ${edge.to} on ${hostEntityId}` }
}
export function compileCreateFacePoint(action: Extract<DraftAction, { actionId: "dynamic.create_face_point" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  if (context.targetWorkspace !== "geometry3d") {
    return { operations: [], diagnostics: [diagnostic(actionKey, "workspace_mismatch", "a face point can only be created in the solid workspace")], aliasToId: {} }
  }
  if (!inputs.face || inputs.face.documentId !== context.targetDocument.metadata.id) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "cross_document_reference", "a face point must stay inside the target document")], aliasToId: {} }
  }
  if (!Array.isArray(inputs.uv) || inputs.uv.length !== 2 || !inputs.uv.every((value) => Number.isFinite(value))) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "invalid_uv", "uv must contain exactly two finite numbers")], aliasToId: {} }
  }
  if (inputs.parameterIds !== undefined) {
    if (inputs.parameterIds.length !== 2 || inputs.parameterIds.some((id) => typeof id !== "string" || id.length === 0)) {
      return { operations: [], diagnostics: [diagnostic(actionKey, "invalid_parameter_ids", "parameterIds must contain exactly two non-empty ids")], aliasToId: {} }
    }
    const missing = inputs.parameterIds.filter((id) => !context.targetDocument.parameters[id])
    if (missing.length > 0) {
      return { operations: [], diagnostics: [diagnostic(actionKey, "parameter_not_found", `no parameter ${missing[0]}`)], aliasToId: {} }
    }
  }
  if (inputs.faceSub !== undefined && (!Number.isInteger(inputs.faceSub) || inputs.faceSub < 0)) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "invalid_face_sub", "faceSub must be a non-negative integer")], aliasToId: {} }
  }
  const targetFaceId = inputs.faceSub === undefined ? inputs.face.entityId : `${inputs.face.entityId}:f${inputs.faceSub}`
  const face = findPrimitive(context.targetDocument, targetFaceId)
  if (!face) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "face_not_found", `no face ${targetFaceId}`)], aliasToId: {} }
  }
  if (face.type !== "face3") {
    return { operations: [], diagnostics: [diagnostic(actionKey, "not_a_face", `face reference ${inputs.face.entityId} points to a ${face.type}`)], aliasToId: {} }
  }
  const vertices: Vector3[] = []
  for (const pointId of face.pointIds) {
    const point = findPrimitive(context.targetDocument, pointId)
    if (point?.type !== "point3") {
      return { operations: [], diagnostics: [diagnostic(actionKey, "face_geometry_missing", `face ${face.id} has missing point3 geometry`)], aliasToId: {} }
    }
    vertices.push(point.position)
  }
  const host = faceHost3(vertices)
  if (!host || host.domain.v === undefined) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "degenerate_face", `face ${face.id} cannot provide a valid parameter domain`)], aliasToId: {} }
  }
  const [u, v] = inputs.uv
  const [minU, maxU] = host.domain.u
  const [minV, maxV] = host.domain.v
  if (u < minU || u > maxU || v < minV || v > maxV) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "uv_out_of_bounds", "uv is outside the face parameter domain")], aliasToId: {} }
  }
  const evaluated = host.evaluate({ u, v })
  const closest = host.closestParameter(evaluated)
  if (Math.abs(closest.u - u) > 1e-8 || closest.v === undefined || Math.abs(closest.v - v) > 1e-8) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "uv_outside_face", "uv is outside the actual face boundary")], aliasToId: {} }
  }
  const id = context.idAllocator.allocate("point3", inputs.alias)
  const binding = {
    kind: "onFace" as const,
    faceId: face.id,
    uv: [u, v] as [number, number],
    ...(inputs.parameterIds === undefined ? {} : { parameterIds: inputs.parameterIds })
  }
  const primitive: PrimitiveSpec = {
    id,
    type: "point3",
    position: { x: 0, y: 0, z: 0 },
    binding,
    ...(inputs.label === undefined ? { label: inputs.alias } : { label: inputs.label })
  }
  return { operations: [{ op: "addPrimitive", primitive }], diagnostics: [], aliasToId: { [inputs.alias]: id } }
}

export function compileCreateBoundPoint(action: Extract<DraftAction, { actionId: "dynamic.create_bound_point" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  if (!Number.isFinite(inputs.parameter)) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "invalid_parameter", "the host parameter must be finite")], aliasToId: {} }
  }
  if (inputs.host?.documentId !== context.targetDocument.metadata.id) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "cross_document_reference", "a bound point must stay inside the target document")], aliasToId: {} }
  }
  if (inputs.hostSub !== undefined && (!Number.isInteger(inputs.hostSub) || inputs.hostSub < 0)) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "invalid_host_sub", "hostSub must be a non-negative integer")], aliasToId: {} }
  }
  if (inputs.hostEdge !== undefined && inputs.hostSub !== undefined) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "ambiguous_host_edge", "give either hostSub (the edge index) or hostEdge (the two names), not both")], aliasToId: {} }
  }
  let hostId: string
  if (inputs.hostEdge !== undefined) {
    const resolved = resolveEdgeByNames(context.targetDocument, inputs.host.entityId, inputs.hostEdge)
    if (typeof resolved !== "string") return { operations: [], diagnostics: [diagnostic(actionKey, resolved.code, resolved.detail)], aliasToId: {} }
    hostId = resolved
  } else {
    hostId = inputs.hostSub === undefined ? inputs.host.entityId : `${inputs.host.entityId}:e${inputs.hostSub}`
  }
  const host = findPrimitive(context.targetDocument, hostId)
  if (!host) return { operations: [], diagnostics: [diagnostic(actionKey, "host_not_found", `no host ${hostId}`)], aliasToId: {} }
  if (inputs.parameterId !== undefined && !context.targetDocument.parameters[inputs.parameterId]) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "parameter_not_found", `no parameter ${inputs.parameterId}`)], aliasToId: {} }
  }

  /** 没给点名时，用草稿内别名当它的名字：现场：模型只填了 `alias: "O"`（草稿内的引用名）、没填 `label`（题面里的点名）。 */
  const label = { label: inputs.label ?? inputs.alias }
  /** `hostEdge` 给的方向决定 `parameter` 从哪一头量。 */
  let parameter = inputs.parameter
  if (inputs.hostEdge !== undefined && parameter !== undefined) {
    const edge = context.targetDocument.primitives.find((primitive) => primitive.id === hostId)
    if (edge?.type === "edge3" && edge.pointIds.length === 2) {
      const labelOf = (pointId: string): string | undefined => {
        const point = context.targetDocument.primitives.find((candidate) => candidate.id === pointId)
        return point?.type === "point3" ? (point as { label?: string }).label : undefined
      }
      if (labelOf(edge.pointIds[0]!) === inputs.hostEdge.to && labelOf(edge.pointIds[1]!) === inputs.hostEdge.from) {
        parameter = 1 - parameter
      }
    }
  }
  if (PLANAR_HOST_TYPES.has(host.type)) {
    const id = context.idAllocator.allocate("point", inputs.alias)
    const binding = { kind: "onPath", pathId: hostId, parameter, ...(inputs.parameterId === undefined ? {} : { parameterId: inputs.parameterId }) }
    return { operations: [{ op: "addPrimitive", primitive: { id, type: "point", x: 0, y: 0, binding, ...label } as unknown as PrimitiveSpec }], diagnostics: [], aliasToId: { [inputs.alias]: id } }
  }
  if (SPATIAL_HOST_TYPES.has(host.type)) {
    const id = context.idAllocator.allocate("point3", inputs.alias)
    const binding = { kind: "onHost", hostId, parameter, ...(inputs.parameterId === undefined ? {} : { parameterId: inputs.parameterId }) }
    return { operations: [{ op: "addPrimitive", primitive: { id, type: "point3", position: { x: 0, y: 0, z: 0 }, binding, ...label } as unknown as PrimitiveSpec }], diagnostics: [], aliasToId: { [inputs.alias]: id } }
  }
  return { operations: [], diagnostics: [diagnostic(actionKey, "unsupported_host", `a point cannot be bound to a ${host.type}`)], aliasToId: {} }
}

export function compileParameterSetExpression(action: Extract<DraftAction, { actionId: "parameter.set_expression" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  if (!context.targetDocument.parameters[inputs.id]) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "parameter_not_found", `no parameter ${inputs.id}`)], aliasToId: {} }
  }
  if (inputs.expression.trim().length === 0) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "empty_expression", "an expression cannot be empty")], aliasToId: {} }
  }
  // 表达式**语法**由内核在应用时求值校验：这里只挡空串，避免把"空表达式"当成有效输入。
  return { operations: [{ op: "setParameterExpression", id: inputs.id, expression: inputs.expression }], diagnostics: [], aliasToId: {} }
}

export function compileSectionCreate(action: Extract<DraftAction, { actionId: "section.create" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  const source = findPrimitive(context.targetDocument, inputs.sourceId)
  if (!source) return { operations: [], diagnostics: [diagnostic(actionKey, "source_not_found", `no source ${inputs.sourceId}`)], aliasToId: {} }
  if (!SOLID_TYPES.has(source.type)) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "source_not_solid", `a section needs a solid, got ${source.type}`)], aliasToId: {} }
  }
  /** 缺平面就拒绝，不再静默取 `z = 0`：过一点有无数个平面，替调用方挑一个等于换了一道题。 */
  if (!inputs.plane) return { operations: [], diagnostics: [diagnostic(actionKey, "missing_field", "a section needs its cutting plane")], aliasToId: {} }
  const id = context.idAllocator.allocate("section", inputs.alias)
  return {
    operations: [{ op: "addPrimitive", primitive: { id, type: "section", sourceId: inputs.sourceId, plane: inputs.plane, points: [], classification: "none", status: "undefined" } }],
    diagnostics: [],
    aliasToId: { [inputs.alias]: id }
  }
}

export function compileSectionMaterialize(action: Extract<DraftAction, { actionId: "section.materialize" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  const source = findPrimitive(context.targetDocument, inputs.sectionId)
  if (!source) return { operations: [], diagnostics: [diagnostic(actionKey, "source_not_found", `no section ${inputs.sectionId}`)], aliasToId: {} }
  if (source.type !== "section") return { operations: [], diagnostics: [diagnostic(actionKey, "source_not_section", `materialize needs a section, got ${source.type}`)], aliasToId: {} }
  // 物化本身由 `sectionMaterialization` 在提交阶段展开；这里只登记"要物化哪一节"。
  return { operations: [{ op: "updatePrimitive", id: inputs.sectionId, patch: {} }], diagnostics: [], aliasToId: {} }
}

export function compileUpdateInputs(action: Extract<DraftAction, { actionId: "object.update_inputs" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  if (inputs.target.documentId !== context.targetDocument.metadata.id) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "cross_document_reference", "an update must stay inside the target document")], aliasToId: {} }
  }
  if (!findPrimitive(context.targetDocument, inputs.target.entityId)) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "target_not_found", `no object ${inputs.target.entityId}`)], aliasToId: {} }
  }
  const unknown = Object.keys(inputs.patch).filter((key) => !UPDATABLE_INPUT_FIELDS.has(key))
  if (unknown.length > 0) {
    // §7.3：几何只改**注册输入字段**。`area`、`volume` 这类派生量永远不接受写入。
    return { operations: [], diagnostics: [diagnostic(actionKey, "unregistered_input", `'${unknown[0]}' is not an updatable input field`)], aliasToId: {} }
  }
  return { operations: [{ op: "updatePrimitive", id: inputs.target.entityId, patch: inputs.patch }], diagnostics: [], aliasToId: {} }
}

export function compileLocus(action: Extract<DraftAction, { actionId: "dynamic.create_locus" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  const source = findPrimitive(context.targetDocument, inputs.sourcePointId)
  if (!source) return { operations: [], diagnostics: [diagnostic(actionKey, "source_not_found", `no point ${inputs.sourcePointId}`)], aliasToId: {} }
  if (source.type !== "point") return { operations: [], diagnostics: [diagnostic(actionKey, "source_not_point", `a locus needs a planar point, got ${source.type}`)], aliasToId: {} }
  if (source.binding?.kind !== "onPath") {
    // 没有轨道就没有"轨迹"：绑定之后才有资格。
    return { operations: [], diagnostics: [diagnostic(actionKey, "point_not_bound", "the point must be bound to a path before a locus exists")], aliasToId: {} }
  }
  const id = context.idAllocator.allocate("locus", inputs.alias)
  // `LocusPrimitive` 不带"点列表"：它记的是**驱动参数**与采样窗口，采样由内核按参数域生成。
  return {
    operations: [{ op: "addPrimitive", primitive: { id, type: "locus", sourcePointId: inputs.sourcePointId, parameterId: `locus-${id}`, domain: [0, 1], samples: 128 } }],
    diagnostics: [],
    aliasToId: { [inputs.alias]: id }
  }
}
