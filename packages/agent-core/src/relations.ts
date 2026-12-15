import type { Vector3 } from "@draw/geometry-kernel"

import type { PlanRelation, PlanRelationKind, PlanRelationTarget } from "./contracts"

/**
 * 关系判据的唯一真源（设计 2026-10-03 §5.3）。 为什么是坐标版，而不是直接用内核的 `constraintResidual3`
 * `packages/geometry-kernel/src/constraints3d.ts` 的 `constraintResidual3` 吃的是
 * `ConstraintSpec.targets: string[]`（图元 id）+ 一份文档上下文。
 */

/** 退化保护：与 `packages/geometry-kernel/src/constraints3d.ts` 的 `EPSILON` 同值。 */
const EPSILON = 1e-10

/** 核验容差：与内核 `diagnoseConstraint3` 的默认值一致。 */
export const RELATION_TOLERANCE = 1e-6

export type RelationKind = PlanRelationKind
export type RelationTarget = PlanRelationTarget
export type Relation = PlanRelation

/** 取一个顶点的坐标；取不到返回 `null`（**不许拿默认值顶上**）。 */
export type RelationLookup = (target: RelationTarget) => Vector3 | null

const subtract = (first: Vector3, second: Vector3): Vector3 => ({ x: first.x - second.x, y: first.y - second.y, z: first.z - second.z })
const dot = (first: Vector3, second: Vector3): number => first.x * second.x + first.y * second.y + first.z * second.z
const cross = (first: Vector3, second: Vector3): Vector3 => ({
  x: first.y * second.z - first.z * second.y,
  y: first.z * second.x - first.x * second.z,
  z: first.x * second.y - first.y * second.x
})
const length = (vector: Vector3): number => Math.hypot(vector.x, vector.y, vector.z)

/** 一组顶点；任何一个取不到就返回 `null`（**缺少来源时报数据不足，不算满足**）。 */
function pointsOf(targets: readonly RelationTarget[], lookup: RelationLookup): Vector3[] | null {
  const resolved = targets.map((target) => lookup(target))
  return resolved.every((point): point is Vector3 => point !== null) ? resolved : null
}

/**
 * 由三个顶点定**单位**平面法向（与内核 `planeFromPoints` 同款：先叉积、再归一）。
 *
 * **必须归一**：内核的 `coplanar` / `pointOnPlane` 残差是**真距离**（它用 `planeFromPoints`
 * 拿到的单位法向算点积）。这里若返回原始叉积，残差会被 `|n|` 缩放 —— 满足与否的结论仍然一致
 * （0 与非 0 不受缩放影响），但**数值对不上**，于是"两处判定一致"就只剩一半是真的。
 * 第一版就是漏了归一，靠"残差比较"而不是"只看布尔"的同源用例才发现。
 */
function planeNormalFrom(first: Vector3, second: Vector3, third: Vector3): Vector3 | null {
  const raw = cross(subtract(second, first), subtract(third, first))
  const magnitude = length(raw)
  return magnitude > EPSILON ? { x: raw.x / magnitude, y: raw.y / magnitude, z: raw.z / magnitude } : null
}

/** 一条线段的方向；两端重合（退化）时返回 `null`。 */
function directionOf(first: Vector3, second: Vector3): Vector3 | null {
  const vector = subtract(second, first)
  return length(vector) > EPSILON ? vector : null
}

/**
 * 逐条算残差：**满足时返回一个小数、不满足时返回一个正数、算不了时返回 `null`**。
 *
 * 三态区分是刻意的：把"算不了"当成 0 会得到一个"永远满足"的假约束。调用方（`verifyRelations`）
 * 把 `null` 当成**失败**，理由见那里的注释。
 */
export function relationResidual(relation: Relation, lookup: RelationLookup): number | null {
  const resolved = pointsOf(relation.targets, lookup)
  if (!resolved) return null

  if (relation.kind === "perpendicular" || relation.kind === "parallel") {
    // 3 个顶点 = 线与线；5 个 = 线与平面（后 3 个定平面）。
    if (resolved.length === 5) {
      const line = directionOf(resolved[0], resolved[1])
      const normal = planeNormalFrom(resolved[2], resolved[3], resolved[4])
      if (!line || !normal) return null
      const scale = length(line) * length(normal)
      if (scale <= EPSILON) return null
      // 线 ⊥ 平面 ⇔ 方向 ∥ 法向；线 ∥ 平面 ⇔ 方向 ⊥ 法向。
      return relation.kind === "perpendicular"
        ? length(cross(line, normal)) / scale
        : Math.abs(dot(line, normal)) / scale
    }
    if (resolved.length !== 4) return null
    const first = directionOf(resolved[0], resolved[1])
    const second = directionOf(resolved[2], resolved[3])
    if (!first || !second) return null
    const scale = length(first) * length(second)
    if (scale <= EPSILON) return null
    return relation.kind === "perpendicular" ? Math.abs(dot(first, second)) / scale : length(cross(first, second)) / scale
  }

  if (relation.kind === "coplanar") {
    if (resolved.length < 4) return null
    const normal = planeNormalFrom(resolved[0], resolved[1], resolved[2])
    if (!normal) return null
    // 与内核同一条判据：其余每个点到该平面的距离取最大值。
    return Math.max(...resolved.slice(3).map((point) => Math.abs(dot(normal, subtract(point, resolved[0])))))
  }

  if (relation.kind === "pointOn") {
    if (resolved.length !== 4) return null
    const normal = planeNormalFrom(resolved[1], resolved[2], resolved[3])
    if (!normal) return null
    return Math.abs(dot(normal, subtract(resolved[0], resolved[1])))
  }

  if (relation.kind === "equalLength" || relation.kind === "ratio") {
    if (resolved.length !== 4) return null
    const first = length(subtract(resolved[1], resolved[0]))
    const second = length(subtract(resolved[3], resolved[2]))
    if (first <= EPSILON) return null
    if (relation.kind === "equalLength") return Math.abs(second - first)
    const ratio = relation.value
    if (ratio === undefined || !Number.isFinite(ratio)) return null
    return Math.abs(second / first - ratio)
  }

  // midpoint：第一个是中点，后两个是端点。
  if (resolved.length !== 3) return null
  const midpoint = {
    x: (resolved[1].x + resolved[2].x) / 2,
    y: (resolved[1].y + resolved[2].y) / 2,
    z: (resolved[1].z + resolved[2].z) / 2
  }
  return length(subtract(resolved[0], midpoint))
}

export interface RelationFailure {
  id: string
  kind: RelationKind
  residual: number | null
  detail: string
}

export interface RelationCheck {
  ok: boolean
  failures: RelationFailure[]
}

/** 逐条核验；`tolerance` 缺省用 `RELATION_TOLERANCE`。 */
export function verifyRelations(relations: readonly Relation[], lookup: RelationLookup, tolerance = RELATION_TOLERANCE): RelationCheck {
  const failures: RelationFailure[] = []
  relations.forEach((relation, index) => {
    const id = relation.id ?? `relation-${index}`
    const missing = relation.targets.filter((target) => lookup(target) === null).map((target) => target.vertex)
    if (missing.length > 0) {
      failures.push({
        id,
        kind: relation.kind,
        residual: null,
        detail: `顶点 ${missing.join("、")} 没能对应到这份计划里的任何坐标，所以这条关系**无法核验**（不是"不成立"）。请用 solid.create_polyhedron 的 vertexNames 说出每个顶点的名字（与 vertices 一一对应）。`
      })
      return
    }
    const residual = relationResidual(relation, lookup)
    if (residual === null) {
      failures.push({ id, kind: relation.kind, residual: null, detail: "顶点都取到了，但这组坐标退化（例如两点重合），残差算不出来，未能核验。" })
      return
    }
    if (!(residual <= tolerance)) {
      failures.push({
        id,
        kind: relation.kind,
        residual,
        detail: `残差 ${residual.toExponential(2)} 超过容差 ${tolerance.toExponential(2)}。`
      })
    }
  })
  return { ok: failures.length === 0, failures }
}

/**
 * 关系关键词表：只在这里定义一次（沿用 `underdetermined.ts` 把关键词写成唯一来源的做法，
 * 避免"提示词说一套、判据认另一套"两处分叉）。
 */
const RELATION_KEYWORDS: readonly { kind: RelationKind; keywords: readonly string[] }[] = [
  { kind: "perpendicular", keywords: ["垂直", "⊥", "perp"] },
  { kind: "parallel", keywords: ["平行", "∥", "//"] },
  { kind: "coplanar", keywords: ["共面"] },
  { kind: "equalLength", keywords: ["等长", "长度相等", "线段相等", "边相等"] },
  { kind: "midpoint", keywords: ["中点"] },
  { kind: "ratio", keywords: ["之比", "比值", "比例"] }
]

/**
 * **一个关系被声明时，它的英文种类名本身就构成回应**：模型写 `kind: "ratio"` 时，
 * `ratio` 就是它在回应"比例"。所以判定"有没有回应"要把**声明表里的 kind** 一起看 ——
 * 否则中文提示词与英文 kind 之间那道语言缝会把一次正确的声明误判成漏声明。
 *
 * 这里**必须用集合精确匹配，不能用子串**：曾经写成 `declaredText.includes('"perp"')`，
 * 而 `JSON.stringify(["parallel"])` 里的 `"parallel"` 含有 `"perp` 这一段 ——
 * 于是"声明了平行"被误判成"已经回应了垂直"，漏声明就这么静默通过了。
 * 字符串包含关系在这里是**恰好会出错**的那种便利写法。
 */
function declaredKinds(declared: readonly Relation[]): Set<RelationKind> {
  return new Set(
    declared
      .map((relation) => relation.kind)
      .filter((kind): kind is RelationKind => RELATION_KEYWORDS.some((entry) => entry.kind === kind))
  )
}

/** 原话里点名了哪些关系种类（与声明表无关，只看用户说了什么）。 */
export function relationKindsInText(prompt: string): Set<RelationKind> {
  const lowered = prompt.toLowerCase()
  const found = new Set<RelationKind>()
  for (const entry of RELATION_KEYWORDS) {
    if (entry.keywords.some((keyword) => lowered.includes(keyword.toLowerCase()))) found.add(entry.kind)
  }
  return found
}

/**
 * 原话点名、而声明表里**没有回应**的关系种类。
 *
 * **只查漏、不查多**：模型可以补充题面隐含的关系（例如由 ⊥ 推出的事实），但不能漏掉题面
 * 明说的。漏掉就是设计 §5.2 要挡的那类静默错误 —— 系统会宣布"关系全部成立"，而漏掉的那条
 * 根本没人验过。
 *
 * 只把**白名单里的 kind** 算作回应：模型若写了 `kind: "tangent"`（内核没有判据的关系），
 * 那不算回应了任何东西，不能让"比例"这类要求被一个未知种类蒙混过去。
 */
export function missingRelationKinds(prompt: string, declared: readonly Relation[]): RelationKind[] {
  const answered = declaredKinds(declared)
  return [...relationKindsInText(prompt)].filter((kind) => !answered.has(kind))
}

/** 计划里由动作本身就表达了的关系种类：为什么需要它：覆盖度如果只认"声明表"，就会误伤一大批已经用构造表达了关系的计划。 */
export function relationKindsConstructed(actions: readonly { actionId: string; inputs: unknown }[]): Set<RelationKind> {
  const kinds = new Set<RelationKind>()
  for (const action of actions) {
    if (action.actionId !== "dynamic.create_bound_point") continue
    const inputs = action.inputs
    if (typeof inputs !== "object" || inputs === null) continue
    kinds.add("pointOn")
    const parameter = (inputs as Record<string, unknown>).parameter
    // 0.5 是"中点"的构造参数（与 `MIDPOINT_PARAMETER` 同值）。
    if (typeof parameter === "number" && parameter === 0.5) kinds.add("midpoint")
  }
  return kinds
}
