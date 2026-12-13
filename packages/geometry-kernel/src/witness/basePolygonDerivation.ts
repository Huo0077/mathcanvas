import { type Vector3 } from "../geometry3d"
import { canonicalPointName } from "../pointNames"
import { rhombusPolygon, rightTrapezoidPolygon, snapToZero } from "./basePolygons"
import {
  type WitnessStatedValue,
  type WitnessRelation,
  type WitnessConstructRejection,
  DEFAULT_FREE_BASE_WIDTH
} from "./witnessTypes"
import {
  reject,
  formatNumber,
  statedLength,
  segmentOf,
  baseEdgePerpendicular,
  baseEdgeParallel,
  namedRightTriangleBase,
  interpretValue,
  freeLength
} from "./candidateAssembly"

export const RHOMBUS_REPRESENTATIVE_ANGLE_DEGREES = 60

/**
 * **四边形的四条边两两相等**（题面的「底面 ABCD 是菱形」拆出来的三条链式 `equal-length`）。
 *
 * 三条链式（`AB=BC`、`BC=CD`、`CD=DA`）经传递性就覆盖了四条边；**少一条不算**：
 * 只声明"两组对边分别相等"的四边形可能是别的形状，按菱形构造就是一句比题面更强的假设。
 */
export function hasEqualSideChain(names: readonly string[], relations: readonly WitnessRelation[]): boolean {
  const pairs = new Set<string>()
  for (const relation of relations) {
    if (relation.kind !== "equal-length") continue
    const segments = relation.segments.map(segmentOf).filter((pair): pair is [string, string] => pair !== null)
    if (segments.length !== 2) continue
    const [left, right] = segments as [[string, string], [string, string]]
    pairs.add(`${[...left].sort().join("|")}=${[...right].sort().join("|")}`)
  }
  const linked = (left: readonly string[], right: readonly string[]): boolean => {
    const first = [...left].sort().join("|")
    const second = [...right].sort().join("|")
    return pairs.has(`${first}=${second}`) || pairs.has(`${second}=${first}`)
  }
  const sides = names.map((name, index) => [name, names[(index + 1) % names.length]!] as [string, string])
  return sides.slice(0, sides.length - 1).every((side, index) => linked(side, sides[index + 1]!))
}

/**
 * **正三角形底面**（T3）：`AB = BC = CA` 的链式关系 + 一条边长。
 *
 * 顶点放法与"正 n 边形代表"同一条口径：`A = (0,0)`、`B = (s,0)`、`C = (s/2, s√3/2)`，
 * 三条边 `s`、三个内角 60°。**边长来自题面就用题面**（不写进 `freeValues`）；
 * 题面没给才取代表值并如实声明。
 */
function deriveRegularTriangleBase(
  names: readonly string[],
  relations: readonly WitnessRelation[]
): { status: "ok"; polygon: Vector3[]; freeValues: string[]; assumptions: string[] } | WitnessConstructRejection {
  const sides = names.map((name, index) => [name, names[(index + 1) % names.length]!] as [string, string])
  const lookups = sides.map((side) => statedLength(relations, side))
  for (const lookup of lookups) if (lookup.kind === "invalid") return lookup.rejection
  const values = lookups.flatMap((lookup) => (lookup.kind === "value" ? [lookup.stated] : []))
  const distinct = [...new Set(values.map((value) => Number(value.value.toFixed(9))))]
  if (distinct.length > 1) {
    return reject(
      "unsupported-base-shape",
      `底面取正三角形（三边相等），题面却给了不同的边长（${distinct.map((value) => formatNumber(value)).join(" / ")}）：这两条对不上。`,
      [...names]
    )
  }
  const side = distinct.length === 1 ? distinct[0]! : DEFAULT_FREE_BASE_WIDTH
  if (!Number.isFinite(side) || !(side > 0)) return reject("degenerate-base", "底面自由边长必须为有限正数。", [...names])
  return {
    status: "ok",
    polygon: [
      { x: 0, y: 0, z: 0 },
      { x: side, y: 0, z: 0 },
      { x: snapToZero(side / 2), y: snapToZero((side * Math.sqrt(3)) / 2), z: 0 }
    ],
    freeValues: distinct.length === 0 ? [`底面边长（正三角形）= ${formatNumber(side)}（系统自选）`] : [],
    assumptions: [`底面 ${names.join("")} 取**正三角形**：三边相等、内角都是 60°（"正"是题面说的，不是系统自选的代表形状）。`]
  }
}

/**
 * **直角梯形的三条"成形边"**（T3）：直角在 `v` 处（`AD ⊥ AB`）、`AB ∥ CD`，
 * 而且**另一组对边不平行**（`BC ∦ AD`）—— 后者是"真梯形"而不是平行四边形/矩形的判据。
 *
 * 返回的 `widthEdge` / `heightEdge` / `topEdge` 分别是 `AB`、`AD`、`CD` 这三条边；
 * 认不出来返回 `null`（交给既有分支去拒绝或按别的形状处理），**不猜**。
 *
 * 为什么要按**环上任意顶点**找、而不是固定环首：设计 §4.3 要求"由关系确定哪个点对应该坐标，
 * 不按字母 A 固定分支"。`BCDA` 这种环序与 `ABCD` 是同一个四边形，构造不该因此失败。
 */
export function rightTrapezoidEdges(
  names: readonly string[],
  relations: readonly WitnessRelation[]
): { rightAngleVertex: string; widthEdge: [string, string]; heightEdge: [string, string]; topEdge: [string, string] } | null {
  if (names.length !== 4) return null
  const edge = (index: number): [string, string] => [names[index % 4]!, names[(index + 1) % 4]!]
  for (let index = 0; index < 4; index += 1) {
    const previous = edge((index + 3) % 4)
    const outgoing = edge(index)
    const next = edge((index + 1) % 4)
    const far = edge((index + 2) % 4)
    if (!baseEdgePerpendicular(relations, names, previous)) continue
    if (!baseEdgePerpendicular(relations, names, outgoing)) continue
    if (!baseEdgeParallel(relations, names, outgoing, far)) continue
    /**
     * **再点一个直角就不是梯形了**：`AB ⊥ BC` 与 `AB ⊥ AD`、`AB ∥ DC` 合起来把底面推成矩形
     * （`BC ∥ AD`），那是既有"环首直角 + B 处直角"那一支的活。这里跳过，别抢它的输入。
     */
    if (baseEdgePerpendicular(relations, names, next)) continue
    /** 另一组对边也平行 ⇒ 那是平行四边形（配直角就是矩形），交给既有分支。 */
    if (baseEdgeParallel(relations, names, next, previous)) continue
    return {
      rightAngleVertex: names[index]!,
      widthEdge: outgoing,
      heightEdge: previous,
      topEdge: far
    }
  }
  return null
}

/**
 * **直角梯形底面**（T3，2026-11-05 四题修复）：`AB ∥ CD` + `AD ⊥ AB` 这一组输入。
 *
 * 与既有那一支（`AB ⊥ AD` + `AB ⊥ BC` + `BC ∥ AD`，即 `C=(w,c)`、`D=(0,d)`）**不是**同一个形状：
 * 那一支的 `AB` 是两条平行边的公垂线，而这一支的 `AB` 与 `CD` 平行、`AD` 才是公垂线
 * （`A=(0,0)`、`B=(a,0)`、`C=(c,h)`、`D=(0,h)`）。前者此前已能构造，后者此前会被
 * **静默建成矩形**（`CD` 的长度在矩形分支里根本没被用上）—— 这正是 Case 1 / Case 4 的底面。
 *
 * 三个长度各自独立：题面给就用题面，没给就取**互不相等**的代表值（取相等会顺手做成矩形，
 * 那是题面没说的额外特殊性）。
 */
function deriveRightTrapezoidBase(
  names: readonly string[],
  relations: readonly WitnessRelation[]
): { status: "ok"; polygon: Vector3[]; freeValues: string[]; assumptions: string[] } | WitnessConstructRejection | null {
  const pattern = rightTrapezoidEdges(names, relations)
  if (pattern === null) return null
  const statedWidth = statedLength(relations, pattern.widthEdge)
  const statedHeight = statedLength(relations, pattern.heightEdge)
  const statedTop = statedLength(relations, pattern.topEdge)
  for (const stated of [statedWidth, statedHeight, statedTop]) if (stated.kind === "invalid") return stated.rejection
  const widthStated = statedWidth.kind === "value" ? statedWidth.stated : null
  const heightStated = statedHeight.kind === "value" ? statedHeight.stated : null
  const topStated = statedTop.kind === "value" ? statedTop.stated : null
  const width = freeLength(widthStated, heightStated, 0)
  const height = freeLength(heightStated, widthStated, 1)
  if (width === null || height === null) return reject("degenerate-base", "底面自由边长必须为有限正数。", [...names])
  /** `CD` 的代表值取 `AB` 的一半：**不为 1 倍**（1 倍就是矩形，那是题面没说的特殊性）。 */
  const top = topStated === null ? { value: width.value * 0.5 } : { value: topStated.value }
  if (!(width.value > 0) || !(height.value > 0) || !(top.value > 0)) {
    return reject("degenerate-base", "底面自由边长必须为有限正数。", [...names])
  }
  const math = rightTrapezoidPolygon({ width: width.value, height: height.value, top: top.value })
  if (math.status === "rejected") return reject(math.code, math.message, [...names])
  /**
   * 局部坐标是 `[直角顶点, 下一条边的端点, 对角点, 另一条邻边端点]`，
   * 按"直角顶点在环上的位置"旋转回**题面的环序**（不按字母 A 固定）。
   */
  const pivot = names.indexOf(pattern.rightAngleVertex)
  const polygon = names.map((_, index) => math.polygon[(index - pivot + names.length) % names.length]!)
  const freeValues: string[] = []
  if (widthStated === null) freeValues.push(`底面边长 ${pattern.widthEdge.join("")} = ${formatNumber(width.value)}（系统自选）`)
  if (heightStated === null) freeValues.push(`底面边长 ${pattern.heightEdge.join("")} = ${formatNumber(height.value)}（系统自选）`)
  if (topStated === null) freeValues.push(`底面边长 ${pattern.topEdge.join("")} = ${formatNumber(top.value)}（系统自选）`)
  return {
    status: "ok",
    polygon,
    freeValues,
    assumptions: [
      `底面 ${names.join("")} 取**直角梯形**：${pattern.heightEdge.join("")} ⊥ ${pattern.widthEdge.join("")}、` +
      `${pattern.widthEdge.join("")} ∥ ${pattern.topEdge.join("")}（题面点名的那一组），` +
      `于是 ${pattern.widthEdge.join("")} 是两条平行边的公垂线，三条边各自独立。`
    ]
  }
}

/**
 * **菱形底面**（S3）：边长自由（或题面给定）+ 角度（题面给就用题面，没给取代表角 60°），
 * 四边相等由构造保证。
 *
 * 三条拒绝都是 fail-closed，理由各不相同（用户看到的句子必须对得上）：
 * - 同时点名直角 ⇒ 那是**正方形**，题面说的是菱形，不画一个更强的形状；
 * - 题面给了两个不同的边长 ⇒ 与"四边相等"自相矛盾；
 * - 边长零或负 ⇒ 围不出面积。
 *
 * **T3 补的那一条**：题面点名了底面上的数值角（`∠BAD=60°`）时，**必须用题面的角**。
 * 此前一律取代表角 60° —— 恰好命中 60° 的题看不出问题，75° 的题就会被静默画成 60°。
 */
function statedRhombusBaseAngle(
  names: readonly string[],
  relations: readonly WitnessRelation[]
): { status: "ok"; degrees: number | null } | { status: "rejected"; rejection: WitnessConstructRejection } {
  const ring = names.map((name) => canonicalPointName(name))
  const stated: number[] = []
  for (const relation of relations) {
    if (relation.kind !== "planarAngle") continue
    const targets = relation.targets
    if (targets.length !== 3) continue
    /** 只有**全部落在底环上**的角才归这一支管：环外的角（`∠PBA`）说的是别的事。 */
    if (!targets.every((target) => ring.includes(canonicalPointName(target)))) continue
    const [first, vertex, third] = targets as [string, string, string]
    const canonicalVertex = canonicalPointName(vertex)
    const position = ring.indexOf(canonicalVertex)
    const neighbours = [ring[(position + 1) % 4], ring[(position + 3) % 4]]
    const arms = [canonicalPointName(first), canonicalPointName(third)]
    const isInterior = arms.every((arm) => neighbours.includes(arm))
    if (!isInterior) {
      return {
        status: "rejected",
        rejection: reject(
          "unsupported-base-shape",
          `底面是菱形，但题面点名的角 ${targets.join("")} 不是菱形的内角（它连了对角线或环外点）：本层不把它当成底面的定形条件，也不静默忽略它。`,
          [...names]
        )
      }
    }
    const statedValue = interpretValue(relation.value, null)
    if (statedValue === null || !Number.isFinite(statedValue.value)) {
      return { status: "rejected", rejection: reject("unsupported-base-shape", `底面点名的角 ${targets.join("")} 没有可用的度数。`, [...names]) }
    }
    /**
     * `A` 处的内角就是菱形参数 `θ`；其余三个顶点处是 `180° − θ`（邻角互补）。
     * 这一步**不能省**：把 `∠ABC=120°` 直接当 `θ` 会把底面翻成 60° 的那个镜像。
     */
    const atOrigin = position === 0
    stated.push(atOrigin ? statedValue.value : 180 - statedValue.value)
  }
  if (stated.length === 0) return { status: "ok", degrees: null }
  const distinct = [...new Set(stated.map((value) => Number(value.toFixed(9))))]
  if (distinct.length > 1) {
    return {
      status: "rejected",
      rejection: reject(
        "unsupported-base-shape",
        `底面是菱形，题面却给了互相矛盾的角（换算到 ${names[0]} 处分别是 ${distinct.map((value) => formatNumber(value)).join("° / ")}°）：不替它挑一个。`,
        [...names]
      )
    }
  }
  return { status: "ok", degrees: distinct[0]! }
}

function deriveRhombusBase(
  names: readonly string[],
  relations: readonly WitnessRelation[]
): { status: "ok"; polygon: Vector3[]; freeValues: string[]; assumptions: string[] } | WitnessConstructRejection {
  const first = names[0]!
  for (let index = 0; index < names.length; index += 1) {
    const name = names[index]!
    const before = names[(index + names.length - 1) % names.length]!
    const after = names[(index + 1) % names.length]!
    if (baseEdgePerpendicular(relations, names, [before, name]) && baseEdgePerpendicular(relations, names, [name, after])) {
      return reject(
        "unsupported-base-shape",
        `底面四边相等、又在 ${name} 处点名了直角：那要求把它做成**正方形**，而题面说的是菱形 —— 首批不造正方形，不把比题面更强的形状画出来。`,
        [...names]
      )
    }
  }

  const sides = names.map((name, index) => [name, names[(index + 1) % names.length]!] as [string, string])
  const stated = sides.map((side) => ({ side, lookup: statedLength(relations, side) }))
  for (const entry of stated) if (entry.lookup.kind === "invalid") return entry.lookup.rejection
  const values = stated.flatMap((entry) => (entry.lookup.kind === "value" ? [entry.lookup.stated] : []))
  const distinct = [...new Set(values.map((value) => value.value))]
  if (distinct.length > 1) {
    return reject(
      "unsupported-base-shape",
      `底面是菱形，但题面给了不同的边长（${distinct.map((value) => formatNumber(value)).join(" / ")}）：四边必须一样长，这两条对不上。`,
      [...names]
    )
  }
  const side = values.length > 0 ? values[0]! : freeLength(null, null, 0)
  if (side === null || !(side.value > 0)) return reject("degenerate-base", "底面点名了零或负的边长，围不出面积。", [...names])

  /**
   * **角度来源必须分得开**（T3）：题面写了角 ⇒ 用题面的角，**不写进 `freeValues`**
   * （那一列的含义是"系统替你定了什么"）；题面没写 ⇒ 取代表值 60° 并如实声明。
   */
  const angle = statedRhombusBaseAngle(names, relations)
  if (angle.status === "rejected") return angle.rejection
  const degrees = angle.degrees ?? RHOMBUS_REPRESENTATIVE_ANGLE_DEGREES
  if (degrees === 90) {
    return reject(
      "unsupported-base-shape",
      `底面四边相等、题面又给了 90° 的角：那要求把它做成**正方形**，而题面说的是菱形 —— 首批不造正方形。`,
      [...names]
    )
  }
  const math = rhombusPolygon({ side: side.value, angleDegrees: degrees })
  if (math.status === "rejected") return reject(math.code, math.message, [...names])

  const freeValues: string[] = []
  if (values.length === 0) freeValues.push(`底面边长 ${sides[0]![0]}${sides[0]![1]} = ${formatNumber(side.value)}（系统自选）`)
  const assumptions = [
    angle.degrees === null
      ? `底面 ${names.join("")} 取菱形：四边相等，取 ${first} 处 ${formatNumber(degrees)}°（系统自选的代表角 —— 题面只说"菱形"，没说角）。`
      : `底面 ${names.join("")} 取菱形：四边相等，${first} 处 ${formatNumber(degrees)}° 来自题面点名的角（不是系统自选的代表角）。`
  ]
  return { status: "ok", polygon: math.polygon, freeValues, assumptions }
}

/**
 * **底面的解析构造**。
 *
 * 首批支持三种底面：
 * 1. 四边形的**环首直角**（`AB ⊥ AD`）⇒ 矩形：`A` 在原点，`AB` 沿 +x、`AD` 沿 +y；
 *    对边的平行声明（`BC ∥ AD` 或 `AB ∥ DC`，方向不限）与这个构造一致，因此接受并**写在 assumptions 里**。
 *    只声明一组对边平行时构造出来的是矩形而不是一般梯形 —— 那是一条**比题面更强**的假设，
 *    所以拒绝（`unsupported-base-shape`），不把"额外特殊性"悄悄塞进图里。
 * 2. 三角形的唯一点名直角（可不在原环首）⇒ 循环旋转到该角，先沿 +x/+y 构造，再按原顶点顺序映回。
 * 3. **正 n 边形代表**（S2，n = 5、6；见 `deriveRepresentativePolygon`）：题面没限定底面形状时
 *    给一组正 n 边形，并在 assumptions 里写明"这是代表形状"；题面点名了底面上的角度/平行
 *    或给了两个不同边长时拒绝 —— 正 n 边形满足不了它。
 *
 * 覆盖不到的（斜平行四边形底、直角不在环首的四边形、七边形以上）返回 `unsupported-base-shape`
 * —— 明确拒绝好过悄悄换一个题面没说的形状。
 */
/** A plain triangular base with free side lengths needs a representative, not a
 * fabricated right angle. Any stated base relation we cannot honor stays rejected. */
function deriveRepresentativeTriangle(
  names: readonly string[],
  relations: readonly WitnessRelation[]
): { status: "ok"; polygon: Vector3[]; freeValues: string[]; assumptions: string[] } | WitnessConstructRejection {
  const [first, second, third] = names as [string, string, string]
  const unsupportedAngle = relations.some((relation) => (relation.kind === "perpendicular" || relation.kind === "parallel")
    && relation.segments.length > 0 && relation.segments.every((segment) => segment.every((name) => names.includes(name))))
  if (unsupportedAngle) return reject("unsupported-base-shape", "底面另有点名的角度或平行条件，不能凭普通三角形示例取代。", [...names])
  const ab = statedLength(relations, [first, second])
  const ac = statedLength(relations, [first, third])
  const bc = statedLength(relations, [second, third])
  for (const side of [ab, ac, bc]) if (side.kind === "invalid") return side.rejection
  if (bc.kind === "value") return reject("unsupported-base-shape", `${second}${third} 给定长度时需要与其它边联合构造，普通示意值不能替代题设。`, [...names])
  const abStated = ab.kind === "value" ? ab.stated : null
  const acStated = ac.kind === "value" ? ac.stated : null
  const width = freeLength(abStated, acStated, 0)
  const depth = freeLength(acStated, abStated, 1)
  if (!width || !depth || !(width.value > 0) || !(depth.value > 0)) return reject("degenerate-base", "底面自由边长必须为有限正数。", [...names])
  // cos(angle A) = 2/5: deliberately neither right nor an elementary special angle.
  const cosine = 0.4
  const polygon: Vector3[] = [
    { x: 0, y: 0, z: 0 },
    { x: width.value, y: 0, z: 0 },
    { x: depth.value * cosine, y: depth.value * Math.sqrt(1 - cosine * cosine), z: 0 }
  ]
  const freeValues = [
    ...(!abStated ? [`底面边长 ${first}${second} = ${formatNumber(width.value)}（系统自选）`] : []),
    ...(!acStated ? [`底面边长 ${first}${third} = ${formatNumber(depth.value)}（系统自选）`] : [])
  ]
  return { status: "ok", polygon, freeValues, assumptions: [`底面 ${names.join("")} 取一组非直角、非退化的普通三角形示例（题面未限定底角）。`] }
}

/**
 * **正 n 边形代表底面**（S2；n = 5、6）。
 *
 * 用户裁决的首批范围是**任意 3–6 边底面**。题面没有限定底面形状时，取一组正 n 边形 ——
 * 与三角形的"普通三角形示例"同一个口径：欠定时给一张**符合直觉且满足全部可核条件**的图，
 * 而不是因为"不唯一"就拒收。
 *
 * **满足不了就拒绝，绝不换形状**（设计 §5 第 2 条）：
 * - 底面上点名了**角度或平行条件** ⇒ 正 n 边形满足不了它（正五边形的边既不平行也不垂直），拒绝；
 * - 环上给了**两个不同**的边长 ⇒ 正 n 边形所有边等长，也满足不了，拒绝；
 * - 只给一个边长 ⇒ 按它取正 n 边形（那条长度不是系统自选，因此不写进 `freeValues`）。
 *
 * 与 3/4 边那套的关系：那条路靠"点名的直角"把底面**解出来**；这里没有可解的约束，
 * 于是明说"这是一张代表图"——假设文案里写清楚，用户不会把它当成题面唯一确定的图形。
 */
function deriveRepresentativePolygon(
  names: readonly string[],
  relations: readonly WitnessRelation[]
): { status: "ok"; polygon: Vector3[]; freeValues: string[]; assumptions: string[] } | WitnessConstructRejection {
  const unsupportedAngle = relations.some((relation) => (relation.kind === "perpendicular" || relation.kind === "parallel")
    && relation.segments.length > 0 && relation.segments.every((segment) => segment.every((name) => names.includes(name))))
  if (unsupportedAngle) {
    return reject("unsupported-base-shape", `底面点名了角度或平行条件，正 ${names.length} 边形代表满足不了它，不换一个题面没说的形状。`, [...names])
  }
  const stated: WitnessStatedValue[] = []
  for (let index = 0; index < names.length; index += 1) {
    const length = statedLength(relations, [names[index]!, names[(index + 1) % names.length]!])
    if (length.kind === "invalid") return length.rejection
    if (length.kind === "value") stated.push(length.stated)
  }
  // 按**数值**去重，但保留题面写法（`raw`）用于文案：同一个数写法不同不算两个长度。
  const distinct = [...new Map(stated.map((entry) => [entry.value, entry])).values()]
  if (distinct.length > 1) {
    const shown = distinct.map((entry) => entry.raw ?? formatNumber(entry.value)).join("、")
    return reject("unsupported-base-shape", `题面给了不同的底面边长（${shown}），正 ${names.length} 边形底面满足不了它们。`, [...names])
  }
  const sideStated = distinct.length === 1 ? distinct[0]! : null
  const side = sideStated?.value ?? 1
  if (!Number.isFinite(side) || !(side > 0)) return reject("degenerate-base", "底面自由边长必须为有限正数。", [...names])
  const polygon: Vector3[] = names.map((_, index) => {
    const angle = (2 * Math.PI * index) / names.length
    return { x: snapToZero(side * Math.cos(angle)), y: snapToZero(side * Math.sin(angle)), z: 0 }
  })
  return {
    status: "ok",
    polygon,
    freeValues: sideStated === null ? [`底面边长（正 ${names.length} 边形） = ${formatNumber(side)}（系统自选）`] : [],
    assumptions: [`底面 ${names.join("")} 取一组**正 ${names.length} 边形**示例（题面未限定底面形状）；这是系统自选的代表形状，不是题面唯一确定的图形。`]
  }
}

/**
 * **底面点名了一个数值角的三角形**（§3-F，2026-10-10）：`∠ABC=60°` ⇒ 闭式放出来。
 *
 * 为什么这一支能现在做：三角形底面的三条边**本来就有两个自由度**（两条边取代表值），
 * 而"一个角"恰好把它们之外的那件事钉住 —— 把两条邻边按题面那个角摆开就行，
 * **不需要解题器**（与"环首直角 ⇒ 矩形""菱形取代表角"同一条口径）。
 *
 * 放置方式（全部在 `z = 0` 上）：顶点 `B` 落在原点、`BA` 沿 `+x`、`BC` 与它成 θ；
 * 两个边长取题面给的，没给就取**两个不等**的代表值（等长是等腰三角形 —— 题面没说）。
 *
 * **返回 `null` 表示"这一支不管"**：没有角关系、角不在 `(0°,180°)`、点名的三个点不在底面环上、
 * 或者题面还点了别的底面条件（平行/垂直/等长）—— 那些情况交给既有的分支去拒绝，
 * 而不是在这里猜一个形状出来。
 */
function deriveAngledTriangleBase(
  names: readonly string[],
  relations: readonly WitnessRelation[]
): { status: "ok"; polygon: Vector3[]; freeValues: string[]; assumptions: string[] } | WitnessConstructRejection | null {
  if (names.length !== 3 && names.length !== 4) return null
  const angle = relations.find((relation) => relation.kind === "planarAngle" && relation.targets.length === 3 && relation.targets.every((name) => names.includes(name)))
  if (angle === undefined || angle.kind !== "planarAngle") return null
  const [first, vertex, third] = angle.targets as [string, string, string]
  /**
   * **四边形只认"角在环上第二位"**（`∠ABC` 那种最常见的写法）：第四条边是按"从 `A` 出发、
   * 与 `BC` 成一个代表夹角"放出来的，顶点在别的位置时这条规则不再成立 —— 那时交给既有分支拒绝，
   * 而不是硬套一个形状。
   */
  if (names.length === 4 && vertex !== names[1]) return null
  /**
   * **别的底面条件在场时这一支不管**：把角摆好之后，平行/垂直/等长还得同时成立，
   * 那是联立问题（本层不做）—— 交给既有的拒绝分支，文案由它们给。
   */
  const otherBaseCondition = relations.some((relation) => {
    if (relation === angle) return false
    if (relation.kind === "segment-length") return false
    // 第二个角也是联立问题（两个角一起把底面钉住），本支不管。
    if (relation.kind === "planarAngle") return true
    // 面积同样点名了底环上的三个点 ⇒ 也是联立问题，本支不管（它属于平面图形那一支）。
    if (relation.kind === "area") return true
    /** T5 的两档是**辅助点定义**，与底面定形无关（`constructPlanarWitness` 那一支不收它们）。 */
    if (relation.kind === "midpoint" || relation.kind === "point-on-segment") return true
    return relation.segments.some((segment) => segment.every((name) => names.includes(name)))
  })
  if (otherBaseCondition) return null
  const stated = interpretValue(angle.value, null)
  if (stated === null) return reject("unsupported-base-shape", `底面点名的角 ${angle.targets.join("")} 没有可用的度数。`, [...names])
  if (!(stated.value > 0) || stated.value >= 180) {
    return reject("degenerate-base", `底面点名的角是 ${formatNumber(stated.value)}°：角的内部角必须在 0° 与 180° 之间（0 与 180 都是退化）。`, [...names])
  }
  const radians = (stated.value * Math.PI) / 180
  /**
   * 两条邻边的长度：题面给就用题面，没给取**不相等**的代表值 ——
   * 等长就是等腰三角形，那是题面没说的额外特殊性（与候选池"两条自由底边不许取相等"同一条账）。
   */
  const firstLength = statedLength(relations, [vertex, first])
  const thirdLength = statedLength(relations, [vertex, third])
  for (const side of [firstLength, thirdLength]) if (side.kind === "invalid") return side.rejection
  const firstStated = firstLength.kind === "value" ? firstLength.stated : null
  const thirdStated = thirdLength.kind === "value" ? thirdLength.stated : null
  const alongFirst = freeLength(firstStated, thirdStated, 0)
  const alongThird = freeLength(thirdStated, firstStated, 1)
  if (!alongFirst || !alongThird || !(alongFirst.value > 0) || !(alongThird.value > 0)) {
    return reject("degenerate-base", "底面自由边长必须为有限正数。", [...names])
  }
  /**
   * **第三条边（`${first}${third}`）不能是题面给的**：它由两条邻边与那个角决定，
   * 给了就得联立核对，本层不做 —— 如实拒绝而不是挑一个形状。
   */
  const acrossStated = statedLength(relations, [first, third])
  if (acrossStated.kind === "invalid") return acrossStated.rejection
  if (acrossStated.kind === "value") {
    return reject("unsupported-base-shape", `底面同时给了 ${first}${third} 的长度与 ${angle.targets.join("")} 的度数：第三条边由两条邻边与那个角决定（联立关系），本层不做这个求解。`, [...names])
  }
  const positions = new Map<string, Vector3>([
    [vertex, { x: 0, y: 0, z: 0 }],
    [first, { x: alongFirst.value, y: 0, z: 0 }],
    [third, { x: snapToZero(alongThird.value * Math.cos(radians)), y: snapToZero(alongThird.value * Math.sin(radians)), z: 0 }]
  ])
  /**
   * **四边形底面**（2026-10-10 补）：第四条边由一条**代表方向**给出 —— 从 `A` 出发、
   * 与 `BC` 的方向再转 **35°**、长度取 `AB` 的 **0.8**。
   *
   * 为什么是这个规则：四边形比三角形多一个自由度，而题面**只说了那个角**，
   * 所以剩下的必须取代表值；关键在于**不能顺手做出别的特殊关系**。这一组取值
   * （35° / 0.8）刻意避开三件事，并且**由判据逐条自算钉住**：
   * - **不与任何已有边平行**（`AD ∦ BC`、`AB ∦ DC`）—— 否则会悄悄把它变成梯形/平行四边形；
   * - **不出现直角**（四个顶点都不），也不出现两条相邻边等长（等腰/菱形那类）；
   * - 环仍然**凸**且不退化（四个叉积同号、面积非零）。
   *
   * 一个具体的反例说明为什么不能图省事：`D = A + k·C`（让第四条边顺着 `C` 的方向）
   * 会顺带做出 `AD ∥ BC` —— 那是题面没说的事（本仓对"悄悄加特殊性"一贯按缺陷处理）。
   */
  if (names.length === 4) {
    const leftover = names.find((name) => !positions.has(name))
    if (leftover === undefined) return reject("unsupported-base-shape", `底面点名表 ${names.join("")} 与角 ${angle.targets.join("")} 对不上。`, [...names])
    const representative = radians + (35 * Math.PI) / 180
    const reach = 0.8 * alongFirst.value
    positions.set(leftover, {
      x: snapToZero(positions.get(first)!.x + reach * Math.cos(representative)),
      y: snapToZero(positions.get(first)!.y + reach * Math.sin(representative)),
      z: 0
    })
  }
  const freeValues: string[] = []
  if (!firstStated) freeValues.push(`底面边长 ${vertex}${first} = ${formatNumber(alongFirst.value)}（系统自选）`)
  if (!thirdStated) freeValues.push(`底面边长 ${vertex}${third} = ${formatNumber(alongThird.value)}（系统自选）`)
  return {
    status: "ok",
    polygon: names.map((name) => positions.get(name)!),
    freeValues,
    assumptions: [`底面 ${names.join("")} 按题面点名的角 ${angle.targets.join("")} = ${formatNumber(stated.value)}° 放出来（顶点 ${vertex} 处、两条邻边按该角摆开；${freeValues.length === 0 ? "两条邻边的长度都来自题面" : "未给定的边长取系统自选的代表值"}）。${names.length === 4 ? "第四条边取代表方向（与另一条邻边再转 35°、长度取 0.8 倍），刻意不与任何已有边平行、也不做出直角 —— 那些都是题面没说的。" : ""}`]
  }
}

export function deriveBasePolygon(
  names: readonly string[],
  relations: readonly WitnessRelation[]
): { status: "ok"; polygon: Vector3[]; freeValues: string[]; assumptions: string[] } | WitnessConstructRejection {
  const [first, second] = names
  if (names.length === 3) {
    const rotated = namedRightTriangleBase(names, relations)
    if (rotated[0] !== first) {
      const constructed = deriveBasePolygon(rotated, relations)
      if (constructed.status === "rejected") return constructed
      return { ...constructed, polygon: names.map((name) => constructed.polygon[rotated.indexOf(name)]) }
    }
  }
  if (names.length < 3 || names.length > 6) {
    return reject("unsupported-base-shape", `底面顶点数只支持 3–6（用户裁决的首批范围），收到 ${names.length} 个。`, [...names])
  }
  /**
   * **n = 5 / 6 先分流到"正 n 边形代表"**（S2）。
   *
   * 下面那套"环首直角 + 两条边 ⇒ 矩形"只对 3 / 4 边成立：四边形取 `names[3]` 当第二条边是对的
   * （它是 `AB` 的对边端点），而五边形以上 `names[2]` / `names[3]` **不再是环首的两条邻边**，
   * 沿用会把底面构造成一个题面没说的形状。所以在这里分流，n ≥ 5 不进入只适用 3/4 的分支。
   */
  if (names.length >= 5) return deriveRepresentativePolygon(names, relations)
  /**
   * **正三角形底面**（T3）：题面说"正三棱柱 / 正三棱锥"时，三条边由同一个长度决定。
   * 排在"环首直角 ⇒ 矩形"之前：正三角形没有直角，落进那一支只会被拒。
   */
  if (names.length === 3 && hasEqualSideChain(names, relations)) return deriveRegularTriangleBase(names, relations)
  /**
   * **菱形**（S3）：四边两两相等时**先**走这一支。
   *
   * 必须排在"环首直角 ⇒ 矩形"**之前**：`菱形 + 直角` 落进矩形那一支会构造出**四边不等**的图形
   * —— 题面明说的"菱形"被静默画成矩形（本批的 RED 里实测过：那条反例当时是 `candidate`）。
   */
  if (names.length === 4 && hasEqualSideChain(names, relations)) return deriveRhombusBase(names, relations)
  /**
   * **`AB ∥ CD` + `AD ⊥ AB` 的直角梯形**（T3，2026-11-05 四题修复）。
   *
   * 必须排在"环首直角 ⇒ 矩形"**之前**：那一支要求 `AB ⊥ BC`，Case 1 / Case 4 的底面没有它，
   * 于是旧代码会把 `C` 直接放到 `(w, d)` —— **静默建成矩形**，`CD` 的长度根本没被用上。
   * 这一支按"直角顶点 + 一组平行边"认形状，**不限环首**，所以循环点序（`BCDA`）也照样认。
   */
  if (names.length === 4) {
    const trapezoid = deriveRightTrapezoidBase(names, relations)
    if (trapezoid !== null) return trapezoid
  }
  /**
   * **归一化后环首直角的两条边**：三角形可先循环旋转到该角；四边形仍只收原环首。
   *
   * 四边形的第 3 个点 `C` 是 `AB` 的对边端点，不是直角的另一条边 —— 用它去要求 `AB ⊥ AC`
   * 会把这个最常见矩形的直角判错（第一版就是这么错的，RED 里 5 条构造用例一起失败）。
   *
   * 判据与底角探测同源（`baseEdgePerpendicular`）：**只认两端点都在底面环内的关系**，
   * 否则 `PB ⊥ AB` 这种"侧棱垂直于底面"的写法会被读成"底面在 A 处有直角"。
   */
  const third = names.length === 4 ? names[3] : names[2]
  const rightAngleAtFirst = baseEdgePerpendicular(relations, names, [first, second]) && baseEdgePerpendicular(relations, names, [first, third])
  if (!rightAngleAtFirst) {
    /**
     * **点名了数值角**（§3-F）：三角形底面闭式可做 —— 放在"普通三角形示例"**之前**，
     * 否则题面写的那个角会被一组代表值顶掉（那正是"悄悄换一个题面没说的形状"）。
     */
    const angled = deriveAngledTriangleBase(names, relations)
    if (angled !== null) return angled
    if (names.length === 3) return deriveRepresentativeTriangle(names, relations)
    /**
     * **两件事分开报**（§3-F 阶段 B 设计 §5.3）：底面缺什么，和"题面那个角为什么帮不上忙"。
     *
     * 原先只说"底面缺少点名在 A 处的直角" —— 当题面确实点名了一个角、只是那个角**不在环上**
     * （顶点／环外点参与）时，这句话会让用户去补一个错的条件。探针实测过这种误读
     *（`PA⊥平面ABCD，∠PBA=60°` 报的就是这一句，见阶段 B 设计 §0）。
     */
    const outOfRing = relations.find(
      (relation) => relation.kind === "planarAngle" && relation.targets.length === 3 && relation.targets.some((name) => !names.includes(name))
    )
    return reject(
      "unsupported-base-shape",
      `底面缺少「点名在 ${first} 处的直角」（${first}${second} ⊥ ${first}${third}）：首批不做通用非线性求解，无法唯一确定底面。${
        outOfRing === undefined || outOfRing.kind !== "planarAngle"
          ? ""
          : `题面点名的角 ${outOfRing.targets.join("")} 帮不上忙：它含底面环外的点（${outOfRing.targets.filter((name) => !names.includes(name)).join("、")}），所以它不能当底面的定形条件。`
      }`,
      [...names]
    )
  }

  const statedWidth = statedLength(relations, [first, second])
  if (statedWidth.kind === "invalid") return statedWidth.rejection
  const statedDepth = statedLength(relations, [first, third])
  if (statedDepth.kind === "invalid") return statedDepth.rejection
  const widthStated = statedWidth.kind === "value" ? statedWidth.stated : null
  const depthStated = statedDepth.kind === "value" ? statedDepth.stated : null
  const width = freeLength(widthStated, depthStated, 0)
  const depth = freeLength(depthStated, widthStated, 1)
  if (!width || !depth || !(width.value > 0) || !(depth.value > 0)) {
    return reject("degenerate-base", "底面点名了零或负的边长，围不出面积。", [first, second, third])
  }

  const freeValues: string[] = []
  const assumptions: string[] = []
  if (!widthStated) freeValues.push(`底面边长 ${first}${second} = ${formatNumber(width.value)}（系统自选）`)
  if (!depthStated) freeValues.push(`底面边长 ${first}${third} = ${formatNumber(depth.value)}（系统自选）`)

  const points: Vector3[] = []
  if (names.length === 4) {
    /**
     * 底面只要**在环首以外的顶点**还有直角，它就不是矩形而是直角梯形 ——
     * 构造出来的矩形是比题面更强的假设，所以拒绝，不把"额外特殊性"悄悄塞进图里。
     *
     * 判据用 `baseEdgePerpendicular`（复核 round 1 Minor 9 + round 2 R21）：
     * ① 跨所有 `perpendicular` 关系（"在 B 处垂直"可以拆成两条单段关系，要求"一条关系同时含两条边"
     *    就会 fail-open，把题面明说的直角梯形静默建成矩形）；
     * ② 但**只看两端点都在底面环内的关系** —— `PB ⊥ AB` / `PB ⊥ BC` 是"侧棱 ⊥ 底面"的自然写法，
     *    把它们当成底角会把完全合法的输入误拒（round 2 Important A 实测）。
     * 反过来，文案也不该断言"这就是梯形"：冗余点名第二个内角直角的矩形也会走到这里。
     */
    let internalRightAngle = -1
    for (let index = 1; index < names.length; index += 1) {
      const name = names[index]
      const before = names[(index + names.length - 1) % names.length]
      const after = names[(index + 1) % names.length]
      const hasInternalRightAngle = baseEdgePerpendicular(relations, names, [before, name]) && baseEdgePerpendicular(relations, names, [name, after])
      if (hasInternalRightAngle) {
        internalRightAngle = index
        break
      }
    }
    if (internalRightAngle > 0) {
      /**
       * **直角梯形底面**（2026-10-10 §3-F）：题面点名了**两个**底面上的直角，
       * 其中第二个在 **B** 处（`AB ⊥ BC`）。环首那条（`AB ⊥ AD`）已经由上面的判据要求过，
       * 于是 `AB` 被钉成 `AD` 与 `BC` 的**公垂线**，底面**闭式可构造**：
       * `A=(0,0)`、`B=(w,0)`、`C=(w,c)`、`D=(0,d)`（`c ≠ d` 才不是矩形）。
       *
       * 所以原先那句"首批不做通用非线性求解"在这一支上**不成立** —— 拒绝的理由
       *（"矩形是比题面更强的假设"）本身没错，错的是把它当成了只能拒的情形：
       * 这里能造出一个**只满足题面、不额外加直角**的图形，而且核验器查得了它
       *（`perpendicular` / `parallel` 都在既有判据里）。
       *
       * 三种输入各有各的正确答案：
       * - 只点这两条垂直 ⇒ 直角梯形（`AD ∥ BC` 是**推论**，不是我们额外加的假设）；
       * - 另外点名了 `BC ∥ AD` ⇒ 同上（与推论一致）；
       * - 另外点名了 `AB ∥ DC` ⇒ 四个角都是直角，**那就是矩形**，按矩形造（`c = d`）。
       *
       * **其余内部直角（在 C 或 D 处）仍旧拒绝**：配上环首直角，它们推出来的就是矩形，
       * 而题面没说那件事。
       */
      if (internalRightAngle === 1) {
        const third = names[2]!
        const fourth = names[3]!
        const statedOtherPair = baseEdgeParallel(relations, names, [first, second], [third, fourth])
        const statedDiagonal = statedLength(relations, [third, fourth])
        if (statedDiagonal.kind === "value") {
          return reject(
            "unsupported-base-shape",
            `底面点名了 ${third}${fourth} 的长度：它在直角梯形里由 ${first}${second}、${fourth}${first}、${second}${third} 决定（联立关系），本层不做这个求解。`,
            [...names]
          )
        }
        const statedOther = statedLength(relations, [second, third])
        if (statedOther.kind === "invalid") return statedOther.rejection
        const otherStated = statedOther.kind === "value" ? statedOther.stated : null
        /**
         * 与 `AD` 平行的 `BC` 取多长：
         * - 题面另外点名了 `AB ∥ DC` ⇒ 底面是矩形 ⇒ `c = d`（此时 `AD` 与 `BC` 必须一致，
         *   题面给了两个不同的长度就是**自相矛盾**，如实拒绝而不是挑一个）；
         * - 否则取**与 `AD` 不等**的代表值 —— 相等就不是梯形而是矩形，那是题面没说的额外特殊性
         *  （与候选池"两条自由底边不许取相等"同一条账）。
         */
        const other = statedOtherPair
          ? (otherStated && Math.abs(otherStated.value - depth.value) > 1e-12
            ? null // 落在下面统一拒绝：题面说自己矛盾了
            : { value: depth.value })
          : freeLength(otherStated, depth, 1)
        if (other === null) {
          return reject(
            "unsupported-base-shape",
            `底面同时点名了「${first}${second} ⊥ ${first}${third}」与「${second}${third} ⊥ ${first}${second}」，又说 ${first}${second} ∥ ${third}${fourth}` +
            `（那把底面推成矩形），可 ${names[3]}${first} 与 ${second}${third} 的长度给得不一样 —— 题面自相矛盾，不替它挑一个。`,
            [...names]
          )
        }
        if (!(other.value > 0)) return reject("degenerate-base", "底面自由边长必须为有限正数。", [...names])
        const freeValues: string[] = []
        if (!widthStated) freeValues.push(`底面边长 ${first}${second} = ${formatNumber(width.value)}（系统自选）`)
        if (!depthStated) freeValues.push(`底面边长 ${fourth}${first} = ${formatNumber(depth.value)}（系统自选）`)
        if (!otherStated) freeValues.push(`底面边长 ${second}${third} = ${formatNumber(other.value)}（系统自选）`)
        const shape = statedOtherPair ? "矩形" : "直角梯形"
        const because = statedOtherPair
          ? `题面点名了 ${first}${second} ∥ ${third}${fourth}，与两条垂直合起来就是矩形。`
          : `${first}${second} ⊥ ${first}${third} 且 ${first}${second} ⊥ ${second}${third} ⇒ ${fourth}${first} ∥ ${second}${third}（题面的推论，不是额外假设）；` +
            `${fourth}${first} 与 ${second}${third} 的长度不同（相等就成了矩形 —— 题面没说）。`
        return {
          status: "ok",
          polygon: [
            { x: 0, y: 0, z: 0 },
            { x: width.value, y: 0, z: 0 },
            { x: width.value, y: other.value, z: 0 },
            { x: 0, y: depth.value, z: 0 }
          ],
          freeValues,
          assumptions: [`底面 ${names.join("")} 取**${shape}**：${because}`]
        }
      }
      return reject(
        "unsupported-base-shape",
        `底面在 ${names[internalRightAngle]} 处另有一个点名直角：只有「${second} 处直角」那一支（直角梯形／矩形）能闭式构造，` +
        `在 ${names[2]} / ${names[3]} 处点直角配上环首直角会把底面推成矩形 —— 那是题面没说的特殊性，首批按更强的假设处理：拒绝。`,
        [...names]
      )
    }
    assumptions.push(`底面 ${names.join("")} 取矩形：${first}${second} ⊥ ${first}${third}，对边平行（第一批支持的标准底面）。`)
    points.push(
      { x: 0, y: 0, z: 0 },
      { x: width.value, y: 0, z: 0 },
      { x: width.value, y: depth.value, z: 0 },
      { x: 0, y: depth.value, z: 0 }
    )
  } else {
    assumptions.push(`底面 ${names.join("")} 取直角三角形：${first}${second} ⊥ ${first}${third}（第一批支持的标准底面）。`)
    points.push({ x: 0, y: 0, z: 0 }, { x: width.value, y: 0, z: 0 }, { x: 0, y: depth.value, z: 0 })
  }
  return { status: "ok", polygon: points, freeValues, assumptions }
}
