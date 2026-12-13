import { readExplicitSolidConditions } from "../explicitSolidConditions"
import { type DiagramObligation, type DiagramObligationSet } from "./obligationTypes"
import { radicalValue } from "./obligationParsingHelpers"

/**
 * **实体的标量尺寸**（2026-10-20，联考「无核验项」审计的 A 类）。
 *
 * 这一族在卷面上就是一句话：`圆锥的底面半径为2，母线长为3`、`圆柱的底面半径为1，高为2`、
 * `圆锥的底面积为π，侧面积为2π`。它们此前**一个义务都产不出来** —— 而且主因不在读取器：
 * `planCompiler.planHasVerifiableFigure` 只认"能让题面点名拿到坐标"的动作，圆锥 / 圆柱
 * 用的是 `solid.create_template`（顶点只有模板编号），因此连解析都没发生。
 *
 * ## 归属：谁先说谁管
 *
 * 度量名（`底面半径` / `母线` / `高` / `底面积` / `侧面积`）自己**不带实体名**，所以归属靠
 * "**前面最近的那个 `圆锥` / `圆柱`**"，而且：① 距离不超过 80 字（跨段落就不再是同一句）；
 * ② 两者之间**不许再出现另一个形状名**（`圆柱和圆锥的底面半径分别为…` 这种今天不硬解）。
 *
 * ## 两条守卫
 *
 * - **只收 `底面半径`，不收裸 `半径`**：`圆锥的侧面展开图是半径为3的半圆` 里的半径属于**展开图**
 *   （扇形），读成圆锥的半径就是替题面改题。裸 `半径` 一律留给未核验。
 * - **展开图 / 内切球 / 外接球 出现在两者之间时也不收**：那些对象有自己的半径与高。
 *
 * ## 为什么这不算"拿模型自报的数给自己盖章"
 *
 * 半径确实是模型填进 `radius` 的那个数，但**母线 / 底面积 / 侧面积不是** —— 它们由 `radius` 与
 * `height` 共同决定。模型随手填个高度，母线就对不上（`joint-01` 的"半径 2、母线 3"要求 `h = √5`）。
 */
const SOLID_SHAPE_TERM = /圆锥|圆柱/g
/**
 * **尺寸的字面量**：`2`、`√5`、`2√5`、`π`、`2π`。
 *
 * 实体尺寸与圆上的度量（弦心距、弧长）**共用同一个词法** —— 作业本上它们就是同一批写法，
 * 分成两份正则只会在某一天分叉（本仓已经吃过好几次"同一个判断写两遍"的亏）。
 */
export const NUMERIC_MEASURE_LITERAL = String.raw`(\d+(?:\.\d+)?\s*[π√]\s*\d*(?:\.\d+)?|√\s*\d+(?:\.\d+)?|π|\d+(?:\.\d+)?)`
export const SOLID_SIZE_LITERAL = NUMERIC_MEASURE_LITERAL
const SOLID_METRIC_READERS: readonly { metric: NonNullable<DiagramObligation["solid"]>["metric"]; pattern: RegExp; scale?: number }[] = [
  { metric: "radius", pattern: new RegExp(String.raw`底面(?:圆)?的?半径\s*(?:为|是|=)?\s*${SOLID_SIZE_LITERAL}`, "g") },
  { metric: "radius", pattern: new RegExp(String.raw`底面(?:圆)?的?直径\s*(?:为|是|=)?\s*${SOLID_SIZE_LITERAL}`, "g"), scale: 0.5 },
  { metric: "slantHeight", pattern: new RegExp(String.raw`母线(?:长)?\s*(?:为|是|=)?\s*${SOLID_SIZE_LITERAL}`, "g") },
  /**
   * **`底面积` 与 `底面面积` 都收**（2026-10-20 实测）：联考 `joint-07` 的原文是
   * "正六棱锥的**底面面积**为 6√3"，只写 `底面积` 会整句读不出 —— 而这不是罕见写法，
   * 卷面上两种都在用。
   */
  { metric: "baseArea", pattern: new RegExp(String.raw`底(?:面)?面积\s*(?:为|是|=)?\s*${SOLID_SIZE_LITERAL}`, "g") },
  { metric: "lateralArea", pattern: new RegExp(String.raw`侧(?:面)?面积\s*(?:为|是|=)?\s*${SOLID_SIZE_LITERAL}`, "g") },
  { metric: "lateralEdge", pattern: new RegExp(String.raw`侧棱(?:长)?\s*(?:为|是|=)?\s*${SOLID_SIZE_LITERAL}`, "g") },
  { metric: "basePerimeter", pattern: new RegExp(String.raw`底面周长\s*(?:为|是|=)?\s*${SOLID_SIZE_LITERAL}`, "g") },
  { metric: "height", pattern: new RegExp(String.raw`高\s*(?:为|是|=)\s*${SOLID_SIZE_LITERAL}`, "g") }
]

/** 哪种实体有哪个度量（圆柱没有「半径以外的底面量」，棱锥没有母线 / 半径）。 */
const SOLID_METRICS: Record<NonNullable<DiagramObligation["solid"]>["shape"], ReadonlySet<NonNullable<DiagramObligation["solid"]>["metric"]>> = {
  cone: new Set(["radius", "height", "slantHeight", "baseArea", "lateralArea"]),
  cylinder: new Set(["radius", "height", "slantHeight", "baseArea", "lateralArea"]),
  pyramid: new Set(["height", "baseArea", "basePerimeter", "lateralEdge"]),
  /**
   * 球只有三个常用度量（其余在球上没有定义）。**球自己走专用句型**（`球…的半径`），
   * 不经过"就近归属"那套锚点，所以这张表里它其实**用不到** —— 但它必须齐：
   * 少一项就是一张会骗人的表（`Record` 的类型检查当场抓住过一次）。
   */
  sphere: new Set(["radius", "surfaceArea", "volume"]),
  /** 长方体的两个派生球半径（外接球 / 内切球）—— 同样走专用句型。 */
  cuboid: new Set(["circumradius", "inradius"]),
  /** 棱柱（2026-11-01）：底边与两底面垂直高分开量；侧棱长是另一件事。 */
  prism: new Set(["baseEdge", "height", "basePerimeter", "lateralEdge"]),
  /** 一般多面体（`polyhedron3`）：判据从网格算，不收别的度量。 */
  polyhedron: new Set(["circumradius", "inradius"])
}

/** 中文数字的底面边数（`正六棱锥` ⇒ 6）。 */
const CHINESE_SIDES: Record<string, number> = { 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }

interface SolidAnchor {
  start: number
  shape: NonNullable<DiagramObligation["solid"]>["shape"]
  /** 正 N 棱锥的 N（题面写出来的那个数）。 */
  sides?: number
}

/** 题面里出现过的实体**形状名**（"谁先说谁管"的锚点）。 */
function solidAnchors(text: string): SolidAnchor[] {
  const anchors: SolidAnchor[] = []
  for (const match of text.matchAll(SOLID_SHAPE_TERM)) anchors.push({ start: match.index, shape: match[0] === "圆锥" ? "cone" : "cylinder" })
  for (const match of text.matchAll(/正\s*([三四五六七八九十]|\d+)\s*棱锥/g)) {
    const sides = CHINESE_SIDES[match[1]!] ?? Number(match[1])
    // 只收**正**棱锥：`solid.create_regular_pyramid` 造的就是这一种，别的棱锥没有可量的正则底。
    if (Number.isFinite(sides) && sides >= 3) anchors.push({ start: match.index, shape: "pyramid", sides })
  }
  return anchors.sort((left, right) => left.start - right.start)
}

/** 这些词出现在形状名与度量名之间时，说的**是另一个对象的半径 / 高**。 */
const NOT_THIS_SOLID_TERM = /展开图|内切球|外接球/

/** 尺寸的数值：`2`、`√5`、`2√5`、`π`、`2π`（面积类会带 π）。 */
export function measureValue(raw: string): number | null {
  const compact = raw.replace(/\s+/g, "")
  const pi = /^(\d+(?:\.\d+)?)?π$/.exec(compact)
  if (pi !== null) {
    const coefficient = pi[1] === undefined ? 1 : Number(pi[1])
    return Number.isFinite(coefficient) && coefficient > 0 ? coefficient * Math.PI : null
  }
  return radicalValue(compact)
}

export function resolveSolidDimensions(
  givens: DiagramObligation[],
  givenText: string,
  used: Set<number>
): void {
  const anchors = solidAnchors(givenText)
  if (anchors.length === 0) return
  for (const { metric, pattern, scale } of SOLID_METRIC_READERS) {
    for (const match of givenText.matchAll(pattern)) {
      const start = match.index
      if ([...match[0]].some((_, offset) => used.has(start + offset))) continue
      const anchor = [...anchors].reverse().find((entry) => entry.start < start && start - entry.start <= 80)
      if (anchor === undefined) continue
      // 中间又出现了**另一个**形状名 ⇒ 不知道这句说的是哪一个，不猜。
      if (anchors.some((entry) => entry.start > anchor.start && entry.start < start)) continue
      if (!SOLID_METRICS[anchor.shape].has(metric)) continue
      const between = givenText.slice(anchor.start + 2, start)
      /**
       * **正三 / 正四棱锥的「底面边长 + 侧棱长」归解析救援**：那一组数已经把坐标构造出来了
       * （`rescueWithRegularTriangularPyramid` / `rescueWithRegularSquarePyramid`），同一句再发
       * 一条标量义务只会把救援挡掉（救援要求复核 `passed`）。有底面边长时**不重复读**。
       */
      if (anchor.shape === "pyramid" && (anchor.sides === 3 || anchor.sides === 4) && /底面边长/.test(givenText.slice(anchor.start, anchor.start + 120))) continue
      if (NOT_THIS_SOLID_TERM.test(between)) continue
      const rawValue = measureValue(match[1]!)
      if (rawValue === null) continue
      const value = scale === undefined ? rawValue : rawValue * scale
      givens.push({ kind: "solidDimension", targets: [], value, solid: { shape: anchor.shape, metric }, sourceText: match[0], start, end: start + match[0].length })
      for (let at = start; at < start + match[0].length; at += 1) used.add(at)
    }
  }
}

/**
 * **明确给出的球 / 棱柱条件**（2026-11-01）。
 *
 * 读取规则只有一份（`explicitSolidConditions`），这里只负责把它转成义务，并**先把原话标成已用**：
 * 否则既有的“球的半径”读取器会把同一句再读一遍，而 `1e999` / `1/2` 这类写法会被它截成 `1`
 * 再当成一条合法条件 —— 那正是本轮要消灭的“只吃一部分”。
 *
 * 读不懂 / 互相矛盾时**不产出义务**，而是落进 `unverified`；编译器再按同一份 `issues`
 * 给出 error，默认值没有机会接手。
 */
export function resolveExplicitSolidConditions(
  givens: DiagramObligation[],
  unverified: DiagramObligationSet["unverified"],
  givenText: string,
  used: Set<number>
): void {
  const conditions = readExplicitSolidConditions(givenText)
  if (!conditions.sphere.requested && !conditions.prism.requested) return

  const mark = (pattern: RegExp): void => {
    for (const match of givenText.matchAll(pattern)) {
      for (let at = match.index; at < match.index + match[0].length; at += 1) used.add(at)
    }
  }
  const markCondition = (sourceText: string | undefined, labels: RegExp): void => {
    const at = sourceText === undefined ? -1 : givenText.indexOf(sourceText)
    if (at >= 0 && sourceText !== undefined) {
      for (let index = at; index < at + sourceText.length; index += 1) used.add(index)
    } else {
      mark(labels)
    }
  }
  const pushValue = (
    value: { status: string; value?: number; sourceText?: string; reason?: string },
    solid: NonNullable<DiagramObligation["solid"]>,
    label: RegExp
  ): void => {
    if (value.status === "parsed" && value.value !== undefined) {
      const sourceText = value.sourceText ?? solid.metric
      const start = givenText.indexOf(sourceText)
      givens.push({
        kind: "solidDimension",
        targets: [],
        value: value.value,
        solid,
        sourceText,
        start: start < 0 ? 0 : start,
        end: start < 0 ? sourceText.length : start + sourceText.length
      })
      markCondition(sourceText, label)
    } else if (value.status === "invalid") {
      const sourceText = value.sourceText ?? solid.metric
      unverified.push({ sourceText, reason: value.reason ?? "这条明确给出的条件无法读取。" })
      markCondition(sourceText, label)
    }
  }

  const center = conditions.sphere.center
  if (center.status === "parsed" && center.value !== undefined) {
    const sourceText = center.sourceText ?? "球心"
    const start = givenText.indexOf(sourceText)
    givens.push({
      kind: "solidCenter",
      targets: [],
      coordinate: center.value,
      sourceText,
      start: start < 0 ? 0 : start,
      end: start < 0 ? sourceText.length : start + sourceText.length
    })
    markCondition(sourceText, /球心/g)
  } else if (center.status === "invalid") {
    unverified.push({ sourceText: center.sourceText ?? "球心", reason: center.reason ?? "球心条件无法读取。" })
    markCondition(center.sourceText, /球心/g)
  }

  pushValue(conditions.sphere.radius, { shape: "sphere", metric: "radius" }, /半径/g)
  pushValue(conditions.prism.baseEdge, { shape: "prism", metric: "baseEdge" }, /底面\s*(?:边长|边)|底边长|底边|边长/g)
  pushValue(conditions.prism.height, { shape: "prism", metric: "height" }, /高(?:度)?/g)

  const shapeIssues = conditions.issues.filter((issue) => issue.field === "prism.shape")
  if (shapeIssues.length > 0) {
    for (const issue of shapeIssues) {
      unverified.push({ sourceText: issue.sourceText || "棱柱形状", reason: issue.reason })
      markCondition(issue.sourceText, /(?:正|直|斜|[一二两三四五六七八九十]+|\d+)\s*棱柱/g)
    }
  } else {
    const shape = conditions.prism.shape
    if (shape.sides !== undefined || shape.regular !== undefined || shape.straight !== undefined) {
      const shapeSource = /(?:(?:正|直|斜)\s*)*(?:[一二两三四五六七八九十]+|\d+)?\s*棱柱/.exec(givenText)?.[0]?.trim() ?? "棱柱形状"
      const start = givenText.indexOf(shapeSource)
      givens.push({
        kind: "solidPrismShape",
        targets: [],
        prismShape: shape,
        sourceText: shapeSource,
        start: start < 0 ? 0 : start,
        end: start < 0 ? shapeSource.length : start + shapeSource.length
      })
    }
  }
}
