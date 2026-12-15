/**
 * 三维空间变换、翻折（solid.fold）、截面、交线与派生外接/内切球动作编译器。
 */
import { type PrimitiveSpec, type Vector3 } from "@draw/dsl"
import { rotateAboutAxis } from "@draw/geometry-kernel"
import { type ActionContext, type ActionDiagnostic, type CompileResult, type DraftAction } from "./types"
import { diagnostic, findPrimitive } from "./actionHelpers"
import { compileSolidFace, compileSolidPolyhedron } from "./solidBuilders"

export function compileSolidReflectionAction(action: Extract<DraftAction, { actionId: "solid.create_reflection" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  const refuse = (code: string, message: string): CompileResult => ({ operations: [], diagnostics: [diagnostic(actionKey, code, message)], aliasToId: {} })
  if (context.targetWorkspace !== "geometry3d") return refuse("workspace_mismatch", "a reflected spatial point can only be created in the solid workspace")
  if (inputs.planePoints.length !== 3) return refuse("reflection_plane_count", `一个对称平面要恰好三个点名，这里给了 ${inputs.planePoints.length} 个。`)
  const at = (name: string) => context.targetDocument.primitives.find((primitive) => primitive.type === "point3" && (primitive as { label?: unknown }).label === name)
  const source = at(inputs.source)
  const planePoints = inputs.planePoints.map((name) => at(name))
  const missing = [inputs.source, ...inputs.planePoints].filter((name) => at(name) === undefined)
  if (source === undefined || planePoints.some((point) => point === undefined) || missing.length > 0) {
    return refuse("reflection_reference_missing", `这些点名在这份文档里找不到对应的点：${missing.join("、")}。对称点必须排在建出源点与平面三点的动作之后。`)
  }
  const positionOf = (point: (typeof planePoints)[number]): { x: number; y: number; z: number } => (point as unknown as { position: { x: number; y: number; z: number } }).position
  const first = positionOf(planePoints[0]!)
  const second = positionOf(planePoints[1]!)
  const third = positionOf(planePoints[2]!)
  const sourcePosition = positionOf(source)
  const normal = {
    x: (second.y - first.y) * (third.z - first.z) - (second.z - first.z) * (third.y - first.y),
    y: (second.z - first.z) * (third.x - first.x) - (second.x - first.x) * (third.z - first.z),
    z: (second.x - first.x) * (third.y - first.y) - (second.y - first.y) * (third.x - first.x)
  }
  const normalSquared = normal.x * normal.x + normal.y * normal.y + normal.z * normal.z
  if (!(normalSquared > 1e-18)) return refuse("reflection_plane_degenerate", "对称平面的三个点共线，无法确定平面。")
  const offset = { x: sourcePosition.x - first.x, y: sourcePosition.y - first.y, z: sourcePosition.z - first.z }
  const factor = (2 * (offset.x * normal.x + offset.y * normal.y + offset.z * normal.z)) / normalSquared
  const position = { x: sourcePosition.x - factor * normal.x, y: sourcePosition.y - factor * normal.y, z: sourcePosition.z - factor * normal.z }
  const id = context.idAllocator.allocate("point", inputs.alias)
  return {
    operations: [{ op: "addPrimitives", primitives: [{ id, type: "point3", position, binding: { kind: "free" }, ...(inputs.label === undefined ? {} : { label: inputs.label }) }] }],
    diagnostics: [],
    aliasToId: { [inputs.alias]: id }
  }
}

export function compileSolidProjectionAction(action: Extract<DraftAction, { actionId: "solid.create_projection" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  const refuse = (code: string, message: string): CompileResult => ({ operations: [], diagnostics: [diagnostic(actionKey, code, message)], aliasToId: {} })
  if (context.targetWorkspace !== "geometry3d") return refuse("workspace_mismatch", "a projected spatial point can only be created in the solid workspace")
  if (inputs.planePoints.length !== 3) return refuse("projection_plane_count", `一个投影平面要恰好三个点名，这里给了 ${inputs.planePoints.length} 个。`)
  const at = (name: string) => context.targetDocument.primitives.find((primitive) => primitive.type === "point3" && (primitive as { label?: unknown }).label === name)
  const source = at(inputs.source)
  const planePoints = inputs.planePoints.map((name) => at(name))
  const missing = [inputs.source, ...inputs.planePoints].filter((name) => at(name) === undefined)
  if (source === undefined || planePoints.some((point) => point === undefined) || missing.length > 0) {
    return refuse("projection_reference_missing", `这些点名在这份文档里找不到对应的点：${missing.join("、")}。投影点必须排在建出源点与平面三点的动作之后。`)
  }
  const positionOf = (point: (typeof planePoints)[number]): { x: number; y: number; z: number } => (point as unknown as { position: { x: number; y: number; z: number } }).position
  const first = positionOf(planePoints[0]!)
  const second = positionOf(planePoints[1]!)
  const third = positionOf(planePoints[2]!)
  const sourcePosition = positionOf(source)
  const normal = {
    x: (second.y - first.y) * (third.z - first.z) - (second.z - first.z) * (third.y - first.y),
    y: (second.z - first.z) * (third.x - first.x) - (second.x - first.x) * (third.z - first.z),
    z: (second.x - first.x) * (third.y - first.y) - (second.y - first.y) * (third.x - first.x)
  }
  const normalSquared = normal.x * normal.x + normal.y * normal.y + normal.z * normal.z
  if (!(normalSquared > 1e-18)) return refuse("projection_plane_degenerate", "投影平面的三个点共线，无法确定平面。")
  const offset = { x: sourcePosition.x - first.x, y: sourcePosition.y - first.y, z: sourcePosition.z - first.z }
  const factor = (offset.x * normal.x + offset.y * normal.y + offset.z * normal.z) / normalSquared
  const position = { x: sourcePosition.x - factor * normal.x, y: sourcePosition.y - factor * normal.y, z: sourcePosition.z - factor * normal.z }
  const id = context.idAllocator.allocate("point", inputs.alias)
  return {
    operations: [{ op: "addPrimitives", primitives: [{ id, type: "point3", position, binding: { kind: "free" }, ...(inputs.label === undefined ? {} : { label: inputs.label }) }] }],
    diagnostics: [],
    aliasToId: { [inputs.alias]: id }
  }
}

export function compileSolidTranslationAction(action: Extract<DraftAction, { actionId: "solid.create_translation" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  const refuse = (code: string, message: string): CompileResult => ({ operations: [], diagnostics: [diagnostic(actionKey, code, message)], aliasToId: {} })
  if (context.targetWorkspace !== "geometry3d") return refuse("workspace_mismatch", "a translated spatial point can only be created in the solid workspace")
  const source = context.targetDocument.primitives.find((primitive) => primitive.type === "point3" && (primitive as { label?: unknown }).label === inputs.source)
  if (source === undefined) return refuse("translation_reference_missing", `找不到源点 ${inputs.source}；平移点必须排在建出源点的动作之后。`)
  const sourcePosition = (source as unknown as { position: { x: number; y: number; z: number } }).position
  const position = { x: sourcePosition.x + inputs.vector.x, y: sourcePosition.y + inputs.vector.y, z: sourcePosition.z + inputs.vector.z }
  const id = context.idAllocator.allocate("point", inputs.alias)
  return {
    operations: [{ op: "addPrimitives", primitives: [{ id, type: "point3", position, binding: { kind: "free" }, ...(inputs.label === undefined ? {} : { label: inputs.label }) }] }],
    diagnostics: [],
    aliasToId: { [inputs.alias]: id }
  }
}

export function compileSolidRotationAction(action: Extract<DraftAction, { actionId: "solid.create_rotation" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  const refuse = (code: string, message: string): CompileResult => ({ operations: [], diagnostics: [diagnostic(actionKey, code, message)], aliasToId: {} })
  if (context.targetWorkspace !== "geometry3d") return refuse("workspace_mismatch", "a rotated spatial point can only be created in the solid workspace")
  const at = (name: string) => context.targetDocument.primitives.find((primitive) => primitive.type === "point3" && (primitive as { label?: unknown }).label === name)
  const source = at(inputs.source)
  const axisFrom = at(inputs.axisFrom)
  const axisTo = at(inputs.axisTo)
  const missing = [inputs.source, inputs.axisFrom, inputs.axisTo].filter((name) => at(name) === undefined)
  if (source === undefined || axisFrom === undefined || axisTo === undefined || missing.length > 0) {
    return refuse("rotation_reference_missing", `这些点名在这份文档里找不到对应的点：${missing.join("、")}。旋转点必须排在建出源点与轴端点的动作之后。`)
  }
  const positionOf = (point: unknown): { x: number; y: number; z: number } => (point as { position: { x: number; y: number; z: number } }).position
  const pivot = positionOf(axisFrom)
  const axisEnd = positionOf(axisTo)
  const axis = { x: axisEnd.x - pivot.x, y: axisEnd.y - pivot.y, z: axisEnd.z - pivot.z }
  const axisLength = Math.hypot(axis.x, axis.y, axis.z)
  if (!(axisLength > 1e-12)) return refuse("rotation_axis_degenerate", "旋转轴的两个端点重合，无法确定轴。")
  const k = { x: axis.x / axisLength, y: axis.y / axisLength, z: axis.z / axisLength }
  const radians = (inputs.angle * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  const sourcePosition = positionOf(source)
  const v = { x: sourcePosition.x - pivot.x, y: sourcePosition.y - pivot.y, z: sourcePosition.z - pivot.z }
  const cross = { x: k.y * v.z - k.z * v.y, y: k.z * v.x - k.x * v.z, z: k.x * v.y - k.y * v.x }
  const dot = k.x * v.x + k.y * v.y + k.z * v.z
  const position = {
    x: pivot.x + v.x * cos + cross.x * sin + k.x * dot * (1 - cos),
    y: pivot.y + v.y * cos + cross.y * sin + k.y * dot * (1 - cos),
    z: pivot.z + v.z * cos + cross.z * sin + k.z * dot * (1 - cos)
  }
  const id = context.idAllocator.allocate("point", inputs.alias)
  return {
    operations: [{ op: "addPrimitives", primitives: [{ id, type: "point3", position, binding: { kind: "free" }, ...(inputs.label === undefined ? {} : { label: inputs.label }) }] }],
    diagnostics: [],
    aliasToId: { [inputs.alias]: id }
  }
}

export function compileSolidIntersectionAction(action: Extract<DraftAction, { actionId: "solid.create_intersection" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  const refuse = (code: string, message: string): CompileResult => ({ operations: [], diagnostics: [diagnostic(actionKey, code, message)], aliasToId: {} })
  if (context.targetWorkspace !== "geometry3d") return refuse("workspace_mismatch", "a line-plane intersection can only be created in the solid workspace")
  if (inputs.planePoints.length !== 3) return refuse("intersection_plane_count", `一个相交平面要恰好三个点名，这里给了 ${inputs.planePoints.length} 个。`)
  const at = (name: string) => context.targetDocument.primitives.find((primitive) => primitive.type === "point3" && (primitive as { label?: unknown }).label === name)
  const lineFrom = at(inputs.lineFrom)
  const lineTo = at(inputs.lineTo)
  const planePoints = inputs.planePoints.map((name) => at(name))
  const missing = [inputs.lineFrom, inputs.lineTo, ...inputs.planePoints].filter((name) => at(name) === undefined)
  if (lineFrom === undefined || lineTo === undefined || planePoints.some((point) => point === undefined) || missing.length > 0) {
    return refuse("intersection_reference_missing", `这些点名在这份文档里找不到对应的点：${missing.join("、")}。交点必须排在建出直线端点与平面三点的动作之后。`)
  }
  const positionOf = (point: unknown): { x: number; y: number; z: number } => (point as { position: { x: number; y: number; z: number } }).position
  const from = positionOf(lineFrom)
  const to = positionOf(lineTo)
  const first = positionOf(planePoints[0])
  const second = positionOf(planePoints[1])
  const third = positionOf(planePoints[2])
  const direction = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z }
  const normal = {
    x: (second.y - first.y) * (third.z - first.z) - (second.z - first.z) * (third.y - first.y),
    y: (second.z - first.z) * (third.x - first.x) - (second.x - first.x) * (third.z - first.z),
    z: (second.x - first.x) * (third.y - first.y) - (second.y - first.y) * (third.x - first.x)
  }
  const normalSquared = normal.x * normal.x + normal.y * normal.y + normal.z * normal.z
  if (!(normalSquared > 1e-18)) return refuse("intersection_plane_degenerate", "相交平面的三个点共线，无法确定平面。")
  const denominator = direction.x * normal.x + direction.y * normal.y + direction.z * normal.z
  if (Math.abs(denominator) <= 1e-12) return refuse("intersection_parallel", "直线与平面平行或落在平面内，没有唯一交点。")
  const t = ((first.x - from.x) * normal.x + (first.y - from.y) * normal.y + (first.z - from.z) * normal.z) / denominator
  const position = { x: from.x + t * direction.x, y: from.y + t * direction.y, z: from.z + t * direction.z }
  const id = context.idAllocator.allocate("point", inputs.alias)
  return {
    operations: [{ op: "addPrimitives", primitives: [{ id, type: "point3", position, binding: { kind: "free" }, ...(inputs.label === undefined ? {} : { label: inputs.label }) }] }],
    diagnostics: [],
    aliasToId: { [inputs.alias]: id }
  }
}

export function compileSolidPointAction(action: Extract<DraftAction, { actionId: "solid.create_point" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  if (context.targetWorkspace !== "geometry3d") {
    return { operations: [], diagnostics: [diagnostic(actionKey, "workspace_mismatch", "a free spatial point can only be created in the solid workspace")], aliasToId: {} }
  }
  const id = context.idAllocator.allocate("point", inputs.alias)
  const primitive: PrimitiveSpec = {
    id,
    type: "point3",
    position: inputs.position,
    binding: { kind: "free" },
    ...(inputs.label === undefined ? {} : { label: inputs.label })
  }
  return { operations: [{ op: "addPrimitives", primitives: [primitive] }], diagnostics: [], aliasToId: { [inputs.alias]: id } }
}

export function compileSolidSegmentAction(action: Extract<DraftAction, { actionId: "solid.create_segment" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  const refuse = (code: string, message: string): CompileResult => ({ operations: [], diagnostics: [diagnostic(actionKey, code, message)], aliasToId: {} })
  if (context.targetWorkspace !== "geometry3d") {
    return refuse("workspace_mismatch", "a spatial segment can only be created in the solid workspace")
  }
  const names = inputs.vertexNames
  if (names.length !== 2) {
    return refuse("segment_endpoint_count", `一条线段**恰好**要两个点名，这里给了 ${names.length} 个：${names.join("、")}。`)
  }
  if (names[0] === names[1]) {
    return refuse("segment_endpoint_same", `一条线段的两个端点不能是同一个点（两处都写了 ${names[0]}）。`)
  }
  const at = (name: string) => context.targetDocument.primitives.find((primitive) => primitive.type === "point3" && (primitive as { label?: unknown }).label === name)
  const first = at(names[0]!)
  const second = at(names[1]!)
  const missing = names.filter((name) => at(name) === undefined)
  if (missing.length > 0 || first === undefined || second === undefined) {
    return refuse("segment_reference_missing", `这些点名在这份文档里找不到对应的点：${missing.join("、")} —— 同一份计划是**按顺序**执行的，所以这一笔必须排在**建出这些点**的那几笔**之后**（带 \`vertexNames\` 的实体 / 面片、\`dynamic.create_bound_point\`、\`solid.fold\` 都会建点）。请把这一笔**移到后面**（这是顺序问题，不是名字问题）。`)
  }
  const id = context.idAllocator.allocate("segment", inputs.alias)
  const primitive: PrimitiveSpec = { id, type: "segment3", pointIds: [first.id, second.id], ...(inputs.label === undefined ? {} : { label: inputs.label }) }
  return { operations: [{ op: "addPrimitives", primitives: [primitive] }], diagnostics: [], aliasToId: { [inputs.alias]: id } }
}

export function compileSolidFaceAction(action: Extract<DraftAction, { actionId: "solid.create_face" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  if (context.targetWorkspace !== "geometry3d") {
    return { operations: [], diagnostics: [diagnostic(actionKey, "workspace_mismatch", "a planar face can only be created in the solid workspace")], aliasToId: {} }
  }
  const id = context.idAllocator.allocate("face", inputs.alias)
  // 若场景里已存在同标签且坐标一致的 point3（例如正四面体顶点 A/C 或棱上动点 E），
  // 直接复用它的 id 作为 face3 顶点，使面与动点实时联动而不造重复点标记。
  const existingPointIds = inputs.vertexNames?.map((name, index) => {
    const vertex = inputs.vertices[index]
    if (!vertex) return undefined
    const found = context.targetDocument.primitives.find(
      (p): p is Extract<PrimitiveSpec, { type: "point3" }> =>
        p.type === "point3"
        && p.label === name
        && Math.hypot(p.position.x - vertex.x, p.position.y - vertex.y, p.position.z - vertex.z) <= 1e-2
    )
    return found?.id
  })
  const built = compileSolidFace(id, inputs.vertices, inputs.label, inputs.vertexNames, existingPointIds)
  if (built.diagnostics.length > 0) return { operations: [], diagnostics: built.diagnostics.map((entry) => diagnostic(actionKey, entry.code, entry.message)), aliasToId: {} }
  return { operations: [{ op: "addPrimitives", primitives: built.primitives }], diagnostics: [], aliasToId: { [inputs.alias]: id } }
}

/** 折之后每个顶点叫什么：被带走的那个（`apex`）改成 `apexAs`，其余不动。 */
export function foldVertexNames(vertexNames: readonly string[], apex: string, apexAs: string): string[] {
  return vertexNames.map((name) => (name === apex ? apexAs : name))
}

/** `solid.fold`：把一只平面片沿折痕折起来：三步，每一步失败都一条图元都不产出。 */
export function compileSolidFold(
  faceId: string,
  vertices: readonly Vector3[],
  vertexNames: readonly string[],
  hinge: { from: string; to: string },
  apex: string,
  apexAs: string,
  angleDegrees: number,
  label?: string,
  /**
   * 不要给这些下标的顶点打标签：折痕两端往往在原图上已经有同名点（用户那道题里 E/F 是按定比分点先建出来的），而折片是从那些坐标再建一份副本 ⇒
   * 同一个字母在文档里出现两次、在画布上画两遍（画布证据因此报 `label_overlap`），更要紧的是"E
   * 是哪一点"不再唯一（`resolveFlapVertices` 自己就是后写覆盖）。
   */
  suppressedNames: readonly number[] = []
): { primitives: PrimitiveSpec[]; pointIds: string[]; edgeIds: string[]; diagnostics: ActionDiagnostic[] } {
  const refuse = (code: string, message: string) => ({ primitives: [] as PrimitiveSpec[], pointIds: [] as string[], edgeIds: [] as string[], diagnostics: [diagnostic(faceId, code, message)] })

  if (!Number.isFinite(angleDegrees) || angleDegrees <= 0 || angleDegrees > 180) {
    return refuse("invalid_fold_angle", `折角必须落在 (0°, 180°] 内，收到 ${angleDegrees}°。`)
  }

  const firstIndex = vertexNames.indexOf(hinge.from)
  const secondIndex = vertexNames.indexOf(hinge.to)
  const apexIndex = vertexNames.indexOf(apex)
  if (firstIndex < 0 || secondIndex < 0 || apexIndex < 0) {
    return refuse("fold_reference_missing", `折痕两端与顶点都必须是这只片上的点名（这片上有 ${vertexNames.join("、")}）。`)
  }
  if (firstIndex === secondIndex) return refuse("degenerate_fold_axis", "折痕的两个端点不能是同一个点。")
  if (apexIndex === firstIndex || apexIndex === secondIndex) {
    return refuse("fold_apex_on_hinge", `${apex} 落在折痕上，而折痕上的点不动 —— 没有可折的顶点。`)
  }
  if (apexAs.length === 0) return refuse("fold_reference_missing", "折后的点名不能为空。")

  const origin = vertices[firstIndex]!
  const far = vertices[secondIndex]!
  const axisVector = { x: far.x - origin.x, y: far.y - origin.y, z: far.z - origin.z }
  const axisLength = Math.hypot(axisVector.x, axisVector.y, axisVector.z)
  // 折痕两端重合 ⇒ 定不出方向。这里必须挡住：拿零向量当轴，Rodrigues 会把点搬到原点上去。
  if (axisLength <= 1e-9) return refuse("degenerate_fold_axis", "折痕的两个端点重合，定不出折痕方向。")
  const axis = { x: axisVector.x / axisLength, y: axisVector.y / axisLength, z: axisVector.z / axisLength }
  const radians = (angleDegrees * Math.PI) / 180

  const moved = vertices.map((vertex, index) =>
    index === firstIndex || index === secondIndex ? { ...vertex } : rotateAboutAxis({ ...vertex }, origin, axis, radians))
  const names = foldVertexNames(vertexNames, apex, apexAs).map((name, index) => (suppressedNames.includes(index) ? "" : name))
  return compileSolidFace(faceId, moved, label, names)
}

/** 省略 `vertices` 时按点名从文档找点：一个名字找不到就返回 `null`（整体拒绝）—— 不许拿别处的坐标凑，也不许猜。 */
function resolveFlapVertices(document: ActionContext["targetDocument"], names: readonly string[]): Array<{ x: number; y: number; z: number }> | null {
  const byName = new Map<string, { x: number; y: number; z: number }>()
  for (const primitive of document.primitives) {
    if (primitive.type !== "point3") continue
    const label = (primitive as { label?: unknown }).label
    if (typeof label === "string") byName.set(label, primitive.position)
  }
  const out: Array<{ x: number; y: number; z: number }> = []
  for (const name of names) {
    const found = byName.get(name)
    if (found === undefined) return null
    out.push({ ...found })
  }
  return out
}

export function compileSolidUnfoldAction(action: Extract<DraftAction, { actionId: "solid.unfold" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  if (context.targetWorkspace !== "geometry3d") {
    return { operations: [], diagnostics: [diagnostic(actionKey, "workspace_mismatch", "a solid can only be unfolded in the solid workspace")], aliasToId: {} }
  }
  if (inputs.target.documentId !== context.targetDocument.metadata.id) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "cross_document_reference", "an unfold target must stay inside the target document")], aliasToId: {} }
  }
  if (!Number.isFinite(inputs.progress) || inputs.progress < 0 || inputs.progress > 1) {
    return { operations: [], diagnostics: [diagnostic(actionKey, "unfold_progress_invalid", "unfold progress must be finite and within [0, 1]")], aliasToId: {} }
  }
  const target = findPrimitive(context.targetDocument, inputs.target.entityId)
  if (!target || target.type !== "polyhedron3") {
    return { operations: [], diagnostics: [diagnostic(actionKey, "unfold_target_invalid", `unfold target ${inputs.target.entityId} is not a polyhedron3`)], aliasToId: {} }
  }
  return {
    operations: [{ op: "updatePrimitive", id: target.id, patch: { unfoldProgress: inputs.progress } }],
    diagnostics: [],
    aliasToId: {}
  }
}

export function compileSolidFoldAction(action: Extract<DraftAction, { actionId: "solid.fold" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  if (context.targetWorkspace !== "geometry3d") {
    return { operations: [], diagnostics: [diagnostic(actionKey, "workspace_mismatch", "a fold can only happen in the solid workspace")], aliasToId: {} }
  }
  /**
   * `vertices` 省了就按点名从文档取：那些点通常是同一份计划里前面几笔
   * 刚建出来的（`dynamic.create_bound_point` 按定比分点建在边上）。取不到就整体拒绝。
   */
  const flapVertices = inputs.vertices ?? resolveFlapVertices(context.targetDocument, inputs.vertexNames)
  if (flapVertices === null) {
    return {
      operations: [],
      diagnostics: [diagnostic(actionKey, "fold_reference_missing", `折片的这些点名在这份文档里没有坐标：${inputs.vertexNames.join("、")} —— 省略 vertices 时，它们必须由前面几笔（例如按点名建点）先建出来。`)],
      aliasToId: {}
    }
  }
  const id = context.idAllocator.allocate("face", inputs.alias)
  /** 折痕两端在原图上已经有同名点（坐标逐位相同）⇒ 折片副本不再挂标签。 */
  const hingeIndexes = [inputs.hinge.from, inputs.hinge.to]
    .map((name) => inputs.vertexNames.indexOf(name))
    .filter((index) => index >= 0)
  const suppressedNames = hingeIndexes.filter((index) => {
    const name = inputs.vertexNames[index]
    const vertex = flapVertices[index]
    if (name === undefined || vertex === undefined) return false
    return context.targetDocument.primitives.some((primitive) => primitive.type === "point3" && primitive.label === name
      && Math.abs(primitive.position.x - vertex.x) < 1e-9
      && Math.abs(primitive.position.y - vertex.y) < 1e-9
      && Math.abs(primitive.position.z - vertex.z) < 1e-9)
  })
  const built = compileSolidFold(id, flapVertices, inputs.vertexNames, inputs.hinge, inputs.apex, inputs.apexAs, inputs.angle, inputs.label, suppressedNames)
  if (built.diagnostics.length > 0) return { operations: [], diagnostics: built.diagnostics.map((entry) => diagnostic(actionKey, entry.code, entry.message)), aliasToId: {} }
  return { operations: [{ op: "addPrimitives", primitives: built.primitives }], diagnostics: [], aliasToId: { [inputs.alias]: id } }
}

export function compileSolidPolyhedronAction(action: Extract<DraftAction, { actionId: "solid.create_polyhedron" }>, context: ActionContext): CompileResult {
  const { actionKey, inputs } = action
  if (context.targetWorkspace !== "geometry3d") {
    return { operations: [], diagnostics: [diagnostic(actionKey, "workspace_mismatch", "a polyhedron can only be created in the solid workspace")], aliasToId: {} }
  }
  const id = context.idAllocator.allocate("solid", inputs.alias)
  const built = compileSolidPolyhedron(id, { vertices: inputs.vertices, faces: inputs.faces, ...(inputs.vertexNames === undefined ? {} : { vertexNames: inputs.vertexNames }), ...(inputs.open === true ? { open: true } : {}) }, inputs.label)
  if (built.diagnostics.length > 0) return { operations: [], diagnostics: built.diagnostics.map((entry) => diagnostic(actionKey, entry.code, entry.message)), aliasToId: {} }
  return { operations: [{ op: "addPrimitives", primitives: built.primitives }], diagnostics: [], aliasToId: { [inputs.alias]: id } }
}
