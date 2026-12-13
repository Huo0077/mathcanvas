/**
 * 纯对象判断与规范化哈希递归深度上限（轻量叶模块）。
 * 独立于 `schemaReaders.ts`，避免 `hashing.ts` 在首屏入口拉入 `actionRegistry.ts` 及全部动作 schema。
 */
export const MAX_DEPTH = 12

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value) as unknown
  return prototype === Object.prototype || prototype === null
}
