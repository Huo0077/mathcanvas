import {
  crossVector3,
  distanceVector3,
  dotVector3,
  functionLineRoots,
  lengthVector3,
  subtractVector3,
  type Vector3
} from "@draw/geometry-kernel"
import { type DiagramObligation } from "../diagramObligations"
import { relationResidual } from "../relations"
import {
  type FigureContext,
  type ObligationCalcResult,
  UNITLESS_TOLERANCE,
  ANGLE_TOLERANCE_DEGREES,
  distanceTolerance,
  length
} from "./verificationTypes"
import { formatNumber } from "./candidateCurveExtraction"
import { distanceToAltitudeLine, pointToSegment } from "./candidateSolidExtraction"

function planarAngleDegrees(first: Vector3, vertex: Vector3, third: Vector3): number | null {
  const alongFirst = subtractVector3(first, vertex)
  const alongThird = subtractVector3(third, vertex)
  const magnitudes = lengthVector3(alongFirst) * lengthVector3(alongThird)
  if (!(magnitudes > 1e-12)) return null
  const cosine = dotVector3(alongFirst, alongThird) / magnitudes
  return (Math.acos(Math.min(1, Math.max(-1, cosine))) * 180) / Math.PI
}

export function evaluateTriangleAndLineObligation(
  item: DiagramObligation,
  vertices: readonly Vector3[],
  points: Map<string, Vector3>,
  figures: FigureContext
): ObligationCalcResult | null {
  const at = (index: number): Vector3 => vertices[index]!
  const numeric = item.value
  if (item.kind === "circumcenter") {
    /**
     * **外心**（2026-10-20）：到**三个顶点**等距。残余取"最远减最近" ——
     * 一个数就说清了，失败文案也自然（`|OA|`、`|OB|`、`|OC|` 三个数摆出来）。
     */
    if (item.targets.length !== 4) return null
    const distances = [length(at(0), at(1)), length(at(0), at(2)), length(at(0), at(3))]
    if (distances.some((value) => !Number.isFinite(value))) return null
    const spread = Math.max(...distances) - Math.min(...distances)
    return {
      actual: spread,
      expected: 0,
      tolerance: distanceTolerance(Math.max(...distances, 1)),
      detail: `实测 ${item.targets[0]} 到三个顶点的距离分别是 ${distances.map((value) => value.toPrecision(6)).join("、")}；题设要求它是外心（到三个顶点等距）。`
    }
  }
  if (item.kind === "centroid" || item.kind === "orthocenter" || item.kind === "excenter") {
    /**
     * **重心 / 垂心 / 旁心**（2026-10-20）：`targets = [O, A, B, C]`，三个心的判据各不相同。
     *
     * 三个都要"从最终坐标自己算"，而且**必须与另外两个分得开**（用例里每个心都拿别的心的位置
     * 试过）：直角三角形里 `(2,2)` 是内心、`(12,12)` 是 `A`-旁心、`(2, 2)` 还可能落在重心附近 ——
     * 判据混起来就等于没判。
     */
    if (item.targets.length !== 4) return null
    const [o, a, b, c] = [at(0), at(1), at(2), at(3)]
    if (item.kind === "centroid") {
      const target = { x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3, z: (a.z + b.z + c.z) / 3 }
      const gap = Math.hypot(o.x - target.x, o.y - target.y, o.z - target.z)
      return {
        actual: gap,
        expected: 0,
        tolerance: distanceTolerance(1),
        detail: `实测 ${item.targets[0]} 与 (A + B + C) / 3 = (${target.x.toPrecision(6)}, ${target.y.toPrecision(6)}${Math.abs(target.z) > 1e-9 ? `, ${target.z.toPrecision(6)}` : ""}) 相差 ${gap.toPrecision(6)}；题设要求它是重心。`
      }
    }
    if (item.kind === "orthocenter") {
      // 三条高线：过 A 且垂直 BC、过 B 且垂直 CA、过 C 且垂直 AB。垂足不必在边上，所以量**直线**。
      const distances = [
        distanceToAltitudeLine(o, a, b, c),
        distanceToAltitudeLine(o, b, c, a),
        distanceToAltitudeLine(o, c, a, b)
      ]
      if (distances.some((value) => value === null)) return null
      const gaps = distances as number[]
      const worst = Math.max(...gaps)
      return {
        actual: worst,
        expected: 0,
        tolerance: distanceTolerance(1),
        detail: `实测 ${item.targets[0]} 到三条高线的距离分别是 ${gaps.map((value) => value.toPrecision(6)).join("、")}；题设要求它是垂心（落在三条高线上）。`
      }
    }
    /**
     * **旁心**：一个三角形有**三个**旁心，而题面只说"是旁心"、没说哪一个 ——
     * 所以判据取"到最近那个旁心"的距离，**不挑一个猜**。
     */
    const sideA = Math.hypot(b.x - c.x, b.y - c.y, b.z - c.z)
    const sideB = Math.hypot(c.x - a.x, c.y - a.y, c.z - a.z)
    const sideC = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
    const candidates: Vector3[] = []
    const weigh = (weightA: number, weightB: number, weightC: number): void => {
      const denominator = weightA + weightB + weightC
      if (Math.abs(denominator) < 1e-12) return
      candidates.push({
        x: (weightA * a.x + weightB * b.x + weightC * c.x) / denominator,
        y: (weightA * a.y + weightB * b.y + weightC * c.y) / denominator,
        z: (weightA * a.z + weightB * b.z + weightC * c.z) / denominator
      })
    }
    weigh(-sideA, sideB, sideC)
    weigh(sideA, -sideB, sideC)
    weigh(sideA, sideB, -sideC)
    if (candidates.length === 0) return null
    const gapsToExcenters = candidates.map((candidate) => Math.hypot(o.x - candidate.x, o.y - candidate.y, o.z - candidate.z))
    const nearest = Math.min(...gapsToExcenters)
    return {
      actual: nearest,
      expected: 0,
      tolerance: distanceTolerance(1),
      detail: `实测 ${item.targets[0]} 到三个旁心的距离最近一个是 ${nearest.toPrecision(6)}（${gapsToExcenters.map((value) => value.toPrecision(6)).join("、")}）；题设要求它是旁心（三个旁心之一）。`
    }
  }
  if (item.kind === "incenter") {
    /**
     * **内心**（2026-10-20）：在三角形所在平面内且到**三条边**（线段）等距。
     */
    if (item.targets.length !== 4) return null
    const [center, a, b, c] = [at(0), at(1), at(2), at(3)]
    const distances = [pointToSegment(center, a, b), pointToSegment(center, b, c), pointToSegment(center, c, a)]
    if (distances.some((value) => !Number.isFinite(value))) return null
    const min = Math.min(...distances)
    const max = Math.max(...distances)
    const n = crossVector3(subtractVector3(b, a), subtractVector3(c, a))
    const nLen = Math.hypot(n.x, n.y, n.z)
    const planeGap = nLen > 1e-12 ? Math.abs(dotVector3(subtractVector3(center, a), n)) / nLen : 0
    return {
      actual: Math.max(max - min, planeGap),
      expected: 0,
      tolerance: distanceTolerance(Math.max(max, 1)),
      detail: `实测 ${item.targets[0]} 到 ${item.targets[1]}${item.targets[2]}、${item.targets[2]}${item.targets[3]}、${item.targets[3]}${item.targets[1]} 三条边的距离分别是 ${distances.map((value) => value.toPrecision(6)).join("、")}${planeGap > 1e-6 ? `（偏离三角形平面 ${planeGap.toPrecision(4)}）` : ""}；题设要求它是内心（到三条边等距）。`
    }
  }
  if (item.kind === "angleBisector") {
    /**
     * **角平分线**（2026-10-20）：`targets = [D, A, B, C]`，`A` 是顶点、`AD` 是那条平分线。
     *
     * 判两件事，**必须一起判**：
     * 1. `∠BAD = ∠DAC` —— 两个角相等；
     * 2. `∠BAD + ∠DAC = ∠BAC` —— `D` 在角**内部**。
     *
     * 只判第 1 条的话，`D` 落在平分线的**反方向**上时两个角同样相等（`A(0,0)、B(4,0)、
     * C(0,4)、D(-2,-2)` ⇒ 两个 135°，而 `∠BAC` 只有 90°），可那条射线根本不在角里 ——
     * 那就把一句"平分这个角"读成了"在这条直线上"。残余取两者较大者。
     */
    if (item.targets.length !== 4) return null
    const point = at(0)
    const vertex = at(1)
    const angleAt = (first: Vector3, third: Vector3): number | null => {
      const alongFirst = subtractVector3(first, vertex)
      const alongThird = subtractVector3(third, vertex)
      const magnitudes = lengthVector3(alongFirst) * lengthVector3(alongThird)
      if (!(magnitudes > 1e-12)) return null
      const cosine = dotVector3(alongFirst, alongThird) / magnitudes
      return (Math.acos(Math.min(1, Math.max(-1, cosine))) * 180) / Math.PI
    }
    const betweenFirst = angleAt(at(2), point)
    const betweenSecond = angleAt(point, at(3))
    const whole = angleAt(at(2), at(3))
    if (betweenFirst === null || betweenSecond === null || whole === null) return null
    const imbalance = Math.abs(betweenFirst - betweenSecond)
    const outside = Math.abs(betweenFirst + betweenSecond - whole)
    return {
      actual: Math.max(imbalance, outside),
      expected: 0,
      tolerance: ANGLE_TOLERANCE_DEGREES,
      detail: outside > ANGLE_TOLERANCE_DEGREES
        ? `实测 ∠BAD = ${betweenFirst.toPrecision(6)}°、∠DAC = ${betweenSecond.toPrecision(6)}°，而 ∠BAC = ${whole.toPrecision(6)}° —— 这个点不在角**内部**（平分线的反方向上，两个角碰巧也相等）；题设要求 AD 平分 ∠BAC。`
        : `实测 ∠BAD = ${betweenFirst.toPrecision(6)}°、∠DAC = ${betweenSecond.toPrecision(6)}°（∠BAC = ${whole.toPrecision(6)}°）；题设要求 AD 平分 ∠BAC。`
    }
  }
  if (item.kind === "planarAngle") {
    if (numeric === undefined) return null
    const degrees = planarAngleDegrees(at(0), at(1), at(2))
    if (degrees === null) return null
    return { actual: degrees, expected: numeric, tolerance: ANGLE_TOLERANCE_DEGREES }
  }
  if (item.kind === "equalAngle") {
    if (vertices.length !== 6) return null
    const firstDegrees = planarAngleDegrees(at(0), at(1), at(2))
    const secondDegrees = planarAngleDegrees(at(3), at(4), at(5))
    if (firstDegrees === null || secondDegrees === null) return null
    return { actual: secondDegrees, expected: firstDegrees, tolerance: ANGLE_TOLERANCE_DEGREES }
  }
  /**
   * **面积**（Task 11，2026-10-12）：三个点名 ⇒ 三角形面积 = ½·|AB × AC|，**从最终坐标自己算**。
   *
   * 与角那一条同一条纪律：不读构造过程留下的量 —— 否则"造出来的面积"与"量出来的面积"
   * 是同一份数据，"只满足正弦定理而不核面积的图是错误图"（调研 §2.1）就永远抓不到。
   * 三点共线时面积是 0：那是**合法读数**（不是"算不出"），所以照实返回。
   */
  if (item.kind === "collinear") {
    if (item.coordinate !== undefined) {
      if (vertices.length !== 2) return null
      const [first, second] = vertices as Vector3[]
      const anchor: Vector3 = { x: item.coordinate.x, y: item.coordinate.y, z: item.coordinate.z ?? 0 }
      const ab = subtractVector3(second!, first!)
      const ac = subtractVector3(anchor, first!)
      const acLen = lengthVector3(ac)
      const abLen = lengthVector3(ab)
      const span = Math.max(1, abLen, acLen)
      if (!(abLen > 1e-12)) return null
      const cross = crossVector3(ab, ac)
      return { actual: lengthVector3(cross) / abLen, expected: 0, tolerance: distanceTolerance(span) }
    }
    if (vertices.length !== 3) return null
    const [a, b, c] = vertices as Vector3[]
    const ab = subtractVector3(b!, a!)
    const ac = subtractVector3(c!, a!)
    const bc = subtractVector3(c!, b!)
    const maxEdge = Math.max(lengthVector3(ab), lengthVector3(ac), lengthVector3(bc))
    if (!(maxEdge > 1e-12)) return null
    return { actual: lengthVector3(crossVector3(ab, ac)) / maxEdge, expected: 0, tolerance: distanceTolerance(maxEdge) }
  }
  if (item.kind === "pointLineCoord") {
    if (item.axisAlignment === "horizontal" || item.axisAlignment === "vertical") {
      if (vertices.length !== 2) return null
      const [first, second] = vertices as Vector3[]
      const diff = item.axisAlignment === "horizontal" ? Math.abs(first!.y - second!.y) : Math.abs(first!.x - second!.x)
      return { actual: diff, expected: 0, tolerance: distanceTolerance(Math.max(1, Math.abs(first!.x), Math.abs(first!.y), Math.abs(second!.x), Math.abs(second!.y))) }
    }
    if (item.line === undefined || vertices.length === 0) return null
    let maxErr = 0
    let scale = 1
    for (const pt of vertices as Vector3[]) {
      if (item.line.kind === "vertical") {
        maxErr = Math.max(maxErr, Math.abs(pt.x - item.line.x))
        scale = Math.max(scale, Math.abs(pt.x), Math.abs(item.line.x))
      } else {
        const perp = Math.abs(item.line.slope * pt.x - pt.y + item.line.intercept) / Math.hypot(item.line.slope, 1)
        maxErr = Math.max(maxErr, perp)
        scale = Math.max(scale, Math.abs(pt.x), Math.abs(pt.y))
      }
    }
    return { actual: maxErr, expected: 0, tolerance: distanceTolerance(scale) }
  }
  if (item.kind === "solidVolume") {
    if (numeric === undefined || (vertices.length !== 4 && vertices.length !== 5)) return null
    if (vertices.length === 5) {
      const [p, a, b, c, d] = vertices as Vector3[]
      const c1 = crossVector3(subtractVector3(b!, a!), subtractVector3(c!, a!))
      const c2 = crossVector3(subtractVector3(c!, a!), subtractVector3(d!, a!))
      const areaVec = { x: c1.x + c2.x, y: c1.y + c2.y, z: c1.z + c2.z }
      const volume = Math.abs(dotVector3(subtractVector3(p!, a!), areaVec)) / 6
      if (!Number.isFinite(volume)) return null
      return { actual: volume, expected: numeric, tolerance: Math.max(UNITLESS_TOLERANCE, UNITLESS_TOLERANCE * Math.max(1, numeric)) }
    }
    const [p, a, b, c] = vertices as Vector3[]
    const det = Math.abs(dotVector3(subtractVector3(p!, a!), crossVector3(subtractVector3(b!, a!), subtractVector3(c!, a!))))
    const volume = item.solid?.shape === "prism" ? det / 2 : det / 6
    if (!Number.isFinite(volume)) return null
    return { actual: volume, expected: numeric, tolerance: Math.max(UNITLESS_TOLERANCE, UNITLESS_TOLERANCE * Math.max(1, numeric)) }
  }
  if (item.kind === "area") {
    if (numeric === undefined) return null
    if (vertices.length !== 3) return null
    const [first, second, third] = vertices as Vector3[]
    const cross = crossVector3(subtractVector3(second, first), subtractVector3(third, first))
    const area = lengthVector3(cross) / 2
    if (!Number.isFinite(area)) return null
    // 面积是 L²（不是无量纲），所以容差随量级走 —— 与 `obligationIR.toleranceFor` 同一把尺子。
    const tolerance = Math.max(UNITLESS_TOLERANCE, UNITLESS_TOLERANCE * Math.max(1, numeric))
    if (Math.abs(area - numeric) > tolerance) {
      const [nA, nB, nC] = item.targets
      const fmtP = (p: Vector3): string =>
        Math.abs(p.z) <= 1e-9
          ? `(${Number(p.x.toFixed(4))}, ${Number(p.y.toFixed(4))})`
          : `(${Number(p.x.toFixed(4))}, ${Number(p.y.toFixed(4))}, ${Number(p.z.toFixed(4))})`
      const dAB = distanceVector3(first!, second!)
      const dBC = distanceVector3(second!, third!)
      const dCA = distanceVector3(third!, first!)
      let cause = ""
      if (area <= 1e-6) {
        if (dBC <= 1e-5) cause = `原因：点 ${nB} 与 ${nC} 重合（距离=${dBC.toPrecision(3)}，可能是直线与曲线相切或两次交点选到了同一分支，请调整直线斜率或使用 excludePointId/相反的 selection）。`
        else if (dAB <= 1e-5) cause = `原因：点 ${nA} 与 ${nB} 重合（距离=${dAB.toPrecision(3)}）。`
        else if (dCA <= 1e-5) cause = `原因：点 ${nC} 与 ${nA} 重合（距离=${dCA.toPrecision(3)}）。`
        else cause = `原因：${nA}、${nB}、${nC} 三点共线（例如直线过 ${nA}），请调整直线斜率。`
      }
      return {
        actual: area,
        expected: numeric,
        tolerance,
        detail: `实测面积 ${area.toPrecision(5)}，题设要求 ${numeric}；顶点坐标 ${nA}=${fmtP(first!)}, ${nB}=${fmtP(second!)}, ${nC}=${fmtP(third!)}。${cause}`
      }
    }
    return { actual: area, expected: numeric, tolerance }
  }
  /**
   * **线面角**（Task 13 边界：斜棱柱的明说倾角，2026-10-14）。
   *
   * 判据**自己从最终坐标算**：线方向 `v` 与平面法向 `n` 满足 `sin(线面角) = |v·n| / (|v||n|)` ——
   * 不读构造过程留下的量（那是"读得懂但没人核"的反面：这条角的判据只有这一处）。
   *
   * `targets` 的前两个是线段、其余是平面（与 `planePerpendicular` 同一条约定，`planeLengths` 同义）。
   * 线段退化为一点、平面三点共线（法向为 0）时返回 `null`：如实"未核验"，而不是把 0/0 报成一个角。
   */
  if (item.kind === "linePlaneAngle") {
    if (numeric === undefined) return null
    const lineCount = item.planeLengths?.[0] ?? 2
    if (lineCount !== 2 || vertices.length < 5) return null
    const [from, to, first, second, third] = vertices as Vector3[]
    const direction = subtractVector3(to!, from!)
    const normal = crossVector3(subtractVector3(second!, first!), subtractVector3(third!, first!))
    const denominator = lengthVector3(direction) * lengthVector3(normal)
    if (!(denominator > 1e-12)) return null
    const sine = Math.abs(dotVector3(direction, normal)) / denominator
    const degrees = (Math.asin(Math.min(1, Math.max(0, sine))) * 180) / Math.PI
    return { actual: degrees, expected: numeric, tolerance: ANGLE_TOLERANCE_DEGREES }
  }
  /**
   * **函数与直线的交点个数**（Task 15 的边界，2026-10-14）。
   *
   * 判据数的是**图上那条曲线**与题面那条直线的交点（`functionLineRoots`：代数路径给精确根、
   * 数值路径带 `complete`），不读构造过程留下的量 —— 与函数值、切线那两条同一条纪律。
   *
   * **`complete === false` ⇒ 未核验，不是 failed**：数值路径自己说"这个个数不能当个数用"
   * （分辨不出的近重根）时，报"个数不对"就是拿一个算不准的量去指责用户。
   */
  if (item.kind === "lineEquation") {
    const stated = item.line
    if (stated === undefined) return null
    const drawnLines = figures.lines ?? []
    const label = stated.kind === "vertical"
      ? `x = ${formatNumber(stated.x)}`
      : stated.slope === 0
        ? `y = ${formatNumber(stated.intercept)}`
        : `y = ${formatNumber(stated.slope)}x${stated.intercept >= 0 ? ` + ${formatNumber(stated.intercept)}` : ` - ${formatNumber(-stated.intercept)}`}`
    if (drawnLines.length === 0) {
      return {
        actual: 1,
        expected: 0,
        tolerance: distanceTolerance(1),
        detail: `候选图里没有画出题设要求的直线 ${label}（请调用 construct_line({ id, equation: "${label}" }) 构造该直线）。`
      }
    }
    const scale = stated.kind === "vertical" ? Math.max(Math.abs(stated.x), 1) : Math.max(Math.abs(stated.intercept), Math.abs(stated.slope), 1)
    let bestResidual = Number.POSITIVE_INFINITY
    for (const seg of drawnLines) {
      if (Math.hypot(seg.b.x - seg.a.x, seg.b.y - seg.a.y) <= 1e-6) continue
      const res = stated.kind === "vertical"
        ? Math.max(Math.abs(seg.a.x - stated.x), Math.abs(seg.b.x - stated.x))
        : Math.max(
            Math.abs(stated.slope * seg.a.x - seg.a.y + stated.intercept),
            Math.abs(stated.slope * seg.b.x - seg.b.y + stated.intercept)
          ) / Math.hypot(stated.slope, 1)
      if (res < bestResidual) bestResidual = res
    }
    if (!Number.isFinite(bestResidual)) return null
    return {
      actual: bestResidual,
      expected: 0,
      tolerance: distanceTolerance(scale),
      detail: `候选图直线到题设直线 ${label} 的端点最大垂距为 ${bestResidual.toPrecision(4)}。`
    }
  }
  if (item.kind === "functionLineIntersections") {
    if (numeric === undefined || item.line === undefined || figures.curve === null) return null
    // 竖直线与 `y = f(x)` 至多一个交点：这一档按"函数图与直线求交"的判据**不适用**，如实留白。
    if (item.line.kind === "vertical") return null
    const roots = functionLineRoots(figures.curve.expression, figures.curve.domain, { slope: item.line.slope, intercept: item.line.intercept })
    if (!roots.complete) return null
    const actual = roots.roots.length
    return {
      actual,
      expected: numeric,
      // 个数是整数：容差 0（与 `obligationIR.toleranceFor` 同一把尺子）。
      tolerance: 0,
      evidence: roots.grade,
      detail: `图上这条曲线与题面那条直线量到 ${actual} 个交点（题面说 ${numeric} 个）。`
    }
  }
  const kind = item.kind === "perpendicular" ? "perpendicular" : "parallel"
  /**
   * **平面可以用 3–6 个点名**（S2：底面支持 3–6 边）。多余的点先核**共面性**，
   * 再把前三个点交给既有的"线面残差"（它只认三点平面）。
   *
   * 此前只处理了"恰好四点"（`vertices.length === 6`）：五边形底面的 `PA ⊥ 平面 ABCDE`
   * 于是掉进 `checkedTargets = 全部 7 个` 那一支，残差认不出来 ⇒ 一律"未核验"。
   */
  const planeCount = vertices.length - 2
  if (planeCount > 3) {
    const origin = at(2)
    const normal = crossVector3(subtractVector3(at(3), origin), subtractVector3(at(4), origin))
    const magnitude = lengthVector3(normal)
    if (magnitude <= 1e-10) return null
    for (let index = 5; index < vertices.length; index += 1) {
      if (Math.abs(dotVector3(normal, subtractVector3(at(index), origin))) / magnitude > distanceTolerance(1)) return null
    }
  }
  const checkedTargets = planeCount > 3 ? item.targets.slice(0, 5) : item.targets
  const residual = relationResidual({ kind, targets: checkedTargets.map((vertex) => ({ vertex })) }, (target) => points.get(target.vertex) ?? null)
  if (residual === null) return null
  const activeEllipse =
    figures.conic?.kind === "ellipse"
      ? figures.conic
      : figures.primaryEllipse?.kind === "ellipse"
        ? figures.primaryEllipse
        : null
  if (
    kind === "perpendicular" &&
    residual > UNITLESS_TOLERANCE &&
    activeEllipse !== null &&
    checkedTargets.some((t) => /^F/i.test(t))
  ) {
    const major = Math.max(activeEllipse.radiusX, activeEllipse.radiusY)
    const minor = Math.min(activeEllipse.radiusX, activeEllipse.radiusY)
    const focal = Math.sqrt(Math.max(0, major * major - minor * minor))
    if (minor > focal + 1e-6) {
      return {
        actual: residual,
        expected: 0,
        tolerance: UNITLESS_TOLERANCE,
        detail: `实测 ${residual.toPrecision(5)}，题设要求 0。（注意：当前椭圆短半轴 b=${minor.toPrecision(5)} > 半焦距 c=${focal.toPrecision(5)}，以焦距为直径的圆严格落在椭圆内部，不存在满足垂直条件 PF₁⊥PF₂ 的椭圆上实点！请省略无解点 P、保留第(1)问曲线与焦点 F₁/F₂ 及已知点，以 scopeId:"subquestion:1" + answer 说明无解原因。）`
      }
    }
  }
  if (kind === "perpendicular" && residual > UNITLESS_TOLERANCE && checkedTargets.length === 4) {
    const [a0, a1, b0, b1] = checkedTargets
    const shared = a0 === b0 || a0 === b1 ? a0 : a1 === b0 || a1 === b1 ? a1 : undefined
    const otherA = shared === a0 ? a1 : shared === a1 ? a0 : undefined
    const otherB = shared === b0 ? b1 : shared === b1 ? b0 : undefined
    if (shared && otherA && otherB && otherA !== otherB) {
      const pShared = points.get(shared)
      const pA = points.get(otherA)
      const pB = points.get(otherB)
      if (pShared && pA && pB) {
        const lenA = lengthVector3(subtractVector3(pA, pShared))
        const lenB = lengthVector3(subtractVector3(pB, pShared))
        const lenOpp = lengthVector3(subtractVector3(pA, pB))
        const expectedHyp = Math.hypot(lenA, lenB)
        if (lenA > 1e-6 && lenB > 1e-6 && Math.abs(lenOpp - expectedHyp) > 1e-3) {
          return {
            actual: residual,
            expected: 0,
            tolerance: UNITLESS_TOLERANCE,
            detail: `实测 ${residual.toPrecision(5)}，题设要求 0。（毕达哥拉斯提醒：${otherA}${shared}⊥${shared}${otherB} 等价于 |${otherA}${otherB}| = √(|${otherA}${shared}|²+|${shared}${otherB}|²) = ${expectedHyp.toFixed(6)}，当前实测 |${otherA}${otherB}| = ${lenOpp.toFixed(6)}；若使用 construct_solid(tetrahedron) 请将 ${otherA}${otherB} 边长更正为 ${expectedHyp.toFixed(6)}）`
          }
        }
      }
    }
  }
  if (kind === "perpendicular" && residual > UNITLESS_TOLERANCE && checkedTargets.length === 4) {
    return {
      actual: residual,
      expected: 0,
      tolerance: UNITLESS_TOLERANCE,
      detail: `实测 ${residual.toPrecision(5)}，题设要求 0（须使 ${checkedTargets[0]}${checkedTargets[1]}⊥${checkedTargets[2]}${checkedTargets[3]}，即两者方向向量点积 = 0；若涉及动点参数请先解点积方程后再作图）。`
    }
  }
  return { actual: residual, expected: 0, tolerance: UNITLESS_TOLERANCE }
}
