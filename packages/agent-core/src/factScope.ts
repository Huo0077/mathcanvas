/**
 * **这条事实属不属于这份文档**（规格 §5.1；§9 门的“会话之间不串事实”）。
 *
 * 独立为轻量叶模块，避免前端状态仓（`agentStore`）为了这一条过滤函数在首屏拉入
 * `contextBuilder` / `sceneObservation` / `skills` / `actionRegistry` 整棵 AI 依赖树。
 *
 * 没有 `documentId` 的按“未知”处理 —— 保留（旧数据不该被静默丢掉），
 * 但**能证明是别的文档的**一律不进上下文。
 */
export function factBelongsToDocument(
  fact: { readonly documentId?: string },
  documentId: string
): boolean {
  return fact.documentId === undefined || fact.documentId === documentId
}
