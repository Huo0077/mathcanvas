import {
  conicResidualAt,
  differentiabilityAt,
  functionGraphEvidence,
  commonTangents,
  intersectLineWithConic,
  verifyTangentLine,
  type Vector3
} from "@draw/geometry-kernel"
import { type DiagramObligation } from "../diagramObligations"
import {
  type FigureContext,
  type ObligationCalcResult,
  UNITLESS_TOLERANCE,
  distanceTolerance,
  SOLID_DIMENSION_LABEL
} from "./verificationTypes"
import {
  CURVE_SAMPLES,
  describeChordExpectation,
  conicKindName,
  formatNumber,
  functionLabel,
  statedCurveNames,
  curveGapAcrossBreaks,
  derivativeAt,
  describeConic
} from "./candidateCurveExtraction"
import { measureSolid } from "./candidateSolidExtraction"

export function evaluateFigureObligation(
  item: DiagramObligation,
  points: Map<string, Vector3>,
  figures: FigureContext
): ObligationCalcResult | null | undefined {
  if (item.kind === "solidCenter") {
    /**
     * **球心是独立判据**（2026-11-01）：`球心 (1,2,3)` 与半径对错分开说。
     * 只比半径的话，“半径对、球心在原点”会通过 —— 那是另一只球。
     */
    const stated = item.coordinate
    const drawn = figures.solids?.find((s) => s.shape === "sphere") ?? figures.solid
    if (stated === undefined || drawn === null || drawn.shape !== "sphere") return null
    const gap = Math.max(
      Math.abs(drawn.center.x - stated.x),
      Math.abs(drawn.center.y - stated.y),
      Math.abs(drawn.center.z - stated.z)
    )
    return {
      actual: gap,
      expected: 0,
      tolerance: distanceTolerance(Math.max(Math.abs(stated.x), Math.abs(stated.y), Math.abs(stated.z), 1)),
      detail: `实测球心 (${drawn.center.x.toPrecision(6)}, ${drawn.center.y.toPrecision(6)}, ${drawn.center.z.toPrecision(6)})；题设要求 (${stated.x}, ${stated.y}, ${stated.z})。`
    }
  }
  if (item.kind === "solidPrismShape") {
    /**
     * **形状语义也是题设**（2026-11-01）：直 / 斜 / 正、底面边数。
     * 只看底边与高会放过“直变斜”“三变四”“正六变四”和“菱形冒充正方形”。
     */
    const stated = item.prismShape
    const drawn = figures.prism ?? figures.solid
    if (stated === undefined || drawn === null || (drawn.shape !== "prism" && drawn.shape !== "cuboid")) return null
    const prismMetrics = drawn.shape === "cuboid"
      ? {
          sides: 4,
          regular: Math.abs(drawn.sizeX - drawn.sizeY) <= 1e-6 * Math.max(1, drawn.sizeX),
          upright: true
        }
      : { sides: drawn.sides, regular: drawn.regular, upright: drawn.upright }
    const failures: string[] = []
    if (stated.sides !== undefined && prismMetrics.sides !== stated.sides) failures.push(`底面边数实测 ${prismMetrics.sides}，题设要求 ${stated.sides}`)
    if (stated.regular === true && !prismMetrics.regular) failures.push("底面不是正多边形（各边相等且顶点共圆才成立）")
    if (stated.straight === true && !prismMetrics.upright) failures.push("题设要求直棱柱，但侧棱不垂直底面")
    if (stated.straight === false && prismMetrics.upright) failures.push("题设要求斜棱柱，但侧棱垂直底面")
    const actual = failures.length === 0 ? 0 : 1
    return {
      actual,
      expected: 0,
      tolerance: 1e-9,
      detail: failures.length === 0
        ? `实测棱柱：底面 ${prismMetrics.sides} 边、${prismMetrics.regular ? "正多边形" : "非正多边形"}、${prismMetrics.upright ? "直棱柱" : "斜棱柱"}；与题设形状一致。`
        : `实测棱柱：底面 ${prismMetrics.sides} 边、${prismMetrics.regular ? "正多边形" : "非正多边形"}、${prismMetrics.upright ? "直棱柱" : "斜棱柱"}；${failures.join("；")}。`
    }
  }
  if (item.kind === "solidDimension") {
    /**
     * **实体尺寸**（2026-10-20）：题面写的是"这条圆锥的底面半径是 2"，判据量的是
     * 候选图里那条新画的圆锥自己的 `radius` / `height` 算出来的那个量。
     *
     * 形状对不上（题面说的圆柱、图上画的是圆锥）**不硬量** —— 返回 `null` 落未核验，
     * 因为那时"量的是哪条实体"本身就不成立。
     */
    const stated = item.solid
    const drawn = (stated ? figures.solids?.find((s) => s.shape === stated.shape) : undefined) ?? figures.solid
    /**
     * **一般多面体的外接球要一起判两件事**（2026-10-20）：① 顶点**是不是真的在同一个球面上**
     * （最小二乘的残差）；② 这个球的半径与题面写的数差多少。两个都是长度量，残余取较大者。
     * 少了①的话，"顶点根本不共球"的图会被最小二乘凑出一个像模像样的半径混过去。
     */
    if (stated?.shape === "polyhedron" && stated.metric === "circumradius") {
      if (item.value === undefined || drawn === null || drawn.shape !== "polyhedron" || drawn.circumsphere === null) return null
      return {
        actual: Math.max(drawn.circumsphere.residual, Math.abs(drawn.circumsphere.radius - item.value)),
        expected: 0,
        tolerance: distanceTolerance(Math.max(Math.abs(item.value), 1)),
        detail: `实测外接球半径 ${drawn.circumsphere.radius.toPrecision(6)}、顶点到球心的最大偏差 ${drawn.circumsphere.residual.toPrecision(3)}（共 ${drawn.vertices.length} 个顶点；偏差不为 0 就说明这些顶点**不在同一个球面上**）；题设要求外接球半径 ${item.value}。`
      }
    }
    /**
     * **内切球同构**（2026-10-20）：① 各面到球心的偏差（是不是真的与每个面**相切**）；
     * ② 这个半径与题面的差。两个都是长度量，残余取较大者 —— 只比②的话，"四个面根本不共切一球"
     * 的图会被最小二乘凑出一个半径混过去。
     */
    if (stated?.shape === "polyhedron" && stated.metric === "inradius") {
      if (item.value === undefined || drawn === null || drawn.shape !== "polyhedron" || drawn.insphere === null) return null
      return {
        actual: Math.max(drawn.insphere.residual, Math.abs(drawn.insphere.radius - item.value)),
        expected: 0,
        tolerance: distanceTolerance(Math.max(Math.abs(item.value), 1)),
        detail: `实测内切球半径 ${drawn.insphere.radius.toPrecision(6)}、各面到球心的最大偏差 ${drawn.insphere.residual.toPrecision(3)}（偏差不为 0 就说明这些面**不与同一个球相切**；体积 ${drawn.volume.toPrecision(6)}、表面积 ${drawn.surfaceArea.toPrecision(6)}，3V/S = ${((3 * drawn.volume) / drawn.surfaceArea).toPrecision(6)} 可交叉复核）；题设要求内切球半径 ${item.value}。`
      }
    }
    if (stated === undefined || item.value === undefined || drawn === null || drawn.shape !== stated.shape) return null
    const measured = measureSolid(drawn, stated.metric)
    if (measured === null || !Number.isFinite(measured)) return null
    const label = SOLID_DIMENSION_LABEL[stated.metric]
    /** 底下那两个数**各形状不一样**，所以这段说明也按形状写（说错一个数就是假话）。 */
    const basis = drawn.shape === "pyramid"
      ? `正 ${drawn.sides} 棱锥，底面边长 ${drawn.baseEdge.toPrecision(6)}、侧棱长 ${drawn.lateralEdge.toPrecision(6)}、高 ${drawn.height.toPrecision(6)}`
      : drawn.shape === "prism"
        ? `棱柱，底面边长 ${drawn.baseEdge === null ? "（底面不是正多边形，没有唯一值）" : drawn.baseEdge.toPrecision(6)}、两底面垂直高 ${drawn.height.toPrecision(6)}、侧棱长 ${drawn.lateralEdge.toPrecision(6)}`
        : drawn.shape === "sphere"
          ? `球的半径 ${drawn.radius.toPrecision(6)}`
          : drawn.shape === "cuboid"
            ? `长方体的三条棱 ${drawn.sizeX.toPrecision(6)}、${drawn.sizeY.toPrecision(6)}、${drawn.sizeZ.toPrecision(6)}`
            : drawn.shape === "polyhedron"
              ? `多面体的体积 ${drawn.volume.toPrecision(6)}、表面积 ${drawn.surfaceArea.toPrecision(6)}`
              : `${drawn.shape === "cone" ? "圆锥" : "圆柱"}，半径 ${drawn.radius.toPrecision(6)}、高 ${drawn.height.toPrecision(6)}`
    return {
      actual: measured,
      expected: item.value,
      // 容差随**量级**走：面积是 L²、体积是 L³，与半径同一把 1e-6 的尺子会让大数永远过、小数永远不过。
      tolerance: distanceTolerance(Math.max(Math.abs(item.value), Math.abs(measured), 1)),
      detail: `实测${basis}，${label} ${measured.toPrecision(6)}；题设要求 ${label} ${item.value}。`
    }
  }
  if (item.kind === "conicAxes") {
    const stated = item.conic
    const drawn = figures.conic
    if (stated === undefined || drawn === null) return null
    const tolerance = distanceTolerance(1)
    if (stated.kind === "ellipse" && drawn.kind === "ellipse") {
      const gap = Math.max(Math.abs(drawn.radiusX - stated.radiusX), Math.abs(drawn.radiusY - stated.radiusY))
      return { actual: gap, expected: 0, tolerance, detail: `实测 ${describeConic(drawn)}；题设要求 ${describeConic(stated)}。` }
    }
    if (stated.kind === "hyperbola" && drawn.kind === "hyperbola") {
      /**
       * **轴单独判、不与数值差混在一起**：混进去的话"轴反了"会被当成"差了多少"报出来，
       * 而用户看到的两个半轴其实**一模一样** —— 那句话会让人以为系统算错了数。
       */
      if (drawn.axis !== stated.axis) {
        return { actual: 1, expected: 0, tolerance: 1e-9, detail: `实测 ${describeConic(drawn)}；题设要求 ${describeConic(stated)} —— 半轴相同也是另一条曲线。` }
      }
      const gap = Math.max(Math.abs(drawn.radiusX - stated.radiusX), Math.abs(drawn.radiusY - stated.radiusY))
      return { actual: gap, expected: 0, tolerance, detail: `实测 ${describeConic(drawn)}；题设要求 ${describeConic(stated)}。` }
    }
    if (stated.kind === "parabola" && drawn.kind === "parabola") {
      if (drawn.axis !== stated.axis) {
        return { actual: 1, expected: 0, tolerance: 1e-9, detail: `实测 ${describeConic(drawn)}；题设要求 ${describeConic(stated)} —— 开口方向不同就是另一条曲线。` }
      }
      const gap = Math.abs(drawn.focalParameter - stated.focalParameter)
      return { actual: gap, expected: 0, tolerance, detail: `实测 ${describeConic(drawn)}；题设要求 ${describeConic(stated)}。` }
    }
    /**
     * **圆**：圆心与半径**各自**比。只比半径的话，一个"半径对、位置挪了三格"的圆会被判通过 ——
     * 那是错的图，只是看起来很像。残差取两者的较大值（与"点在线段上"那条同一口径）。
     */
    if (stated.kind === "circle" && drawn.kind === "circle") {
      const centerGap = Math.hypot(drawn.centerX - stated.centerX, drawn.centerY - stated.centerY)
      const radiusGap = Math.abs(drawn.radius - stated.radius)
      return { actual: Math.max(centerGap, radiusGap), expected: 0, tolerance, detail: `实测 ${describeConic(drawn)}；题设要求 ${describeConic(stated)}。` }
    }
    // 种类不同 ⇒ 图上根本不是题面说的那种曲线。
    return null
  }
  if (item.kind === "parameterDomain") {
    const drawn = figures.conic
    if (drawn === null || item.domain === undefined) return null
    if (drawn.kind === "ellipse") {
      const ok = drawn.radiusX > 0 && drawn.radiusY > 0 && (item.domain.variables.length < 2 || Math.abs(drawn.radiusX - drawn.radiusY) > 1e-6)
      return { actual: ok ? 0 : 1, expected: 0, tolerance: UNITLESS_TOLERANCE, detail: ok ? `参数定义域 ${item.domain.expression} 满足。` : `参数定义域 ${item.domain.expression} 未满足。` }
    }
    if (drawn.kind === "hyperbola") {
      const ok = drawn.radiusX > 0 && drawn.radiusY > 0
      return { actual: ok ? 0 : 1, expected: 0, tolerance: UNITLESS_TOLERANCE, detail: ok ? `参数定义域 ${item.domain.expression} 满足。` : `参数定义域 ${item.domain.expression} 未满足。` }
    }
    return null
  }
  /**
   * **直线与圆锥曲线的交点**（Task 14）。
   *
   * 判据分两层，两层缺一不可：
   *
   * ① **定性**：把题面那条直线与**最终落盘的**那条曲线交给内核的**代数**求解器
   *   （`intersectLineWithConic`，判别式给重数），档位必须与题面声称的**同名**
   *   —— `相交于 A、B 两点` ⇒ `secant`、`相切` ⇒ `tangent`、`只有一点` ⇒ `single`、`没有交点` ⇒ `none`。
   *   **不用采样**：采样法区分不开"相切"与"两个极近的交点"，而"相切"恰恰是题面会明说的东西。
   * ② **定量**：代数算出来的**每一个**交点，最终图上都得有个点名落在那儿（容差内）。
   *   **少一个就是失败** —— 这正是计划点名的"丢一交点必须真红"：图看起来很像、数少一个，
   *   在旧实现里只会走 `null` ⇒ **未核验**，永远不会红。
   *
   * 题面点了名（`相交于 A、B 两点`）时还要核对那两个名字都落在算出来的交点上：
   * 位置对而名字错，对用户来说仍然是错的图。
   */
  if (item.kind === "conicChord") {
    const stated = item.line
    const expectation = item.expectation
    const figure = figures.conic
    if (stated === undefined || expectation === undefined || figure === null) return null
    // 竖直线必须单独构造：斜截式里它是一条竖到无法表达的线。
    const line = stated.kind === "vertical"
      ? { a: { x: stated.x, y: 0 }, b: { x: stated.x, y: 1 } }
      : { a: { x: 0, y: stated.intercept }, b: { x: 1, y: stated.slope + stated.intercept } }
    const algebraic = intersectLineWithConic(line, figure.primitive)
    // 退化（零长直线 / 退化的曲线）⇒ 如实说"未核验"，不硬判。
    if (algebraic.kind === "degenerate") return null
    const tolerance = distanceTolerance(1)
    const expectedPoints = algebraic.kind === "secant"
      ? [...algebraic.points]
      : algebraic.kind === "tangent" || algebraic.kind === "single"
        ? [algebraic.point]
        : []
    if (algebraic.kind !== expectation) {
      return { actual: 1, expected: 0, tolerance: 1e-9, detail: `题面说这条直线与曲线${describeChordExpectation(expectation)}，实测是${describeChordExpectation(algebraic.kind)}。` }
    }
    const drawn = figures.planarPoints
    const near = (entry: { x: number; y: number }, point: { x: number; y: number }) => Math.hypot(entry.x - point.x, entry.y - point.y) <= tolerance
    /**
     * **题面点了名，才要求"图上必须有这些点"**。只写"相切"时题面主张的是这条直线与曲线的相对
     * 位置，那件事由上面那一层回答就够了 —— 再要求图上多一个切点，是替题面加戏。
     */
    const missing = item.targets.length > 0 ? expectedPoints.filter((point) => !drawn.some((entry) => near(entry, point))) : []
    if (missing.length > 0) {
      const where = expectedPoints.map((point) => `(${formatNumber(point.x)}, ${formatNumber(point.y)})`).join("、")
      return {
        actual: missing.length,
        expected: 0,
        tolerance,
        detail: `题面说这条直线与曲线${describeChordExpectation(expectation)}：代数上确实有 ${expectedPoints.length} 个交点（${where}），但图上只找到 ${expectedPoints.length - missing.length} 个 —— 丢了 ${missing.length} 个交点。`
      }
    }
    if (item.targets.length > 0) {
      const unmatched = item.targets.filter((name) => {
        const entry = drawn.find((candidatePoint) => candidatePoint.name === name)
        return entry === undefined || !expectedPoints.some((point) => near(entry, point))
      })
      if (unmatched.length > 0) {
        return { actual: 1, expected: 0, tolerance, detail: `题面点了 ${item.targets.join("、")}，但 ${unmatched.join("、")} 没有落在算出来的交点上。` }
      }
    }
    return { actual: 0, expected: 0, tolerance, detail: `已按候选图坐标核验：这条直线与曲线${describeChordExpectation(expectation)}，交点个数与位置都对得上。` }
  }
  /**
   * **点在圆锥曲线上**（施工单①，2026-10-15）：`P 是椭圆上任意一点`。
   *
   * 判据三层，每一层都问**候选图自己**：
   * ① 图上有没有**恰好一条**新画的圆锥曲线（`candidateConic`，与 `conicAxes` 同一处判据）；
   * ② 它是不是**题面说的那一种** —— 题面说椭圆而图上画的是抛物线时，这不是"残差大小"能表达的错，
   *   所以与 `conicAxes` 的"轴反了"同一档：直接判失败并说清两种曲线（**不拿抛物线替椭圆判 P**）；
   * ③ 那一点离这条曲线多远 —— 交给内核 `conicResidualAt`（复用 `conic-line.ts` 的局部隐式形式，
   *   **这里不写第二份方程**）。点在不在图上由点名表决定：图上没有 `P` 时返回 `null`，
   *   由调用方如实报"点名缺失：P"，**不硬凑一个点**。
   *
   * **"任意一点"那层普遍性不属于这一条**：这里核的是图上这一点（实例）。
   * 题面自己写了"任意"时，理由里另有一句**指回报告证明范围**的披露 ——
   * 少了它，一个绿字很容易被读成"对任意点都成立"。
   */
  if (item.kind === "pointOnConic") {
    const name = item.targets[0]
    const figure = figures.conic
    if (name === undefined || figure === null) return null
    if (item.conicKind !== undefined && figure.kind !== item.conicKind) {
      return {
        actual: 1,
        expected: 0,
        tolerance: 1e-9,
        detail: `题面说的是${conicKindName(item.conicKind)}，而图上唯一那条圆锥曲线是${conicKindName(figure.kind)} —— 图上没有题面说的那种曲线，点 ${name} 也就无从谈起。`
      }
    }
    const point = points.get(name)
    if (point === undefined) return null
    const evidence = conicResidualAt(figure.primitive, { x: point.x, y: point.y })
    if (evidence === null) return null
    const universal = /任意|任取/.test(item.sourceText)
      ? "（题面写的是**任意**一点：这一条核的是**图上这一点**，不是对任意点的证明 —— 「任意一点都成立」那层普遍性由报告的证明范围如实承担。）"
      : ""
    return {
      actual: evidence.residual,
      expected: 0,
      tolerance: distanceTolerance(1),
      detail: `实测点 ${name} (${formatNumber(point.x)}, ${formatNumber(point.y)}) 到这条曲线的残差 ${formatNumber(evidence.residual)}（0 = 正好在曲线上；这是**一阶**距离估计，不是精确距离）。${universal}`
    }
  }
  /**
   * **切线**（V0d）：题面只说"在 `x = 1` 处的切线"，斜率由**函数**决定。
   *
   * 所以两个数都要比，而且都不许读图元里那个自报的 `slope`：
   * ① 切点的横坐标必须就是题面说的那个 `x`（管"切在不在题面说的位置"）；
   * ② 斜率必须等于核验器**自己数值求出来**的 `f′(x)`（管"斜率对不对"）。
   *
   * 没有来源函数 ⇒ 求不了导 ⇒ 返回 `null`，由调用方如实报"未核验"。
   * **不许**退化成"那就只查横坐标吧" —— 那只核验了一半，却看起来像全过了。
   */
  if (item.kind === "commonTangent") {
    const stated = item.expressions
    const candidates = figures.commonTangents
    const expectedCount = item.value
    if (stated === undefined || expectedCount === undefined || candidates.length === 0) return null
    const fail = (detail: string) => ({ actual: 1, expected: 0, tolerance: 1e-9, evidence: "verified-numeric" as const, detail })
    if (candidates.length !== expectedCount) return fail("题面要求 " + expectedCount + " 条公切线，候选图实际有 " + candidates.length + " 条。")
    if (candidates.some((entry) => entry.branch === null || !Number.isInteger(entry.branch) || entry.branch < 0)) return fail("候选图中的公切线缺少有效 branch，不能确认每条解对应哪一支。")
    const branches = candidates.map((entry) => entry.branch as number)
    if (new Set(branches).size !== branches.length) return fail("候选图重复了公切线 branch：" + branches.join("、") + "。")
    if (candidates.some((entry) => entry.source === null || entry.otherSource === null)) return null
    const first = candidates[0]!.source!
    const second = candidates[0]!.otherSource!
    const statedNames = statedCurveNames(item.sourceText)
    if (statedNames.length === 2) {
      const firstLabel = functionLabel(first.label ?? "")
      const secondLabel = functionLabel(second.label ?? "")
      if ((firstLabel !== undefined && firstLabel !== statedNames[0]) || (secondLabel !== undefined && secondLabel !== statedNames[1])) {
        return null
      }
    }
    const firstGap = curveGapAcrossBreaks(stated[0], first)
    const secondGap = curveGapAcrossBreaks(stated[1], second)
    if (firstGap === null || secondGap === null) return null
    const firstTol = distanceTolerance(firstGap.maxAbsY)
    const secondTol = distanceTolerance(secondGap.maxAbsY)
    if (firstGap.worst > firstTol || secondGap.worst > secondTol) return fail("候选图的两条函数与题面不一致：第一条最大偏差 " + firstGap.worst.toPrecision(5) + "，第二条最大偏差 " + secondGap.worst.toPrecision(5) + "。")
    if (candidates.some((entry) => {
      const source = entry.source!
      const other = entry.otherSource!
      return source.id !== first.id || other.id !== second.id
        || Math.abs(source.domain[0] - first.domain[0]) > 1e-9 || Math.abs(source.domain[1] - first.domain[1]) > 1e-9 || Math.abs(other.domain[0] - second.domain[0]) > 1e-9 || Math.abs(other.domain[1] - second.domain[1]) > 1e-9
    })) return fail("公切线没有全部引用同一对题面函数，不能把候选支混在一起核验。")
    const solved = commonTangents(first.expression, second.expression, first.domain, second.domain)
    if (solved.status !== "solved" || !solved.complete) return null
    if (solved.tangents.length !== expectedCount) return fail("独立重算得到 " + solved.tangents.length + " 条公切线，而题面要求 " + expectedCount + " 条。")
    for (const entry of candidates) {
      const expected = solved.tangents[entry.branch as number]
      if (expected === undefined) return fail("候选图引用了不存在的公切线 branch " + entry.branch + "。")
      const intercept = entry.pointY - entry.slope * entry.x
      const firstVerdict = verifyTangentLine(first.expression, first.domain, { slope: entry.slope, intercept })
      const secondVerdict = verifyTangentLine(second.expression, second.domain, { slope: entry.slope, intercept })
      const lineGap = Math.max(Math.abs(entry.slope - expected.slope), Math.abs(intercept - expected.intercept))
      if (!firstVerdict.tangent || !secondVerdict.tangent || lineGap > distanceTolerance(Math.max(1, Math.abs(expected.slope), Math.abs(expected.intercept)))) {
        return fail("branch " + entry.branch + " 的直线没有同时与两条函数相切：" + firstVerdict.reason + "；" + secondVerdict.reason)
      }
    }
    return { actual: 0, expected: 0, tolerance: 1e-9, evidence: "verified-numeric" as const, detail: "独立重算确认 " + expectedCount + " 条公切线；每条都同时与两条题面函数相切。" }
  }
  if (item.kind === "tangentAt") {
    const stated = item.value
    const tangent = figures.tangent
    if (stated === undefined || tangent === null || tangent.source === null) return null
    const abscissaGap = Math.abs(tangent.x - stated)
    /**
     * **先问"这一点有没有切线"**（Task 15）。中心差分在 `|x|` 的尖点处给出 `0`，
     * 于是"斜率 = 0"成立、判据通过 —— 一条水平线被当成尖点处的切线。
     * 可导性由**单侧差商**判，左侧 −1、右侧 +1 会把这件事直接说穿。
     */
    const differentiability = differentiabilityAt(tangent.source.expression, stated, tangent.source.domain)
    if (!differentiability.differentiable) {
      return {
        actual: 1,
        expected: 0,
        tolerance: 1e-9,
        evidence: "verified-numeric" as const,
        detail: `题面要求在 x = ${formatNumber(stated)} 处作切线，但${differentiability.reason}`
      }
    }
    const expectedSlope = derivativeAt(tangent.source, stated)
    if (expectedSlope === null) return null
    const abscissaTol = Math.max(1e-5, distanceTolerance(Math.abs(stated)))
    if (abscissaGap > abscissaTol) {
      return {
        actual: abscissaGap,
        expected: 0,
        tolerance: abscissaTol,
        evidence: "verified-numeric" as const,
        detail: `切点画在 x = ${formatNumber(tangent.x)}，题设要求 x = ${formatNumber(stated)}。`
      }
    }
    const slopeGap = Math.abs(tangent.slope - expectedSlope)
    if (slopeGap > distanceTolerance(expectedSlope)) {
      return {
        actual: slopeGap,
        expected: 0,
        tolerance: distanceTolerance(expectedSlope),
        evidence: "verified-numeric" as const,
        detail: `切线斜率实测 ${formatNumber(tangent.slope)}；由函数算得 f′(${formatNumber(stated)}) = ${formatNumber(expectedSlope)}。`
      }
    }
    /**
     * **斜率对了，还要问"这条直线本身是不是切线"**（Task 15）。
     *
     * 截距由图元**自报的切点纵坐标**决定，而那个数是内核填的。只比斜率的话，
     * "切点落在曲线外"（例如 `(1, 5)` 配斜率 0 ⇒ 直线 `y = 5`）会被判通过 ——
     * 那不可能是切线，它压根不碰这条曲线。所以这里把整条直线交给内核独立验一遍。
     */
    const intercept = tangent.pointY - tangent.slope * tangent.x
    const verdict = verifyTangentLine(tangent.source.expression, tangent.source.domain, { slope: tangent.slope, intercept })
    if (!verdict.tangent) {
      return {
        actual: verdict.residual,
        expected: 0,
        tolerance: distanceTolerance(1),
        evidence: "verified-numeric" as const,
        detail: `斜率与 f′(${formatNumber(stated)}) 一致，但这条直线整体与曲线不相切：${verdict.reason}`
      }
    }
    return {
      actual: 0,
      expected: 0,
      tolerance: distanceTolerance(expectedSlope),
      evidence: "verified-numeric" as const,
      detail: `切点与斜率都由核验器自己算：f′(${formatNumber(stated)}) = ${formatNumber(expectedSlope)}；直线在 x = ${formatNumber(verdict.parameter ?? stated)} 处与曲线相切。`
    }
  }
  if (item.kind === "functionGraph") {
    const stated = item.expression
    if (stated === undefined || figures.curve === null) return null
    const drawn = figures.curve
    /**
     * **断点必须一一对上**（Task 15）。这是"断点被连线"的判据：
     * 题面 `(x²−1)/(x−1)` 在 `x = 1` 没有定义，图上画成连续的 `x + 1` ——
     * 两侧的函数值处处相等，可它把一个断点画没了，那是另一条曲线。
     */
    const statedEvidence = functionGraphEvidence(stated, drawn.domain)
    const drawnEvidence = functionGraphEvidence(drawn.expression, drawn.domain)
    if (statedEvidence.segments.length === 0 || drawnEvidence.segments.length === 0) return null
    const breakTolerance = Math.max(0.01, (drawn.domain[1] - drawn.domain[0]) / 100)
    const mismatch = statedEvidence.breaks.length !== drawnEvidence.breaks.length
      || statedEvidence.breaks.some((entry, index) => Math.abs(entry - drawnEvidence.breaks[index]) > breakTolerance)
    if (mismatch) {
      const at = (breaks: readonly number[]) => breaks.length > 0 ? `${breaks.map(formatNumber).join("、")} 处断开（${breaks.length + 1} 段）` : "整段都没有断点"
      return {
        actual: 1,
        expected: 0,
        tolerance: 1e-9,
        evidence: "plot-only" as const,
        detail: `题面那条函数在 ${at(statedEvidence.breaks)}，图上画的却在 ${at(drawnEvidence.breaks)} —— 两条曲线的定义域不是一回事（把断点画成了连续曲线，或反过来）。`
      }
    }
    const gapResult = curveGapAcrossBreaks(stated, drawn)
    if (gapResult === null) return null
    const breakNote = statedEvidence.breaks.length > 0
      ? `（在 ${statedEvidence.breaks.map(formatNumber).join("、")} 处断开，两侧各一段；断点本身不参与比较）`
      : ""
    return {
      actual: gapResult.worst,
      expected: 0,
      tolerance: distanceTolerance(gapResult.maxAbsY),
      // 采样比"值相等"**不是**符号证明，这一条永远只是折线证据。
      evidence: "plot-only" as const,
      detail: `图上画的是 ${drawn.expression}；题设要求 ${stated}${breakNote}（在 ${CURVE_SAMPLES} 个采样点上比函数值）。`
    }
  }
  return undefined
}
