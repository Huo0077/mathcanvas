import {
  crossVector3,
  distanceVector3,
  dotVector3,
  lengthVector3,
  normalizeVector3,
  subtractVector3,
  type Vector3
} from "../geometry3d"
import { canonicalPointName, POINT_NAME_SUFFIXES, pointNameSuffixCount } from "../pointNames"
import { snapToZero } from "./basePolygons"
import { type ResolvedDerivedPoint } from "./derivedBasePoints"
import { candidateResiduals, type WitnessResidualDiagnostic } from "./residuals"
import {
  type WitnessStatedValue,
  type WitnessRelation,
  type WitnessConstructRejectionCode,
  type WitnessConstructRejection,
  type WitnessConstructResult,
  DEFAULT_FREE_BASE_WIDTH,
  DEFAULT_FREE_BASE_DEPTH,
  DEGENERATE_TOLERANCE
} from "./witnessTypes"

export function validateNames(names: readonly string[], label: string): { status: "ok"; names: string[] } | WitnessConstructRejection {
  if (!Array.isArray(names) || names.length < 3) {
    return reject("base-ring-too-small", `${label}环至少需要三个点名顶点，收到 ${Array.isArray(names) ? names.length : 0} 个。`)
  }
  if (names.some((name) => typeof name !== "string" || name.length === 0)) return reject("invalid-input", `${label}环里有空顶点名。`)
  if (new Set(names).size !== names.length) return reject("duplicate-name", `${label}环里有重名顶点。`, [...names])
  return { status: "ok", names: [...names] }
}

/**
 * **候选的组装与自检**（棱锥 / 棱柱共用）：点集守卫 → 面环规则生成 → 绕向归一化 →
 * 全量残差（点 + 面）→ 输出。任何一步失败都返回结构化拒绝，绝不返回"悄悄坏掉"的候选。
 */
/**
 * **点名的辅助点**（T5）：中点与"棱上定比分点"按**最终坐标**算出来。
 *
 * 为什么放在构造之后：它们是构造的**产物**，不是底面的输入 —— `E 为 PB 中点` 不影响
 * `A/B/C/D/P` 在哪，只决定 `E` 在哪。所以它们与 `derivedBasePoints` 走同一条
 * `auxiliaryPoints` 通道，落盘时由编排层变成 `dynamic.create_bound_point`。
 *
 * 三种"给不出位置"的情形**不落点**（也不编一个参数）：题面只说"在棱上"没给长度/比例、
 * 参数落在 `(0,1)` 之外、宿主线段不存在。它们会在核验器里如实显示"未核验"。
 */
export function resolveNamedPointRelations(
  known: ReadonlyMap<string, Vector3>,
  relations: readonly WitnessRelation[],
  alreadyResolved: ReadonlySet<string>
): { status: "ok"; points: ResolvedDerivedPoint[]; assumptions: string[] } | WitnessConstructRejection {
  const resolved: ResolvedDerivedPoint[] = []
  const assumptions: string[] = []
  const used = new Set(alreadyResolved)
  const segmentLength = (from: string, to: string): number | null => {
    const lookup = statedLength(relations, [from, to])
    return lookup.kind === "value" ? lookup.stated.value : null
  }
  for (const relation of relations) {
    if (relation.kind !== "midpoint" && relation.kind !== "point-on-segment") continue
    const [name, from, to] = relation.targets
    if (name === undefined || from === undefined || to === undefined) continue
    if (from === to) continue
    const start = known.get(from)
    const end = known.get(to)
    if (start === undefined || end === undefined) continue
    if (used.has(name)) continue
    /**
     * **与已有顶点重名 ⇒ 拒绝**（T5）：`点 A 为棱 PB 的中点` 这种题面要么是笔误、
     * 要么在说"这两个点重合"—— 两种都不该被静默忽略（`A` 已经在图上了，不能再定义一个）。
     */
    if (known.has(name)) {
      return reject("duplicate-name", `辅助点 ${name} 与已有顶点重名，无法区分。`, [name])
    }
    const length = distanceVector3(start, end)
    if (!(length > DEGENERATE_TOLERANCE)) continue
    let parameter: number
    if (relation.kind === "midpoint") {
      parameter = 0.5
    } else {
      /**
       * **参数来自题面给的定长**：`BE = 1` 与 `|BB₁|` 一除就得到 `t = 1/3`。
       * 两个端点各试一次（题面可能写 `BE` 也可能写 `EB₁`）；读不到就**不落点**。
       */
      const viaStart = segmentLength(from, name)
      const viaEnd = segmentLength(to, name)
      const fromStart = viaStart !== null
      const distance = viaStart ?? viaEnd
      if (distance === null) continue
      /**
       * **方向要放进参数里**：题面写 `EB₁ = 2` 时量到的是"从 `to` 那一端出发"的长度，
       * 换算成 `from → to` 的参数就是 `1 − d/|from→to|`。漏掉这一步会让同一个点
       * 在两种写法下落到线段的**两端**（1/3 与 2/3 颠倒）。
       */
      parameter = (fromStart ? distance : length - distance) / length
    }
    if (!(parameter > 0) || !(parameter < 1)) {
      return reject(
        "degenerate-base",
        `点 ${name} 在 ${from}${to} 上的参数是 ${formatNumber(parameter)}：必须严格落在 (0,1) 内（端点是已知点，不是"分点"）。`,
        [name, from, to]
      )
    }
    used.add(name)
    const point: Vector3 = {
      x: snapToZero(start.x + (end.x - start.x) * parameter),
      y: snapToZero(start.y + (end.y - start.y) * parameter),
      z: snapToZero(start.z + (end.z - start.z) * parameter)
    }
    const source = relation.kind === "midpoint"
      ? `${from}${to} 的中点`
      : `${from}${to} 上的点（参数 ${formatNumber(parameter)}）`
    resolved.push({ name, point, hostEdge: [from, to], parameter, source })
    assumptions.push(`辅助点 ${name} 取 ${source}。`)
  }
  return { status: "ok", points: resolved, assumptions }
}

export function assembleCandidate(input: {
  baseNames: readonly string[]
  basePoints: readonly Vector3[]
  extraNames: readonly string[]
  extraPoints: readonly Vector3[]
  apex: boolean
  freeValues: string[]
  assumptions: string[]
  /** 派生辅助点（T4）：不进 `names` / `points`，见 `WitnessShapeCandidate.auxiliaryPoints`。 */
  auxiliaryPoints?: readonly ResolvedDerivedPoint[]
  /** 题面关系（T5）：中点 / 棱上定比分点由这一层按最终坐标算成辅助点。 */
  relations?: readonly WitnessRelation[]
}) {
  const names = [...input.baseNames, ...input.extraNames]
  const points = [...input.basePoints, ...input.extraPoints]
  if (names.length !== points.length) {
    return reject("invalid-input", "构造出的顶点名与坐标数量不一致。", [...names])
  }
  for (const point of points) {
    if (!isFiniteVector(point)) return reject("non-finite-value", "构造出的候选坐标里出现非有限数值。", [...names])
  }
  /**
   * **点名的中点 / 棱上分点**（T5）：按**最终坐标**算，与底面构造解耦。
   * 派生点（`O`）也可能同时出现在 `pointOnSegment` 里（解析层就是那么读的），按点名去重。
   */
  const known = new Map<string, Vector3>()
  for (const [index, name] of names.entries()) known.set(name, points[index]!)
  const derivedAuxiliary = input.auxiliaryPoints ?? []
  const named = resolveNamedPointRelations(known, input.relations ?? [], new Set(derivedAuxiliary.map((point) => point.name)))
  if (named.status === "rejected") return named
  const auxiliaryPoints = [...derivedAuxiliary, ...named.points]

  const baseCount = input.baseNames.length
  const rawFaces = input.apex ? pyramidRings(baseCount) : prismRings(baseCount)
  /**
   * 面环的绕向**由规则归一化**，不在这里手推。
   *
   * 第一版按"底面 + 每个底棱一个侧面"直接给环，`buildFromPoints` 判出
   * `inconsistent-winding`（相邻面沿共享棱同向）与 `non-planar-base`，实测全红。
   * 代表题夹具早就写着这条教训（"绕向是暴力搜出来的合法组合…拓扑别手推"）。
   *
   * 判据与 `prism.ts` 的 `facesOutwards` 同源：环的 Newell 法向是否背离实体形心。
   * 它只用几何自身（面心相对形心），所以**不会**丢掉"B0 是谁"，也**不依赖**输入的环绕方向。
   */
  const faces = orientFacesOutward(rawFaces, points)

  const report = candidateResiduals({
    points,
    faces: faces.map((ring) => ({ indexes: ring })),
    source: input.freeValues.length > 0 ? "free-choice" : "stated"
  })
  if (!report.acceptable) return rejectFromDiagnostics(report.diagnostics, names)

  const candidate: WitnessConstructResult = {
    status: "candidate",
    witness: {
      points,
      names,
      /**
       * 建模顺序 = `points` 的**原生下标顺序**，也就是 `faces` 用的同一套下标空间。
       *
       * `points` 的顺序是「底面环 `n` 个（按题面点名顺序）+ 顶点 1 个（棱锥）/ 顶面环 `n` 个（棱柱）」，
       * 而棱锥把顶点放在**最后**（`[A…D, P]`），刻意与代表题夹具 `PYRAMID_VERTICES = [P, A…D]` 区分开：
       * 夹具那边顶点在前会让"下标"与"原生下标"差一位 —— 2b 若按 `buildOrder` 重排坐标、
       * 却把 `faces` 当原生下标用，就会把 `P` 当成底面第一个点（第一版实测：内核报 `non-planar-base`）。
       * 所以这里用恒等映射明说这一点：**`points` / `faces` / `buildOrder` 永远同一套下标**。
       */
      buildOrder: Array.from({ length: names.length }, (_, index) => index),
      faces,
      freeValues: [...input.freeValues],
      assumptions: [...input.assumptions, ...named.assumptions],
      ...(auxiliaryPoints.length === 0 ? {} : { auxiliaryPoints: [...auxiliaryPoints] })
    }
  }
  return candidate
}

/** 棱锥的面环（**未归一化绕向**）：底面 + 每个底棱一个侧面。 */
export function pyramidRings(baseCount: number): number[][] {
  return [
    Array.from({ length: baseCount }, (_, index) => index),
    ...Array.from({ length: baseCount }, (_, index) => [baseCount, index, (index + 1) % baseCount])
  ]
}

/** 棱柱的面环（**未归一化绕向**）：底面 + 顶面（反向）+ 每个底棱一个侧面。 */
export function prismRings(baseCount: number): number[][] {
  return [
    Array.from({ length: baseCount }, (_, index) => index),
    Array.from({ length: baseCount }, (_, index) => 2 * baseCount - 1 - index),
    ...Array.from({ length: baseCount }, (_, index) => [index, (index + 1) % baseCount, baseCount + ((index + 1) % baseCount), baseCount + index])
  ]
}

/**
 * 把面环的绕向统一成**朝外**（`(p1−p0)×(p2−p0)` 指向实体外部）。
 *
 * 与 `prism.ts` 的 `facesOutwards` 同判据（面心相对形心的朝向），只是这里按用户点名的
 * 下标顺序给环 —— 判据只看几何，所以不会把两个不同的输入混成同一个结果。
 *
 * 法向取**整个环的 Newell**（不看头三个点）：`solid-builders.ts` 的 `areCoplanar` 是拿环的
 * 头三点定平面的，如果只反转"以头三点算出的法向朝内"的那些环，`[3,2,1,0]` 这种环会变成
 * `[3,2,1,…]` 与 `[…,1,0]` 混排，头三点落不到同一个平面上，内核直接判 `non-planar-base`。
 * 整环求和只有环真的零面积时才是零向量，而那已被残差判据拒掉。
 */
export function orientFacesOutward(rings: readonly (readonly number[])[], points: readonly Vector3[]): number[][] {
  const centroid = points.reduce((sum, point) => ({
    x: sum.x + point.x / points.length,
    y: sum.y + point.y / points.length,
    z: sum.z + point.z / points.length
  }), { x: 0, y: 0, z: 0 })
  return rings.map((ring) => {
    const center = ring.reduce((sum, index) => ({
      x: sum.x + points[index].x / ring.length,
      y: sum.y + points[index].y / ring.length,
      z: sum.z + points[index].z / ring.length
    }), { x: 0, y: 0, z: 0 })
    const normal = newellNormal(ring, points)
    if (lengthVector3(normal) === 0) return [...ring]
    const outward = subtractVector3(center, centroid)
    return dotVector3(normal, outward) >= 0 ? [...ring] : [...ring].reverse()
  })
}

/** 面环的 Newell 法向（未单位化，模长 = 2×面积，方向随绕向）。与 `prism.ts` 同一个公式。 */
export function newellNormal(ring: readonly number[], points: readonly Vector3[]): Vector3 {
  let x = 0
  let y = 0
  let z = 0
  for (let index = 0; index < ring.length; index += 1) {
    const current = points[ring[index]]
    const next = points[ring[(index + 1) % ring.length]]
    x += (current.y - next.y) * (current.z + next.z)
    y += (current.z - next.z) * (current.x + next.x)
    z += (current.x - next.x) * (current.y + next.y)
  }
  return { x, y, z }
}

/** 残差判据码 → 构造拒绝码：只在这里做映射，`residuals.ts` 不认识构造语义。 */
const REJECTION_CODE_BY_RESIDUAL: Record<WitnessResidualDiagnostic["code"], WitnessConstructRejectionCode> = {
  "non-finite-value": "non-finite-value",
  "magnitude-unrepresentable": "extreme-scale",
  "ring-too-small": "degenerate-base",
  "degenerate-edge": "degenerate-base",
  "degenerate-collinear": "degenerate-base",
  "non-coplanar-base": "degenerate-base",
  "extreme-aspect-ratio": "extreme-scale"
}

/** 由残差诊断映射成拒绝理由（保留全部诊断细节进 `detail.diagnostics`）。 */
export function rejectFromDiagnostics(diagnostics: readonly WitnessResidualDiagnostic[], names: readonly string[]): WitnessConstructRejection {
  const first = diagnostics[0]
  return {
    status: "rejected",
    code: REJECTION_CODE_BY_RESIDUAL[first.code],
    message: diagnostics.map((entry) => entry.message).join(" "),
    detail: { points: [...names], diagnostics: diagnostics.map((entry) => ({ ...entry })) }
  }
}

export function reject(code: WitnessConstructRejectionCode, message: string, points?: readonly string[]): WitnessConstructRejection {
  return { status: "rejected", code, message, ...(points ? { detail: { points: [...points] } } : {}) }
}

export function isFiniteVector(point: Vector3): boolean {
  return Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.z)
}

export function polygonNormal(points: readonly Vector3[]): Vector3 | null {
  if (points.length < 3) return null
  for (let second = 1; second < points.length; second += 1) {
    for (let third = second + 1; third < points.length; third += 1) {
      const normal = crossVector3(subtractVector3(points[second], points[0]), subtractVector3(points[third], points[0]))
      if (lengthVector3(normal) > 0) return normalizeVector3(normal)
    }
  }
  return null
}

export function polygonDiameter(points: readonly Vector3[]): number {
  let diameter = 0
  for (let first = 0; first < points.length; first += 1) {
    for (let second = first + 1; second < points.length; second += 1) diameter = Math.max(diameter, distanceVector3(points[first], points[second]))
  }
  return diameter
}

/**
 * **一个底面名可以派生出的顶面名**（按优先顺序）。
 *
 * 名字的形状与共享词表一致：**字母 + 至多两个后缀**。所以：
 * - 底面无后缀（`A`）：先试一层（`A′`、`A₁`、…），再试两层（`A′′`、`A′₁`、…）；
 * - 底面已带一层（`A′`，即题面自己写了撇的那种）：**只剩一层可加** ⇒ `A′′`、`A′₁`、… 。
 *
 * 这正是用户 2026-10-07 裁决的那条：底面已用 `A′` 时顶面叫 **`A′′`**（扩语法），
 * 而不是把整道题拒掉。三层及以上**不在词表里**，所以这里不去造。
 */
export function derivedNameCandidates(name: string): string[] {
  const used = pointNameSuffixCount(name)
  if (used < 0 || used >= 2) return []
  const single = POINT_NAME_SUFFIXES.map((suffix) => `${name}${suffix}`)
  if (used === 1) return single
  const double: string[] = []
  for (const first of POINT_NAME_SUFFIXES) for (const second of POINT_NAME_SUFFIXES) double.push(`${name}${first}${second}`)
  return [...single, ...double]
}

/**
 * 顶面顶点的**名字**：底面名派生（`A′`、`B′`…）。
 *
 * 只用名字区分底面与顶面顶点 —— 坐标本身是严格平移，不靠"位置略不同"来区分。
 *
 * **两条纪律**：
 * - **比较按规范字形**（`canonicalPointName`）：`A'` 与 `A′` 是同一个名字的两种字形，
 *   不归一就会出现"同一个点以两种写法同时进点名表"。
 * - **造不出来就返回 `null`**（而不是硬拼一个词表外的名字）：候选耗尽时由调用方**明确拒绝**。
 *   此前这里会退化成 `A′2` 这种名字 —— 它不在共享词表里，核验器于是把整张表判为不可靠，
 *   用户拿到的是一张**永远核验不了**的图。用户裁决扩语法之后，`A′′` 这类名字合法了，
 *   而词表外的名字仍然一个都不许造。
 */
export function withPrimes(names: readonly string[]): string[] | null {
  const used = new Set(names.map(canonicalPointName))
  const out: string[] = []
  for (const name of names) {
    const picked = derivedNameCandidates(name).find((candidate) => !used.has(canonicalPointName(candidate)))
    if (picked === undefined) return null
    used.add(canonicalPointName(picked))
    out.push(picked)
  }
  return out
}

export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return String(value)
  if (Number.isInteger(value)) return String(value)
  return value.toFixed(12).replace(/0+$/, "").replace(/\.$/, "")
}

/**
 * 题面是否为这段长度给了值。三分支是刻意的：
 * `missing`（题面没提 → 自由值）、`value`（题面给了有限值）、`invalid`（题面给了非有限值 → 拒绝）。
 */
export type StatedLengthLookup =
  | { kind: "missing" }
  | { kind: "value"; stated: WitnessStatedValue }
  | { kind: "invalid"; rejection: WitnessConstructRejection }

/**
 * 从关系表里取"段的长度"：`segment-length` 直接给值；`perpendicular` / `parallel` 声明的是
 * **方向**，不约束长度。没提到就是自由值（由 `freeLength` 决定）。
 *
 * **"题面没提"与"题面给了个非有限值"必须分开**（复核 round 1 Important 3）：早先两者都返回
 * `null`，于是 `NaN` / `±Infinity` 会被 `freeLength` 静默换成 2 或 3 —— 题面给的数字消失，
 * 正是文件头承诺不做的事。非有限值在这里就是 `invalid`，与兄弟路径（`fixed` 高、`lateral-edge`）一致。
 */
export function statedLength(relations: readonly WitnessRelation[], segment: readonly [string, string]): StatedLengthLookup {
  for (const relation of relations) {
    if (relation.kind !== "segment-length") continue
    for (const candidate of relation.segments) {
      const pair = segmentOf(candidate)
      if (!pair) continue
      if (!sameSegment(pair, segment)) continue
      if (relation.value !== undefined && interpretValue(relation.value, null) === null) {
        return {
          kind: "invalid",
          rejection: reject("non-finite-value", `题面给的边长 ${segment.join("")} 不是有限数值（${String(relation.value)}）。`, [segment[0], segment[1]])
        }
      }
      const stated = interpretValue(relation.value, null)
      return stated ? { kind: "value", stated } : { kind: "missing" }
    }
  }
  return { kind: "missing" }
}

export function sameSegment(first: readonly string[], second: readonly [string, string]): boolean {
  return (first[0] === second[0] && first[1] === second[1]) || (first[0] === second[1] && first[1] === second[0])
}

/** 一段关系项：一对点名顶点；多于两个名称时只用前两个（例如 `P-A-B` 这种三点写法）。 */
export function segmentOf(target: readonly string[]): [string, string] | null {
  if (!Array.isArray(target) || target.length < 2) return null
  return [target[0], target[1]]
}

/**
 * **只看底面的**垂直判据（复核 round 2 / R21）：跨所有 `perpendicular` 关系找"这两条边互相垂直"，
 * 但**忽略任何点名了底面环以外顶点（如顶点 `P`）的关系**。
 *
 * 为什么必须排除环外顶点：`PB ⊥ AB` 与 `PB ⊥ BC` 是"侧棱垂直于底面"（`PB ⊥ 平面 ABCD`）的
 * 自然写法，它们说的是**线面垂直**，不是"B 处有一个底角直角"。第一版（round 1 的修法）
 * 全局探测这两条底边、不要求它们互为一对，于是把这个**完全合法的输入**误拒成"直角梯形"。
 * 方向必须是 **fail-closed 而不是 fail-open**：finding 9 的问题是"静默建成矩形"（方向错了），
 * 但正确方向是"拒"，不是"把合法输入也拒掉"。
 *
 * 两种等价编码都收：① 一条关系同时给出两条边；② 两条关系各给一条底边。
 */
export function baseEdgePerpendicular(relations: readonly WitnessRelation[], baseNames: readonly string[], edge: readonly [string, string]): boolean {
  return relations.some((relation) => {
    if (relation.kind !== "perpendicular") return false
    const segments = relation.segments.map(segmentOf).filter((pair): pair is [string, string] => pair !== null)
    // 关系里的**每一条边**都必须落在底面环内；只要点名了环外顶点，这条关系对"底角"就不作数。
    const allInBase = segments.length > 0 && segments.every(([from, to]) => baseNames.includes(from) && baseNames.includes(to))
    if (!allInBase) return false
    return segments.some((pair) => sameSegment(pair, edge))
  })
}

/**
 * **只看底面的**平行判据（与 `baseEdgePerpendicular` 同一口径）：跨所有 `parallel` 关系找
 * "这两条边互相平行"，而且**要求两条边都被同一条关系点到**、**忽略任何点名了环外顶点的关系**。
 *
 * 为什么要求"同一条关系点到两条"：`parallel` 的语义就是一对，而"两条独立的关系各说一条边平行"
 * 在题面里没有意义（没有平行对象）。方向不限（`BC ∥ AD` 与 `AD ∥ BC` 同义），所以用 `sameSegment`。
 */
export function baseEdgeParallel(
  relations: readonly WitnessRelation[],
  baseNames: readonly string[],
  first: readonly [string, string],
  second: readonly [string, string]
): boolean {
  return relations.some((relation) => {
    if (relation.kind !== "parallel") return false
    const segments = relation.segments.map(segmentOf).filter((pair): pair is [string, string] => pair !== null)
    const allInBase = segments.length > 0 && segments.every(([from, to]) => baseNames.includes(from) && baseNames.includes(to))
    if (!allInBase) return false
    return segments.some((pair) => sameSegment(pair, first)) && segments.some((pair) => sameSegment(pair, second))
  })
}

/**
 * **边上分点：四条点名 → 一个无量纲参数**（Task 10，2026-10-12）。
 *
 * ## 为什么要有这一处
 *
 * `segmentRatio` 的四条点名 `[p1,p2,p3,p4]` 配一个 `value = |p1p2| / |p3p4|`，
 * 而**同一个点**可以有好几种写法：
 *
 * | 题面 | targets | 锚（出现两次的名字） |
 * | --- | --- | --- |
 * | `AE:AD = 2:5` | `[A,E,A,D]` | `A`（已知点）⇒ 部分/整体 ⇒ `t = r` |
 * | `AE:ED = 2:3` | `[A,E,E,D]` | `E`（就是未知点）⇒ 部分/部分 ⇒ `t = r/(1+r)` |
 * | `EA:DA = 2:5` | `[E,A,D,A]` | `A`（已知点）⇒ 与第一行**同一个点** |
 *
 * 原先 `planCompiler.constructiblePoint` **只认第二行**（它要求未知点恰好落在第 1、2 位），
 * 于是最常见的 `AE:AD=2:5` 根本补不出来 —— 而"判据写两遍必然分叉"正是本仓反复吃亏的地方。
 * 所以这里收成**一处**：先认出"哪条点名把两条线段钉在同一条直线上"（**恰好一条名字出现两次**），
 * 再由它决定方向与分母。
 *
 * ## 四条纪律
 *
 * 1. **方向不许乱**：`EA`/`DA` 与 `AE`/`AD` 必须落到**同一个点**（锚决定方向，不是书写顺序）；
 * 2. **没有公共端点就拒绝**：两条线段不相交时，"这个点在哪条线上"说不清 ⇒ 不猜；
 * 3. **端点是同一个点就拒绝**：那样的线段没有方向；
 * 4. **比例越界就拒绝**：`t` 必须严格落在 `(0,1)` 内 —— `t = 1` 意味着这个点与端点重合，
 *    而"分点恰好落在端点上"不是分点。
 *
 * 参数是**无量纲**的：这一层不知道任何坐标，所以宿主怎么变，`t` 都不用改
 *（运行时的投影由既有的 `onHost` / `onPath` 绑定负责，见 `packages/dsl/src/types.ts`）。
 */
export type RatioParameterRefusalCode =
  | "not_four_targets"
  | "not_a_ratio"
  | "missing_point_not_in_ratio"
  | "no_shared_endpoint"
  | "ambiguous_anchor"
  | "degenerate_endpoints"
  | "point_outside_segment"

export type RatioParameterResult =
  | { ok: true; from: string; to: string; parameter: number }
  | { ok: false; code: RatioParameterRefusalCode; detail: string }

function refuseRatio(code: RatioParameterRefusalCode, detail: string): RatioParameterResult {
  return { ok: false, code, detail }
}

export function ratioParameterFor(targets: readonly string[], missing: string, value: number | undefined): RatioParameterResult {
  if (targets.length !== 4) return refuseRatio("not_four_targets", `按比例分点要两条线段（四条点名），这里给了 ${targets.length} 条。`)
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    return refuseRatio("not_a_ratio", `比值必须是正的有限数（给的是 ${String(value)}）—— 编一个比值等于替题面改数。`)
  }
  if (!targets.includes(missing)) {
    return refuseRatio("missing_point_not_in_ratio", `要补的点 ${missing} 不在这条比例里（${targets.join("、")}）。`)
  }

  const [s1a, s1b, s2a, s2b] = targets as [string, string, string, string]
  if (s1a === s1b || s2a === s2b) {
    return refuseRatio("degenerate_endpoints", `线段的两端是同一个点（${s1a === s1b ? s1a : s2a}）—— 这样的线段没有方向。`)
  }

  const counts = new Map<string, number>()
  for (const name of targets) counts.set(name, (counts.get(name) ?? 0) + 1)
  const repeated = [...counts.entries()].filter(([, times]) => times === 2).map(([name]) => name)
  if (repeated.length !== 1) {
    return refuseRatio("no_shared_endpoint", `四条点名（${targets.join("、")}）里出现两次的名字有 ${repeated.length} 个 —— 认不出"哪条点名把两条线段钉在同一条直线上"，方向说不清，不补。`)
  }
  const anchor = repeated[0]!
  /** 下标 `i` 与 `i ^ 1` 是同一条线段的两个端点（0↔1、2↔3）。 */
  const indices = targets.map((name, index) => (name === anchor ? index : -1)).filter((index) => index >= 0)
  if (indices.length !== 2 || indices[0]! >> 1 === indices[1]! >> 1) {
    return refuseRatio("ambiguous_anchor", `点名 ${anchor} 的两次出现没有分落在两条线段上 —— 这样的写法没有可用的锚。`)
  }

  let from: string
  let to: string
  let parameter: number
  if (anchor === missing) {
    // 锚**就是**那个未知点 ⇒ 两条线段各给出一个已知端点，逐段分成 r : 1 ⇒ `t = r/(1+r)`。
    const other = (index: number): string => targets[index ^ 1]!
    from = other(indices[0]!)
    to = other(indices[1]!)
    parameter = value / (1 + value)
  } else {
    /**
     * 锚是**已知点** ⇒ 部分/整体：未知点必须是与锚同段的那一个（否则"从哪量起"说不清），
     * 而另一段的非锚端点就是分母那一段的终点。
     */
    const missingIndex = targets.indexOf(missing)
    if (targets[missingIndex ^ 1] !== anchor) {
      return refuseRatio("ambiguous_anchor", `未知点 ${missing} 与锚 ${anchor} 不在同一条线段上 —— "从哪量起"说不清，不补。`)
    }
    /**
     * 锚的另一处必须落在**另一条线段**上（`index >> 1` 就是线段号）——
     * 取"下标不同的那一处"是不够的：`[A,E,A,D]` 里锚 `A` 的两处是 0 与 2，
     * 而与未知点同段的那一处正是 0，取错了会把 `to` 指回未知点自己。
     */
    const anchorOtherIndex = indices.find((index) => (index >> 1) !== (missingIndex >> 1))!
    from = anchor
    to = targets[anchorOtherIndex ^ 1]!
    parameter = value
  }

  if (from === to) return refuseRatio("degenerate_endpoints", `分点的两个端点都是 ${from} —— 没有可分的线段。`)
  if (!(parameter > 0 && parameter < 1)) {
    return refuseRatio("point_outside_segment", `按这个比值算出来的分点落在 ${from}${to} 的**外面或端点上**（参数 ${parameter}）—— 那不是这条线段上的分点。`)
  }
  return { ok: true, from, to, parameter }
}

/** Rotate only a triangular base with one explicitly named right corner. A cyclic * rotation preserves its face orientation; two claimed corners are ambiguous
 * and must stay unsupported rather than silently picking one. */
export function namedRightTriangleBase(names: readonly string[], relations: readonly WitnessRelation[]): string[] {
  if (names.length !== 3) return [...names]
  const corners = names.filter((name, index) => {
    const before = names[(index + 2) % 3]
    const after = names[(index + 1) % 3]
    return baseEdgePerpendicular(relations, names, [before, name]) && baseEdgePerpendicular(relations, names, [name, after])
  })
  if (corners.length !== 1) return [...names]
  const index = names.indexOf(corners[0])
  return [...names.slice(index), ...names.slice(0, index)]
}
export function interpretValue(value: number | WitnessStatedValue | undefined, fallback: number | null): WitnessStatedValue | null {
  if (value === undefined || value === null) return fallback === null ? null : { value: fallback }
  if (typeof value === "number") return Number.isFinite(value) ? { value } : null
  return Number.isFinite(value.value) ? { value: value.value, ...(value.raw !== undefined ? { raw: value.raw } : {}) } : null
}

/**
 * 自由的长度：题面给就用题面；没给就取**与另一个长度不相等**的小整数示例值。
 *
 * 为什么必须不相等：`ABCD` 是矩形，两个方向都自由时取 (2, 2) 会顺带把四条边做成等长 ——
 * 那是题面没说的"额外特殊性"（代表题夹具为此专门把底面取成 2×3，见它自己的注释）。
 */
export function freeLength(stated: WitnessStatedValue | null, other: WitnessStatedValue | null, axis: 0 | 1): WitnessStatedValue | null {
  if (stated) return stated
  if (!other) return { value: axis === 0 ? DEFAULT_FREE_BASE_WIDTH : DEFAULT_FREE_BASE_DEPTH }
  const candidate = other.value * (axis === 0 ? 1.5 : 2)
  return { value: Number.isFinite(candidate) ? candidate : other.value + 1 }
}
