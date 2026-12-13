import {
  crossVector3,
  dihedralAngleDetail3,
  dotVector3,
  lengthVector3,
  subtractVector3,
  type Vector3
} from "@draw/geometry-kernel"
import { type DiagramObligation } from "../diagramObligations"
import {
  type FigureContext,
  type ObligationCalcResult,
  UNITLESS_TOLERANCE,
  ANGLE_TOLERANCE_DEGREES,
  distanceTolerance,
  length
} from "./verificationTypes"
import { formatNumber } from "./candidateCurveExtraction"

export function evaluatePointMetricObligation(
  item: DiagramObligation,
  vertices: readonly Vector3[],
  figures: FigureContext
): ObligationCalcResult | null | undefined {
  const at = (index: number): Vector3 => vertices[index]!
  const numeric = item.value
  if (item.kind === "pointCoordinate") {
    const coordinate = item.coordinate
    if (item.targets.length !== 1 || coordinate === undefined || ![coordinate.x, coordinate.y, coordinate.z].every(Number.isFinite)) return null
    const coordScale = Math.max(1, Math.hypot(coordinate.x, coordinate.y, coordinate.z))
    return { actual: length(at(0), coordinate), expected: 0, tolerance: distanceTolerance(coordScale) }
  }
  if (item.kind === "rectangle") {
    /**
     * **矩形判据**（A3，2026-10-26）：四个点必须同时满足
     * ① 非退化（面积 > 0）；② 顶点闭合（`A+C = B+D`，即平行四边形）；③ 共面；
     * ④ 四个角都是直角。**只查"相邻边垂直"是不够的** —— 三维里斜四边形也能凑出三个直角。
     *
     * 返回值分两类：角不对时给**归一化点积**（无量纲），结构与共面不对时给**长度残差**。
     */
    if (vertices.length < 4) return null
    const [a, b, c, d] = vertices as [Vector3, Vector3, Vector3, Vector3]
    const sideLengths = [length(a, b), length(b, c), length(c, d), length(d, a)]
    const scale = Math.max(...sideLengths)
    if (!(scale > 1e-10)) return null
    const normal = crossVector3(subtractVector3(b, a), subtractVector3(c, b))
    const areaTwice = lengthVector3(normal)
    const tolerance = distanceTolerance(scale)
    if (!(areaTwice > 1e-10)) {
      return { actual: Number.POSITIVE_INFINITY, expected: 0, tolerance, detail: "四边形面积为 0（退化），不是矩形。" }
    }
    const planeDistance = Math.abs(dotVector3(subtractVector3(d, a), normal)) / areaTwice
    const closure = lengthVector3(subtractVector3(subtractVector3(b, a), subtractVector3(c, d)))
    /**
     * **相邻边垂直**：环上四条边向量 `AB / BC / CD / DA`，检查每一对相邻边的夹角
     *（`AB·BC`、`BC·CD`、`CD·DA`、`DA·AB`）。注意不是"顶点到两个邻居"那种写法 ——
     * 环上顶点 `A` 的邻居是 `B` 与 `D`，写成 `(A,B,C)` 会去量对角线 `AC` 与边 `AB` 的夹角。
     */
    const edges = [subtractVector3(b, a), subtractVector3(c, b), subtractVector3(d, c), subtractVector3(a, d)]
    let worstCosine = 0
    for (let index = 0; index < edges.length; index += 1) {
      const left = edges[index]!
      const right = edges[(index + 1) % edges.length]!
      const denominator = lengthVector3(left) * lengthVector3(right)
      if (!(denominator > 1e-20)) return null
      worstCosine = Math.max(worstCosine, Math.abs(dotVector3(left, right) / denominator))
    }
    if (worstCosine > 1e-4) {
      return { actual: worstCosine, expected: 0, tolerance: 1e-4, detail: `四个角里有不垂直的：最大 |cos|=${worstCosine.toPrecision(6)}。` }
    }
    const residual = Math.max(closure, planeDistance)
    return {
      actual: residual,
      expected: 0,
      tolerance,
      detail: `闭合残差 ${closure.toPrecision(6)}、共面残差 ${planeDistance.toPrecision(6)}、最大 |cos|=${worstCosine.toPrecision(6)}。`
    }
  }
  if (item.kind === "fixedLength") {
    if (numeric === undefined) return null
    return { actual: length(at(0), at(1)), expected: numeric, tolerance: distanceTolerance(numeric) }
  }
  if (item.kind === "equalLength") {
    const first = length(at(0), at(1))
    const second = length(at(2), at(3))
    if (Math.min(first, second) <= 1e-10) return null
    return { actual: second, expected: first, tolerance: distanceTolerance(first) }
  }
  if (item.kind === "equilateral") {
    const ab = length(at(0), at(1))
    const bc = length(at(1), at(2))
    const ca = length(at(2), at(0))
    if (Math.min(ab, bc, ca) <= 1e-10 || lengthVector3(crossVector3(subtractVector3(at(1), at(0)), subtractVector3(at(2), at(0)))) <= 1e-10) return null
    return { actual: Math.max(ab, bc, ca) - Math.min(ab, bc, ca), expected: 0, tolerance: distanceTolerance(ab) }
  }
  if (item.kind === "segmentRatio") {
    if (numeric === undefined) return null
    const [d, e, eAgain, a] = vertices as Vector3[]
    /**
     * **同一个 kind 装两种写法**（2026-10-10 用户现场）：
     * - `DE=2EA` —— **一个点把一条线段分开**：targets `[D,E,E,A]`（中间那个点名重复），判 `DE/EA`，
     *   而且要求 E **在线段 DA 上**（只看比值会把"斜着放在旁边"也判过）；
     * - `AD=2AB` —— **两条不同线段的倍数**：targets `[A,D,A,B]`（不重复），判 `|AD|/|AB|`。
     *
     * 判据原先只有第一支（`e !== eAgain` 直接 `return null`），于是第二支**永远核不了** ——
     * 只要题面里写了「AD=2AB」这种"两条线段成倍数"，门禁就永远不放行。抽取器早就把两种形状
     * 编得不一样（重复 / 不重复），缺的只是判据这一支。
     *
     * **2026-10-27 补：形状重复不等于"点分线段"**（§4.7 缺陷）。`AB=2BC=4` 与 `DE=2EA` 的
     * targets 一字排开都是 `[X,Y,Y,Z]`，但前者是矩形两条**边**的长度比（`B` 不在 `AC` 上），
     * 后者才是定比分点。旧判据拿"中间点名重复"当唯一线索 ⇒ 矩形上要求 `|AB|+|BC|=|AC|`
     * ⇒ 残差 1.5279 ⇒ 整题 `diagram_condition_failed`。于是改成读**读取器写下的来源**：
     * `item.splitPoint === false` ⇒ 只比长度比；其它（`true` / 缺省）⇒ 两件事一起判。
     * 缺省时仍按形状推断，只为兼容手工构造的旧义务（不走读取器的那条路）。
     * **`splitPoint` 只在"中间重复"这种形状上才有意义** —— 例如链式 `AE=2/5 AD`
     *（targets `[A,E,A,D]`）说的是 `AE/AD`，共享点在**两端**，那时永远走比值支。
     */
    const sharedMiddle = e !== undefined && e === eAgain
    // 裸比例不推断共线：仅当明确标明 splitPoint: true 时才校验共线与线段内；常规位置约束由 pointOnSegment 承担。
    const split = sharedMiddle && item.splitPoint === true
    const fmtPt = (p: Vector3): string =>
      Math.abs(p.z) <= 1e-9
        ? `(${Number(p.x.toFixed(4))}, ${Number(p.y.toFixed(4))})`
        : `(${Number(p.x.toFixed(4))}, ${Number(p.y.toFixed(4))}, ${Number(p.z.toFixed(4))})`
    if (!split) {
      const numerator = length(d, e)
      const denominator = length(eAgain, a)
      if (denominator <= 1e-10) return null
      const ratioVal = numerator / denominator
      const [n0, n1, n2, n3] = item.targets
      const swappedHint = Math.abs(numeric - 1) > 1e-3 && ratioVal > 1e-9 && Math.abs(1 / ratioVal - numeric) <= 1e-2
        ? `（实测比值≈1/${numeric}，将 ${n0}/${n1} 与 ${n2}/${n3} 对应点互换即可！）`
        : `（若方向/端点写反或斜率有误，请重算交点与斜率使比值为 ${numeric}。）`
      return {
        actual: ratioVal,
        expected: numeric,
        tolerance: UNITLESS_TOLERANCE,
        ...(Math.abs(ratioVal - numeric) > UNITLESS_TOLERANCE
          ? {
              detail: `实测 |${n0}${n1}|=${numerator.toPrecision(5)}, |${n2}${n3}|=${denominator.toPrecision(5)}，比值=${ratioVal.toPrecision(5)}，题设要求 ${numeric}；当前坐标 ${n0}=${fmtPt(d)}, ${n1}=${fmtPt(e)}, ${n2}=${fmtPt(eAgain)}, ${n3}=${fmtPt(a)}。${swappedHint}`
            }
          : {})
      }
    }
    const de = length(d, e)
    const ea = length(e, a)
    const da = length(d, a)
    if (ea <= 1e-10 || da <= 1e-10) return null
    // DE=2EA includes E on the segment DA, not merely a coincidental length ratio.
    const segmentGap = Math.abs(de + ea - da)
    const [n0, n1, n2, n3] = item.targets
    if (segmentGap > distanceTolerance(da)) {
      return {
        actual: segmentGap,
        expected: 0,
        tolerance: distanceTolerance(da),
        detail: `点 ${n1}=${fmtPt(e)} 不在线段 ${n0}${n3} 内（${n0}=${fmtPt(d)}, ${n3}=${fmtPt(a)}，|${n0}${n1}|+|${n1}${n3}|=${(de + ea).toPrecision(5)}, |${n0}${n3}|=${da.toPrecision(5)}），共线/顺序有误。`
      }
    }
    const splitRatio = de / ea
    const invSplitRatio = splitRatio > 1e-9 ? 1 / splitRatio : 0
    const splitSwapHint = Math.abs(numeric - 1) > 1e-3 && splitRatio > 1e-9 && Math.abs(invSplitRatio - numeric) <= 1e-2
      ? `（实测比值≈1/${numeric}，只需互换 ${n0} 与 ${n3} 的命名或 selection 即可满足！）`
      : `（注意：即使互换 ${n0}/${n3}，反向比值=${invSplitRatio.toPrecision(5)} 仍不等于 ${numeric}，说明当前直线斜率本身有误——请重新联立直线与曲线方程并用韦达定理代数求解精确斜率 k，不要仅互换交点或只改斜率正负号。）`
    return {
      actual: splitRatio,
      expected: numeric,
      tolerance: UNITLESS_TOLERANCE,
      ...(Math.abs(splitRatio - numeric) > UNITLESS_TOLERANCE
        ? {
            detail: `实测 |${n0}${n1}|=${de.toPrecision(5)}, |${n2}${n3}|=${ea.toPrecision(5)}，比值=${splitRatio.toPrecision(5)}，题设要求 ${numeric}；当前坐标 ${n0}=${fmtPt(d)}, ${n1}=${fmtPt(e)}, ${n3}=${fmtPt(a)}。${splitSwapHint}`
          }
        : {})
    }
  }
  if (item.kind === "midpoint") {
    const middle = at(0)
    const average = { x: (at(1).x + at(2).x) / 2, y: (at(1).y + at(2).y) / 2, z: (at(1).z + at(2).z) / 2 }
    if (length(at(1), at(2)) <= 1e-10) return null
    return { actual: length(middle, average), expected: 0, tolerance: distanceTolerance(length(at(1), at(2))) }
  }
  /**
   * **点在线段上**（2026-10-15 用户现场，Rt△ABC 折起那道题）：`D 为 AC 上一点`。
   *
   * 与 `pointOnConic` **只差一个字**，但它是**两件事**，而且**必须分开说** ——
   * 因为它们不是同一种错：
   * ① **共线**：点到这条**直线**的距离必须为 0 ⇒ 不为 0 就是「**根本不在 `AC` 这条线上**」；
   * ② **在线段内**：参数 `t = (D−A)·(C−A)/|AC|²` 必须落在 `[0,1]` ⇒ `t<0` / `t>1` 是
   *    「**在延长线上**」。题面写的是「`AC` 上一点」，而「`AC` 的延长线上一点」是**另一件事** ——
   *    把这两种读错法说成同一句，用户不知道该改哪里。
   *
   * 残余取两者的**较大值**（等价于「点到这条线段的距离」）：`expected = 0`，
   * 容差用**长度那把尺子**并按 `|AC|` 缩放（与上面 `midpoint` 同一条约定 —— 所以 IR 那一侧
   * **不给**一个固定容差，见 `obligationIR.toleranceFor` 的说明）。
   * 点名缺失（图上没有 `D`/`A`/`C`）时返回 `null`，由调用方如实报「点名缺失：X」。
   *
   * **位置提醒（本轮踩到）**：这一支必须排在 `at` 的**定义之后**（`const at = …` 在下面）——
   * 早先挨着 `pointOnConic` 放，运行时 `ReferenceError: Cannot access 'at' before initialization`。
   */
  if (item.kind === "pointOnSegment") {
    const [name, from, to] = [item.targets[0], item.targets[1], item.targets[2]]
    if (name === undefined || from === undefined || to === undefined) return null
    const point = at(0)
    const start = at(1)
    const end = at(2)
    const span = length(start, end)
    if (span <= 1e-10) return null
    const along = ((point.x - start.x) * (end.x - start.x) + (point.y - start.y) * (end.y - start.y) + (point.z - start.z) * (end.z - start.z)) / (span * span)
    const foot = { x: start.x + along * (end.x - start.x), y: start.y + along * (end.y - start.y), z: start.z + along * (end.z - start.z) }
    const offLine = length(point, foot)
    /** 超出 `[0,1]` 的那一段，按长度计（`t<0` 是在起点这一侧的延长线上）。 */
    const outside = along < 0 ? -along * span : along > 1 ? (along - 1) * span : 0
    const tolerance = distanceTolerance(span)
    const fmtSegPt = (p: Vector3): string =>
      Math.abs(p.z) <= 1e-9
        ? `(${Number(p.x.toFixed(4))}, ${Number(p.y.toFixed(4))})`
        : `(${Number(p.x.toFixed(4))}, ${Number(p.y.toFixed(4))}, ${Number(p.z.toFixed(4))})`
    const minX = Number(Math.min(start.x, end.x).toFixed(4))
    const maxX = Number(Math.max(start.x, end.x).toFixed(4))
    const minY = Number(Math.min(start.y, end.y).toFixed(4))
    const maxY = Number(Math.max(start.y, end.y).toFixed(4))
    const detail = offLine > tolerance
      ? `实测点 ${name}=${fmtSegPt(point)} 到直线 ${from}${to} 的距离 ${formatNumber(offLine)}（0 = 正好在这条线上）—— 它**根本不在** ${from}${to} 这条线上。`
      : outside > tolerance
        ? `点 ${name}=${fmtSegPt(point)} 确实在直线 ${from}${to} 上，但**不在线段内**：参数 t=${formatNumber(along)} 落在 [0,1] 之外（超出 ${formatNumber(outside)}；线段 ${from}${to} 端点 ${from}=${fmtSegPt(start)}, ${to}=${fmtSegPt(end)}，范围 x∈[${minX},${maxX}], y∈[${minY},${maxY}]）—— 题面说的是「${from}${to} 上一点」，而这是**延长线**上的一点，两件事。若 ${name} 由直线与曲线的交点决定，请改选另一交点（如切换 min_y/max_y 或互换两交点命名）或调整直线斜率使其落在线段内。`
        : `点 ${name} 落在线段 ${from}${to} 上（参数 t=${formatNumber(along)}，到直线距离 ${formatNumber(offLine)}）。`
    return { actual: Math.max(offLine, outside), expected: 0, tolerance, detail }
  }
  if (item.kind === "planePerpendicular") {
    const firstCount = item.planeLengths?.[0] ?? item.targets.length / 2
    const secondCount = item.planeLengths?.[1] ?? item.targets.length - firstCount
    if (firstCount < 3 || firstCount > 6 || secondCount < 3 || secondCount > 6 || firstCount + secondCount !== vertices.length) return null
    const normal = (start: number) => crossVector3(subtractVector3(at(start + 1), at(start)), subtractVector3(at(start + 2), at(start)))
    const first = normal(0)
    const second = normal(firstCount)
    const firstMagnitude = lengthVector3(first)
    const secondMagnitude = lengthVector3(second)
    if (Math.min(firstMagnitude, secondMagnitude) <= 1e-10) return null
    for (let i = 3; i < firstCount; i += 1) {
      if (Math.abs(dotVector3(first, subtractVector3(at(i), at(0)))) / firstMagnitude > distanceTolerance(1)) return null
    }
    for (let i = 3; i < secondCount; i += 1) {
      if (Math.abs(dotVector3(second, subtractVector3(at(firstCount + i), at(firstCount)))) / secondMagnitude > distanceTolerance(1)) return null
    }
    return { actual: Math.abs(dotVector3(first, second)) / (firstMagnitude * secondMagnitude), expected: 0, tolerance: UNITLESS_TOLERANCE }
  }
  if (item.kind === "acuteTriangle") {
    if (vertices.length !== 3) return null
    const [a, b, c] = vertices as Vector3[]
    if (a === undefined || b === undefined || c === undefined) return null
    const angleAt = (vertex: Vector3, first: Vector3, second: Vector3): number | null => {
      const u = subtractVector3(first, vertex)
      const v = subtractVector3(second, vertex)
      const denominator = lengthVector3(u) * lengthVector3(v)
      if (!(denominator > 1e-12)) return null
      return (Math.acos(Math.min(1, Math.max(-1, dotVector3(u, v) / denominator))) * 180) / Math.PI
    }
    const angles = [angleAt(a, b, c), angleAt(b, a, c), angleAt(c, a, b)]
    if (angles.some((angle) => angle === null)) return null
    const maximum = Math.max(...(angles as number[]))
    return { actual: maximum >= 90 ? maximum - 90 + 1 : 0, expected: 0, tolerance: 1e-9 }
  }
  if (item.kind === "rightTriangle" || item.kind === "obtuseTriangle") {
    if (vertices.length !== 3) return null
    const [a, b, c] = vertices as Vector3[]
    if (a === undefined || b === undefined || c === undefined) return null
    const angleAt = (vertex: Vector3, first: Vector3, second: Vector3): number | null => {
      const u = subtractVector3(first, vertex)
      const v = subtractVector3(second, vertex)
      const denominator = lengthVector3(u) * lengthVector3(v)
      if (!(denominator > 1e-12)) return null
      return (Math.acos(Math.min(1, Math.max(-1, dotVector3(u, v) / denominator))) * 180) / Math.PI
    }
    const angles = [angleAt(a, b, c), angleAt(b, a, c), angleAt(c, a, b)]
    if (angles.some((angle) => angle === null)) return null
    const values = angles as number[]
    if (item.kind === "rightTriangle") {
      return { actual: Math.min(...values.map((angle) => Math.abs(angle - 90))), expected: 0, tolerance: ANGLE_TOLERANCE_DEGREES }
    }
    return { actual: Math.max(...values) > 90 ? 0 : 1, expected: 0, tolerance: 1e-9 }
  }
  if (item.kind === "pointInsideTriangle") {
    if (vertices.length !== 4) return null
    const [p, a, b, c] = vertices as Vector3[]
    if (p === undefined || a === undefined || b === undefined || c === undefined) return null
    const ab = subtractVector3(b, a)
    const ac = subtractVector3(c, a)
    const normal = crossVector3(ab, ac)
    const normalLength = lengthVector3(normal)
    if (!(normalLength > 1e-12)) return null
    const distance = Math.abs(dotVector3(subtractVector3(p, a), normal)) / normalLength
    if (distance > 1e-6) return { actual: 1, expected: 0, tolerance: 1e-9 }
    const project = (value: Vector3): [number, number] =>
      Math.abs(normal.x) >= Math.abs(normal.y) && Math.abs(normal.x) >= Math.abs(normal.z)
        ? [value.y, value.z]
        : Math.abs(normal.y) >= Math.abs(normal.z) ? [value.x, value.z] : [value.x, value.y]
    const [ax, ay] = project(a)
    const [bx, by] = project(b)
    const [cx, cy] = project(c)
    const [px, py] = project(p)
    const side = (x1: number, y1: number, x2: number, y2: number): number => (x2 - x1) * (py - y1) - (y2 - y1) * (px - x1)
    const sides = [side(ax, ay, bx, by), side(bx, by, cx, cy), side(cx, cy, ax, ay)]
    const inside = sides.every((value) => value >= -1e-9) || sides.every((value) => value <= 1e-9)
    return { actual: inside ? 0 : 1, expected: 0, tolerance: 1e-9 }
  }
  if (item.kind === "vectorDot") {
    if (numeric === undefined || vertices.length !== 6) return null
    const [abA, abB, aoA, aoB, rhsA, rhsB] = vertices as Vector3[]
    if (abA === undefined || abB === undefined || aoA === undefined || aoB === undefined || rhsA === undefined || rhsB === undefined) return null
    const left = numeric * dotVector3(subtractVector3(abB, abA), subtractVector3(aoB, aoA))
    const right = dotVector3(subtractVector3(rhsB, rhsA), subtractVector3(rhsB, rhsA))
    return { actual: left, expected: right, tolerance: 1e-6 }
  }
  if (item.kind === "dihedral" || item.kind === "dihedralSine") {
    if (numeric === undefined) return null
    const [e, b, c, d] = vertices as Vector3[]
    const detail = dihedralAngleDetail3([b, c, e], [b, c, d], b, c)
    if (detail === null) return null
    return item.kind === "dihedralSine"
      ? { actual: Math.sin(detail.interiorDegrees * Math.PI / 180), expected: numeric, tolerance: UNITLESS_TOLERANCE }
      : { actual: detail.interiorDegrees, expected: numeric, tolerance: ANGLE_TOLERANCE_DEGREES }
  }
  /**
   * **平面上的数值角**（§3-F）：`targets` 恰好三个点名、中间那个是顶点，量的是**内部角**。
   *
   * 判据**自己算**（`acos` 两条边的方向向量），不读任何构造过程留下的量 —— 与二面角那条同一条纪律。
   * 三点里有重合（方向向量退化为 0）时返回 `null`（如实"未核验"，而不是把一个 0/0 说成一个角）。
   */
  if (item.kind === "chordCenterDistance") {
    /**
     * **弦心距**（2026-10-20）：圆心到弦 `AB` 那条**直线**的距离。
     *
     * 用的是图上那个圆的圆心（`figures.circle`），不是题面里可能出现的 `O` ——
     * 那条义务的 `targets` 只有弦的两个端点，圆心是"问图"得来的。
     */
    const circle = figures.circle
    if (circle === null || numeric === undefined || item.targets.length !== 2) return null
    const [first, second] = [at(0), at(1)]
    const alongX = second.x - first.x
    const alongY = second.y - first.y
    const chordLength = Math.hypot(alongX, alongY)
    if (!(chordLength > 1e-12)) return null
    // 点到直线的距离：|叉积| / |AB|（二维，取 x–y 平面上那一段）。
    const distance = Math.abs(alongX * (circle.centerY - first.y) - alongY * (circle.centerX - first.x)) / chordLength
    return {
      actual: distance,
      expected: numeric,
      tolerance: distanceTolerance(numeric),
      detail: `实测圆心 (${circle.centerX.toPrecision(6)}, ${circle.centerY.toPrecision(6)}) 到弦 AB 的距离 ${distance.toPrecision(6)}，弦长 ${chordLength.toPrecision(6)}；题设要求弦心距 ${numeric}。`
    }
  }
  if (item.kind === "arcLength") {
    /**
     * **弧长**（2026-10-20）：`r · θ`，`θ` 是两条半径之间的夹角。
     *
     * **取劣弧**（`θ ∈ [0, π]`）：题面写「优弧」时读取器就不收（`(?<!优)`），
     * 所以这里没有"选哪条弧"的余地 —— 一条义务只对应一条弧。
     */
    const circle = figures.circle
    if (circle === null || numeric === undefined || item.targets.length !== 2) return null
    const [first, second] = [at(0), at(1)]
    const firstX = first.x - circle.centerX
    const firstY = first.y - circle.centerY
    const secondX = second.x - circle.centerX
    const secondY = second.y - circle.centerY
    const firstRadius = Math.hypot(firstX, firstY)
    const secondRadius = Math.hypot(secondX, secondY)
    if (!(firstRadius > 1e-12) || !(secondRadius > 1e-12)) return null
    const cosine = (firstX * secondX + firstY * secondY) / (firstRadius * secondRadius)
    const radians = Math.acos(Math.min(1, Math.max(-1, cosine)))
    const length = circle.radius * radians
    if (!Number.isFinite(length)) return null
    return {
      actual: length,
      expected: numeric,
      tolerance: distanceTolerance(numeric),
      detail: `实测半径 ${circle.radius.toPrecision(6)}、两条半径的夹角 ${((radians * 180) / Math.PI).toPrecision(6)}°，劣弧长 ${length.toPrecision(6)}；题设要求弧长 ${numeric}。`
    }
  }
  if (item.kind === "midline") {
    /**
     * **中位线**（2026-10-20）：题面不说"哪两条边"，所以判据**不猜** —— 三条边各算一个中点，
     * 问 `D`、`E` 是不是**恰好落在两个不同的中点**上（存在性，与"旁心是三个之一"同一种读法）。
     *
     * 残余取"最近的那一对"里较大的那个偏差；两端落在**同一个**中点时不算（那不是中位线）。
     */
    if (item.targets.length !== 5) return null
    const [first, second, a, b, c] = [at(0), at(1), at(2), at(3), at(4)]
    const midpointOf = (from: Vector3, to: Vector3): Vector3 => ({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2, z: (from.z + to.z) / 2 })
    const midpoints = [midpointOf(a, b), midpointOf(b, c), midpointOf(c, a)]
    const sides = [item.targets[2]! + item.targets[3]!, item.targets[3]! + item.targets[4]!, item.targets[4]! + item.targets[2]!]
    let best = Number.POSITIVE_INFINITY
    let bestPair = ""
    for (let firstSide = 0; firstSide < 3; firstSide += 1) {
      for (let secondSide = 0; secondSide < 3; secondSide += 1) {
        if (firstSide === secondSide) continue
        const gap = Math.max(length(first, midpoints[firstSide]!), length(second, midpoints[secondSide]!))
        if (gap < best) {
          best = gap
          bestPair = `${sides[firstSide]}、${sides[secondSide]}`
        }
      }
    }
    if (!Number.isFinite(best)) return null
    const scale = Math.max(length(a, b), length(b, c), length(c, a), 1)
    return {
      actual: best,
      expected: 0,
      tolerance: distanceTolerance(scale),
      detail: `实测 ${item.targets[0]}、${item.targets[1]} 与三条边的中点最近的一对是 ${bestPair} 的中点（偏差 ${best.toPrecision(6)}）；题设要求它是中位线（两端各是某两条边的中点）。`
    }
  }
  return undefined
}
