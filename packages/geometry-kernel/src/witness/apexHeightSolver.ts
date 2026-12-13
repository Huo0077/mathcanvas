import {
  distanceVector3,
  dotVector3,
  lengthVector3,
  normalizeVector3,
  subtractVector3,
  type Vector3
} from "../geometry3d"
import { dihedralAngleDetail3 } from "../markers3d"
import {
  type WitnessRelation,
  type WitnessHeightSpec,
  type WitnessConstructRejection,
  DEGENERATE_TOLERANCE
} from "./witnessTypes"
import { reject, formatNumber, statedLength, interpretValue } from "./candidateAssembly"

export function deriveApexHeight(input: {
  apexName: string
  foot: string
  /** 垂足坐标：`foot` 可能是环顶点，也可能是底面上的派生点（T4）。 */
  footPoint: Vector3
  /** 底面环 + 派生点的已知坐标（按点名查）。 */
  knownPoints: ReadonlyMap<string, Vector3>
  heightSpec: WitnessHeightSpec
  relations: readonly WitnessRelation[]
  base: readonly Vector3[]
  baseNames: readonly string[]
}): { status: "ok"; value: number; note: string | null; assumed: boolean; derived: "none" | "lateral-edge" | "dihedral" | "planar-angle" } | WitnessConstructRejection {
  const { apexName, foot, base, baseNames } = input
  const at = (name: string): Vector3 | null => input.knownPoints.get(name) ?? null

  switch (input.heightSpec.kind) {
    case "free": {
      /**
       * **§3-F 阶段 B（B1）：题面点名了一个"顶点在环上、恰一条腿的另一个端点是本题顶点"的平面角**
       * （`∠PBA=60°`）时，先按那个角**有界求根**定高。
       *
       * 为什么放在 `free` 这一支：题面没给高时高本来就是个自由量，而这条角恰好**只含一个未知量**
       * （顶点在垂足正上方 ⇒ 位置由一个标量 `h` 决定）。题面**给了**高的时候不在这里动它 ——
       * 那时角是否成立由核验器如实判（构造期不做联立，见设计 §9）。
       */
      const fallback = interpretValue(input.heightSpec.value, 1)
      if (!fallback || !(fallback.value > 0)) return reject("degenerate-height", "自由高必须是一个正数。", [apexName, foot])
      const angled = solveApexAngleHeight({ apexName, foot, base, baseNames, relations: input.relations, freeHeight: fallback.value })
      if (angled !== null) return angled
      return { status: "ok", value: fallback.value, note: `${apexName} 的高 = ${formatNumber(fallback.value)}（系统自选）`, assumed: true, derived: "none" }
    }
    case "fixed": {
      const fixed = interpretValue(input.heightSpec.value, null)
      if (!fixed) {
        return reject("non-finite-value", `高 ${String(input.heightSpec.value)} 不是有限数值。`, [apexName, foot])
      }
      if (!(fixed.value > 0)) {
        return reject("degenerate-height", `高 ${formatNumber(fixed.value)} 不是正数：柱体会退化成平片。`, [apexName, foot])
      }
      return { status: "ok", value: fixed.value, note: null, assumed: false, derived: "none" }
    }
    case "lateral-edge": {
      const [first, second] = input.heightSpec.edge
      const given = interpretValue(input.heightSpec.length, null)
      if (!given || !(given.value > 0)) return reject("missing-height-reference", `侧棱 ${first}${second} 的长度不是有限正数。`, [first, second])
      const explicitLookup = statedLength(input.relations, [first, second])
      if (explicitLookup.kind === "invalid") return explicitLookup.rejection
      const explicit = explicitLookup.kind === "value" ? explicitLookup.stated : null
      const length = explicit && Math.abs(explicit.value - given.value) > DEGENERATE_TOLERANCE ? explicit : given
      /**
       * 侧棱的两个端点里，**一个是底面环上的点名顶点，另一个是顶点 `P`**。
       * 所以"水平距离"永远从**垂足**量起：垂足到另一个底面端点的距离。
       *（第一版写成"两个端点都在底面环上"，于是两个端点都取到垂足、水平距离恒为 0、`h` 直接等于棱长 —— 实测就是错的。）
       */
      const firstOnBase = baseNames.includes(first)
      const secondOnBase = baseNames.includes(second)
      /**
       * **派生点也算"已知点"**（T4）：`PO = √3` 的 `O` 不是环顶点，但它是本题解出来的
       * 底面派生点 —— 这条侧棱的两个端点分别是顶点 `P` 与垂足 `O`，水平距离为 0，
       * 于是 `h = √(L² − 0) = L`。这与"环上垂足"那一路是同一个公式，不分叉。
       */
      const firstKnown = firstOnBase || input.knownPoints.has(first)
      const secondKnown = secondOnBase || input.knownPoints.has(second)
      if (firstKnown === secondKnown) {
        return reject(
          "missing-height-reference",
          `侧棱 ${first}${second} 的两个端点里应恰有一个在底面上（另一个是顶点 ${apexName}）。`,
          [first, second]
        )
      }
      /**
       * 异侧的那个端点**必须是本题点名的顶点**（复核 round 1 Minor 10）：早先只断言
       * "恰有一个端点在底面上"，于是 `edge: ["Q","B"]` 配 `apex: "P"` 会拿一条题面里
       * 并不存在的 `QB` 去算 `P` 的高 —— 文案提了顶点名，却没有一处检查它。
       */
      const apexEndpoint = firstOnBase ? second : first
      if (apexEndpoint !== apexName) {
        return reject(
          "missing-height-reference",
          `侧棱 ${first}${second} 的异侧端点是 ${apexEndpoint}，但本题的顶点是 ${apexName}：无法用它确定顶点的高。`,
          [first, second, apexName]
        )
      }
      const horizontal = distanceVector3(input.footPoint, at(firstOnBase ? first : second) as Vector3)
      const squared = length.value * length.value - horizontal * horizontal
      if (!(squared > 0)) {
        return reject(
          "degenerate-height",
          `侧棱 ${first}${second} 长 ${formatNumber(length.value)} 不大于它的水平投影 ${formatNumber(horizontal)}，顶点无处可放。`,
          [first, second]
        )
      }
      const value = Math.sqrt(squared)
      return { status: "ok", value, note: `高由侧棱 ${first}${second} = ${formatNumber(length.value)} 解析求出：h = √(L² − ${first}${second}_水平²) = ${formatNumber(value)}`, assumed: false, derived: "lateral-edge" }
    }
    case "dihedral": {
      // 先把 spec 取到 const：TS 在 `find` 的回调里不会保留 `input.heightSpec` 的判别收窄。
      const spec = input.heightSpec
      const relation = input.relations.find((candidate) => candidate.kind === "dihedral" && matchesAngleRelation(candidate, spec.angleRelation))
      if (!relation || relation.kind !== "dihedral") {
        return reject("missing-height-reference", `没有找到题面点名的二面角关系 ${spec.angleRelation}。`, [apexName, foot])
      }
      const degrees = interpretValue(spec.value ?? relation.value, null)
      if (!degrees || !(degrees.value > 0) || !(degrees.value < 180)) {
        return reject("degenerate-height", `二面角 ${spec.angleRelation} 不是 (0°, 180°) 内的有限值。`, [apexName, foot])
      }
      const planes = relation.segments.filter((plane) => Array.isArray(plane) && plane.length >= 3)
      if (planes.length < 2) return reject("missing-height-reference", `二面角 ${spec.angleRelation} 需要两个点名的三点平面。`, [apexName, foot])
      const hinge = sharedEdge(planes[0], planes[1]) ?? sharedEdge(planes[1], planes[0])
      const hingePoints = hinge?.map(at)
      if (!hinge || !hingePoints || hingePoints.some((point) => !point)) {
        return reject("missing-height-reference", `二面角 ${spec.angleRelation} 的两个平面没有共享的点名棱。`, [apexName, foot])
      }
      const hingeFoot = at(foot)
      if (!hingeFoot) return reject("missing-height-reference", `垂足 ${foot} 不是底面上的已知点。`, [foot])
      /**
       * 垂距只写进说明文字（让用户看懂"高是怎么来的"），**不再是判据**。
       *
       * 第一版拿它当解析式 `h = d·tanθ` 的输入，于是"垂距为 0 ⇒ 无解"被写成了硬守卫；
       * 但那个解析式本身就不对（见下面的求根说明），而且"垂足落在铰链上"并不意味着角度与高无关
       * —— 只要**顶点不在铰链上**（例如垂足取 B、铰链取 BD、另一个平面是 PBD），角度照样随高变化。
       * 现在由求根器判断有没有解：有解就接受，没有就结构化拒绝。
       */
      const distance = perpendicularDistanceToLine(hingeFoot, hingePoints[0] as Vector3, hingePoints[1] as Vector3)
      /**
       * **高度的求解方式：在 `h ∈ (0, H]` 上对内核自己的二面角度量做有界确定性扫描 + 二分。**
       *
       * 为什么不写死一个解析式：`h` 与"题面点名的两个平面之间的二面角"之间的关系不是
       * `h = d·tanθ` 那么简单 —— 它取决于顶点与底面各点落在铰链哪一侧、以及**用哪三个点点名那个面**
       *（同一几何、同一个平面，换一种记法就能量出补角）。第一版按 `h = d·tanθ` 直接给值，
       * 实测连"垂足不在铰链上"的简单例子都对不上（量出来是补角），于是"构造成功"与
       * "题面关系成立"被悄悄拆开了 —— 那正是本阶段最不能出的错。
       *
       * 所以这里改成：以**最终坐标**为目标函数，用内核同一个 `dihedralAngleDetail3` 求根，
       * 两种平面记法各试一次。**（2026-10-05 按实现改正：这句话是残留 —— 实际是**一次**度量。
       * `measureDihedralDegrees` 只调一次 `dihedralAngleDetail3`，而它的面内角由 `centroid(face)` 推出、
       * **与环序 / 参数顺序无关**，所以"把两种平面记法各试一次"那个守卫在 N2 就被判定为 **no-op 并删掉了**；
       * 注释里留着一句已不存在的行为，比没有注释更坏。）它仍然不是"通用非线性求解"（R18）：只有一个未知量、有界、
       * 固定步数、无 RNG，而且求的是**内核自己会承认的那个角**。求出来的高照样要由 2b 独立复核。
       */
      const height = solveDihedralHeight({
        baseNames,
        basePoints: base,
        apexName,
        footPoint: hingeFoot,
        planes: [planes[0], planes[1]],
        targetDegrees: degrees.value,
        scale: base.reduce((largest, point) => Math.max(largest, Math.abs(point.x), Math.abs(point.y), Math.abs(point.z)), 1)
      })
      if (height === null) {
        return reject(
          "degenerate-height",
          `二面角 ${spec.angleRelation} = ${formatNumber(degrees.value)}° 在「顶点在 ${foot} 正上方」这一族里没有解（在该范围内求根失败）。`,
          [apexName, foot, ...hinge]
        )
      }
      return {
        status: "ok",
        value: height,
        note: `高由二面角 ${spec.angleRelation} = ${formatNumber(degrees.value)}° 求出：在垂足 ${foot} 正上方对内核的二面角度量求根，得 h = ${formatNumber(height)}（垂足到铰链 ${hinge.join("")} 的垂距 ${formatNumber(distance)}）`,
        assumed: false,
        derived: "dihedral"
      }
    }
    default:
      return reject("missing-height-reference", "未知的高来源。", [apexName, foot])
  }
}

/**
 * 角度关系的名字：`P-A-B`、`PAB`、`p a b` 都指同一个平面。
 *
 * 判据是**平面的顶点集合**（排序后比较），不是字符串相等 —— 题面写 `∠P-AB-C` 还是 `PABC`
 * 取决于抄写习惯，而它们说的是同一个二面角。分隔符与大小写一并归一化。
 */
function planeKey(plane: readonly string[]): string {
  return plane.map((name) => name.trim().toUpperCase()).sort().join("·")
}

function angleRelationKey(angleRelation: string): string {
  const letters = angleRelation.replace(/[^0-9A-Za-z\u4e00-\u9fff]+/g, " ").trim()
  if (letters.length === 0) return ""
  // `P-A-B` / `PAB`：按分隔符切不出三段时，退化成逐字符（题面里点名都是单字符）。
  const parts = letters.split(/\s+/).filter((part) => part.length > 0)
  if (parts.length >= 3) return planeKey(parts.slice(0, 3))
  const characters = [...letters.replace(/\s+/g, "")]
  return characters.length >= 3 ? planeKey(characters.slice(0, 3)) : ""
}

function matchesAngleRelation(relation: WitnessRelation, angleRelation: string): boolean {
  if (relation.kind !== "dihedral") return false
  const wanted = angleRelationKey(angleRelation)
  if (wanted.length === 0) return false
  return relation.segments.some((plane) => Array.isArray(plane) && plane.length >= 3 && planeKey(plane) === wanted)
}

function sharedEdge(first: readonly string[], second: readonly string[]): [string, string] | null {
  for (let index = 0; index < first.length; index += 1) {
    const start = first[index]
    const end = first[(index + 1) % first.length]
    if (second.includes(start) && second.includes(end)) return [start, end]
  }
  return null
}

/** 二面角自检的容差（度）。解析构造的浮点误差远小于它，而"内角 / 外角选错"的差是几十度。 */
const ANGLE_TOLERANCE_DEGREES = 1e-9

/**
 * 求根用的高度上限相对尺度（与底面尺度同量级，超出这个范围的高在画面上已经不成立）。
 * 加上固定采样段数 = 有界、确定性、无 RNG 的求根预算。
 */
const DIHEDRAL_HEIGHT_LIMIT = 1e3
const DIHEDRAL_SCAN_STEPS = 2048
const DIHEDRAL_BISECTION_STEPS = 200

/**
 * 在 `h ∈ (0, scale × DIHEDRAL_HEIGHT_LIMIT]` 上，对**内核自己的**二面角度量做确定性二分求根。
 *
 * 求的是"顶点在垂足正上方"这一族里能满足题面陈述二面角的**最小正高**：先按固定步数扫出
 * 第一个符号变化区间，再固定次数二分收敛。**不是闭式解**，也不做通用非线性求解（R18）：
 * 一个未知量、有界区间、固定步数、无 RNG，失败返回 `null`（由调用方转成结构化拒绝，不抛异常）。
 *
 * 平面**只按题面点名的三个点**取：对固定三点命名，读数与环绕向、参数顺序都无关
 * （见 `measureDihedralDegrees`），所以这里不做"换一种记法再试"——构造器不能自己发明
 * 题面没写的平面命名（复核 round 2 / R22）。
 *
 * 量的是**最终坐标**、用的是 2b 会用的同一个 `dihedralAngleDetail3`；构造器没有自证"满足题设"，
 * 只是不把"题面关系其实不成立"的候选交给下游。
 */
function solveDihedralHeight(request: {
  baseNames: readonly string[]
  basePoints: readonly Vector3[]
  apexName: string
  footPoint: Vector3
  planes: readonly (readonly string[])[]
  targetDegrees: number
  scale: number
}): number | null {
  const limit = Math.max(request.scale, 1) * DIHEDRAL_HEIGHT_LIMIT
  if (!Number.isFinite(limit) || limit <= 0) return null
  const residualAt = (height: number): number | null => {
    const apexPoint: Vector3 = { x: request.footPoint.x, y: request.footPoint.y, z: request.footPoint.z + height }
    const measured = measureDihedralDegrees(
      { baseNames: request.baseNames, basePoints: request.basePoints, apexName: request.apexName, apexPoint },
      request.planes
    )
    return measured === null ? null : measured - request.targetDegrees
  }

  let previousHeight = 0
  let previousResidual = residualAt(0)
  if (previousResidual !== null && Math.abs(previousResidual) <= ANGLE_TOLERANCE_DEGREES) return 0
  for (let step = 1; step <= DIHEDRAL_SCAN_STEPS; step += 1) {
    const height = (limit * step) / DIHEDRAL_SCAN_STEPS
    const residual = residualAt(height)
    if (residual === null) return null
    if (Math.abs(residual) <= ANGLE_TOLERANCE_DEGREES) return height
    if (previousResidual !== null && Math.sign(previousResidual) !== Math.sign(residual)) {
      let low = previousHeight
      let high = height
      let lowResidual = previousResidual
      for (let iteration = 0; iteration < DIHEDRAL_BISECTION_STEPS; iteration += 1) {
        const middle = (low + high) / 2
        const middleResidual = residualAt(middle)
        if (middleResidual === null) return null
        if (Math.abs(middleResidual) <= ANGLE_TOLERANCE_DEGREES) return middle
        if (Math.sign(middleResidual) === Math.sign(lowResidual)) {
          low = middle
          lowResidual = middleResidual
        } else {
          high = middle
        }
      }
      return (low + high) / 2
    }
    previousHeight = height
    previousResidual = residual
  }
  return null
}

/**
 * **§3-F 阶段 B 的求根预算**：与二面角同一套口径 —— 固定步数、无 RNG、失败返回 `null`
 *（由调用方转成结构化拒绝，不给近似值）。
 */
const APEX_ANGLE_SCAN_STEPS = 2048
const APEX_ANGLE_BISECTION_STEPS = 200
const APEX_ANGLE_HEIGHT_LIMIT = 1e3
/**
 * **常性判据的容差**（度）与两个采样高（相对底面尺度）。
 *
 * 为什么要有常性判据：`∠DAB` 这种角的腿可能**恰好沿底面法向**（`A` 是垂足），
 * 于是那个角**与高无关**、恒为 90°。这时"扫描没找到根"是**必然**的，而真正的信息是
 * "题面那条与其它条件不可能同时成立"（或"它本来就必然成立"）—— 两句话对用户完全不同。
 * 判据是**算出来的**：在两个明显不同的高上量同一个角，读数相同才算恒定。
 */
const APEX_ANGLE_CONSTANCY_TOLERANCE = 1e-6
const APEX_ANGLE_CONSTANCY_LOW = 1
const APEX_ANGLE_CONSTANCY_HIGH = 16

/** 一条含顶点（环外点）的平面角，按**点名形状**分类的结果。 */
type ApexAngleShape =
  | { kind: "solve"; vertex: string; apexEndpoint: string; ringEndpoint: string; degrees: number; label: string }
  /** 不是这一族（例如三个点名都在环上 = 阶段 A 的事），调用方照旧走自己的分支。 */
  | { kind: "skip" }
  /** 形状出了本层范围 / 联立 / 度数不可用：如实拒绝（把结构化拒绝原样带出去）。 */
  | { kind: "rejected"; rejection: WitnessConstructRejection }

/**
 * **认一认这条角属不属于 B1**：顶点在底面环上、**恰一条腿的另一个端点是本题顶点**（`∠PBA`）。
 *
 * 为什么分类放在这一层而不是解析层：**读**（`planarAngle`）不区分点名在不在环上，
 * 而"谁在环外"要看**底面环** —— 那是构造期才知道的事（设计 §1）。
 *
 * 三件事在这里一次说清（各自一个码/文案，不混成一句）：
 * - 两条以上的含顶点角同时在场 ⇒ **联立**（两个方程一个未知量），本层不做；
 * - 顶点本身是角的顶点、或两条腿的端点都在环外 ⇒ 要**两个以上未知量**，本层不做；
 * - 度数不可用 / 不在 `(0°, 180°)` ⇒ 如实拒绝（与阶段 A 同一条口径）。
 */
function classifyApexAngle(input: {
  apexName: string
  baseNames: readonly string[]
  relations: readonly WitnessRelation[]
}): ApexAngleShape {
  const angled = input.relations.filter(
    (relation): relation is Extract<WitnessRelation, { kind: "planarAngle" }> =>
      relation.kind === "planarAngle" && relation.targets.length === 3
  )
  const touching = angled.filter((relation) => relation.targets.some((name) => !input.baseNames.includes(name)))
  /** 这一层的拒绝都走同一个码（机器可读：形状出了范围）；具体是哪一种由文案说清。 */
  const refuse = (message: string, points: readonly string[]): ApexAngleShape => ({
    kind: "rejected",
    rejection: reject("unsupported-angle-shape", message, [...points])
  })
  if (touching.length === 0) return { kind: "skip" }
  if (touching.length > 1) {
    return refuse(
      `题面同时点名了 ${String(touching.length)} 个含顶点的角（${touching.map((relation) => relation.targets.join("")).join("、")}）：两个方程一个未知量是联立，本层不做。`,
      [...input.baseNames, input.apexName]
    )
  }
  const relation = touching[0]!
  const [first, vertex, third] = relation.targets as [string, string, string]
  const apexEndpoint = first === input.apexName ? first : third === input.apexName ? third : null
  const ringEndpoint = apexEndpoint === first ? third : first
  if (apexEndpoint === null || !input.baseNames.includes(vertex) || !input.baseNames.includes(ringEndpoint)) {
    return refuse(
      `点名角 ${relation.targets.join("")} 的形状出了本层范围：本层只做"角的顶点在底面环上、恰一条腿的另一个端点是本题顶点 ${input.apexName}"的角（如 ∠${input.apexName}AB）。顶点本身是角的顶点、或两条腿的端点都在环外时，位置要两个以上未知量才能定。`,
      [...relation.targets, input.apexName]
    )
  }
  if (new Set(relation.targets).size !== 3) {
    return refuse(`点名角 ${relation.targets.join("")} 的点名有重复，本层不猜它指哪个角。`, relation.targets)
  }
  const stated = interpretValue(relation.value, null)
  if (stated === null) {
    return refuse(`点名角 ${relation.targets.join("")} 没有可用的度数。`, relation.targets)
  }
  if (!(stated.value > 0) || stated.value >= 180) {
    return refuse(`点名角 ${relation.targets.join("")} 是 ${formatNumber(stated.value)}°：角的内部角必须在 0° 与 180° 之间。`, relation.targets)
  }
  return { kind: "solve", vertex, apexEndpoint, ringEndpoint, degrees: stated.value, label: relation.targets.join("") }
}

/**
 * 求根与常性判定的读数：`root` 是扫到的**最小正根**（没有就是 `null`），
 * `lowDegrees` / `highDegrees` 是**两个不同的高**上量到的同一个角（用来判"这个角与高无关"）。
 */
interface ApexAngleProbe {
  root: number | null
  lowDegrees: number | null
  highDegrees: number | null
}

/**
 * 在"顶点在垂足正上方"这一族里，对**内核自己的角度量**做有界求根，并顺带量两个高上的读数。
 *
 * 与 `solveDihedralHeight` 同一条口径：先固定步数扫描找第一个符号变化区间，再固定步数二分；
 * **单调性不假设**（只认符号变化），**取最小正根**（可复现）。量的是**候选的最终坐标**，
 * 不读构造过程的中间量。
 *
 * **两个读数为什么要一起给**：`∠DAB` 那种角的腿可能沿底面法向（`A` 是垂足），于**任何**高都满足它
 * —— 那时扫描会"立刻找到一个根"，而真相是"**这个角定不了高**"。调用方拿这两个读数就能把
 * "角把高定住了"与"角本来必然成立"分开说，而不是把后者说成前者（本块第一版就是那么说的，实测被自己的判据抓住）。
 */
function probeApexAngleHeight(request: {
  vertexPoint: Vector3
  ringPoint: Vector3
  footPoint: Vector3
  targetDegrees: number
  scale: number
}): ApexAngleProbe {
  const apexAt = (height: number): Vector3 => ({ x: request.footPoint.x, y: request.footPoint.y, z: request.footPoint.z + height })
  const measuredAt = (height: number): number | null => interiorAngleDegrees(request.vertexPoint, apexAt(height), request.ringPoint)
  const residualAt = (height: number): number | null => {
    const measured = measuredAt(height)
    return measured === null ? null : measured - request.targetDegrees
  }
  const sampleScale = Math.max(request.scale, 1)
  const lowDegrees = measuredAt(sampleScale * APEX_ANGLE_CONSTANCY_LOW)
  const highDegrees = measuredAt(sampleScale * APEX_ANGLE_CONSTANCY_HIGH)

  const limit = sampleScale * APEX_ANGLE_HEIGHT_LIMIT
  if (!Number.isFinite(limit) || limit <= 0) return { root: null, lowDegrees, highDegrees }
  let previousHeight = 0
  let previousResidual = residualAt(0)
  if (previousResidual !== null && Math.abs(previousResidual) <= ANGLE_TOLERANCE_DEGREES) {
    return { root: 0, lowDegrees, highDegrees }
  }
  for (let step = 1; step <= APEX_ANGLE_SCAN_STEPS; step += 1) {
    const height = (limit * step) / APEX_ANGLE_SCAN_STEPS
    const residual = residualAt(height)
    if (residual === null) break
    if (Math.abs(residual) <= ANGLE_TOLERANCE_DEGREES) return { root: height, lowDegrees, highDegrees }
    if (previousResidual !== null && Math.sign(previousResidual) !== Math.sign(residual)) {
      let low = previousHeight
      let high = height
      let lowResidual = previousResidual
      for (let iteration = 0; iteration < APEX_ANGLE_BISECTION_STEPS; iteration += 1) {
        const middle = (low + high) / 2
        const middleResidual = residualAt(middle)
        if (middleResidual === null) break
        if (Math.abs(middleResidual) <= ANGLE_TOLERANCE_DEGREES) return { root: middle, lowDegrees, highDegrees }
        if (Math.sign(middleResidual) === Math.sign(lowResidual)) {
          low = middle
          lowResidual = middleResidual
        } else {
          high = middle
        }
      }
      return { root: (low + high) / 2, lowDegrees, highDegrees }
    }
    previousHeight = height
    previousResidual = residual
  }
  return { root: null, lowDegrees, highDegrees }
}

/**
 * **空间里三点的内角**（度）：角在 `vertex` 处，两条边分别指向 `first` 与 `second`。
 *
 * **为什么不用 `dynamic-measurements` 的 `angleBetween`**：那个原语吃的是**二维** `Coordinate`
 * （只读 `x` / `y`）。顶点沿 `z` 抬高时，它在投影上与原方向**完全重合**，于是把那个角**恒量成 0°** ——
 * 本块第一版就是这么写的，四条判据当场红（"角与高无关、恒为 0°"）。教训照旧：
 * **一个原语在它自己的那条路上验过，不等于它在另一条路上也成立**。
 *
 * 这里与统一核验器的 `planarAngle` 判据**同一条规则**（归一化点积取 `acos`、夹到 `[-1, 1]`、出度），
 * 量的也是**最终坐标** —— 构造器与核验器算的是同一个角，才不会出现"构造说成立、核验说不是"。
 */
export function interiorAngleDegrees(vertex: Vector3, first: Vector3, second: Vector3): number | null {
  const alongFirst = subtractVector3(first, vertex)
  const alongSecond = subtractVector3(second, vertex)
  const magnitudes = lengthVector3(alongFirst) * lengthVector3(alongSecond)
  if (!(magnitudes > 1e-12)) return null
  const cosine = dotVector3(alongFirst, alongSecond) / magnitudes
  return (Math.acos(Math.min(1, Math.max(-1, cosine))) * 180) / Math.PI
}

/**
 * **§3-F 阶段 B（B1）的入口**：题面点名了一条含顶点的平面角时，按它定高。
 *
 * 返回 `null` 表示"这一支不管这件事"（没有这种角，或角全在底面环上 = 阶段 A 的事），
 * 调用方照旧取自己的代表值 —— **不是**静默通过。
 *
 * 三种结局（设计 §4）：
 * - **角与高有关** ⇒ 用扫到的最小正根定高（最确定的那个）；
 * - **角与高无关且等于题面值** ⇒ **冗余成立**：高照旧取系统自选值，文案说明"它本来必然成立"；
 * - **角与高无关且不等于题面值** ⇒ **如实报矛盾**（说出恒为多少度），**不是**"没找到"。
 *   还有第四种：角随高变、但允许范围内取不到题面要的值 ⇒ 如实拒绝并报出**实测的变化范围**。
 */
function solveApexAngleHeight(input: {
  apexName: string
  foot: string
  base: readonly Vector3[]
  baseNames: readonly string[]
  relations: readonly WitnessRelation[]
  freeHeight: number
}): { status: "ok"; value: number; note: string | null; assumed: boolean; derived: "planar-angle" | "none" } | WitnessConstructRejection | null {
  const shape = classifyApexAngle({ apexName: input.apexName, baseNames: input.baseNames, relations: input.relations })
  if (shape.kind === "skip") return null
  if (shape.kind === "rejected") return shape.rejection

  const indexOfBase = (name: string): number => input.baseNames.indexOf(name)
  const vertexPoint = input.base[indexOfBase(shape.vertex)]
  const ringPoint = input.base[indexOfBase(shape.ringEndpoint)]
  const footPoint = input.base[indexOfBase(input.foot)]
  if (!vertexPoint || !ringPoint || !footPoint) {
    return reject("missing-height-reference", `点名角 ${shape.label} 的顶点 ${shape.vertex}、${shape.ringEndpoint} 或垂足 ${input.foot} 不在底面环上。`, [...shape.label.split("")])
  }
  const scale = Math.max(input.base.reduce((largest, point) => Math.max(largest, Math.abs(point.x), Math.abs(point.y), Math.abs(point.z)), 1), 1)
  const probe = probeApexAngleHeight({ vertexPoint, ringPoint, footPoint, targetDegrees: shape.degrees, scale })

  /**
   * **先看"这个角是不是与高无关"**（两点实测），因为它决定**话怎么说**，而根决定**图画不画得出来**：
   * 角恒定时扫描必然"立刻找到根"（任何高都满足），如果照根那套文案说，就会把
   * "这个角定不了高"说成"高由这个角求出" —— 本块第一版正是这么说的，被自己的判据当场抓住。
   */
  const constant =
    probe.lowDegrees !== null && probe.highDegrees !== null && Math.abs(probe.lowDegrees - probe.highDegrees) <= APEX_ANGLE_CONSTANCY_TOLERANCE
      ? probe.lowDegrees
      : null
  if (constant !== null) {
    if (Math.abs(constant - shape.degrees) <= APEX_ANGLE_CONSTANCY_TOLERANCE) {
      return {
        status: "ok",
        value: input.freeHeight,
        note: `题面点名的角 ${shape.label} = ${formatNumber(shape.degrees)}° 由其它题设必然成立（实测它与顶点的高无关，恒为 ${formatNumber(constant)}°），高照旧取系统自选的 ${formatNumber(input.freeHeight)}`,
        assumed: true,
        derived: "none"
      }
    }
    return reject(
      "contradictory-angle",
      `点名角 ${shape.label} = ${formatNumber(shape.degrees)}° 与其它题设不可能同时成立：那个角与顶点的高无关（实测在两个不同的高上恒为 ${formatNumber(constant)}°），而它不等于题面要的值。`,
      [shape.vertex, shape.ringEndpoint, input.apexName]
    )
  }
  if (probe.root !== null) {
    return {
      status: "ok",
      value: probe.root,
      note: `高由题面点名的角 ${shape.label} = ${formatNumber(shape.degrees)}° 求出：在垂足 ${input.foot} 正上方对内核自己的角度量做有界求根，得 h = ${formatNumber(probe.root)}（非解析闭式）`,
      assumed: false,
      derived: "planar-angle"
    }
  }
  return reject(
    "unsupported-angle-shape",
    `点名角 ${shape.label} = ${formatNumber(shape.degrees)}° 在"顶点在 ${input.foot} 正上方"这一族里没有找到解：把高从 ${formatNumber(scale * APEX_ANGLE_CONSTANCY_LOW)} 扫到 ${formatNumber(scale * APEX_ANGLE_HEIGHT_LIMIT)}，实测这个角只在 ${formatNumber(probe.lowDegrees ?? 0)}° 到 ${formatNumber(probe.highDegrees ?? 0)}° 之间变化，取不到题面要的值。`,
    [shape.vertex, shape.ringEndpoint, input.apexName]
  )
}

/**
 * 用**内核自己的**二面角度量核对候选高，量的是"两个点名三点平面之间的内二面角"。
 *
 * ## 这个原语对什么敏感（复核 round 1 + round 2 更正）
 *
 * `dihedralAngleDetail3` 取"面内垂直于公共棱的方向"（`markers3d.ts` 的 `inwardPerpendicular`），
 * 而那是 `centroid(face) − hingeStart` 的垂线分量 —— `centroid` 是与顺序无关的平均，
 * 所以读数与参数顺序、与环的绕向**都无关**：`(a,b)`、`(b,a)` 与两种反转返回同一个
 * `interiorDegrees`（实测四个读数逐位相同）。
 *
 * **决定读数的是用哪三个点命名那个面**（形心随之改变，同一几何可以量出 `θ` 与其补角）。
 * 但那是**题面语义**：平面由题面点名的三个点给定，2b 通过 relation 的 `segments` 传进来，
 * 构造器**不能自己发明另一种命名**（复核 round 2 / R22 否决了"把环反转再试一次"的做法 ——
 * 对固定三点命名，反转是恒等的空操作，只会让失败路径多跑一遍 2048 步扫描）。
 * 所以这里就是**一次如实测量**：平面按题面点名的三个点取。
 *
 * 这是"构造器不许自证"的例外而非违反：它量的不是构造过程的中间量，而是**最终坐标**
 * 的几何，而且用的就是 2b 会用的那个函数（`dihedralAngleDetail3`）。
 */
function measureDihedralDegrees(
  shape: { baseNames: readonly string[]; basePoints: readonly Vector3[]; apexName: string; apexPoint: Vector3 },
  rings: readonly (readonly string[])[]
): number | null {
  const pointFor = (name: string): Vector3 | null => {
    if (name === shape.apexName) return shape.apexPoint
    const index = shape.baseNames.indexOf(name)
    return index >= 0 ? shape.basePoints[index] : null
  }
  const [firstRing, secondRing] = rings
  const hinge = sharedEdge(firstRing, secondRing) ?? sharedEdge(secondRing, firstRing)
  if (!hinge) return null
  const start = pointFor(hinge[0])
  const end = pointFor(hinge[1])
  if (!start || !end) return null
  const first = firstRing.map(pointFor)
  const second = secondRing.map(pointFor)
  if (first.some((point) => !point) || second.some((point) => !point)) return null
  const detail = dihedralAngleDetail3(first as Vector3[], second as Vector3[], start, end)
  return detail ? detail.interiorDegrees : null
}

/** 点到**直线**（`start`–`end`）的垂距：`|v − (v·û)û|`。内核自己没有这个函数，但只用既有向量原语。 */
function perpendicularDistanceToLine(point: Vector3, start: Vector3, end: Vector3): number {
  const direction = subtractVector3(end, start)
  const length = lengthVector3(direction)
  if (!(length > 0)) return distanceVector3(point, start)
  const unit = normalizeVector3(direction)
  const offset = subtractVector3(point, start)
  const projection = dotVector3(offset, unit)
  const perpendicular = subtractVector3(offset, { x: unit.x * projection, y: unit.y * projection, z: unit.z * projection })
  return lengthVector3(perpendicular)
}
