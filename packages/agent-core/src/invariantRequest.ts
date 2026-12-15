/**
 * “题目要求保留符号”的判据（叶子模块）（N2 子任务 2b 的复核裁决 R29）。 为什么它单独成一个文件，而不是留在 `underdetermined.ts` 这个函数被
 * `planCompiler.ts` 直接使用（判断一份计划要不要特值化）。
 */

const SYMBOLIC_KEYWORDS = ["任意", "恒", "定值", "不变", "全都成立", "invariant", "arbitrary", "for all", "any point", "constant"]

export function isInvariantRequest(prompt: string | undefined): boolean {
  if (!prompt) return false
  const lowered = prompt.toLowerCase()
  // “任意”限定的是图形族，不限定用户此刻要交付的东西。
  // 静态画图允许选一张满足题设的示例；普遍证明与持续移动仍要保留参数。
  if (/(?:求证|证明|恒定|定值|不变|全都成立|invariant|for all|constant)/i.test(lowered)) return true
  if (/(?:任意.*(?:移动|运动|变化)|任意动点|随.*变化)/.test(lowered)) return true
  if (/(?:画|作|绘|示意图)/.test(lowered)) return false
  return SYMBOLIC_KEYWORDS.some((keyword) => lowered.includes(keyword.toLowerCase()))
}
