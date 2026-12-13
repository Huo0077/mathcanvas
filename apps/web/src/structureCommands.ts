/**
 * 文档结构编辑：批量删除与图层增删：三条命令：删除选中的对象（`deleteSelected`）、新建图层（`addLayer`）、删除图层（`deleteLayer`）。
 */

import type { GeometryDocument } from "@draw/dsl"
import { cascadeDeletionClosure, compileDeleteManyAction, validateDeletion, type DomainOperation } from "@draw/scene-graph"

export interface StructureCommandDeps {
  document: GeometryDocument
  selectedIds: string[]
  apply: (operation: DomainOperation) => void
  applyBatch: (operations: DomainOperation[]) => void
  setSelectedIds: (ids: string[]) => void
  setFileError: (message: string | null) => void
  expandedIds: string[]
  setExpandedIds: (ids: string[]) => void
}

export function createStructureCommands({ document, selectedIds, apply, applyBatch, setSelectedIds, setFileError, expandedIds, setExpandedIds }: StructureCommandDeps) {
  const deleteSelected = () => {
    if (!selectedIds.length) return
    /**
     * 一次批量删除：整批当作并集提交，所以与选择顺序无关，而且只占一步撤销。以前是逐个 `apply({op:"deleteObject"})`
     * ——虽然已经用 `validateDeletion` 做过并集校验，但 N 个对象会留下 N 步撤销。
     */
    /**
     * **智能级联删除闭包（Cascade Deletion Closure）**：
     * 自动解析所有直接与间接下游从属图元（DAG 闭包），合并为单笔原子删除事务。
     * 根绝生硬的"对象被另一个对象引用"拒绝报错，单步 Ctrl+Z 即可完整恢复整族依赖。
     */
    const targetIds = cascadeDeletionClosure(document, selectedIds)
    const validation = validateDeletion(document, targetIds)
    if (!validation.valid) {
      setFileError(validation.errors.join(", "))
      return
    }
    /**
     * 手工按钮与 Agent 走**同一份动作编译器**（设计规格 §7.4：不复制一份 Agent 专用语义）。
     * `validateDeletion` 仍然先行，因为它给的是**用户可读**的拒绝理由（如"对象已锁定"）；
     * 编译器的诊断是给 run 记录与模型修复路径看的，措辞面向执行而非面向人。
     */
    const compiled = compileDeleteManyAction(document, {
      actionId: "object.delete_many",
      actionKey: "manual-delete",
      factIds: [],
      inputs: { targets: [...targetIds] }
    })
    if (compiled.diagnostics.length > 0) {
      setFileError(compiled.diagnostics.map((entry) => entry.message).join("；"))
      return
    }
    applyBatch(compiled.operations)
    setSelectedIds([])
    setFileError(null)
  }

  const nextLayerId = (): string => {
    let index = 1
    while (document.layers?.some((layer) => layer.id === `layer-${index}`)) index += 1
    return `layer-${index}`
  }
  const addLayer = (parentId?: string) => {
    const id = nextLayerId()
    const kind = document.layers?.find((layer) => layer.id === parentId)?.kind ?? "geometry"
    apply({ op: "addLayer", layer: { id, name: `图层 ${id.split("-").at(-1)}`, ...(parentId ? { parentId } : {}), kind, visible: true, locked: false, printable: true } })
    if (parentId && !expandedIds.includes(parentId)) setExpandedIds([...expandedIds, parentId])
  }
  const deleteLayer = (id: string) => {
    const fallback = document.layers?.find((layer) => layer.kind === "geometry" && layer.id !== id)?.id
    apply({ op: "deleteLayer", id, ...(fallback ? { reassignTo: fallback } : {}) })
  }

  return { deleteSelected, addLayer, deleteLayer }
}
