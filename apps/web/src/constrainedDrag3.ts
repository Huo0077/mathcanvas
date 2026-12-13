import type { GeometryDocument, PrimitiveSpec, Vector3 } from "@draw/dsl"
import { isPlanarOnlyConstraint3, projectPoint3Constraints, type Point3ProjectionResult } from "@draw/geometry-kernel"
import { patchPoint3, type DomainOperation } from "@draw/scene-graph"

/** 拖动一个空间点时保持已声明的约束：做：把"抬手时那一次整体平移"翻译成一次受约束的求解，并把结果装成一个事务。 */

export interface ConstrainedDragRequest {
  document: GeometryDocument
  /** 被拖动的图元 id（`onDragEnd` 回带的那个）。 */
  draggedId: string
  /** 从按下到抬手的**累计世界位移**。 */
  delta: Vector3
  /** `agentNextPhaseFlags().constrainedDrag`。 */
  enabled: boolean
}

/**
 * 四种出口，判据各不相同，**不许压成一个布尔值**：
 * - `passthrough`：这一批不管这条路，调用方走原来的 `translatePrimitive3`；
 * - `noop`：求解成功但**一个坐标都没变**（约束把这次拖动完全抵消了），不要提交空事务；
 * - `refused`：拖到这里没法同时满足已声明的约束 —— **拒绝，并把原因说清楚**；
 * - `commit`：把这批点坐标用**一次**事务写下去。
 */
export type ConstrainedDragOutcome =
  | { kind: "passthrough"; reason: string }
  | { kind: "noop"; reason: string }
  | { kind: "refused"; code: "unsupported_spatial_constraint" | "constraint_inconsistent" | "projection_exhausted" | "constraint_unsatisfied"; reason: string }
  | { kind: "commit"; operations: DomainOperation[]; note: string }

/** 浮点尾巴：与内核判定"这个点被挪过"的阈值同量级。 */
const SAME_POSITION_EPSILON = 1e-9

function samePosition(first: Vector3, second: Vector3): boolean {
  return Math.abs(first.x - second.x) <= SAME_POSITION_EPSILON
    && Math.abs(first.y - second.y) <= SAME_POSITION_EPSILON
    && Math.abs(first.z - second.z) <= SAME_POSITION_EPSILON
}

/** 一个点的坐标是否**由别的东西决定**（绑定点）—— 投影改它只会让文档自相矛盾。 */
function isBoundPoint(primitive: Extract<PrimitiveSpec, { type: "point3" }>): boolean {
  return primitive.binding !== undefined && primitive.binding.kind !== "free"
}

/** A planar-only constraint has no 3D judge. Follow its named lines to their
 * defining point3s so a constrained drag cannot silently invalidate it. */
function unverifiedSpatialConstraints(document: GeometryDocument, planar: GeometryDocument["constraints"], moving: ReadonlySet<string>): string[] {
  const byId = new Map(document.primitives.map((primitive) => [primitive.id, primitive]))
  const affects = (id: string): boolean => {
    if (moving.has(id)) return true
    const primitive = byId.get(id)
    if (primitive?.type === "line3") {
      return primitive.definition.kind === "throughPoints"
        ? primitive.definition.pointIds.some((pointId) => moving.has(pointId))
        : moving.has(primitive.definition.pointId)
    }
    if (primitive?.type === "segment3" || primitive?.type === "edge3") return primitive.pointIds.some((pointId) => moving.has(pointId))
    if (primitive?.type === "ray3") return moving.has(primitive.originId) || moving.has(primitive.throughId)
    return false
  }
  return planar.filter((constraint) => constraint.enabled !== false && constraint.targets.some(affects)).map((constraint) => constraint.id)
}

function unsupportedSpatialReason(ids: readonly string[]): string {
  return `3D 中这些约束尚无空间判据：${ids.join("、")}。本次拖动可能改变其定义点，题设未核验，已拒绝且未改文档。`
}
/** 锚点集：被拖动的那个点**不在**里面（它是暖启动），锁定点与绑定点在。 */
function anchorIdsFor(document: GeometryDocument): string[] {
  const ids: string[] = []
  for (const primitive of document.primitives) {
    if (primitive.type !== "point3") continue
    if (primitive.locked === true || isBoundPoint(primitive)) ids.push(primitive.id)
  }
  return ids
}

function describeFailure(projection: Point3ProjectionResult, constraints: GeometryDocument["constraints"]): string {
  /**
   * **可证的矛盾优先说**：那是"我知道它不成立"，与下面那句"我还没满足它"不是一件事。
   * 先说后者会把一个**证明过**的结论降级成一句含糊的"没算出来"。
   */
  if (projection.contradictions.length > 0) {
    return projection.contradictions.map((entry) => `${entry.reason}（${entry.constraintIds.join("、")}）`).join("；")
  }
  const byId = new Map(constraints.map((constraint) => [constraint.id, constraint]))
  const parts = projection.skipped.map((entry) => {
    const constraint = byId.get(entry.constraintId)
    return `${constraint?.type ?? "约束"}「${entry.constraintId}」：${entry.reason}`
  })
  for (const id of projection.analysis.unsatisfiedConstraintIds) {
    const constraint = byId.get(id)
    parts.push(`${constraint?.type ?? "约束"}「${id}」拖后仍然不满足`)
  }
  return parts.length > 0 ? parts.join("；") : "约束没有给出具体原因"
}

/**
 * 决定这一次拖动怎么提交。**纯函数**：不读 store、不碰时钟、不改入参文档。
 */
export function planConstrainedDrag3(request: ConstrainedDragRequest): ConstrainedDragOutcome {
  const { document, draggedId, delta, enabled } = request
  if (!enabled) return { kind: "passthrough", reason: "constrainedDrag 关闭：走原来的整体平移。" }

  const dragged = document.primitives.find((primitive) => primitive.id === draggedId)
  if (dragged?.type !== "point3") {
    return { kind: "passthrough", reason: "约束拖动这一批只支持空间点；其余对象走原来的整体平移。" }
  }
  if (isBoundPoint(dragged)) {
    return { kind: "passthrough", reason: "这个点是绑定点（坐标由宿主参数算出），走原来的路径。" }
  }
  if (dragged.locked === true) {
    return { kind: "passthrough", reason: "对象已锁定：原来的路径会如实拒绝它。" }
  }

  const planar = document.constraints.filter((constraint) => isPlanarOnlyConstraint3(constraint.type))
  const spatial = document.constraints.filter((constraint) => !isPlanarOnlyConstraint3(constraint.type))
  const intendedMove = Math.abs(delta.x) > SAME_POSITION_EPSILON || Math.abs(delta.y) > SAME_POSITION_EPSILON || Math.abs(delta.z) > SAME_POSITION_EPSILON
  const uncheckedDragged = intendedMove ? unverifiedSpatialConstraints(document, planar, new Set([draggedId])) : []
  if (uncheckedDragged.length > 0) return { kind: "refused", code: "unsupported_spatial_constraint", reason: unsupportedSpatialReason(uncheckedDragged) }
  if (spatial.length === 0) {
    return {
      kind: "passthrough",
      reason: planar.length === 0 ? "这份文档没有空间约束，没有要保住的东西。" : "这份文档只有平面约束，3D 拖动不参与它们。"
    }
  }

  const target: Vector3 = { x: dragged.position.x + delta.x, y: dragged.position.y + delta.y, z: dragged.position.z + delta.z }
  // 暖启动：先把被拖点放到用户拖到的位置，再让投影把它（连同别的点）拉回约束上。
  const warmStart: PrimitiveSpec[] = document.primitives.map((primitive) => primitive.id === dragged.id
    ? { ...primitive, position: { ...target } }
    : primitive)

  const projection = projectPoint3Constraints(warmStart, spatial, { anchoredPointIds: anchorIdsFor(document) })
  if (!projection.satisfied) {
    const detail = describeFailure(projection, spatial)
    // 矛盾是**证明过**的结论，文案不许与"没能同时满足"混用同一句话。
    if (projection.contradictions.length > 0) {
      return { kind: "refused", code: "constraint_inconsistent", reason: `这些约束本身不可能同时成立，已拒绝。${detail}` }
    }
    return {
      kind: "refused",
      code: projection.exhausted ? "projection_exhausted" : "constraint_unsatisfied",
      reason: projection.exhausted
        ? `拖到这里，约束在轮数内没能同时满足（还在动，这不等于"无解"）。${detail}`
        : `拖到这里会破坏已声明的约束，已拒绝。${detail}`
    }
  }

  /**
   * 操作集按**与原始文档**逐点比对得出（不是与暖启动比对）：被拖点被投影拉回来时，
   * "它相对暖启动动了"和"它相对原文档动了"是两个不同的判断，而事务要写的是后者。
   */
  const operations: DomainOperation[] = []
  const movedPointIds = new Set<string>()
  for (const primitive of document.primitives) {
    if (primitive.type !== "point3") continue
    const finalPosition = projection.positions.get(primitive.id)
    if (finalPosition === undefined || samePosition(finalPosition, primitive.position)) continue
    operations.push(patchPoint3(primitive.id, finalPosition))
    movedPointIds.add(primitive.id)
  }
  const uncheckedMoved = unverifiedSpatialConstraints(document, planar, movedPointIds)
  if (uncheckedMoved.length > 0) return { kind: "refused", code: "unsupported_spatial_constraint", reason: unsupportedSpatialReason(uncheckedMoved) }
  if (operations.length === 0) {
    return { kind: "noop", reason: "约束把这次拖动完全抵消了：没有可提交的坐标变化。" }
  }

  const notes: string[] = [`已按约束调整 ${operations.length} 个点`]
  if (projection.analysis.remainingDof > 0) notes.push(`还剩 ${projection.analysis.remainingDof} 个自由度未定`)
  if (projection.analysis.overconstrained) {
    notes.push(`其中 ${projection.analysis.redundantConstraintIds.length} 条约束是冗余的（${projection.analysis.redundantConstraintIds.join("、")}）`)
  }
  if (planar.length > 0) notes.push(`${planar.length} 条平面约束不参与 3D 拖动`)
  return { kind: "commit", operations, note: notes.join("；") }
}
