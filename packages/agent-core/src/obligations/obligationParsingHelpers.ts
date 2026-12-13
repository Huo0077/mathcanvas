import {
  canonicalPointName,
  compileExpression,
  evaluateExpressionWithDomain,
  POINT_NAME_SOURCE,
  splitPointNames,
  type ExpressionNode
} from "@draw/geometry-kernel"
import { type DiagramStatedLine, type DiagramObligation, type ObligationDraft, type Matcher } from "./obligationTypes"

/** Only the explicit V0a experimental path recognizes these narrow 3D coordinates. */
export const POINT_COORDINATE_MATCHER: Matcher = {
  pattern: /([A-Z])\s*=\s*\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/g,
  read: (match) => {
    const values = match.slice(2, 5).map(Number)
    return values.every(Number.isFinite)
      ? { kind: "pointCoordinate", targets: [match[1]], coordinate: { x: values[0], y: values[1], z: values[2] } }
      : null
  }
}

/**
 * 点名串 → 点名列表。
 *
 * **不再按码位拆字**：`[...value]` 会把 `A′B` 切成 `["A","′","B"]`，于是带撇 / 带下标的点名
 * 在解析层**根本读不出来**（棱柱题面 `AA₁⊥平面ABCD` 实测 0 条给定，只能作为 `unverified` 残留）。
 * 现在与核验器、内核顶面命名共用内核的 `pointNames`（S1，设计 §3.3）。
 */
/**
 * 拆点名。**顺带把撇的排版变体归一**（`canonicalPointName`）：题面写 `C'`、模型写 `C’`、
 * 文档标签写 `C′` 都归成同一种字符 —— 否则核验按名字查表时永远对不上（2026-10-15 用户现场）。
 */
export const names = (value: string): string[] => splitPointNames(value).map(canonicalPointName)

/**
 * 规则里拼点名子模式的**唯一**来源 —— 与 `names()` 同出一处。
 *
 * 为什么不能继续写死 `[A-Z]{2}`：那个字面量就是"三处各写一份判断"里的第一处。
 * 线段 = 两个点名；三角/平面 = 三到四个点名（平面多为四点，但要收三点的写法）。
 */
export const POINT_NAME = POINT_NAME_SOURCE
export const SEGMENT_NAME = `${POINT_NAME}${POINT_NAME}`
export const TRIANGLE_NAME = `${POINT_NAME}${POINT_NAME}${POINT_NAME}`
/**
 * 平面点名的个数是 **3–6**：首批底面范围是 3–6 边（用户裁决），`平面ABCDE` 这种五边形底面
 * 必须能读出来。此前只到 4 —— 于是"五棱锥 + `PA ⊥ 平面 ABCDE`"在解析层整句消失，
 * 搜索层只能报"题面没有给出线段⊥平面的写法"（**题面明明给了**，是解析层没产出来）。
 */
export const PLANE_NAME = `${TRIANGLE_NAME}(?:${POINT_NAME}){0,3}`
/**
 * 题面写"底面"时留下的**占位**（不是点名）：整句解析完之后由 `resolveStatedBasePlane`
 * 落成具体点名。写成一个常量是因为它要跨两个函数用，而"哪个字面量表示占位"不该有第二份。
 */
export const STATED_BASE = "底面"
export const finitePositive = (value: string): number | null => {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : null
}

/**
 * 从方程的分母还原半轴：`x²/9 + y²/4 = 1` 的分母是**半轴的平方**（`a²` / `b²`），
 * 所以半轴是 `√9 = 3` 与 `√4 = 2`。**直接拿分母当半轴是错的**，而那个错误看起来完全合理 ——
 * 实测就是这么错的：`(9, 4)` 被当成半轴报了出去，直到用例把正确答案摆出来才发现。
 *
 * 分母必须是有限正数：`x²/0+y²/4=1` 不是椭圆，`x²/-1+…` 更不是 —— 一律不认，交回未核验。
 */
/**
 * **根号数字**（2026-10-11 用户现场）。
 *
 * `AD=5√3` 此前读不出来，而原因不是"没人想到"：长度句型匹配到 `AD=5` 之后，紧跟的 `√`
 * 命中句型表里那道**刻意的守卫**（"这个数字后面还跟着东西就不算一个长度"），整条匹配被丢弃 ⇒
 * 这一句落进残留、变成一条"未核验的条件" ⇒ 门禁把整轮拦下（`题设尚未核验，本次不会提交`）。
 *
 * 守卫拦得对（`AD=5√3` 确实不是"AD 等于 5"），**缺的是根号数字本身**。
 *
 * 写法只收三种，且**整条必须被吃干净**：`5√3`、`√3`、`5`。
 * `5√`、`5√3√2`、`√` 一律不认 —— 由负向断言与 `radicalValue` 双重把关，
 * 认不出来就照旧落进残留、如实报"未核验"，不许猜一个数出来。
 *
 * 它必须定义在 `DIAGRAM_OBLIGATION_MATCHERS` **之前**：那张表在模块初始化时就构造正则，
 * 放到后面会是一个 `Cannot access … before initialization`（本轮实测踩到）。
 */
export const RADICAL_NUMBER_SOURCE = String.raw`((?:\d+(?:\.\d+)?\s*√\s*\d+(?:\.\d+)?|√\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?)(?:\s*\/\s*\d+(?:\.\d+)?)?)`

export function ellipseAxes(denominatorX: number, denominatorY: number): Pick<DiagramObligation, "kind" | "targets" | "conic"> | null {
  if (!Number.isFinite(denominatorX) || !Number.isFinite(denominatorY) || denominatorX <= 0 || denominatorY <= 0) return null
  return { kind: "conicAxes", targets: [], conic: { kind: "ellipse", radiusX: Math.sqrt(denominatorX), radiusY: Math.sqrt(denominatorY) } }
}

/** 双曲线的两个半轴（同样从分母开方）。`axis` 由**写法**决定：`x²/… − y²/… = 1` 的实轴沿 x。 */
export function hyperbolaAxes(denominatorX: number, denominatorY: number, axis: "x" | "y"): Pick<DiagramObligation, "kind" | "targets" | "conic"> | null {
  if (!Number.isFinite(denominatorX) || !Number.isFinite(denominatorY) || denominatorX <= 0 || denominatorY <= 0) return null
  return { kind: "conicAxes", targets: [], conic: { kind: "hyperbola", radiusX: Math.sqrt(denominatorX), radiusY: Math.sqrt(denominatorY), axis } }
}

/**
 * 抛物线：题面写的是 `y² = 4x`，那个 `4` 是 **`2p`** —— 焦准距 `p = 4/2 = 2`。
 * **直接拿系数当 `p` 是错的**，而且错得很像对的（`y² = 4x` 的 `p` 看上去就是 4）。
 */
export function parabolaAxis(coefficient: number, axis: "x" | "y"): Pick<DiagramObligation, "kind" | "targets" | "conic"> | null {
  if (!Number.isFinite(coefficient) || coefficient === 0) return null
  return { kind: "conicAxes", targets: [], conic: { kind: "parabola", focalParameter: coefficient / 2, axis } }
}

/**
 * **圆的一般方程**：`x²+y²+Dx+Ey+F=0`（也可写成 `x²+y²=4` 这种右端非零的形式）。
 *
 * 只收**严格的这一种顺序**（x²、y² 相邻，然后可选的 `x` 项、可选的 `y` 项、可选的常数项）：
 * 换顺序的写法（`x²−4x+y²+2y−4=0`）让"系数到底属于谁"变成第二个判断，宁可留给未核验。
 *
 * `rightHand` 是等号右边的数：`x²+y²=4` ⇔ `x²+y²−4=0`，所以常数项是 `0 − 4`。
 */
export function circleFromGeneralEquation(rest: string, rightHand: number): Pick<DiagramObligation, "kind" | "targets" | "conic"> | null {
  const compact = rest.replace(/\s+/g, "").replace(/[−–]/g, "-")
  const form = /^(?:([+-])(\d+(?:\.\d+)?)?x)?(?:([+-])(\d+(?:\.\d+)?)?y)?(?:([+-])(\d+(?:\.\d+)?))?$/.exec(compact)
  if (form === null) return null
  const coefficient = (sign: string | undefined, magnitude: string | undefined): number => {
    if (sign === undefined) return 0
    const size = magnitude === undefined ? 1 : Number(magnitude)
    return sign === "-" ? -size : size
  }
  const d = coefficient(form[1], form[2])
  const e = coefficient(form[3], form[4])
  const constant = coefficient(form[5], form[6])
  const f = constant - rightHand
  const squaredRadius = (d * d + e * e) / 4 - f
  if (!Number.isFinite(squaredRadius) || squaredRadius <= 0) return null
  // `-0` 会让"圆心在原点"与 `0` 比较失败（`Object.is(-0, 0) === false`），统一成 `0`。
  const centerX = d === 0 ? 0 : -d / 2
  const centerY = e === 0 ? 0 : -e / 2
  return {
    kind: "conicAxes",
    targets: [],
    conic: { kind: "circle", centerX, centerY, radius: Math.sqrt(squaredRadius) }
  }
}

/**
 * 正数、根式与分式，如 `2√5`、`1/2`、`√3/2`。
 *
 * 分式的两端各自求值（分子可以是根号），**整条必须被吃干净** —— `√3/2/2` 这种
 * 不是离心率，宁可返回 `null` 让它落进未核验。
 */
export function signedRadicalOrFraction(raw: string): number | null {
  const cleaned = raw
    .trim()
    .replace(/\s+/g, "")
    .replace(/^\+/, "")
    .replace(/[−–—]/g, "-")
    .replace(/(\d+(?:\.\d+)?)√(\d+(?:\.\d+)?)/g, "$1*sqrt($2)")
    .replace(/√(\d+(?:\.\d+)?)/g, "sqrt($1)")
  if (cleaned.length === 0 || cleaned.includes("√")) return null
  const evaled = evaluateExpressionWithDomain(cleaned, {})
  return evaled.ok && Number.isFinite(evaled.value) ? evaled.value : null
}

export function positiveRadicalOrFraction(raw: string): number | null {
  const value = signedRadicalOrFraction(raw)
  return value !== null && value > 0 ? value : null
}

/** 焦点的那个**非零坐标**（到中心的距离）。`(-2√5, 0)` 与 `(2√5, 0)` 说的是同一个距离。 */
export function focusDistance(raw: string): number | null {
  const magnitude = raw.replace(/^[+-]/, "")
  return radicalValue(magnitude)
}

export const SUPERSCRIPT_DIGITS: Record<string, string> = {
  "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4",
  "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9"
}

export function isSingleVariableXExpression(expr: string): boolean {
  let ast: ExpressionNode
  try {
    ast = compileExpression(expr)
  } catch {
    return false
  }
  const hasOnlySupportedVars = (node: ExpressionNode): boolean => {
    if (node.type === "variable") {
      const lower = node.name.toLowerCase()
      return node.name === "x" || lower === "pi" || lower === "e"
    }
    if (node.type === "unary" || node.type === "call") return hasOnlySupportedVars(node.argument)
    if (node.type === "binary") return hasOnlySupportedVars(node.left) && hasOnlySupportedVars(node.right)
    return true
  }
  return hasOnlySupportedVars(ast)
}

export function normalizeStatedExpression(raw: string): string | null {
  const trimmed = raw.trim()
  if (trimmed.length === 0) return null
  const normalized = trimmed
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (digits) => `^${[...digits].map((ch) => SUPERSCRIPT_DIGITS[ch] ?? ch).join("")}`)
    .replace(/[−–—]/g, "-")
    .replace(/[×·⋅]/g, "*")
    .replace(/π/g, "pi")
    .replace(/√\s*(\d+(?:\.\d+)?)/g, "sqrt($1)")
    .replace(/√(?=\s*\()/g, "sqrt")
    .replace(/(?<![A-Za-z_])\\?(sin|cos|tan)\^\s*([2-4])\s*x\b/g, "$1(x)^$2")
    .replace(/(?<![A-Za-z_])\\?(sin|cos|tan)\s*(\d+(?:\.\d+)?)\s*x(?![\w(]|\s*\^)/g, "$1($2*x)")
    .replace(/(?<![A-Za-z_])(sin|cos|tan|ln|log)\s*x(?![\w(]|\s*\^)/g, "$1(x)")
    .replace(/(?<![A-Za-z_])lg\s*\(/gi, "log10(")
    .replace(/(?<![A-Za-z_])lg\s*x(?![\w(]|\s*\^)/gi, "log10(x)")
    .replace(/\|([^|]+)\|/g, "abs($1)")
    .replace(/(?<=[\d)x])\s*(?=(?:sin|cos|tan|ln|log|log10|exp|abs|sqrt)\s*\()/g, "*")
    .replace(/(?<=\bx)\s*(?=e\s*\^)/g, "*")
    .replace(/(^|[^A-Za-z_\d.])(\d+(?:\.\d+)?)\s*(?=\(|pi\b|e\s*\^)/g, "$1$2*")
    .replace(/\)\s*(?=\(|x\b|pi\b)/g, ")*")
    .replace(/(\d)\s*x/g, "$1*x")
  return normalized.length === 0 ? null : normalized
}

/**
 * 更具体的模式排在普通等号/垂直之前，避免截取比例式或面-面句式的一部分。
 *
 * **导出而不是私有**：Phase N1 的 IR 要用**同一张表**给"求证段"里的目标句定种类
 *（`求证 OA⊥CD` → `perpendicular`）。让 IR 自己再写一套匹配规则，两份规则必然分叉，
 * 而分叉的症状是"题设认平行、目标认垂直"这种最难查的错。
 */
/**
 * `conicChord` 用的两段模式（Task 14）。
 *
 * 点名那一段**复用内核的字母表**（`POINT_NAME_SOURCE`，含撇与下标），不另抄一份 ——
 * 抄一份的后果在本仓出现过：关系抽取的"点名块"字母表漏了 `′`，`AA′` 被读成退化的 A–A 线段。
 */
export const CHORD_NAMES = `(?:${POINT_NAME_SOURCE}(?:\\s*[、,，]\\s*${POINT_NAME_SOURCE})*)`
export const CHORD_CLAIM = `(相切[^，,。；;\\n]{0,6}|相交于\\s*(${CHORD_NAMES})\\s*两点|交于\\s*(${CHORD_NAMES})\\s*两点|相交于一点|交于一点|没有交点|无交点)`

/**
 * **直线在先时的桥**（2026-10-20，联考 `joint-21` 的另一半）：
 * `直线 … 与椭圆 … 相交于 A、B`。
 *
 * 此前"直线 + 情形"必须**紧挨着**，所以这种语序整条落进未核验 —— 当时是有意的"不猜"：
 * 中间夹着什么完全不知道，猜"说的就是图上那条曲线"没有依据。现在允许夹一个
 * **必须带曲线名**（椭圆 / 双曲线 / 抛物线 / 圆）的从句：曲线名不在场就不匹配，
 * 所以 `与三角形 ABC 相交` 不会被误读成"与圆锥曲线相交"。
 *
 * 用到它的匹配器要开 `allowOverlap`：从句里那一段方程已经被曲线读取器用掉了。
 */
export const LINE_FIRST_BRIDGE = `(?:\\s*(?:与|和)\\s*(?:椭圆|双曲线|抛物线|圆)[^，,。；;]{0,60}?)?`

/**
 * 斜截式里的斜率：`y = kx + m` 的 `k` 可以**整个省略**（`y = x` ⇒ 1），也可以只写一个符号
 *（`y = −x` ⇒ −1）。`Number("")` 是 0 —— 直接用它会把 `y = x` 读成水平线。
 */
export function statedSlope(raw: string | undefined): number | null {
  const text = (raw ?? "").replace(/\s+/g, "")
  if (text === "" || text === "+") return 1
  if (text === "-") return -1
  const value = Number(text)
  return Number.isFinite(value) ? value : null
}

/**
 * **直线的一般式** `Ax + By + C = 0` ⇒ 斜截式或竖直线。
 *
 * 卷面上一般式与斜截式一样常见（`直线l：3x+4y+15=0`），而读取器此前只收斜截式与 `x = c`。
 * `B = 0` 时它本来就是竖直线 `x = −C/A`；`A`、`B` 同时为 0 不是直线，返回 `null`。
 * 系数由按字符占位的正则给，这里只做"一般式 → 判据用的那一组数"的换算，不另写一条判据。
 */
export function lineFromGeneralForm(a: number, b: number, c: number): DiagramStatedLine | null {
  if (![a, b, c].every(Number.isFinite) || (a === 0 && b === 0)) return null
  if (b === 0) return { kind: "vertical", x: -c / a }
  return { kind: "slope", slope: -a / b, intercept: -c / b }
}

/** 题面里的减号有三种字形（ASCII `-`、U+2212 `−`、en dash `–`）—— 一般式里都会出现。 */
export function isMinus(sign: string | undefined): boolean {
  return sign === "-" || sign === "−" || sign === "–"
}

/**
 * `functionLineIntersections` 用的"有几个交点"那一段（Task 15 边界，2026-10-14）。
 *
 * 个数**中文与阿拉伯数字都收**（卷面与前缀两种写法都常见：`有三个交点` / `恰有 2 个交点`），
 * 前缀（恰有 / 共有 / 有）可有可无。**它必须是最后一个捕获组** ——
 * 三条线形模式的 `read` 按固定下标取这个数。
 */
export const INTERSECTION_COUNT_CLAIM = `(?:恰有|共有|有)?\\s*([一二三四五六七八九十两\\d]+)\\s*个(?:不同的)?交点`

/** 中文数字与前缀写法都收的**交点个数**；认不出来返回 `null`（那一条不当作义务）。 */
export function statedIntersectionCount(raw: string): number | null {
  const value = Number(raw)
  if (Number.isInteger(value) && value > 0) return value
  const chinese: Record<string, number> = { 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }
  return chinese[raw] ?? null
}

/** 把「直线 + 个数」两段读成一条 `functionLineIntersections` 义务；个数认不出来就返回 `null`。 */
export function intersectionCountDraft(line: DiagramStatedLine, rawCount: string): Pick<DiagramObligation, "kind" | "targets" | "line" | "value"> | null {
  const count = statedIntersectionCount(rawCount)
  return count === null ? null : { kind: "functionLineIntersections", targets: [], line, value: count }
}

/** 把「直线 + 情形」两段读成一条 `conicChord` 义务；情形认不出来就返回 `null`（那条直线不当作义务）。 */
export function chordDraft(
  line: DiagramStatedLine,
  claim: string,
  names: string | undefined
): Pick<DiagramObligation, "kind" | "targets" | "line" | "expectation"> | null {
  const targets = names === undefined ? [] : [...names.matchAll(new RegExp(POINT_NAME_SOURCE, "g"))].map((entry) => entry[0])
  if (names !== undefined && targets.length === 0) return null
  const expectation: NonNullable<DiagramObligation["expectation"]> = claim.includes("相切")
    ? "tangent"
    : claim.includes("两点")
      ? "secant"
      : claim.includes("一点")
        ? "single"
        : "none"
  return { kind: "conicChord", targets, line, expectation }
}

export function buildQuadObligations(
  verticesRaw: string,
  shape: string,
  statedSideRaw?: string
): ObligationDraft | ObligationDraft[] | null {
  const [a, b, c, d] = names(verticesRaw)
  if (a === undefined || b === undefined || c === undefined || d === undefined) return null
  const statedSide = statedSideRaw === undefined ? null : (radicalValue(statedSideRaw) ?? finitePositive(statedSideRaw))
  const equalEdges = [
    { kind: "equalLength" as const, targets: [a, b, b, c] },
    { kind: "equalLength" as const, targets: [b, c, c, d] },
    { kind: "equalLength" as const, targets: [c, d, d, a] }
  ]
  const statedLength = statedSide === null ? [] : [{ kind: "fixedLength" as const, targets: [a, b], value: statedSide }]
  const rightAngles = [
    { kind: "perpendicular" as const, targets: [a, b, b, c] },
    { kind: "perpendicular" as const, targets: [b, c, c, d] },
    { kind: "perpendicular" as const, targets: [c, d, d, a] }
  ]
  if (shape === "平行四边形") {
    return [
      { kind: "parallel" as const, targets: [a, b, c, d] },
      { kind: "parallel" as const, targets: [a, d, b, c] },
      { kind: "equalLength" as const, targets: [a, b, c, d] },
      { kind: "equalLength" as const, targets: [a, d, b, c] }
    ]
  }
  if (shape === "菱形") return [...equalEdges, ...statedLength]
  if (shape === "矩形" || shape === "长方形") return { kind: "rectangle" as const, targets: [a, b, c, d] }
  if (shape !== "正方形") return rightAngles
  return [...equalEdges, ...rightAngles, ...statedLength]
}

const GENERIC_SHAPE_DRAW_RE =
  /^(?:请)?(?:帮我)?(?:画|作|做|绘|绘制|生成|构造|构建)(?:一个|个|一条)?\s*(?:锐角|直角|钝角|等腰|等边|正)?(?:三角形|矩形|长方形|菱形|正方形)\s*[。.]?$/

export function isGenericShapeDrawInstruction(text: string): boolean {
  const trimmed = text.trim()
  return !/[A-Z0-9=⊥∥<>∠:]/.test(trimmed) && GENERIC_SHAPE_DRAW_RE.test(trimmed)
}

export function radicalValue(text: string): number | null {
  const normalized = text.replace(/\s+/g, "")
  const parts = normalized.split("/")
  if (parts.length > 2) return null
  const match = /^(?:(\d+(?:\.\d+)?)√(\d+(?:\.\d+)?)|√(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?))$/.exec(parts[0]!)
  if (match === null) return null
  let value = match[1] !== undefined
    ? Number(match[1]) * Math.sqrt(Number(match[2]))
    : match[3] !== undefined ? Math.sqrt(Number(match[3])) : Number(match[4])
  if (parts.length === 2) {
    if (!/^\d+(?:\.\d+)?$/.test(parts[1]!)) return null
    const denom = Number(parts[1]!)
    if (!Number.isFinite(denom) || denom <= 0) return null
    value /= denom
  }
  // 与 `finitePositive` 同一条口径：必须是有限正数，否则这条条件不成立。
  return Number.isFinite(value) && value > 0 ? value : null
}
