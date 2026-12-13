import { distanceVector3, type Vector3 } from "../geometry3d"
import { hasSelfIntersectingPolygon } from "../solid-builders"
import { candidateResiduals } from "./residuals"
import { type WitnessRelation, type PlanarFigureConstructRequest, type WitnessConstructResult } from "./witnessTypes"
import {
  validateNames,
  rejectFromDiagnostics,
  reject,
  isFiniteVector,
  formatNumber,
  statedLength,
  segmentOf,
  interpretValue
} from "./candidateAssembly"
import { interiorAngleDegrees } from "./apexHeightSolver"

const PLANAR_METRIC_TOLERANCE = 1e-9

/**
 * 平面构造里**角的容差**（度）。
 *
 * 核验器用的是 `1e-3` 度（`diagramVerification` 的 `ANGLE_TOLERANCE_DEGREES`）。
 * 构造器这一关取 `1e-6` —— 比核验器更严：**回代通过 ⇒ 核验器也会通过**，
 * 而不是反过来让构造器放行一个核验器要拒的坐标。
 */
const PLANAR_ANGLE_TOLERANCE_DEGREES = 1e-6

/** 多解组合的上限：`±` 两支逐点展开，环再长也不该出现组合爆炸；到顶即停，不静默截断。 */
const PLANAR_MAX_PLACEMENTS = 64

/** 一个点名在 `z = 0` 上的位置。平面构造全程只用两个分量，第三个恒为 `0`。 */
interface PlanarPosition {
  x: number
  y: number
}

/**
 * **一次"落位"的规则**：把某个还没定出位置的点名定出来。两种来源（设计 §4 的"能闭式解的就闭式解"）：
 *
 * 1. `angle`：顶点处**点名的角** + 一条定长边 —— 把 `point` 放在与 `reference` 成 `degrees` 的方向上；
 * 2. `distances`：到两个**已落位**点的定长 —— 两圆交点。
 *
 * 角的两支给出的是**同一个无向角**（`∠` 是 `(0°,180°)` 的内部角），所以"取哪一支"不能靠角本身判，
 * 只能靠**逐条回代 + 不许自交**判 —— 见 `constructPlanarWitness`。
 */
type PlanarPlacementRule =
  | { kind: "angle"; point: string; vertex: string; reference: string; degrees: number; distance: number }
  | { kind: "distances"; point: string; first: string; firstDistance: number; second: string; secondDistance: number }
  /**
   * **SSA：角给方向、另一条到已定点的定长给距离**（Task 11，2026-10-12）。
   *
   * `AB=8，∠BAC=30°，BC=4` 这种"两边一对角、角不在两边之间"的题面：
   * 角只给出一条**射线**，而 `BC` 给一个**圆** —— 射线与圆相交**最多两解**。
   * 这正是调研 §3.2 那句"多解与边界是常态"在构造侧的落点。
   *
   * 在这条规则之前，这一层只会"角 + **那条臂**的定长"或"两条到已定点的定长"，
   * 于是 SSA 被报成 `underdetermined-planar`（"缺一条定长 AC"）——
   * **那句话是假话**：AC 由另外三条算得出来。
   */
  | { kind: "ray-circle"; point: string; vertex: string; reference: string; degrees: number; center: string; radius: number }

/** 定长边的键（与 `statedLength` 的 `sameSegment` 同一口径：顺序无关）。 */
function planarSegmentKey(first: string, second: string): string {
  return [first, second].sort().join("|")
}

/**
 * **由度量条件构造平面图形**（乙案 Task 3A / 设计 §4）。
 *
 * 读数在先（Task 0 的探针实测）：那句题面的五条条件按"先放 `A` 在原点、`AB` 沿 `x` 轴，
 * 再定 `D`、再定 `C`"的顺序闭式解出，逐条回代全过；`C` 由 `∠ADC=90°` 与 `CD=3` 定出**两个**解，
 * 只有 `(9, √3)` 不自交。所以这一支的规则是：
 *
 * 1. **先定形、再落位**：`A` 在原点、`AB` 沿 `+x`（坐标系的规范取法，不改变图形）；
 * 2. 之后**逐点**用 `PlanarPlacementRule` 的两条规则定出来，每条多解就**分支**；
 * 3. 每一条走到底的组合都要**按最终坐标逐条回代**（题面条件一条都不许漏）——
 *    "构造出来了" ≠ "满足题设"，构造器这一关只做自检，权威判据仍是统一核验器；
 * 4. 回代通过的组合里**只有不自交的**才可用（除相邻边外不许有边相交）—— 这正是那句题面里
 *    `C` 两个解的取舍判据（设计 §4 实测：恰好留下一个）；
 * 5. 仍有多组时取**第一组**，并把"有几组"写进 `assumptions`，不静默挑一个。
 *
 * **明确不做**（设计 §9 的红线）：不引入通用非线性求解器；闭式拿不到的条件一律**如实拒绝**，
 * 不猜一个形状出来。
 */
export function constructPlanarWitness(request: PlanarFigureConstructRequest): WitnessConstructResult {
  const ring = validateNames(request.base, "图形")
  if (ring.status === "rejected") return ring
  if (!Array.isArray(request.relations)) return reject("invalid-input", "平面图形请求的 relations 必须是数组。", ring.names)
  const names = ring.names

  /**
   * **只收三类条件**（定长边、点名的角、面积）。其余（平行 / 垂直 / 等长 / 二面角…）
   * 本层**还没有对应的构造** —— 如实说"这一族还没有构造器"、**列出它认得哪几类**，
   * 而不是收下之后当它不存在（设计 §5 的第三种成因）。
   *
   * **面积是 Task 11 加进来的第三类**（2026-10-12）：它在构造里的作用是
   * "把一条自由的臂定下来"（见 `planarRuleFromArea`），所以它**有**构造器，不该再被这一关拒掉。
   */
  const unsupported = request.relations.find((relation) => relation.kind !== "segment-length" && relation.kind !== "planarAngle" && relation.kind !== "area")
  if (unsupported !== undefined) {
    return reject(
      "unsupported-planar-condition",
      `平面图形：条件「${planarConditionName(unsupported)}」这一族还没有构造器 —— 它目前只认得三类条件：定长（形如 AB=8）、点名的角（形如 ∠BAD=30°）与面积（形如 △ABC 的面积为 6）。请改用这几类条件，或换一条能表达它的路径。`,
      [...names]
    )
  }
  /** 环外的点名不进这一族：环是这一族的形状本身，环外的点属于别的阶段（例如折）。 */
  for (const relation of request.relations) {
    const targets: readonly string[] = relation.kind === "segment-length" ? relation.segments.flat() : relation.kind === "planarAngle" ? [...relation.targets] : []
    const outside = targets.find((name) => !names.includes(name))
    if (outside !== undefined) {
      return reject("unsupported-angle-shape", `平面图形的条件里点名了环外的点 ${outside}：环外的点不属于这一族。`, [...names])
    }
  }
  /** 角的度数守卫：内部角必须落在 `(0°, 180°)`（两个端点都是退化）。 */
  for (const relation of request.relations) {
    if (relation.kind !== "planarAngle") continue
    const stated = interpretValue(relation.value, null)
    if (stated === null) return reject("unsupported-angle-shape", `点名的角 ${relation.targets.join("")} 没有可用的度数。`, [...names])
    if (!(stated.value > 0) || stated.value >= 180) {
      return reject("degenerate-base", `点名的角 ${relation.targets.join("")} 是 ${formatNumber(stated.value)}°：内部角必须在 0° 与 180° 之间（0 与 180 都是退化）。`, [...names])
    }
  }

  /**
   * **环首边必须由题面给定**：它是"先定形"那一步的尺度来源。没给就**不猜一个尺度** ——
   * 那会让"题面没说"悄悄变成一个系统自选的数，而用户看不见（与 `freeScalars` 为空的理由同源）。
   */
  const start = names[0]!
  const second = names[1]!
  const firstEdge = statedLength(request.relations, [start, second])
  if (firstEdge.kind === "invalid") return firstEdge.rejection
  if (firstEdge.kind !== "value" || !(firstEdge.stated.value > 0)) {
    return reject("unsupported-base-shape", `平面图形的环首边 ${start}${second} 没有给定长度：这一支不猜尺度。`, [...names])
  }
  const initial = new Map<string, PlanarPosition>([
    [start, { x: 0, y: 0 }],
    [second, { x: firstEdge.stated.value, y: 0 }]
  ])

  /**
   * **分支枚举**：逐点用 `planarNextStep` 找一条能把下一个点定出来的规则，多解就展开。
   * 先序展开、选项按"正转在前"排，所以**同一份输入永远得到同一个顺序**（确定性）。
   *
   * 两种走不下去的形态**分开记**（Task 4 的失败三分靠它）：
   * - 这个点**一条规则都用不上** ⇒ 条件不足以定形（欠定）；
   * - 有规则但**一个解都没有**（两条定长的两个圆不相交）⇒ 这几条条件不可能同时成立（矛盾）。
   */
  const placements: Array<Map<string, PlanarPosition>> = []
  const stalled: Array<Map<string, PlanarPosition>> = []
  let blockedWithoutSolution = 0
  const walk = (positions: Map<string, PlanarPosition>): void => {
    if (placements.length >= PLANAR_MAX_PLACEMENTS) return
    const step = planarNextStep(positions, names, request.relations)
    if (step === null) {
      placements.push(new Map(positions))
      return
    }
    if (step.kind === "blocked") {
      if (step.hadRule) blockedWithoutSolution += 1
      if (stalled.length < 8) stalled.push(new Map(positions))
      return
    }
    for (const option of step.options) {
      const next = new Map(positions)
      next.set(step.rule.point, option)
      walk(next)
    }
  }
  walk(initial)

  if (placements.length === 0) {
    const conflict = planarDirectConflict(request.relations)
    if (conflict !== null) return reject("contradictory-planar", planarConflictMessage(conflict), [...names])
    if (blockedWithoutSolution > 0) {
      return reject(
        "contradictory-planar",
        `平面图形：按题面已点名的条件（两条定长、或一个角加一条定长）去解，顶点 ${names.filter((name) => !(stalled[0] ?? initial).has(name)).join("、")} 的位置解不出来 —— 这几条条件互相不可能同时成立。`,
        [...names]
      )
    }
    return reject("underdetermined-planar", planarUnderdeterminedMessage(stalled[0] ?? initial, names, request.relations), [...names])
  }

  /** **逐条回代**：用最终坐标逐条量一遍题面条件，一条对不上就不要这一组。 */
  const consistent = placements.filter((positions) => planarRelationsHold(positions, names, request.relations))
  if (consistent.length === 0) {
    const conflict = planarDirectConflict(request.relations)
    if (conflict !== null) return reject("contradictory-planar", planarConflictMessage(conflict, placements[0]), [...names])
    return reject("contradictory-planar", planarResidualMessage(placements[0]!, names, request.relations), [...names])
  }

  /**
   * **不许自交**（设计 §4）：`C` 的两个解里只有一个不自交，而两个解都满足那五条条件 ——
   * 所以这一条判据是真在起作用的那一条，不是装饰。判据与 `buildFromPoints` 对每个面环用的
   * 是**同一个** `hasSelfIntersectingPolygon`：各写一份就会"构造器说不自交、拓扑检查说自交"。
   */
  const simple = consistent.filter((positions) => !hasSelfIntersectingPolygon(names.map((name) => planarPoint3(positions, name))))
  if (simple.length === 0) {
    return reject("degenerate-base", `平面图形：满足全部条件的 ${consistent.length} 组坐标都是自交的多边形（除相邻边外还有边相交），这一支取不到可用的图形。`, [...names])
  }

  const chosen = simple[0]!
  const points = names.map((name) => planarPoint3(chosen, name))
  const assumptions = [
    `平面图形 ${names.join("")} 的坐标由题面条件构造：${start} 取在原点、${start}${second} 沿 +x 轴（这两条是坐标系的规范取法，不改变图形）。`,
    `第一个由角定出的顶点取**正转**那一侧；镜像的那一支与它全等，取哪一侧是坐标约定。`
  ]
  if (simple.length > 1) assumptions.push(`满足全部条件的坐标有 ${simple.length} 组，系统取第一组（各组都满足题面，差别只在镜像 / 另一支）。`)
  if (consistent.length > simple.length) assumptions.push(`另有 ${consistent.length - simple.length} 组坐标也满足全部条件，但它们是自交多边形，已按「不许自交」排除。`)
  return assemblePlanarCandidate({ ringNames: names, points, freeValues: [], assumptions })
}

/** 平面位置 → 空间点（`z = 0`）。平面这一族全程在同一个平面上，所以只有一个入口做这件事。 */
function planarPoint3(positions: ReadonlyMap<string, PlanarPosition>, name: string): Vector3 {
  const position = positions.get(name)
  return { x: position?.x ?? Number.NaN, y: position?.y ?? Number.NaN, z: 0 }
}

/**
 * **下一步怎么走**：环顺序找第一个"能用规则定出来"的点。
 *
 * 三种结局：
 * - `step`：定得出来（可能多解）；
 * - `blocked` 且 `hadRule`：**有规则但一个解都没有**（两条定长的两个圆不相交）⇒ 这几条条件不可能同时成立；
 * - `blocked` 且没有规则：这个点没有任何条件能定出来 ⇒ 条件不足以定形。
 *
 * 顺序是刻意的：**环顺序**决定先定哪个点，规则顺序（角优先、再到两段定长）决定用哪条 ——
 * 两处都固定，所以同一份条件永远得到同一个解。
 */
function planarNextStep(
  positions: ReadonlyMap<string, PlanarPosition>,
  names: readonly string[],
  relations: readonly WitnessRelation[]
): { kind: "step"; rule: PlanarPlacementRule; options: PlanarPosition[] } | { kind: "blocked"; hadRule: boolean } | null {
  /** `hadRule` 收在整个环上：只要**有一个**没定出的点"有规则但解不出来"，就是条件互相矛盾。 */
  let blockedHadRule = false
  for (const point of names) {
    if (positions.has(point)) continue
    let hadRule = false
    for (const rule of planarRulesFor(point, positions, relations)) {
      hadRule = true
      const options = planarRuleOptions(rule, positions)
      /** 一条规则无解**不挡**别的规则：由"有没有任何一条规则给得出解"决定能不能定出来。 */
      if (options.length > 0) return { kind: "step", rule, options }
    }
    /** 这个点定不出来**也不停**：环里别的点可能还能定（`D` 定完 `C` 才有条件，反之亦然）。 */
    if (hadRule) blockedHadRule = true
  }
  /** 全都落位了 ⇒ 这一步走完了（环里没有重复点名，所以"落位数 = 环长"就是全落位）。 */
  if (positions.size === names.length) return null
  return { kind: "blocked", hadRule: blockedHadRule }
}

/** 一个还没落位的点**能用的全部规则**（顺序固定：角优先，再到两段定长）。 */
function planarRulesFor(
  point: string,
  positions: ReadonlyMap<string, PlanarPosition>,
  relations: readonly WitnessRelation[]
): PlanarPlacementRule[] {
  const rules: PlanarPlacementRule[] = []
  const fromAngle = planarRuleFromAngle(point, positions, relations)
  if (fromAngle !== null) rules.push(fromAngle)
  /**
   * **面积排在角之后、两段定长之前**（Task 11）。顺序固定 ⇒ 同一份条件永远同一个解；
   * 而"面积那条给出的正是角那条缺的那个长度"，所以它在角之后恰好补上。
   */
  const fromArea = planarRuleFromArea(point, positions, relations)
  if (fromArea !== null) rules.push(fromArea)
  /**
   * **SSA 排在最后**（Task 11）：它是"角 + 别的点给的距离"，比前几条**弱** ——
   * 前几条能用时不该轮到它（顺序固定 ⇒ 同一份条件永远同一个解）。
   */
  const fromAngleAndDistance = planarRuleFromAngleAndDistance(point, positions, relations)
  if (fromAngleAndDistance !== null) rules.push(fromAngleAndDistance)
  const fromDistances = planarRuleFromDistances(point, positions, relations)
  if (fromDistances !== null) rules.push(fromDistances)
  return rules
}

/** 规则之一：顶点处**点名的角**（另一条臂已落位）+ 一条**定长**边。两支解，见 `planarRuleOptions`。 */
function planarRuleFromAngle(
  point: string,
  positions: ReadonlyMap<string, PlanarPosition>,
  relations: readonly WitnessRelation[]
): PlanarPlacementRule | null {
  for (const relation of relations) {
    if (relation.kind !== "planarAngle" || relation.targets.length !== 3) continue
    const [first, vertex, third] = relation.targets as [string, string, string]
    if (!positions.has(vertex)) continue
    const reference = first === point ? third : third === point ? first : null
    if (reference === null || !positions.has(reference)) continue
    const stated = interpretValue(relation.value, null)
    if (stated === null) continue
    const distance = statedLength(relations, [vertex, point])
    if (distance.kind !== "value" || !(distance.stated.value > 0)) continue
    return { kind: "angle", point, vertex, reference, degrees: stated.value, distance: distance.stated.value }
  }
  return null
}

/**
 * **规则之三：面积**（Task 11，2026-10-12）。
 *
 * `面积 = ½ · |底| · |臂| · sin(夹角)` ⇒ 已知底、已知夹角、已知面积时，**臂长唯一**：
 * `|臂| = 2·面积 / (|底| · sin(夹角))`。算出来的臂长与那个角正好是"角那一支规则"要的两样东西，
 * 所以这里**返回一条角规则**（`kind: "angle"`），而不是另造一种规则形状 ——
 * 形状只有一种，判据才不会分叉（本仓反复吃亏的那件事）。
 *
 * **为什么需要它**：题面常写"两边一角 + 面积"，而面积那一条其实**把第三条边定死了**；
 * 没有这条规则时那个点会被判成 `underdetermined-planar`（欠定），而题面给的信息明明够。
 *
 * 三处一致性检查都不省：面积与角必须说**同一只三角形**、顶点必须已落位、底不能是零长。
 */
function planarRuleFromArea(
  point: string,
  positions: ReadonlyMap<string, PlanarPosition>,
  relations: readonly WitnessRelation[]
): PlanarPlacementRule | null {
  for (const area of relations) {
    if (area.kind !== "area" || area.targets.length !== 3 || !area.targets.includes(point)) continue
    const statedArea = interpretValue(area.value, null)
    if (statedArea === null || !(statedArea.value > 0)) continue
    const others = area.targets.filter((name) => name !== point)
    if (others.length !== 2 || !others.every((name) => positions.has(name))) continue
    for (const angle of relations) {
      if (angle.kind !== "planarAngle" || angle.targets.length !== 3) continue
      const [armA, vertex, armB] = angle.targets as [string, string, string]
      // 顶点必须**已落位**（才谈得上以它量臂），而且不能就是待求的那个点。
      if (!positions.has(vertex) || vertex === point) continue
      const arms = [armA, armB]
      if (!arms.includes(point)) continue
      const reference = arms[0] === point ? arms[1]! : arms[0]!
      if (!positions.has(reference)) continue
      if (![point, vertex, reference].every((name) => area.targets.includes(name))) continue
      const statedAngle = interpretValue(angle.value, null)
      if (statedAngle === null) continue
      const base = Math.hypot(positions.get(vertex)!.x - positions.get(reference)!.x, positions.get(vertex)!.y - positions.get(reference)!.y)
      const sine = Math.abs(Math.sin((statedAngle.value * Math.PI) / 180))
      if (!(base > 1e-12) || !(sine > 1e-12)) continue
      const distance = (2 * statedArea.value) / (base * sine)
      if (!(distance > 0) || !Number.isFinite(distance)) continue
      return { kind: "angle", point, vertex, reference, degrees: statedAngle.value, distance }
    }
  }
  return null
}

/**
 * **规则之四：SSA（角 + 另一条到已定点的定长）**（Task 11，2026-10-12）。
 *
 * 两条前提都不省：
 * - 角那条臂的**定长必须没有** —— 有的话规则二已经给出唯一解，轮不到这一条（顺序即判据）；
 * - 距离必须来自**另一个已落位点**（不是角的顶点，那又变成规则二）。
 *
 * 满足时就交给 `ray-circle`：射线与圆相交 ⇒ 0 / 1 / 2 个解，多解**照实分支**
 *（核验器随后会逐条量，选中的那一支必须自己满足全部题设）。
 */
function planarRuleFromAngleAndDistance(
  point: string,
  positions: ReadonlyMap<string, PlanarPosition>,
  relations: readonly WitnessRelation[]
): PlanarPlacementRule | null {
  for (const angle of relations) {
    if (angle.kind !== "planarAngle" || angle.targets.length !== 3) continue
    const [armA, vertex, armB] = angle.targets as [string, string, string]
    if (!positions.has(vertex) || vertex === point) continue
    const arms = [armA, armB]
    if (!arms.includes(point)) continue
    const reference = arms[0] === point ? arms[1]! : arms[0]!
    if (!positions.has(reference)) continue
    // 角那条臂已经有定长 ⇒ 规则二管，这一条不抢。
    if (statedLength(relations, [vertex, point]).kind === "value") continue
    const statedAngle = interpretValue(angle.value, null)
    if (statedAngle === null) continue
    for (const other of relations) {
      if (other.kind !== "segment-length") continue
      for (const segment of other.segments) {
        const pair = segmentOf(segment)
        if (pair === null) continue
        const center = pair[0] === point ? pair[1] : pair[1] === point ? pair[0] : null
        // 端点就是角的顶点 ⇒ 那是规则二（角 + 那条臂），不是 SSA。
        if (center === null || center === vertex || !positions.has(center)) continue
        const stated = interpretValue(other.value, null)
        if (stated === null || !(stated.value > 0)) continue
        return { kind: "ray-circle", point, vertex, reference, degrees: statedAngle.value, center, radius: stated.value }
      }
    }
  }
  return null
}

/** 规则之二：到两个**已落位**点的定长（两圆交点）。 */function planarRuleFromDistances(
  point: string,
  positions: ReadonlyMap<string, PlanarPosition>,
  relations: readonly WitnessRelation[]
): PlanarPlacementRule | null {
  const anchored: Array<{ name: string; distance: number }> = []
  for (const relation of relations) {
    if (relation.kind !== "segment-length") continue
    for (const segment of relation.segments) {
      const pair = segmentOf(segment)
      if (pair === null) continue
      const other = pair[0] === point ? pair[1] : pair[1] === point ? pair[0] : null
      if (other === null || !positions.has(other)) continue
      if (anchored.some((entry) => entry.name === other)) continue
      const stated = interpretValue(relation.value, null)
      if (stated === null || !(stated.value > 0)) continue
      anchored.push({ name: other, distance: stated.value })
      if (anchored.length === 2) {
        return {
          kind: "distances",
          point,
          first: anchored[0]!.name,
          firstDistance: anchored[0]!.distance,
          second: anchored[1]!.name,
          secondDistance: anchored[1]!.distance
        }
      }
    }
  }
  return null
}

/**
 * 一条规则的**解**：0 个（解不出）、1 个（相切 / 唯一）、2 个（两支）。
 *
 * 角那一支的两解是**同一个无向角**的两侧；定长那一支的两解是两个圆的交点。
 * 顺序固定（正转在前 / 正向在前），确定性由它保证。
 */
function planarRuleOptions(rule: PlanarPlacementRule, positions: ReadonlyMap<string, PlanarPosition>): PlanarPosition[] {
  if (rule.kind === "distances") {
    return circleIntersections(positions.get(rule.first)!, rule.firstDistance, positions.get(rule.second)!, rule.secondDistance)
  }
  /**
   * **SSA：射线 ∩ 圆**（Task 11）。方向与角那一支**同一套取法**（`±degrees`，正转在前），
   * 所以两条规则的"两支"顺序口径一致，确定性不会被这条破坏。
   *
   * 圆与射线的交点：把圆心投到射线上得 `projection`，垂距平方 `perp²`，
   * 则 `t = projection ± √(r² − perp²)`，只取 `t > 0`（**射线**，不是整条直线）。
   */
  if (rule.kind === "ray-circle") {
    const vertex = positions.get(rule.vertex)!
    const reference = positions.get(rule.reference)!
    const center = positions.get(rule.center)!
    const along = { x: reference.x - vertex.x, y: reference.y - vertex.y }
    const span = Math.hypot(along.x, along.y)
    if (!(span > 0)) return []
    const base = { x: along.x / span, y: along.y / span }
    const radians = (rule.degrees * Math.PI) / 180
    const scale = Math.max(1, rule.radius)
    const solutions: PlanarPosition[] = []
    for (const sign of [1, -1]) {
      const cosine = Math.cos(sign * radians)
      const sine = Math.sin(sign * radians)
      const unit = { x: base.x * cosine - base.y * sine, y: base.x * sine + base.y * cosine }
      const toCenter = { x: center.x - vertex.x, y: center.y - vertex.y }
      const projection = toCenter.x * unit.x + toCenter.y * unit.y
      const perpendicularSquared = toCenter.x * toCenter.x + toCenter.y * toCenter.y - projection * projection
      const remaining = rule.radius * rule.radius - perpendicularSquared
      if (remaining < -PLANAR_METRIC_TOLERANCE * scale * scale) continue
      const offset = Math.sqrt(Math.max(0, remaining))
      for (const distance of [projection - offset, projection + offset]) {
        if (!(distance > PLANAR_METRIC_TOLERANCE * scale)) continue
        const candidate = { x: vertex.x + distance * unit.x, y: vertex.y + distance * unit.y }
        // 两个方向可能落到同一点（角为 0 的退化情形）—— 去重，免得报出"两解"其实是同一个。
        if (solutions.some((entry) => Math.hypot(entry.x - candidate.x, entry.y - candidate.y) <= 1e-9 * scale)) continue
        solutions.push(candidate)
      }
    }
    return solutions
  }
  const vertex = positions.get(rule.vertex)!
  const reference = positions.get(rule.reference)!
  const along = { x: reference.x - vertex.x, y: reference.y - vertex.y }
  const span = Math.hypot(along.x, along.y)
  if (!(span > 0)) return []
  const unit = { x: along.x / span, y: along.y / span }
  const radians = (rule.degrees * Math.PI) / 180
  return [1, -1].map((sign) => {
    const cosine = Math.cos(sign * radians)
    const sine = Math.sin(sign * radians)
    return {
      x: vertex.x + rule.distance * (unit.x * cosine - unit.y * sine),
      y: vertex.y + rule.distance * (unit.x * sine + unit.y * cosine)
    }
  })
}

/** 两圆交点（`z = 0` 平面内）：相离 / 内含 ⇒ 0 个，相切 ⇒ 1 个，相交 ⇒ 2 个。 */
function circleIntersections(first: PlanarPosition, firstDistance: number, second: PlanarPosition, secondDistance: number): PlanarPosition[] {
  const along = { x: second.x - first.x, y: second.y - first.y }
  const span = Math.hypot(along.x, along.y)
  if (!(span > 0)) return []
  const coordinate = (firstDistance * firstDistance - secondDistance * secondDistance + span * span) / (2 * span)
  const heightSquared = firstDistance * firstDistance - coordinate * coordinate
  const tolerance = PLANAR_METRIC_TOLERANCE * Math.max(1, firstDistance * firstDistance)
  if (heightSquared < -tolerance) return []
  const height = Math.sqrt(Math.max(0, heightSquared))
  const unit = { x: along.x / span, y: along.y / span }
  const foot = { x: first.x + coordinate * unit.x, y: first.y + coordinate * unit.y }
  if (height <= PLANAR_METRIC_TOLERANCE * Math.max(1, firstDistance)) return [foot]
  const perpendicular = { x: -unit.y, y: unit.x }
  return [
    { x: foot.x + height * perpendicular.x, y: foot.y + height * perpendicular.y },
    { x: foot.x - height * perpendicular.x, y: foot.y - height * perpendicular.y }
  ]
}

/**
 * **逐条回代**：题面条件一条都不许漏地量一遍（用**最终坐标**，不是构造过程中的中间量）。
 *
 * 角用的是 `interiorAngleDegrees` —— 与统一核验器的 `planarAngle` 判据**同一条规则**
 * （同一个 `acos` 口径）。各写一份就会出现"构造器说成立、核验器说不是"。
 */
function planarRelationsHold(
  positions: ReadonlyMap<string, PlanarPosition>,
  names: readonly string[],
  relations: readonly WitnessRelation[]
): boolean {
  const scale = Math.max(1, ...names.map((name) => Math.hypot(positions.get(name)?.x ?? 0, positions.get(name)?.y ?? 0)))
  for (const relation of relations) {
    if (relation.kind === "segment-length") {
      const stated = interpretValue(relation.value, null)
      if (stated === null) continue
      for (const segment of relation.segments) {
        const pair = segmentOf(segment)
        if (pair === null) continue
        const actual = distanceVector3(planarPoint3(positions, pair[0]), planarPoint3(positions, pair[1]))
        if (Math.abs(actual - stated.value) > PLANAR_METRIC_TOLERANCE * Math.max(1, stated.value, scale)) return false
      }
      continue
    }
    if (relation.kind === "planarAngle" && relation.targets.length === 3) {
      const stated = interpretValue(relation.value, null)
      if (stated === null) continue
      const [first, vertex, third] = relation.targets as [string, string, string]
      const actual = interiorAngleDegrees(planarPoint3(positions, vertex), planarPoint3(positions, first), planarPoint3(positions, third))
      if (actual === null || Math.abs(actual - stated.value) > PLANAR_ANGLE_TOLERANCE_DEGREES) return false
    }
  }
  return true
}

/**
 * **条件的人话名字**：`unsupported` 那条文案要给用户看的是「二面角」，不是 `dihedral`。
 *
 * 机器词留给 `code`（调用方按码分流），面向用户的那一句必须是题面里认得出的说法 ——
 * 把 `dihedral` 原样印给用户，等于让他去猜我们的词表。
 *
 * 写成 `Record<WitnessRelation["kind"], string>` 是刻意的：**加一种条件就必须在这里给个名字**，
 * 漏掉编译期就红（`if` 链的尾巴只能写一句永远到不了的兜底，那种漏是查不出来的）。
 */
const PLANAR_CONDITION_NAMES: Record<WitnessRelation["kind"], string> = {
  "segment-length": "定长",
  planarAngle: "点名的角",
  perpendicular: "垂直",
  parallel: "平行",
  "equal-length": "等长",
  dihedral: "二面角",
  /** Task 11：面积的"写出来的样子"是「△ABC 的面积」—— 与题面同一套字形。 */
  area: "面积",
  /** T5：这两档是**点名的辅助点**，不是平面图形能解的约束（`constructPlanarWitness` 不收）。 */
  midpoint: "中点",
  "point-on-segment": "棱上点"
}

function planarConditionName(relation: WitnessRelation): string {
  return PLANAR_CONDITION_NAMES[relation.kind]
}

/** 一条条件**写出来的样子**（与题面同一套字形）：`AB`、`∠ADC`。给用户看的文案用它。 */
function planarWrittenForm(relation: WitnessRelation): string {
  if (relation.kind === "planarAngle") return `∠${relation.targets.join("")}`
  if (relation.kind === "dihedral") return "二面角"
  if (relation.kind === "area") return `△${relation.targets.join("")} 的面积`
  if (relation.kind === "midpoint" || relation.kind === "point-on-segment") return relation.targets.join("")
  return relation.segments.map((segment) => (segment.length >= 2 ? `${segment[0]}${segment[1]}` : segment.join(""))).join("、")
}

/** 两条条件的**直接冲突**（同一件事被给了两个值）：找到第一对就返回，附上可复测的那一条。 */
interface PlanarDirectConflict {
  message: string
  /** 可用来给出"实测"的那一条角（哪两条冲突时才有）。 */
  angle?: { first: string; vertex: string; third: string }
}

/**
 * **不用构造就能断定的冲突**：同一个角 / 同一条边被题面给了两个不同的值。
 *
 * 与 `witnessSearch.ts` 的 `findContradiction` 同一条纪律：**只说得出证据的那些** ——
 * 说不清的留给"逐条回代"，绝不把"我没解出来"升级成"题面自相矛盾"。
 */
function planarDirectConflict(relations: readonly WitnessRelation[]): PlanarDirectConflict | null {
  const angles = new Map<string, { written: string; value: number }>()
  for (const relation of relations) {
    if (relation.kind !== "planarAngle" || relation.targets.length !== 3) continue
    const stated = interpretValue(relation.value, null)
    if (stated === null) continue
    const [first, vertex, third] = relation.targets as [string, string, string]
    const seen = angles.get(`${vertex}|${[first, third].sort().join("|")}`)
    if (seen === undefined) {
      angles.set(`${vertex}|${[first, third].sort().join("|")}`, { written: planarWrittenForm(relation), value: stated.value })
      continue
    }
    if (Math.abs(seen.value - stated.value) > PLANAR_ANGLE_TOLERANCE_DEGREES) {
      const delta = Math.abs(seen.value - stated.value)
      return {
        message: `平面图形：题面同时点名了 ${seen.written} = ${formatNumber(seen.value)}° 与 ${planarWrittenForm(relation)} = ${formatNumber(stated.value)}°（差 ${formatNumber(delta)}°）—— 同一个角不可能同时等于两个值，这两条自相矛盾。`,
        angle: { first, vertex, third }
      }
    }
  }
  const lengths = new Map<string, { written: string; value: number }>()
  for (const relation of relations) {
    if (relation.kind !== "segment-length") continue
    const stated = interpretValue(relation.value, null)
    if (stated === null) continue
    for (const segment of relation.segments) {
      const pair = segmentOf(segment)
      if (pair === null) continue
      const key = planarSegmentKey(pair[0], pair[1])
      const seen = lengths.get(key)
      if (seen === undefined) {
        lengths.set(key, { written: planarWrittenForm(relation), value: stated.value })
        continue
      }
      if (Math.abs(seen.value - stated.value) > PLANAR_METRIC_TOLERANCE * Math.max(1, stated.value)) {
        const delta = Math.abs(seen.value - stated.value)
        return { message: `平面图形：题面同时点名了 ${seen.written} = ${formatNumber(seen.value)} 与 ${planarWrittenForm(relation)} = ${formatNumber(stated.value)}（差 ${formatNumber(delta)}）—— 同一条线段不可能同时等于两个长度，这两条自相矛盾。` }
      }
    }
  }
  return null
}

/**
 * 冲突文案的**收尾**：能实测就补上实测值（设计 §5 那句"实测 90°，题面要求 60°"）。
 *
 * 实测值只在真的构造出了坐标时才给 —— 给不出就说给不出，不编一个。
 */
function planarConflictMessage(conflict: PlanarDirectConflict, sample?: ReadonlyMap<string, PlanarPosition>): string {
  if (conflict.angle === undefined || sample === undefined) return conflict.message
  const measured = interiorAngleDegrees(
    planarPoint3(sample, conflict.angle.vertex),
    planarPoint3(sample, conflict.angle.first),
    planarPoint3(sample, conflict.angle.third)
  )
  if (measured === null) return conflict.message
  return `${conflict.message}按其中一条构造出来的坐标上，∠${conflict.angle.first}${conflict.angle.vertex}${conflict.angle.third} 实测 ${formatNumber(measured)}°。`
}

/**
 * **欠定**的文案：说清**还缺哪一类条件**（缺定长 / 缺角），而不是"没找到"。
 *
 * 逐点给理由：这个点要么"有角但缺那条边长"，要么"只给了一条定长、缺第二个已定点或一个角"，
 * 要么"压根没有任何条件提到它"。三种都写成人话，用户照着补条件就能往下走。
 */
function planarUnderdeterminedMessage(
  positions: ReadonlyMap<string, PlanarPosition>,
  names: readonly string[],
  relations: readonly WitnessRelation[]
): string {
  const parts = names.filter((name) => !positions.has(name)).map((name) => `${name}：${planarMissingReason(name, positions, relations)}`)
  return `平面图形：条件不足以定形 —— ${parts.join("；")}。本层只做每条边、每个角都由题面钉死的情形。`
}

/** 一个还没定出来的点**缺什么**。 */
function planarMissingReason(point: string, positions: ReadonlyMap<string, PlanarPosition>, relations: readonly WitnessRelation[]): string {
  const missingLengths: string[] = []
  const unplaced: string[] = []
  for (const relation of relations) {
    if (relation.kind !== "planarAngle" || relation.targets.length !== 3) continue
    const [first, vertex, third] = relation.targets as [string, string, string]
    if (first !== point && third !== point) continue
    if (!positions.has(vertex)) {
      unplaced.push(vertex)
      continue
    }
    const other = first === point ? third : first
    if (!positions.has(other)) {
      unplaced.push(other)
      continue
    }
    if (statedLength(relations, [vertex, point]).kind !== "value") missingLengths.push(`${vertex}${point}`)
  }
  const anchored = relations.filter((relation) => relation.kind === "segment-length" && relation.segments.some((segment) => {
    const pair = segmentOf(segment)
    if (pair === null) return false
    return pair[0] === point ? positions.has(pair[1]) : pair[1] === point ? positions.has(pair[0]) : false
  })).length
  if (missingLengths.length > 0) return `角已经点名，但缺一条定长 ${missingLengths.join("、")}（定位它要么靠这条定长，要么靠另外一条到已定点的定长）`
  if (anchored === 1) return "只给了一条定长（到已经定出来的那个点），缺第二个已经定出来的点，或缺一个点名的角"
  if (anchored === 0 && unplaced.length > 0) return `相关点的位置本身还没有定出来（${[...new Set(unplaced)].join("、")}）`
  return "没有任何条件把它定出来（缺定长，或缺一个点名的角）"
}

/**
 * **逐条回代之后仍对不上**的文案：说出是**哪一条**、**实测多少**、**差多少**。
 *
 * 走到这里说明构造是**做完了**的（`placements` 非空），所以这不是"没找到" ——
 * 是这几条条件在平面上不可能同时成立。文案按这个口径写。
 */
function planarResidualMessage(positions: ReadonlyMap<string, PlanarPosition>, names: readonly string[], relations: readonly WitnessRelation[]): string {
  const lines: string[] = []
  for (const relation of relations) {
    if (relation.kind === "segment-length") {
      const stated = interpretValue(relation.value, null)
      if (stated === null) continue
      for (const segment of relation.segments) {
        const pair = segmentOf(segment)
        if (pair === null) continue
        const actual = distanceVector3(planarPoint3(positions, pair[0]), planarPoint3(positions, pair[1]))
        if (Math.abs(actual - stated.value) <= PLANAR_METRIC_TOLERANCE * Math.max(1, stated.value)) continue
        lines.push(`线段 ${pair[0]}${pair[1]} 实测 ${formatNumber(actual)}，题面要求 ${formatNumber(stated.value)}（差 ${formatNumber(Math.abs(actual - stated.value))}）`)
      }
      continue
    }
    if (relation.kind !== "planarAngle" || relation.targets.length !== 3) continue
    const stated = interpretValue(relation.value, null)
    if (stated === null) continue
    const [first, vertex, third] = relation.targets as [string, string, string]
    const actual = interiorAngleDegrees(planarPoint3(positions, vertex), planarPoint3(positions, first), planarPoint3(positions, third))
    if (actual === null || Math.abs(actual - stated.value) <= PLANAR_ANGLE_TOLERANCE_DEGREES) continue
    lines.push(`角 ∠${first}${vertex}${third} 实测 ${formatNumber(actual)}°，题面要求 ${formatNumber(stated.value)}°（差 ${formatNumber(Math.abs(actual - stated.value))}°）`)
  }
  const detail = lines.length > 0 ? `逐条回代的结果是：${lines.join("；")}。` : ""
  const leftover = names.filter((name) => !positions.has(name))
  const unfinished = leftover.length > 0 ? `另有顶点 ${leftover.join("、")} 没有被任何条件定出来。` : ""
  return `平面图形：这份条件在平面上不可能同时成立 —— ${detail}${unfinished}`
}

/**
 * **平面候选的组装与自检**（与 `assembleCandidate` 同一套纪律，只有一处不同）：
 * 面环**就是那只环本身**，只有一只 —— 平面图形是一只**开放**的多边形，不是多面体。
 *
 * 绕向不做归一化：平面片没有"朝外"这回事（`solid.create_face` 也不收绕向），
 * 手推一个只会凭空多出一个约定。形状 / 尺度自检走的仍是 `residuals.ts` 那一份。
 */
function assemblePlanarCandidate(input: {
  ringNames: readonly string[]
  points: readonly Vector3[]
  freeValues: string[]
  assumptions: string[]
}): WitnessConstructResult {
  const names = [...input.ringNames]
  const points = input.points.map((point) => ({ ...point }))
  if (names.length !== points.length) return reject("invalid-input", "构造出的顶点名与坐标数量不一致。", names)
  for (const point of points) {
    if (!isFiniteVector(point)) return reject("non-finite-value", "构造出的候选坐标里出现非有限数值。", names)
  }
  const faces = [names.map((_, index) => index)]
  const report = candidateResiduals({
    points,
    faces: faces.map((ring) => ({ indexes: ring })),
    source: input.freeValues.length > 0 ? "free-choice" : "stated"
  })
  if (!report.acceptable) return rejectFromDiagnostics(report.diagnostics, names)
  return {
    status: "candidate",
    witness: {
      points,
      names,
      /** 与 `assembleCandidate` 同一条：`points` / `faces` / `buildOrder` 永远共用同一套下标。 */
      buildOrder: names.map((_, index) => index),
      faces,
      freeValues: [...input.freeValues],
      assumptions: [...input.assumptions]
    }
  }
}
