import { canonicalPointName, fitOriginConicThroughPoints, POINT_NAME_SOURCE } from "@draw/geometry-kernel"
import { parseShapeClause } from "../solver/shapeGrammar"
import { STATED_VERTEX_ANGLE } from "../relationChains"
import {
  type DiagramStatedLine,
  type DiagramObligation,
  type DiagramObligationSet,
  type ObligationDraft
} from "./obligationTypes"
import {
  names,
  SEGMENT_NAME,
  STATED_BASE,
  signedRadicalOrFraction,
  positiveRadicalOrFraction
} from "./obligationParsingHelpers"

export const UNREAD_CONDITION = /∠\s*[A-Z]{3}\s*=\s*\d+(?:\.\d+)?\s*°|[A-Z]{2}\s*[:：]\s*[A-Z]{2}\s*=\s*\d+(?:\.\d+)?|[A-Z]{2}\s*=\s*-?\d+(?:\.\d+)?|(?:锐角|直角|钝角)三角形|[A-Z]{2}\s*[>＜<≠≥≤]\s*[A-Z]{2}|直径|[≌∽]|重心|垂心|矩形|交于点|所成角(?:为|是)?\s*[√\d]|体积(?:为|是)\s*[√\d]|距离(?:为|是)\s*[√\d]/g

/**
 * **曲线方程的形状**：**小写** `x` / `y` 后面跟平方（`x²` / `x^2` / `y²`）。
 *
 * 为什么拿**小写**当判据：本仓的点名一律大写，所以 `AB²=4` 是**线段的平方**，
 * 不是坐标变量的平方。少了这一条，`AB²=4` 会被贴上"非标准曲线"的标签 ——
 * 那是**过度解释**，比不解释更糟。
 */
export const CURVE_EQUATION_TERM = /(?:^|[^A-Za-z])[xy]\s*(?:\^\s*2|²)/

/**
 * **「在曲线外」的形状**（施工单①的另一半，2026-10-15）：`椭圆外 / 双曲线外 / 抛物线外 / 圆外`。
 *
 * 为什么它要单独一句话：它与刚接上的那条 `pointOnConic`（`P 是椭圆上一点`）**只差一个字**，
 * 说的却是**相反**的事。落进通用文案（"尚未被可靠解析"）时，用户会以为"换个写法就能被认出来"，
 * 于是把"在外面"改写成"在曲线上"—— 那是**替题面改题**。所以这里明说：判据今天只管"在曲线上"。
 */
export const OUTSIDE_CURVE_TERM = /(?:椭圆|双曲线|抛物线|圆)\s*外/

/**
 * **「点在一条线段上」的形状**（2026-10-15 用户现场，Rt△ABC 折起那道题）：`AC 上一点`。
 *
 * 判据**要求前面是两个点名**（`[A-Z]{2}`）：`D 为 AC 上一点` 命中，而
 * `P 是椭圆上任意一点` 那种说法**不命中**（它归圆锥曲线那一支，理由各自不同）——
 * 一条宽触发词（不许静默消失）+ 一条窄理由（说清是哪一类），两件事分开。
 *
 * **2026-10-15：判据已经有了**（`pointOnSegment`，读取器就在上面）。这个触发词现在接的是
 * 那些**读取器读不出**的同族说法 —— 例如 `AC 上一点 E`（点写在线段后面，语序读不出）。
 * 所以理由文案跟着改了：不再是"今天还没有判据"，而是"**这一句的点名没排成能读的顺序**"。
 */
export const ON_SEGMENT_TERM = /[A-Z]{2}\s*上\s*(?:一点|的点|任意一点|的一点|动点)/

/**
 * **一条残留条件的理由**（Task 14 的边界：「非标准曲线的明确不归类」，2026-10-14）。
 *
 * 调研 §C 原文：`2024 新课标Ⅰ卷第 11 题`是**非标准曲线**，"暂记范围外/跨家族候选，
 * **不伪装成椭圆/双曲线/抛物线**"。而此前的实情是：这类方程落进**通用**的未核验文案
 * —— 那句话把**范围外**说成了**没写清楚**，用户会以为换个写法就能被认出来，
 * 于是反复改题面。所以曲线方程这一档要**单独说清它是范围外**。
 *
 * 两处残留路径（逐句那条与整句 leftover 那条）**共用这一个函数**：理由只有一处文案，
 * 否则同一句话会随它落在哪条路径而给出两种说法。
 */
export function unverifiedReasonFor(leftover: string, recognizedEntities: readonly string[] = []): string {
  return classifyUnverifiedResidual(leftover, recognizedEntities).reason
}

export function classifyUnverifiedResidual(
  leftover: string,
  recognizedEntities: readonly string[] = []
): { reason: string; reasonCode: string } {
  if (recognizedEntities.some((entry) => entry.includes("圆")) && /(?:渐近线|相切|双曲线)/.test(leftover)) {
    return {
      reason: "圆已识别；符号双曲线/渐近线相切尚未核验。",
      reasonCode: "symbolic_conic_tangency_unverified"
    }
  }
  if (CURVE_EQUATION_TERM.test(leftover)) {
    return {
      reason: "这条曲线方程没有被归入本仓支持的三类标准圆锥曲线（椭圆 / 双曲线 / 抛物线的标准方程）或 `f(x)=…` 那一类函数式 —— 记为**明确不归类**：不伪装成椭圆 / 双曲线 / 抛物线，也不硬塞成函数图像。它是**范围外**，不是「没写清楚」。",
      reasonCode: "nonstandard_curve_out_of_scope"
    }
  }
  if (OUTSIDE_CURVE_TERM.test(leftover)) {
    return {
      reason: "「点在曲线**外**」与「点在曲线上」是两件相反的事，而今天的判据只有后一条（`pointOnConic`）—— 这一句不会被读成「在曲线上」，也没有「在外面」的判据，如实未核验。",
      reasonCode: "point_outside_curve"
    }
  }
  if (ON_SEGMENT_TERM.test(leftover)) {
    return {
      reason: "「某点在一条线段上」**已经有判据了**（与该线段共线、且落在线段内），但这一句的**点名没排成能读的顺序** —— 判据读的是`点 + 是/为/在 + 线段 + 上一点`（例如 `D 为 AC 上一点`）与`线段 + 上一点 + 点`（例如 `AC 上一点 D`）这两种语序；这一句两种都不是（例如 `D 在 AC 上` —— 少了「一点」那截尾巴，既可能是线段也可能是直线，猜不得）。如实未核验，**不静默丢掉**。",
      reasonCode: "segment_incidence_unparsed_order"
    }
  }
  for (const [pattern, reason] of UNSUPPORTED_FAMILIES) {
    if (pattern.test(leftover)) return { reason, reasonCode: "unsupported_geometry_family" }
  }
  return { reason: "原题出现了尚未被可靠解析的几何条件，未核验。", reasonCode: "unrecognized_condition" }
}

/**
 * **没有判据的条件家族**（2026-10-20 第三批，41 个常见写法探针照出来的 19 条静默）。
 *
 * 每一族给一句**具体**理由，而不是那句什么都可能、也什么都说不清的兜底 —— 用户看到
 * "原题出现了尚未被可靠解析的几何条件"时，无法判断"是我写错了，还是系统根本没这个判据"。
 *
 * 顺序有意义：越具体的放前面（`弧…的长` 要先于更泛的匹配；`球的表面积` 要先于 `球`）。
 */
const UNSUPPORTED_FAMILIES: readonly [RegExp, string][] = [
  [/弧.{0,3}的长|弧长/, "「弧长」**已经有判据了**（按图上那个圆的半径与圆心角算），但它**只按劣弧算**、也要求弧的两个端点在图上有点名 —— 这一句没读出来（例如写的是「优弧」，或端点没点名）。如实未核验。"],
  [/角平分线|平分线/, "「角平分线」今天没有判据（要新造一条：角的内部一条射线，两边到这个点的距离相等）。这句不会被读成任何一条义务，如实未核验。"],
  [/中位线/, "「三角形的中位线」**已经有判据了**（两端各是某两条边的中点 —— 存在性地判，不猜是哪两条）—— 这一句没读出来（要 `DE 是 / 为 △ABC 的中位线` 这种语序；`梯形 ABCD 的中位线` 是另一条定理，不在这一族）。如实未核验。"],
  [/中线/, "「中线」只说了 AD 是中线、**没说是哪条边**上的 ⇒ 定不出这个点是哪个线段的中点，不猜，如实未核验。"],
  [/旁心/, "「旁心」**已经有判据了**（三个旁心之一：到三条**直线**等距，但垂足有两条落在边的延长线上）—— 这一句没读出来（要 `O 是 / 为 △ABC 的旁心` 这种语序，或图上没有 O）。如实未核验。"],
  [/重心|垂心/, "「重心 / 垂心」**已经有判据了**（重心是三个顶点的平均；垂心在三条高线上）—— 这一句没读出来（要 `O 是 / 为 △ABC 的重心` 这种语序）。如实未核验。"],
  [/内心/, "「内心」**已经有判据了**（到三条边等距），但这一句的写法没读出来（要 `O 是 / 为 △ABC 的内心` 这种语序）。如实未核验。"],
  [/弦心距|弦心/, "「弦心距」**已经有判据了**（圆心到弦的距离），但要求图上有一条**唯一**的圆、且弦的两个端点在图上有点名 —— 这一句没读出来。如实未核验。"],
  [/轴截面|展开图/, "「轴截面 / 侧面展开图」是**另一个对象**（截面多边形 / 扇形），不是这个实体本身 —— 它上面那些尺寸今天没有判据。如实未核验。"],
  [/球的?(?:半径|表面积|面积)|(?:内切|外接)球/, "球的半径 / 表面积今天没有判据（要按球的图元量，而不是按某个截面）。如实未核验。"],
  [/棱数|棱的条数|顶点数|面的个数/, "「棱数 / 顶点数 / 面的个数」是组合量，今天没有判据。如实未核验。"],
  [/仰角|俯角|坡度|坡角/, "「仰角 / 俯角 / 坡度」是**视线（或斜面）与水平面的夹角** —— 今天没有判据：它要求先有「水平面」这个对象。如实未核验。"]
]

/**
 * **非标准曲线**（同一个判据的另一半）：逐句残留那条路径原本用的是一句更短的话，
 * 现在也走 `unverifiedReasonFor` —— 两处说法一致。
 */
export function unverifiedClauseReason(leftover: string): string {
  return CURVE_EQUATION_TERM.test(leftover)
    ? unverifiedReasonFor(leftover)
    : "这个条件没有被可靠解析或数值非法，未核验。"
}

/**
 * **把"底面"这个占位落成具体点名**（Task 13 边界：斜棱柱的明说倾角）。
 *
 * 为什么放在整句解析**之后**、而不是读取器里：读取器只看得到自己那一小段匹配，
 * 而"哪几个点是底面"写在**形状从句**里（`在斜三棱柱ABC-A′B′C′中`）。底环的解析只有一处
 *（`parseShapeClause`），所以这里问它 —— 不另写一套"哪几个点是底面"的判据。
 *
 * **认不出底环就如实落未核验**（没有形状从句、或从句里没有点名表）：那时不知道量哪个平面，
 * 猜一个平面比说"没核验"糟得多。
 */
export function resolveStatedBasePlane(givens: DiagramObligation[], unverified: DiagramObligationSet["unverified"], prompt: string): void {
  for (let index = givens.length - 1; index >= 0; index -= 1) {
    const obligation = givens[index]!
    if (obligation.kind !== "linePlaneAngle" || obligation.targets[2] !== STATED_BASE) continue
    const base = parseShapeClause(prompt)?.base ?? null
    if (base === null || base.length < 3) {
      givens.splice(index, 1)
      unverified.push({
        sourceText: obligation.sourceText,
        reason: "这条线面角写的是「底面」，而题面里没有可识别的形状从句（底环点名）—— 不知道要量哪张平面，未核验。"
      })
      continue
    }
    obligation.targets = [...obligation.targets.slice(0, 2), ...base]
    obligation.planeLengths = [2, base.length]
  }
}

/**
 * **把单字母角 `∠A` 落成三个点名**（Task 11 的边界，2026-10-14）。
 *
 * `∠A` 只说了一个点名，两条边（`AB`、`AC`）**必须从形状从句的环上取邻点** ——
 * 而这个环的解析只有一处（`parseShapeClause`），所以这里问它，不另写一套"谁是邻点"。
 *
 * **问不出来就不猜**（没有形状从句、环少于三点、顶点不在环上）：那三个情形都说明
 * "题面里没有可识别的图形"，那时如实落未核验 —— 猜两条边就是替题面改题。
 */
export function resolveStatedVertexAngle(givens: DiagramObligation[], unverified: DiagramObligationSet["unverified"], prompt: string): void {
  const resolveSingleVertex = (vertex: string, ring: string[] | null): [string, string, string] | null => {
    const at = ring === null ? -1 : ring.indexOf(vertex)
    if (ring === null || ring.length < 3 || at < 0) return null
    const previous = ring[(at - 1 + ring.length) % ring.length]!
    const next = ring[(at + 1) % ring.length]!
    return [previous, vertex, next]
  }
  const ring = parseShapeClause(prompt)?.base ?? null
  for (let index = givens.length - 1; index >= 0; index -= 1) {
    const obligation = givens[index]!
    if (obligation.kind === "planarAngle" && obligation.targets[1] === STATED_VERTEX_ANGLE) {
      const resolved = resolveSingleVertex(obligation.targets[0]!, ring)
      if (resolved === null) {
        givens.splice(index, 1)
        unverified.push({
          sourceText: obligation.sourceText,
          reason: "这条角只写了一个点名（如 `∠A`），而题面里没有可识别的形状从句（点名环）、或这个顶点不在环上 —— 不知道是哪两条边，未核验。"
        })
        continue
      }
      obligation.targets = resolved
      continue
    }
    if (obligation.kind === "equalAngle" && obligation.targets.includes(STATED_VERTEX_ANGLE)) {
      const expanded: string[] = []
      let failed = false
      for (let offset = 0; offset < obligation.targets.length; ) {
        if (obligation.targets[offset + 1] === STATED_VERTEX_ANGLE) {
          const resolved = resolveSingleVertex(obligation.targets[offset]!, ring)
          if (resolved === null) {
            failed = true
            break
          }
          expanded.push(...resolved)
          offset += 2
        } else {
          expanded.push(...obligation.targets.slice(offset, offset + 3))
          offset += 3
        }
      }
      if (failed || expanded.length !== 6) {
        givens.splice(index, 1)
        unverified.push({
          sourceText: obligation.sourceText,
          reason: "这条角等式只写了一个点名（如 `∠A`），而题面里没有可识别的形状从句（点名环）、或这个顶点不在环上 —— 不知道是哪两条边，未核验。"
        })
        continue
      }
      obligation.targets = expanded
    }
  }
}

const DIRECTED_VECTOR_RATIO = new RegExp(`(?:向量|→)\\s*(${SEGMENT_NAME})\\s*=\\s*(\\d+(?:\\.\\d+)?(?:\\s*\\/\\s*\\d+(?:\\.\\d+)?)?)\\s*(?:\\*|·)?\\s*(?:向量|→)\\s*(${SEGMENT_NAME})`, "g")

function parsePositiveRationalScalar(raw: string): number | null {
  const frac = /^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/.exec(raw.trim())
  if (frac) {
    const num = Number(frac[1])
    const den = Number(frac[2])
    return Number.isFinite(num) && Number.isFinite(den) && num > 0 && den > 0 ? num / den : null
  }
  const value = Number(raw.trim())
  return Number.isFinite(value) && value > 0 ? value : null
}

/**
 * **同向向量数乘**（T05 / JT-P08：`向量EC=2向量CF`）：
 * 有别于无向线段比例 `DE=2EA`，同向共起点向量 `EC = k·CF`（k>0）同时强约束
 * ① `|EC|/|CF| = k`，且 ② `C` 严格落在线段 `EF` 之间（`splitPoint: true`）。
 * 必须在长度链与普通 `EC=2` 读取器之前整条消费，避免误读成固定长度 `EC=2`。
 */
export function resolveDirectedVectorRatios(
  givens: DiagramObligation[],
  givenText: string,
  used: Set<number>
): void {
  for (const match of givenText.matchAll(DIRECTED_VECTOR_RATIO)) {
    const start = match.index
    const end = start + match[0].length
    if (Array.from({ length: end - start }, (_, offset) => start + offset).some((at) => used.has(at))) continue
    const scalar = parsePositiveRationalScalar(match[2]!)
    const left = names(match[1]!)
    const right = names(match[3]!)
    if (scalar === null || left.length !== 2 || right.length !== 2) continue
    const [a, b] = left as [string, string]
    const [c, d] = right as [string, string]
    if (a === b || c === d) continue
    for (let at = start; at < end; at += 1) used.add(at)
    if (b === c) {
      givens.push({ kind: "segmentRatio", targets: [a, b, c, d], value: scalar, splitPoint: true, sourceText: match[0], start, end })
    } else if (a === d) {
      givens.push({ kind: "segmentRatio", targets: [c, d, a, b], value: 1 / scalar, splitPoint: true, sourceText: match[0], start, end })
    } else {
      givens.push({ kind: "segmentRatio", targets: [a, b, c, d], value: scalar, splitPoint: false, sourceText: match[0], start, end })
    }
  }
}

function parseSimple2DLineEquation(raw: string): DiagramStatedLine | null {
  const eq = raw.replace(/\s+/g, "").replace(/[−–]/g, "-")
  if (eq.startsWith("x=")) {
    const xVal = signedRadicalOrFraction(eq.slice(2))
    return xVal === null ? null : { kind: "vertical", x: xVal }
  }
  if (eq.startsWith("y=")) {
    const rhs = eq.slice(2)
    const constOnly = signedRadicalOrFraction(rhs)
    if (constOnly !== null) return { kind: "slope", slope: 0, intercept: constOnly }
    const m = /^([+-]?\d*(?:\.\d+)?(?:\*?[x])?)([+-].+)?$/.exec(rhs)
    const lin = /^([+-]?(?:\d+(?:\.\d+)?(?:\/\d+)?)?)?\*?x([+-].+)?$/.exec(rhs)
    if (lin) {
      const rawSlope = lin[1]
      const slope = rawSlope === undefined || rawSlope === "" || rawSlope === "+"
        ? 1
        : rawSlope === "-"
          ? -1
          : signedRadicalOrFraction(rawSlope)
      const intercept = lin[2] ? signedRadicalOrFraction(lin[2]) : 0
      if (slope !== null && intercept !== null) return { kind: "slope", slope, intercept }
    }
    void m
  }
  return null
}

export function resolvePlanarConstructions(
  givens: DiagramObligation[],
  givenText: string,
  used: Set<number>
): void {
  const pushUsed = (start: number, end: number, items: ObligationDraft[]): void => {
    for (let at = start; at < end; at += 1) used.add(at)
    const sourceText = givenText.slice(start, end)
    for (const draft of items) givens.push({ ...draft, sourceText, start, end })
  }
  const hasOverlap = (start: number, end: number): boolean => {
    for (let at = start; at < end; at += 1) if (used.has(at)) return true
    return false
  }

  // 4. Implicit parabola from l: x=c0, OP ⊥ OQ + tangent circle M(mx, my) (GK-P05) — run before origin convention so "顶点为坐标原点 O" isn't pre-consumed!
  const implicitPara = /抛物线\s*(?:([A-Z])\s*)?的顶点为坐标原点\s*([A-Z])[^；\n]{0,40}?焦点在\s*x\s*轴上[^；\n]{0,60}?直线\s*(?:[a-z]\s*[：:]\s*)?(x\s*=\s*[-+*/0-9.\s]+)\s*交\s*[A-Z]\s*于\s*([A-Z])\s*[，,、]\s*([A-Z])\s*两点[^；\n]{0,60}?([A-Z]{2})\s*⊥\s*([A-Z]{2})/g
  for (const m of givenText.matchAll(implicitPara)) {
    const start = m.index ?? 0
    const end = start + m[0].length
    if (hasOverlap(start, end)) continue
    const line = parseSimple2DLineEquation(m[3]!)
    if (line?.kind !== "vertical" || !(line.x > 0)) continue
    const twoP = line.x
    const p1 = m[4]!
    const p2 = m[5]!
    pushUsed(start, end, [
      { kind: "conicAxes", targets: [], conic: { kind: "parabola", focalParameter: twoP / 2, axis: "x" }, ...(m[1] ? { entityLabel: m[1] } : {}) },
      { kind: "pointCoordinate", targets: [m[2]!], coordinate: { x: 0, y: 0, z: 0 } },
      { kind: "conicChord", targets: [p1, p2], line, expectation: "secant" },
      { kind: "pointLineCoord", targets: [p1, p2], line },
      { kind: "perpendicular", targets: [...names(m[6]!), ...names(m[7]!)] }
    ])
    const afterCircle = givenText.slice(end, Math.min(givenText.length, end + 90))
    const tangCircle = /已知点\s*([A-Z])\s*\(\s*([^(),\n]+?)\s*,\s*([^()\n]+?)\s*\)\s*[，,]\s*且\s*(?:[⊙○]|\\odot)\s*\1\s*与\s*[a-z]\s*相切/.exec(afterCircle)
    if (tangCircle) {
      const mx = signedRadicalOrFraction(tangCircle[2]!)
      const my = signedRadicalOrFraction(tangCircle[3]!)
      if (mx !== null && my !== null && Math.abs(mx - line.x) > 1e-9) {
        const tcStart = end + tangCircle.index
        pushUsed(tcStart, tcStart + tangCircle[0].length, [
          { kind: "conicAxes", targets: [], conic: { kind: "circle", centerX: mx, centerY: my, radius: Math.abs(mx - line.x) }, entityLabel: tangCircle[1]! },
          { kind: "pointCoordinate", targets: [tangCircle[1]!], coordinate: { x: mx, y: my, z: 0 } }
        ])
      }
    }
  }

  // 1. Origin convention: O为坐标原点 / 顶点为坐标原点 O
  for (const m of givenText.matchAll(/(?:顶点|中心)?为坐标原点\s*([A-Z])|([A-Z])\s*(?:为|是)坐标原点/g)) {
    const start = m.index ?? 0
    const end = start + m[0].length
    const pt = m[1] ?? m[2]
    if (!pt || hasOverlap(start, end)) continue
    pushUsed(start, end, [{ kind: "pointCoordinate", targets: [pt], coordinate: { x: 0, y: 0, z: 0 } }])
  }

  // 2. Origin conic through two explicit named points (GK-P02, JT-P07)
  const originTwoPtRe = /(?:(?:中心为坐标原点|对称轴(?:都在|为)坐标轴)[^。；\n]{0,40}?)?(椭圆|双曲线)(?:\s*([A-Z]))?[^。；\n]{0,40}?(?:过|经过)\s*(?:点\s*)?([A-Z])\s*\(\s*([^(),\n]+?)\s*,\s*([^()\n]+?)\s*\)\s*[，,、和与]+\s*(?:点\s*)?([A-Z])\s*\(\s*([^(),\n]+?)\s*,\s*([^()\n]+?)\s*\)(?:\s*两点)?/g
  for (const m of givenText.matchAll(originTwoPtRe)) {
    const start = m.index ?? 0
    const end = start + m[0].length
    if (hasOverlap(start, end)) continue
    const x1 = signedRadicalOrFraction(m[4]!)
    const y1 = signedRadicalOrFraction(m[5]!)
    const x2 = signedRadicalOrFraction(m[7]!)
    const y2 = signedRadicalOrFraction(m[8]!)
    if (x1 === null || y1 === null || x2 === null || y2 === null) continue
    const expectedKind = m[1] === "双曲线" ? "hyperbola" : "ellipse"
    const fitted = fitOriginConicThroughPoints([{ x: x1, y: y1 }, { x: x2, y: y2 }], undefined, expectedKind)
    if (!fitted) continue
    const labelA = m[3]!
    const labelB = m[6]!
    const entityLabel = m[2]
    const conicDraft: ObligationDraft = fitted.kind === "ellipse"
      ? { kind: "conicAxes", targets: [], conic: { kind: "ellipse", radiusX: fitted.radiusX, radiusY: fitted.radiusY }, ...(entityLabel ? { entityLabel } : {}) }
      : { kind: "conicAxes", targets: [], conic: { kind: "hyperbola", radiusX: fitted.radiusX, radiusY: fitted.radiusY, axis: fitted.axis }, ...(entityLabel ? { entityLabel } : {}) }
    pushUsed(start, end, [
      conicDraft,
      { kind: "pointCoordinate", targets: [labelA], coordinate: { x: x1, y: y1, z: 0 } },
      { kind: "pointCoordinate", targets: [labelB], coordinate: { x: x2, y: y2, z: 0 } },
      { kind: "pointOnConic", targets: [labelA], conicKind: fitted.kind, ...(entityLabel ? { entityLabel } : {}) },
      { kind: "pointOnConic", targets: [labelB], conicKind: fitted.kind, ...(entityLabel ? { entityLabel } : {}) }
    ])
  }

  // 3. Symbolic parabola y²=2px / x²=2py solved by window condition (GK-P03, GK-P07, JT-P04)
  for (const m of givenText.matchAll(/抛物线\s*(?:([A-ZΓ])\s*[：:]\s*)?(y²\s*=\s*2\s*p\s*x|x²\s*=\s*2\s*p\s*y)\s*(?:[（(]\s*p\s*>\s*0\s*[)）])?/g)) {
    const start = m.index ?? 0
    const eqEnd = start + m[0].length
    if (hasOverlap(start, eqEnd)) continue
    const rawEntity = m[1]
    const entityLabel = rawEntity && /^[A-Z]$/.test(rawEntity) ? rawEntity : undefined
    const axis: "x" | "y" = m[2]!.startsWith("y²") ? "x" : "y"
    const sentenceStart = Math.max(0, givenText.lastIndexOf("。", start) + 1)
    const sentenceEndRaw = givenText.indexOf("。", eqEnd)
    const sentenceEnd = sentenceEndRaw < 0 ? givenText.length : sentenceEndRaw
    const sentence = givenText.slice(sentenceStart, sentenceEnd)

    // Case 3a: point M(x0, y0) in sentence lies on parabola (JT-P04)
    const ptMatch = /([A-Z])\s*\(\s*([^(),\n]+?)\s*,\s*([^()\n]+?)\s*\)\s*(?:在|是|为)\s*抛物线/.exec(sentence)
    if (ptMatch) {
      const x0 = signedRadicalOrFraction(ptMatch[2]!)
      const y0 = signedRadicalOrFraction(ptMatch[3]!)
      if (x0 !== null && y0 !== null) {
        const twoP = axis === "x" ? (y0 * y0) / x0 : (x0 * x0) / y0
        if (Number.isFinite(twoP) && twoP > 0) {
          pushUsed(start, eqEnd, [{ kind: "conicAxes", targets: [], conic: { kind: "parabola", focalParameter: twoP / 2, axis }, ...(entityLabel ? { entityLabel } : {}) }])
          const pmStart = sentenceStart + ptMatch.index
          pushUsed(pmStart, pmStart + ptMatch[0].length, [
            { kind: "pointCoordinate", targets: [ptMatch[1]!], coordinate: { x: x0, y: y0, z: 0 } },
            { kind: "pointOnConic", targets: [ptMatch[1]!], conicKind: "parabola", ...(entityLabel ? { entityLabel } : {}) }
          ])
          continue
        }
      }
    }

    // Case 3b: 当直线 MD 垂直于 x 轴时, |MF|=d with D(p, 0) (GK-P03)
    const vertChord = /点\s*([A-Z])\s*\(\s*p\s*,\s*0\s*\)[^；\n]{0,120}?当直线\s*([A-Z]{2})\s*垂直于\s*x\s*轴时\s*[，,]\s*\|\s*([A-Z]{2})\s*\|\s*=\s*([0-9√/]+(?:\.[0-9]+)*)/.exec(givenText.slice(start, Math.min(givenText.length, eqEnd + 160)))
    const focusLbl = /焦点为\s*([A-Z])/.exec(sentence)?.[1]
    if (vertChord) {
      const d = positiveRadicalOrFraction(vertChord[4]!)
      if (d !== null) {
        const p = (2 * d) / 3
        pushUsed(start, eqEnd, [{ kind: "conicAxes", targets: [], conic: { kind: "parabola", focalParameter: p, axis }, ...(entityLabel ? { entityLabel } : {}) }])
        const vcStart = start + vertChord.index
        const extraItems: ObligationDraft[] = [
          { kind: "pointCoordinate", targets: [vertChord[1]!], coordinate: { x: p, y: 0, z: 0 } }
        ]
        if (focusLbl) extraItems.push({ kind: "pointCoordinate", targets: [focusLbl], coordinate: { x: p / 2, y: 0, z: 0 } })
        pushUsed(vcStart, vcStart + vertChord[0].length, extraItems)
        continue
      }
    }

    // Case 3c: Focus F minimum distance to circle M (GK-P07)
    const minWindow = givenText.slice(start, Math.min(givenText.length, eqEnd + 160))
    const minCircle = /焦点为\s*([A-Z])[^；\n]*?与圆\s*([A-Z])\s*[：:]\s*x²\s*\+\s*\(\s*y\s*([+-]\s*[^()]+)\s*\)²\s*=\s*([0-9√/]+(?:\.[0-9]+)*)[^；\n]*?距离的最小值为\s*([0-9√/]+(?:\.[0-9]+)*)/.exec(minWindow)
    if (minCircle) {
      const yShift = signedRadicalOrFraction(minCircle[3]!)
      const rSq = positiveRadicalOrFraction(minCircle[4]!)
      const dMin = positiveRadicalOrFraction(minCircle[5]!)
      if (yShift !== null && rSq !== null && dMin !== null) {
        const cy = -yShift
        const r = Math.sqrt(rSq)
        const p = 2 * (dMin + r + cy)
        if (Number.isFinite(p) && p > 0) {
          pushUsed(start, eqEnd, [{ kind: "conicAxes", targets: [], conic: { kind: "parabola", focalParameter: p, axis: "y" }, ...(entityLabel ? { entityLabel } : {}) }])
          const mcStart = start + minCircle.index
          pushUsed(mcStart, mcStart + minCircle[0].length, [
            { kind: "conicAxes", targets: [], conic: { kind: "circle", centerX: 0, centerY: cy, radius: r }, entityLabel: minCircle[2]! },
            { kind: "pointCoordinate", targets: [minCircle[1]!], coordinate: { x: 0, y: p / 2, z: 0 } }
          ])
          continue
        }
      }
    }
  }

  // 6l. Circle E centered at (cx, cy) tangent to chord AB at midpoint M (GK-P06) — run before explicitPtRe so E(...) isn't pre-consumed!
  const circleMidRe = /以\s*([A-Z])\s*\(\s*([^(),\n]+?)\s*,\s*([^()\n]+?)\s*\)\s*为圆心的圆与直线\s*([A-Z]{2})\s*相切[，,]?\s*且切点为线段\s*\4\s*的中点/g
  for (const m of givenText.matchAll(circleMidRe)) {
    const start = m.index ?? 0
    const end = start + m[0].length
    if (hasOverlap(start, end)) continue
    const cx = signedRadicalOrFraction(m[2]!)
    const cy = signedRadicalOrFraction(m[3]!)
    const seg = names(m[4]!)
    if (cx !== null && cy !== null && seg.length === 2) {
      pushUsed(start, end, [
        { kind: "pointCoordinate", targets: [m[1]!], coordinate: { x: cx, y: cy, z: 0 } },
        { kind: "perpendicular", targets: [m[1]!, "M", seg[0]!, seg[1]!] },
        { kind: "midpoint", targets: ["M", seg[0]!, seg[1]!] }
      ])
    }
  }

  // 5. Explicit 2D point coordinate literals (e.g. P(1,-2), C(0,-1), A(0,√3), E(0,5/2), M(0,1), O(0,0))
  const explicitPtRe = new RegExp(`(?<!(?:线|向量))(${POINT_NAME_SOURCE})\\s*\\(\\s*([^(),\\n]+?)\\s*,\\s*([^()\\n]+?)\\s*\\)`, "g")
  for (const m of givenText.matchAll(explicitPtRe)) {
    const start = m.index ?? 0
    const end = start + m[0].length
    if (hasOverlap(start, end)) continue
    const label = canonicalPointName(m[1]!)
    if (!/^[A-Z]/.test(label)) continue
    const x = signedRadicalOrFraction(m[2]!)
    const y = signedRadicalOrFraction(m[3]!)
    if (x === null || y === null) continue
    pushUsed(start, end, [{ kind: "pointCoordinate", targets: [label], coordinate: { x, y, z: 0 } }])
  }

  // 6. Named-line / point secants & intersections (planar geometry clauses)
  // 6a. Pair of lines OA, OB / BP, BQ meeting line l: y=x+1 or x=3 at D, E (JT-P03, JT-P07)
  const pairLineInterRe = new RegExp(`直线\\s*(${SEGMENT_NAME})\\s*[，,、]\\s*(?:直线\\s*)?(${SEGMENT_NAME})\\s*分别(?:与|交)\\s*直线(?:\\s*[a-z]\\s*[：:])?\\s*(x\\s*=\\s*[^，。,；\\s]+|y\\s*=\\s*[^，。,；\\s]+)\\s*(?:相?交)?于点?\\s*(${POINT_NAME_SOURCE})\\s*[，,、]\\s*(${POINT_NAME_SOURCE})`, "g")
  for (const m of givenText.matchAll(pairLineInterRe)) {
    const start = m.index ?? 0
    const end = start + m[0].length
    if (hasOverlap(start, end)) continue
    const l1 = names(m[1]!)
    const l2 = names(m[2]!)
    const line = parseSimple2DLineEquation(m[3]!)
    const o1 = canonicalPointName(m[4]!)
    const o2 = canonicalPointName(m[5]!)
    if (l1.length === 2 && l2.length === 2 && line !== null) {
      pushUsed(start, end, [
        { kind: "collinear", targets: [l1[0]!, l1[1]!, o1] },
        { kind: "collinear", targets: [l2[0]!, l2[1]!, o2] },
        { kind: "pointLineCoord", targets: [o1, o2], line }
      ])
    }
  }

  // 6b. 过点 (x0, y0) 的直线 [l] 与? C 交于 A, B 两点 (GK-P01, JT-P03, JT-P07)
  const anonChordRe = new RegExp(`过\\s*(?:点\\s*)?\\(\\s*([^(),\\n]+?)\\s*,\\s*([^()\\n]+?)\\s*\\)\\s*的直线(?:\\s*[a-z])?\\s*(?:与\\s*(椭圆|双曲线|抛物线|圆|曲线)?\\s*(?:([A-Z])\\s*)?相?交|交\\s*(椭圆|双曲线|抛物线|圆|曲线)?\\s*(?:([A-Z])\\s*)?)\\s*于\\s*(${POINT_NAME_SOURCE})\\s*[，,、]\\s*(${POINT_NAME_SOURCE})\\s*两点`, "g")
  for (const m of givenText.matchAll(anonChordRe)) {
    const start = m.index ?? 0
    const end = start + m[0].length
    if (hasOverlap(start, end)) continue
    const x0 = signedRadicalOrFraction(m[1]!)
    const y0 = signedRadicalOrFraction(m[2]!)
    if (x0 === null || y0 === null) continue
    const kindWord = m[3] ?? m[5]
    const entityLabel = m[4] ?? m[6]
    const explicitKind = kindWord === "椭圆" ? "ellipse" : kindWord === "双曲线" ? "hyperbola" : kindWord === "抛物线" ? "parabola" : kindWord === "圆" ? "circle" : undefined
    const inferredKind = explicitKind
      ?? (givens.find((g) => g.kind === "conicAxes" && g.entityLabel === entityLabel)
        ?? givens.find((g) => g.kind === "conicAxes" && g.conic?.kind !== "circle"))?.conic?.kind
    const p1 = canonicalPointName(m[7]!)
    const p2 = canonicalPointName(m[8]!)
    pushUsed(start, end, [
      { kind: "pointOnConic", targets: [p1], ...(inferredKind ? { conicKind: inferredKind } : {}), ...(entityLabel ? { entityLabel } : {}) },
      { kind: "pointOnConic", targets: [p2], ...(inferredKind ? { conicKind: inferredKind } : {}), ...(entityLabel ? { entityLabel } : {}) },
      { kind: "collinear", targets: [p1, p2], coordinate: { x: x0, y: y0, z: 0 } }
    ])
  }

  // 6c. 过点 P 的直线交 E 于 M, N / 过 F 且与 PQ 平行的直线交双曲线于 A, B (GK-P02, GK-P03, JT-P05, JT-P08)
  const ptChordRe = new RegExp(`过\\s*(?:(?:椭圆|双曲线|抛物线)?(?:的)?(?:[左右]焦点)\\s*|(?:点\\s*))?(${POINT_NAME_SOURCE})(?:\\s*且与\\s*(${SEGMENT_NAME})\\s*平行)?\\s*的直线(?:与\\s*(?:椭圆|双曲线|抛物线|圆|曲线)?\\s*(?:([A-Z])\\s*)?相?交|交\\s*(?:椭圆|双曲线|抛物线|圆|曲线)?\\s*(?:([A-Z])\\s*)?)于\\s*(${POINT_NAME_SOURCE})\\s*[，,、]\\s*(${POINT_NAME_SOURCE})\\s*两点`, "g")
  for (const m of givenText.matchAll(ptChordRe)) {
    const start = m.index ?? 0
    const end = start + m[0].length
    if (hasOverlap(start, end)) continue
    const anchor = canonicalPointName(m[1]!)
    const parSeg = m[2] ? names(m[2]) : null
    const entityLabel = m[3] ?? m[4]
    const p1 = canonicalPointName(m[5]!)
    const p2 = canonicalPointName(m[6]!)
    const items: ObligationDraft[] = [
      { kind: "pointOnConic", targets: [p1], ...(entityLabel ? { entityLabel } : {}) },
      { kind: "pointOnConic", targets: [p2], ...(entityLabel ? { entityLabel } : {}) },
      { kind: "collinear", targets: [anchor, p1, p2] }
    ]
    if (parSeg && parSeg.length === 2) {
      items.push({ kind: "parallel", targets: [p1, p2, parSeg[0]!, parSeg[1]!] })
    }
    pushUsed(start, end, items)
  }

  // 6d. 直线 MD, ND 与 C 的另一个交点分别为 A, B (GK-P03)
  const secondInterRe = /设?直线\s*([A-Z])([A-Z])\s*[，,、]\s*([A-Z])([A-Z])\s*与\s*([A-Z])\s*的另一个交点分别为\s*([A-Z])\s*[，,、]\s*([A-Z])/g
  for (const m of givenText.matchAll(secondInterRe)) {
    const start = m.index ?? 0
    const end = start + m[0].length
    if (hasOverlap(start, end)) continue
    pushUsed(start, end, [
      { kind: "pointOnConic", targets: [m[6]!], entityLabel: m[5]! },
      { kind: "pointOnConic", targets: [m[7]!], entityLabel: m[5]! },
      { kind: "collinear", targets: [m[1]!, m[2]!, m[6]!] },
      { kind: "collinear", targets: [m[3]!, m[4]!, m[7]!] }
    ])
  }

  // 6e. 直线 PA₁ 与 PA₂ 与双曲线分别交于 M, N 两点 (JT-P02)
  const twoSecantsRe = new RegExp(`直线\\s*(${SEGMENT_NAME})\\s*(?:与|和)\\s*(?:直线\\s*)?(${SEGMENT_NAME})\\s*与?(椭圆|双曲线|抛物线|[A-Z])\\s*分别交于\\s*(${POINT_NAME_SOURCE})\\s*[，,、]\\s*(${POINT_NAME_SOURCE})\\s*两点`, "g")
  for (const m of givenText.matchAll(twoSecantsRe)) {
    const start = m.index ?? 0
    const end = start + m[0].length
    if (hasOverlap(start, end)) continue
    const s1 = names(m[1]!)
    const s2 = names(m[2]!)
    const p1 = canonicalPointName(m[4]!)
    const p2 = canonicalPointName(m[5]!)
    const conicKind = m[3] === "椭圆" ? "ellipse" : m[3] === "双曲线" ? "hyperbola" : m[3] === "抛物线" ? "parabola" : undefined
    if (s1.length === 2 && s2.length === 2) {
      pushUsed(start, end, [
        { kind: "pointOnConic", targets: [p1], ...(conicKind ? { conicKind } : {}) },
        { kind: "pointOnConic", targets: [p2], ...(conicKind ? { conicKind } : {}) },
        { kind: "collinear", targets: [s1[0]!, s1[1]!, p1] },
        { kind: "collinear", targets: [s2[0]!, s2[1]!, p2] }
      ])
    }
  }

  // 6f. Horizontal line through M meeting segment AB at T (GK-P02)
  const horizSegRe = /过\s*([A-Z])\s*且平行于\s*x\s*轴的直线与线段\s*([A-Z])([A-Z])\s*交于\s*点?\s*([A-Z])/g
  for (const m of givenText.matchAll(horizSegRe)) {
    const start = m.index ?? 0
    const end = start + m[0].length
    if (hasOverlap(start, end)) continue
    pushUsed(start, end, [
      { kind: "pointLineCoord", targets: [m[1]!, m[4]!], axisAlignment: "horizontal" },
      { kind: "pointOnSegment", targets: [m[4]!, m[2]!, m[3]!] }
    ])
  }

  // 6g. Point on fixed horizontal/vertical line (GK-P06 D on y=-1/2, JT-P02 P on x=-1)
  const ptOnFixedLineRe = /点?\s*([A-Z])\s*(?:为|在)(?:定)?直线\s*(x\s*=\s*[-+*/0-9.\s]+|y\s*=\s*[-+*/0-9.\s]+)\s*上(?:的?动?点|运动)?/g
  for (const m of givenText.matchAll(ptOnFixedLineRe)) {
    const start = m.index ?? 0
    const end = start + m[0].length
    if (hasOverlap(start, end)) continue
    const line = parseSimple2DLineEquation(m[2]!)
    if (!line) continue
    pushUsed(start, end, [{ kind: "pointLineCoord", targets: [m[1]!], line }])
  }

  // 6h. Two tangents from D/P to C with touch points A, B (GK-P06, GK-P07, JT-P04)
  const twoTangentsRe = /过(?:动点|点)?\s*([A-Z])\s*作\s*([A-Z]|抛物线|椭圆|双曲线)?\s*的两条切线[，,]?\s*切点分别为\s*([A-Z])\s*[，,、]\s*([A-Z])|([A-Z])\s*([A-Z])?\s*[，,、]\s*([A-Z])\s*([A-Z])?\s*是\s*([A-Z])\s*的两条切线[，,]?\s*([A-Z])\s*[，,、]\s*([A-Z])\s*是切点/g
  for (const m of givenText.matchAll(twoTangentsRe)) {
    const start = m.index ?? 0
    const end = start + m[0].length
    if (hasOverlap(start, end)) continue
    const entityHint = m[2] ?? m[9]
    const entityLabel = entityHint && /^[A-Z]$/.test(entityHint) ? entityHint : undefined
    const conicKind = entityHint === "抛物线" ? "parabola" : entityHint === "椭圆" ? "ellipse" : entityHint === "双曲线" ? "hyperbola" : givens.find((g) => g.kind === "conicAxes" && g.conic?.kind !== "circle")?.conic?.kind
    const a = m[3] ?? m[10]
    const b = m[4] ?? m[11]
    if (a && b) {
      pushUsed(start, end, [
        { kind: "pointOnConic", targets: [a], ...(conicKind ? { conicKind } : {}), ...(entityLabel ? { entityLabel } : {}) },
        { kind: "pointOnConic", targets: [b], ...(conicKind ? { conicKind } : {}), ...(entityLabel ? { entityLabel } : {}) }
      ])
    }
  }

  // 6i. Three points on parabola with two tangent chords (GK-P05)
  const ponceletRe = /设\s*(A[₁1])\s*[，,、]\s*(A[₂2])\s*[，,、]\s*(A[₃3])\s*是\s*([A-Z])\s*上的三个点[，,]\s*直线\s*[A-Z0-9₁₂₃]+\s*[，,、]\s*[A-Z0-9₁₂₃]+\s*均与\s*(?:[⊙○]|\\odot)\s*[A-Z]\s*相切/g
  for (const m of givenText.matchAll(ponceletRe)) {
    const start = m.index ?? 0
    const end = start + m[0].length
    if (hasOverlap(start, end)) continue
    const a1 = canonicalPointName(m[1]!)
    const a2 = canonicalPointName(m[2]!)
    const a3 = canonicalPointName(m[3]!)
    pushUsed(start, end, [
      { kind: "pointOnConic", targets: [a1], entityLabel: m[4]! },
      { kind: "pointOnConic", targets: [a2], entityLabel: m[4]! },
      { kind: "pointOnConic", targets: [a3], entityLabel: m[4]! }
    ])
  }

  // 6j. Directrix feet C, D from A, B (JT-P04)
  const feetRe = /过\s*([A-Z])\s*[，,、]\s*([A-Z])\s*分别作抛物线准线的垂线[，,]?\s*垂足分别为\s*([A-Z])\s*[，,、]\s*([A-Z])/g
  for (const m of givenText.matchAll(feetRe)) {
    const start = m.index ?? 0
    const end = start + m[0].length
    if (hasOverlap(start, end)) continue
    const para = givens.find((g) => g.kind === "conicAxes" && g.conic?.kind === "parabola")?.conic
    const items: ObligationDraft[] = [
      { kind: "pointLineCoord", targets: [m[1]!, m[3]!], axisAlignment: para?.kind === "parabola" && para.axis === "x" ? "horizontal" : "vertical" },
      { kind: "pointLineCoord", targets: [m[2]!, m[4]!], axisAlignment: para?.kind === "parabola" && para.axis === "x" ? "horizontal" : "vertical" }
    ]
    if (para?.kind === "parabola") {
      if (para.axis === "y") items.push({ kind: "pointLineCoord", targets: [m[3]!, m[4]!], line: { kind: "slope", slope: 0, intercept: -para.focalParameter / 2 } })
      else items.push({ kind: "pointLineCoord", targets: [m[3]!, m[4]!], line: { kind: "vertical", x: -para.focalParameter / 2 } })
    }
    pushUsed(start, end, items)
  }

  // 6k. Longest and shortest orthogonal circle chords through interior point O (JT-P09)
  const circleChordsRe = /过点\s*([A-Z])\s*的最长弦和最短弦分别是\s*([A-Z]{2})\s*和\s*([A-Z]{2})/g
  for (const m of givenText.matchAll(circleChordsRe)) {
    const start = m.index ?? 0
    const end = start + m[0].length
    if (hasOverlap(start, end)) continue
    const c1 = names(m[2]!)
    const c2 = names(m[3]!)
    if (c1.length === 2 && c2.length === 2) {
      pushUsed(start, end, [
        { kind: "pointOnConic", targets: [c1[0]!], conicKind: "circle" },
        { kind: "pointOnConic", targets: [c1[1]!], conicKind: "circle" },
        { kind: "pointOnConic", targets: [c2[0]!], conicKind: "circle" },
        { kind: "pointOnConic", targets: [c2[1]!], conicKind: "circle" },
        { kind: "collinear", targets: [m[1]!, c1[0]!, c1[1]!] },
        { kind: "collinear", targets: [m[1]!, c2[0]!, c2[1]!] },
        { kind: "perpendicular", targets: [c1[0]!, c1[1]!, c2[0]!, c2[1]!] }
      ])
    }
  }

  // 6m. Tangency perpendicular-bisector locus property (JT-P01 (3): 且线段 F₁M 的垂直平分线与椭圆 C 恰有一个公共点)
  const bisectorLocusRe = new RegExp(`且?\\s*线段\\s*(${POINT_NAME_SOURCE})\\s*(${POINT_NAME_SOURCE})\\s*的垂直平分线与(?:椭圆|双曲线|抛物线)?\\s*([A-Z])\\s*恰有一个公共点`, "g")
  for (const m of givenText.matchAll(bisectorLocusRe)) {
    const start = m.index ?? 0
    const end = start + m[0].length
    if (hasOverlap(start, end)) continue
    const ellipse = givens.find((g) => g.kind === "conicAxes" && g.conic?.kind === "ellipse")?.conic
    if (ellipse?.kind === "ellipse") {
      const a = Math.max(ellipse.radiusX, ellipse.radiusY)
      const b = Math.min(ellipse.radiusX, ellipse.radiusY)
      const c = Math.sqrt(Math.max(0, a * a - b * b))
      const f1Label = canonicalPointName(m[1]!)
      const locusLabel = canonicalPointName(m[2]!)
      const f1Coord = givens.find((g) => g.kind === "pointCoordinate" && g.targets[0] === f1Label)?.coordinate
      const cx = f1Coord !== undefined ? -f1Coord.x : c
      const cy = f1Coord !== undefined ? -f1Coord.y : 0
      pushUsed(start, end, [
        { kind: "conicAxes", targets: [], conic: { kind: "circle", centerX: cx, centerY: cy, radius: 2 * a }, entityLabel: locusLabel }
      ])
    }
  }
}
