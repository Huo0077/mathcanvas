/**
 * 批量删除场景图元动作编译叶子模块（支持依赖级联安全清理）。
 */
import type { GeometryDocument } from "@draw/dsl"
import type { CompileResult, DraftAction } from "./types"

/**
 * 批量删除动作的单一事实编译实现（设计规格 §7.4：手工按钮与 Agent 走同一份动作编译语义）。
 *
 * 独立为轻量叶模块，使文档结构删除命令无需在首屏拉入整份 `actions/index.ts`（137 KB 的 3D/函数/AI 动作编译器）。
 */
export function compileDeleteManyAction(
  document: GeometryDocument,
  action: Extract<DraftAction, { actionId: "object.delete_many" }>
): CompileResult {
  const { actionKey, inputs } = action
  if (inputs.targets.length === 0) {
    return { operations: [], diagnostics: [{ actionKey, code: "empty_batch", message: "nothing to delete" }], aliasToId: {} }
  }
  const missing = inputs.targets.filter((id) => !document.primitives.some((primitive) => primitive.id === id))
  if (missing.length > 0) {
    return {
      operations: [],
      diagnostics: [{ actionKey, code: "target_not_found", message: `no object ${missing[0]}` }],
      aliasToId: {}
    }
  }
  return { operations: [{ op: "deleteObjects", ids: [...inputs.targets] }], diagnostics: [], aliasToId: {} }
}
