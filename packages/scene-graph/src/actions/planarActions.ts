/**
 * 二维平面几何动作编译器（点、线、段、圆、圆锥曲线、交点、对称与切线），支持在 3D 工作区自动落到 z=0 平面。
 */
import { type PrimitiveSpec } from "@draw/dsl"
import { type ActionContext, type CompileResult, type DraftAction } from "./types"
import { diagnostic, isFinitePoint } from "./actionHelpers"

type PlanarCreateActionId =
  | "planar.create_point"
  | "planar.create_line"
  | "planar.create_segment"
  | "planar.create_ray"
  | "planar.create_polyline"
  | "planar.create_circle"
  | "planar.create_arc"

export function compilePlanar(action: Extract<DraftAction, { actionId: PlanarCreateActionId }>, context: ActionContext): CompileResult {
  /**
   * 三维工作区里的平面动作 → z = 0 的三维图元（2026-10-17 用户现场）。 模型在 `geometry3d` 草稿里用 `planar.create_point` 画平面四边形的
   * A–D，再用 `solid.fold` 折出 P/E/F。
   */
  if (context.targetWorkspace === "geometry3d") return compilePlanarInSolidWorkspace(action, context)
  const { actionKey, actionId } = action
  const inputs = action.inputs
  const pointKind = actionId === "planar.create_point" ? "point" : undefined
  /**
   * 标签要带进图元：白名单收了 `label`，而这里以前把它丢掉 ——
   * 模型以为给对象起了名字，上线之后名字静默消失。立体与圆锥曲线分支一直是带的，平面族漏了。
   */
  const label = inputs.label === undefined ? {} : { label: inputs.label }

  if (pointKind) {
    const first = inputs.points?.[0]
    if (!isFinitePoint(first)) return { operations: [], diagnostics: [diagnostic(actionKey, "missing_point", "a point needs finite x and y")], aliasToId: {} }
    const id = context.idAllocator.allocate("point", inputs.alias)
    return { operations: [{ op: "addPrimitive", primitive: { id, type: "point", x: first.x, y: first.y, ...label } }], diagnostics: [], aliasToId: { [inputs.alias]: id } }
  }

  if (actionId === "planar.create_circle") {
    const center = inputs.center
    const radius = inputs.radius
    if (!isFinitePoint(center)) return { operations: [], diagnostics: [diagnostic(actionKey, "missing_point", "a circle needs a finite centre")], aliasToId: {} }
    if (radius === undefined || !Number.isFinite(radius) || radius <= 0) {
      return { operations: [], diagnostics: [diagnostic(actionKey, "invalid_radius", "radius must be a positive finite number")], aliasToId: {} }
    }
    const id = context.idAllocator.allocate("circle", inputs.alias)
    return { operations: [{ op: "addPrimitive", primitive: { id, type: "circle", center, radius, ...label } }], diagnostics: [], aliasToId: { [inputs.alias]: id } }
  }

  if (actionId === "planar.create_arc") {
    const center = inputs.center
    const radius = inputs.radius
    if (!isFinitePoint(center)) return { operations: [], diagnostics: [diagnostic(actionKey, "missing_point", "an arc needs a finite centre")], aliasToId: {} }
    if (radius === undefined || !Number.isFinite(radius) || radius <= 0) {
      return { operations: [], diagnostics: [diagnostic(actionKey, "invalid_radius", "radius must be a positive finite number")], aliasToId: {} }
    }
    const startAngle = inputs.startAngle
    const endAngle = inputs.endAngle
    if (startAngle === undefined || endAngle === undefined || !Number.isFinite(startAngle) || !Number.isFinite(endAngle)) {
      return { operations: [], diagnostics: [diagnostic(actionKey, "missing_angles", "an arc needs explicit start and end angles")], aliasToId: {} }
    }
    const id = context.idAllocator.allocate("arc", inputs.alias)
    return { operations: [{ op: "addPrimitive", primitive: { id, type: "arc", center, radius, startAngle, endAngle, ...label } }], diagnostics: [], aliasToId: { [inputs.alias]: id } }
  }

  const points = inputs.points ?? []
  const finite = points.filter(isFinitePoint)
  if (finite.length !== points.length) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "missing_point", "every vertex needs finite x and y")], aliasToId: {} }
  }

  if (actionId === "planar.create_polyline") {
    if (finite.length < 2) return { operations: [], diagnostics: [diagnostic(actionKey, "too_few_points", "a polyline needs at least two points")], aliasToId: {} }
    const id = context.idAllocator.allocate("polyline", inputs.alias)
    return { operations: [{ op: "addPrimitive", primitive: { id, type: "polyline", points: finite, ...label } }], diagnostics: [], aliasToId: { [inputs.alias]: id } }
  }

  // line / segment / ray：两个端点，且不能重合。
  if (finite.length < 2) return { operations: [], diagnostics: [diagnostic(actionKey, "too_few_points", "this object needs two points")], aliasToId: {} }
  const [a, b] = finite
  if (a.x === b.x && a.y === b.y) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "degenerate_line", "the two endpoints must differ")], aliasToId: {} }
  }
  const type = actionId === "planar.create_line" ? "line" : actionId === "planar.create_ray" ? "ray" : "segment"
  const id = context.idAllocator.allocate(type, inputs.alias)
  return { operations: [{ op: "addPrimitive", primitive: { id, type, a, b, ...label } }], diagnostics: [], aliasToId: { [inputs.alias]: id } }
}

/** 平面动作在三维工作区里的物化：形状映射（几何口径不变，仍全部落在 z = 0 平面上）。 */
function compilePlanarInSolidWorkspace(
  action: Extract<DraftAction, { actionId: PlanarCreateActionId }>,
  context: ActionContext
): CompileResult {
  const { actionKey, actionId, inputs } = action
  const label = inputs.label === undefined ? {} : { label: inputs.label }
  const created: PrimitiveSpec[] = []
  const refuse = (code: string, message: string): CompileResult => ({ operations: [], diagnostics: [diagnostic(actionKey, code, message)], aliasToId: {} })

  /** 图上已有的 z = 0 同名位置点（只按坐标认，不猜点名）。 */
  const existingPointAt = (x: number, y: number): string | undefined => context.targetDocument.primitives.find(
    (primitive) => primitive.type === "point3"
      && Math.abs(primitive.position.x - x) <= 1e-9
      && Math.abs(primitive.position.y - y) <= 1e-9
      && Math.abs(primitive.position.z) <= 1e-9
  )?.id

  const pointIdFor = (point: { x: number; y: number }, key: string): string => {
    const reused = existingPointAt(point.x, point.y)
    if (reused !== undefined) return reused
    const id = context.idAllocator.allocate("point3", key)
    created.push({ id, type: "point3", position: { x: point.x, y: point.y, z: 0 }, binding: { kind: "free" } })
    return id
  }

  if (actionId === "planar.create_point") {
    const first = inputs.points?.[0]
    if (!isFinitePoint(first)) return refuse("missing_point", "a point needs finite x and y")
    const id = context.idAllocator.allocate("point3", inputs.alias)
    return {
      operations: [{ op: "addPrimitives", primitives: [{ id, type: "point3", position: { x: first.x, y: first.y, z: 0 }, binding: { kind: "free" }, ...label }] }],
      diagnostics: [],
      aliasToId: { [inputs.alias]: id }
    }
  }

  if (actionId === "planar.create_circle") {
    const center = inputs.center
    const radius = inputs.radius
    if (!isFinitePoint(center)) return refuse("missing_point", "a circle needs a finite centre")
    if (radius === undefined || !Number.isFinite(radius) || radius <= 0) return refuse("invalid_radius", "radius must be a positive finite number")
    const id = context.idAllocator.allocate("circle3", inputs.alias)
    return {
      operations: [{ op: "addPrimitives", primitives: [{ id, type: "circle3", center: { x: center.x, y: center.y, z: 0 }, normal: { x: 0, y: 0, z: 1 }, radius, ...label }] }],
      diagnostics: [],
      aliasToId: { [inputs.alias]: id }
    }
  }

  /**
   * 圆弧没有三维对应图元：**不近似**（近似会改变形状，而模型以为画的是弧）。
   * 说清两条出路，让它下一轮能改对。
   */
  if (actionId === "planar.create_arc") {
    return refuse("unsupported_planar_in_solid", "三维工作区没有圆弧图元：`planar.create_arc` 只能画在平面工作区。要画空间里的弧，请用一串 `solid.create_segment`（或 `planar.create_polyline`，它会在三维里物化成可见线段）近似。")
  }

  const points = inputs.points ?? []
  if (points.some((point) => !isFinitePoint(point))) return refuse("missing_point", "every vertex needs finite x and y")

  if (actionId === "planar.create_polyline") {
    if (points.length < 2) return refuse("too_few_points", "a polyline needs at least two points")
    const segments: PrimitiveSpec[] = []
    let previous = pointIdFor(points[0]!, `${inputs.alias}:p0`)
    for (let index = 1; index < points.length; index += 1) {
      const current = pointIdFor(points[index]!, `${inputs.alias}:p${index}`)
      const before = points[index - 1]!
      const after = points[index]!
      // 重合的相邻顶点不产生零长度线段（三维文档会把它判成退化）。
      if (before.x !== after.x || before.y !== after.y) {
        const id = context.idAllocator.allocate("segment3", `${inputs.alias}:s${index - 1}`)
        segments.push({ id, type: "segment3", pointIds: [previous, current], ...(segments.length === 0 ? label : {}) })
      }
      previous = current
    }
    if (segments.length === 0) return refuse("degenerate_line", "the polyline's points must not all coincide")
    return {
      operations: [{ op: "addPrimitives", primitives: [...created, ...segments] }],
      diagnostics: [],
      aliasToId: { [inputs.alias]: segments[0]!.id }
    }
  }

  // line / segment / ray：两个端点，且不能重合（与二维那一支同一套判据）。
  if (points.length < 2) return refuse("too_few_points", "this object needs two points")
  const [a, b] = points
  if (a.x === b.x && a.y === b.y) return refuse("degenerate_line", "the two endpoints must differ")
  const firstId = pointIdFor(a, `${inputs.alias}:p0`)
  const secondId = pointIdFor(b, `${inputs.alias}:p1`)
  let id: string
  if (actionId === "planar.create_line") {
    id = context.idAllocator.allocate("line3", inputs.alias)
    created.push({ id, type: "line3", definition: { kind: "throughPoints", pointIds: [firstId, secondId] }, ...label })
  } else if (actionId === "planar.create_ray") {
    id = context.idAllocator.allocate("ray3", inputs.alias)
    created.push({ id, type: "ray3", originId: firstId, throughId: secondId, ...label })
  } else {
    id = context.idAllocator.allocate("segment3", inputs.alias)
    created.push({ id, type: "segment3", pointIds: [firstId, secondId], ...label })
  }
  return { operations: [{ op: "addPrimitives", primitives: created }], diagnostics: [], aliasToId: { [inputs.alias]: id } }
}

export function compileCreateConic(action: Extract<DraftAction, { actionId: "planar.create_conic" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  const id = context.idAllocator.allocate(inputs.kind, inputs.alias)
  const label = inputs.label === undefined ? {} : { label: inputs.label }
  const finitePoint = (point: { x: number; y: number } | undefined) => Boolean(point && Number.isFinite(point.x) && Number.isFinite(point.y))

  if (inputs.kind === "ellipse" || inputs.kind === "hyperbola") {
    if (!finitePoint(inputs.center)) return { operations: [], diagnostics: [diagnostic(actionKey, "missing_point", "a conic needs a finite centre")], aliasToId: {} }
    if (!Number.isFinite(inputs.radiusX) || !Number.isFinite(inputs.radiusY) || (inputs.radiusX as number) <= 0 || (inputs.radiusY as number) <= 0) {
      return { operations: [], diagnostics: [diagnostic(actionKey, "invalid_radius", `${inputs.kind} semi-axes must be positive finite numbers`)], aliasToId: {} }
    }
    const rotation = inputs.rotation === undefined ? {} : { rotation: inputs.rotation }
    const excludedPoints = Array.isArray(inputs.excludedPoints) && inputs.excludedPoints.length > 0 && inputs.excludedPoints.every(finitePoint)
      ? { excludedPoints: inputs.excludedPoints.map((pt) => ({ x: pt.x, y: pt.y })) }
      : {}
    const primitive = inputs.kind === "ellipse"
      ? { id, type: "ellipse" as const, center: inputs.center, radiusX: inputs.radiusX, radiusY: inputs.radiusY, ...rotation, ...excludedPoints, ...label }
      : { id, type: "hyperbola" as const, center: inputs.center, radiusX: inputs.radiusX, radiusY: inputs.radiusY, axis: inputs.axis ?? "x", ...rotation, ...excludedPoints, ...label }
    return { operations: [{ op: "addPrimitive", primitive: primitive as unknown as PrimitiveSpec }], diagnostics: [], aliasToId: { [inputs.alias]: id } }
  }

  if (!finitePoint(inputs.vertex)) return { operations: [], diagnostics: [diagnostic(actionKey, "missing_point", "a parabola needs a finite vertex")], aliasToId: {} }
  // 焦准距为零的"抛物线"退化成一条直线：那不是抛物线，拒绝而不是画一条假的。
  if (!Number.isFinite(inputs.focalParameter) || inputs.focalParameter === 0) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "invalid_focal_parameter", "a parabola needs a non-zero finite focal parameter")], aliasToId: {} }
  }
  return {
    operations: [{ op: "addPrimitive", primitive: { id, type: "parabola", vertex: inputs.vertex, focalParameter: inputs.focalParameter, axis: inputs.axis ?? "y", ...label } as unknown as PrimitiveSpec }],
    diagnostics: [],
    aliasToId: { [inputs.alias]: id }
  }
}
