/** 点名语法的唯一来源（S1；见 [立体图形覆盖扩宽实施计划]）。 */

/** 单个点名的模式。**不要**在各调用点重写它 —— 那正是本模块要消灭的东西。 */
export const POINT_NAME_SOURCE = "[A-Z](?:[′']|[₀₁₂₃₄₅₆₇₈₉]){0,2}"

/**
 * 撇字符本身（内核给顶面顶点起名时用的那一笔）。
 *
 * 单独导出它的理由很窄：内核 `witness/constructors.ts` 的 `withPrimes` 需要"首选的"那一笔。
 * 把字面量收进来，是为了让"点名由哪些字符组成"只有一处定义 —— 与 `POINT_NAME_SOURCE` 是同一件事的两面。
 */
export const POINT_NAME_PRIME = "′"

/** 后缀字母表（内核给顶面起名时按它枚举）。**顺序即优先顺序**：先撇，再下标。 */
export const POINT_NAME_SUFFIXES: readonly string[] = [POINT_NAME_PRIME, "₁", "₂", "₃", "₄", "₅", "₆"]

/** 后缀的规范字形：所有"撇"的写法都归一成 `′`：用于比较、去重与读入；输出的字形由调用方决定（内核一律写 `′`）。 */
export function canonicalPointName(value: string): string {
  const primes = value.replace(/['’´ʹʼ`]/g, POINT_NAME_PRIME)
  /**
   * ASCII 数字后缀归一到下标字形：现场：题面写的是下标，而模型在计划的名字表里写成了 `A2`/`B2`/`C2`/`D2`
   * ⇒`isPointName` 为假 ⇒ 整张点名表建不出来 ⇒ 七条题设报同一句"与它的顶点对不上"。
   */
  if (!/^[A-Z]/.test(primes)) return primes
  return primes.replace(/(?<=[A-Z′₁₂₃₄₅₆1-6])[1-6]/g, (digit) => SUBSCRIPT_DIGITS[digit] ?? digit)
}

/** ASCII 数字 → 下标字形（`canonicalPointName` 用；只收 `1`–`6`，与 `POINT_NAME_SUFFIXES` 同一套）。 */
const SUBSCRIPT_DIGITS: Record<string, string> = { "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆" }

/** 这个名字已经带了几层后缀（0–2）。不是点名时返回 `-1`。 */
export function pointNameSuffixCount(value: string): number {
  return isPointName(value) ? [...value].length - 1 : -1
}

const POINT_NAME = new RegExp(`^${POINT_NAME_SOURCE}$`)
const POINT_NAME_RUN = new RegExp(POINT_NAME_SOURCE, "g")

/** 整串**恰好**是一个点名（不是"包含点名"）。 */
export function isPointName(value: string): boolean {
  return POINT_NAME.test(value)
}

/**
 * 把 `A′B` 这样连写的点名串拆成 `["A′", "B"]`。
 *
 * `[...value]` 做不到这件事：它按码位切，`A′` 会被拆成 `A` + `′`。
 * 拆出来的点名必须**正好铺满**输入，否则返回 `[]`（含义是"这不是一串干净的点名"）。
 */
export function splitPointNames(value: string): string[] {
  const matches = value.match(POINT_NAME_RUN)
  if (matches === null || matches.join("") !== value) return []
  return matches
}
