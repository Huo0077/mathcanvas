import { canonicalPointName, isPointName, splitPointNames } from "@draw/geometry-kernel"

/** 入口语法（S6；设计 §3.2 的第一层）：自然语言 → 形状描述。 */

export type RecognisedFamily = "pyramid" | "prism" | "frustum" | "planar-figure"

/**
 * **立体图形的修饰词**（S3 斜棱柱那一刀）：`正`（正棱柱 / 正棱锥）、`斜`（斜棱柱）、`直`（直棱柱）。
 *
 * 它必须**读得出来**而不是被正则吃掉：`斜三棱柱 + AA′⊥平面ABC` 是自相矛盾的题面，
 * 而"下游看不见修饰词"会让这种句子被**静默画成直棱柱**（题面说斜、系统画直）——
 * 那正是本仓最忌的"悄悄换一个题面没说的形状"。
 */
export type ShapeModifier = "正" | "斜" | "直"

export interface RecognisedShape {
  family: RecognisedFamily
  /** 题面里那段"在…中"的**原文**（给面板与日志用，不改写题面）。 */
  phrase: string
  /** 底面环，按题面点名顺序。 */
  base: string[]
  /** 棱锥：锥顶（`P-ABCD` 的 `P`）。 */
  apex?: string
  /** 棱柱 / 棱台：顶面环（`ABCD-A′B′C′D′` 的后半）。 */
  top?: string[]
  /** 题面写的修饰词；**没写就是 `undefined`**（不许默认成"直"）。 */
  modifier?: ShapeModifier
}

/** 中文数词 → 边数。只收首批范围内的 3–6。 */
const NUMERALS: Record<string, number> = { 三: 3, 四: 4, 五: 5, 六: 6 }

/** 下标字形（`A₁` 那一笔）。`pointNames` 的同一套后缀，只收 1–6。 */
const SUBSCRIPT_DIGITS: Record<string, string> = { 1: "₁", 2: "₂", 3: "₃", 4: "₄", 5: "₅", 6: "₆" }

/** 有边界的下标归一（T2）：`A_1` / `A_{1}` → `A₁`。 */
function normalizeSubscriptTypography(text: string): string {
  return text
    .replace(/_\{([1-6])\}/g, (_match, digit: string) => SUBSCRIPT_DIGITS[digit] ?? digit)
    .replace(/_([1-6])(?![0-9])/g, (_match, digit: string) => SUBSCRIPT_DIGITS[digit] ?? digit)
}

/** `在…中` 从句。点名表里允许撇 / 下标 / `-` 这些字符，但不允许空白与标点 ——遇到空白或逗号就说明点名表在那里结束了。 */
const SHAPE_CLAUSE =
  /(?:在\s*)?(?:以[^\s，,。；;]{1,24}?为底面(?:的)?\s*)?(正|斜|直)?\s*([三四五六])?\s*(棱锥|棱柱|棱台)\s*([A-Z][^\s，,。；;、]*?)\s*中/


/** 裸的平面图形：`平面四边形ABCD中` / `三角形ABC中`。 */
const PLANAR_CLAUSE = /(?:Rt|直角)?\s*(?:平面)?\s*(四边形|三角形|△|五边形|六边形)\s*([A-Z][^\s，,。；;、]*?)\s*中/

const DASH = /[-−—–]/

/** 内核底面环的上界（`deriveBasePolygon`）：超出就不是我们做得出的形状。 */
const MIN_RING = 3
const MAX_RING = 6

function ringOf(segment: string): string[] | null {
  const names = splitPointNames(segment)
  if (names.length < MIN_RING || names.length > MAX_RING) return null
  if (!names.every((name) => isPointName(name))) return null
  /** 同一个点在一个环里出现两次：这是自相矛盾的题面（`P-ABCA`），不猜它想说什么。 */
  if (new Set(names.map((name) => canonicalPointName(name))).size !== names.length) return null
  return names
}

/** 顶环与底环的对应后缀（T2）：一致则返回那个后缀，说不清返回 `null`。 */
function topRingSuffix(base: readonly string[], top: readonly string[]): string | null {
  if (top.length !== base.length) return null
  const allowed = ["′", "₁", "₂", "₃", "₄", "₅", "₆"]
  let suffix: string | null = null
  for (const [index, name] of top.entries()) {
    const foot = base[index]
    if (foot === undefined) return null
    const seen = canonicalPointName(name)
    const root = canonicalPointName(foot)
    if (!seen.startsWith(root)) return null
    const tail = seen.slice(root.length)
    if (!allowed.includes(tail)) return null
    if (suffix === null) suffix = tail
    else if (suffix !== tail) return null
  }
  return suffix
}

/**
 * 识别「平面四边形ABCD」这类裸的平面图形从句：与立体那一支同一条纪律：多边形名必须与环长对得上（`四边形` 却给 5 个点名 ⇒ 问路），
 * 认不出返回 `null`，不抛异常、不改写题面。
 */
function parsePlanarClause(prompt: string): RecognisedShape | null {
  const match = PLANAR_CLAUSE.exec(prompt)
  if (match === null) return null
  const [, keyword, nameList] = match
  if (keyword === undefined || nameList === undefined) return null
  // `△` 是三角形的符号：它没有数词可读，环长按 3 判 —— 与"三角形"同一个数。
  const expected = keyword === "△" ? 3 : NUMERALS[keyword[0]!]
  if (expected === undefined) return null
  const base = ringOf(nameList)
  if (base === null || base.length !== expected) return null
  return { family: "planar-figure", phrase: match[0], base }
}

/**
 * 认形状说法。**认不出返回 `null`**（= 问路），不抛异常、不改写题面。
 */
export function parseShapeClause(prompt: string): RecognisedShape | null {
  if (typeof prompt !== "string") return null
  const match = SHAPE_CLAUSE.exec(normalizeSubscriptTypography(prompt))
  /**
   * **立体那一支找不到时，才试平面图形那一支。**
   *
   * 顺序是刻意的：立体家族的识别**逐字不变**（既有的 17 条用例是护栏），
   * 新分支只在"原来看不见的那种题面"上生效。
   */
  if (match === null) return parsePlanarClause(prompt)
  const [, modifier, numeral, keyword, nameList] = match
  if (keyword === undefined || nameList === undefined) return null
  const stated = modifier === undefined ? {} : { modifier: modifier as ShapeModifier }

  const parts = nameList.split(DASH).map((part) => part.trim())
  if (parts.length !== 2) return null
  const [head, tail] = parts as [string, string]

  if (keyword === "棱锥") {
    const apexNames = splitPointNames(head)
    if (apexNames.length !== 1) return null
    const apex = apexNames[0]!
    if (!isPointName(apex)) return null
    const base = ringOf(tail)
    if (base === null) return null
    // 锥顶不能同时是底面顶点：`A-ABCD` 这种写法自相矛盾。
    if (base.includes(apex)) return null
    if (numeral !== undefined && NUMERALS[numeral] !== base.length) return null
    return { family: "pyramid", phrase: match[0], base, apex, ...stated }
  }

  const base = ringOf(head)
  const top = ringOf(tail)
  if (base === null || top === null) return null
  if (numeral !== undefined && NUMERALS[numeral] !== base.length) return null
  /**
   * **顶环与底环逐一对应**：`A′` 对应 `A`。这里用 `canonicalPointName` 归一，
   * 所以 `A'`（ASCII 撇）与 `A′` 是同一个名字的两种字形，都能认。
   * 对应不上就**不认**（`ABCD-A′C′B′D′` 这类）：内核在构造前还会再核一次（S4.2），
   * 但"认不出"要在这里就说清楚，别让用户等到构造期。
   */
  if (top.length !== base.length) return null
  if (topRingSuffix(base, top) === null) return null
  return { family: keyword === "棱柱" ? "prism" : "frustum", phrase: match[0], base, top, ...stated }
}
