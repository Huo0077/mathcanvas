import { useEffect, type Dispatch, type SetStateAction } from "react"

import { historyShortcut, isTextEditingTarget } from "./documentIds"
import type { CreationStep } from "./draftingCommands"
import type { SpatialCreationSession } from "./spatialCreationSession"

/** 画布的键盘快捷键。 */
export interface KeyboardShortcutDeps {
  creationStep: CreationStep | null
  activeCommand: string | null
  guidance: string | null
  selectedIds: string[]
  spatialSession?: SpatialCreationSession | null
  solidWizardOpen?: boolean
  onCancelSolidWizard?: () => void
  onCancelSpatialCreation?: () => void
  onFinishSpatialCreation?: () => void
  onRemoveSpatialAnchor?: () => void
  /** 全选（Ctrl/Cmd+A）：画布上没有框选时，这是"把 Agent 画的整张图删掉"的唯一入口。 */
  onSelectAll?: () => void
  /** F2 快捷键对当前单选图元重命名（Block 5）。 */
  onRename?: () => void
  undo: () => void
  redo: () => void
  deleteSelected: () => void
  setCreationStep: Dispatch<SetStateAction<CreationStep | null>>
  setActiveCommand: Dispatch<SetStateAction<string | null>>
  setGuidance: Dispatch<SetStateAction<string | null>>
  setSelectedIds: Dispatch<SetStateAction<string[]>>
}

export function useKeyboardShortcuts({ creationStep, activeCommand, guidance, selectedIds, spatialSession, solidWizardOpen, onCancelSolidWizard, onCancelSpatialCreation, onFinishSpatialCreation, onRemoveSpatialAnchor, onSelectAll, onRename, undo, redo, deleteSelected, setCreationStep, setActiveCommand, setGuidance, setSelectedIds }: KeyboardShortcutDeps) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const shortcut = historyShortcut(event)
      if (shortcut) {
        event.preventDefault()
        if (shortcut === "undo") undo()
        else redo()
        return
      }
      /**
       * Ctrl/Cmd+A = 全选：删除的并集校验要求"互相引用的对象一起选中"；Agent 画的一张图里有面、点、线段，点中一张面再按
       * Delete 会被 `AF` 这类线段挡住。
       */
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "a" && !isTextEditingTarget(event.target)) {
        event.preventDefault()
        onSelectAll?.()
        return
      }
      if (event.key === "F2" && !isTextEditingTarget(event.target) && selectedIds.length === 1) {
        event.preventDefault()
        onRename?.()
        return
      }
      if (event.key === "Escape" && solidWizardOpen) { event.preventDefault(); onCancelSolidWizard?.(); return }
      if (spatialSession && !isTextEditingTarget(event.target)) {
        if (event.key === "Escape") { event.preventDefault(); onCancelSpatialCreation?.(); return }
        if (event.key === "Enter" && spatialSession.tool === "face3") { event.preventDefault(); onFinishSpatialCreation?.(); return }
        if (event.key === "Backspace" && spatialSession.anchors.length > 0) { event.preventDefault(); onRemoveSpatialAnchor?.(); return }
      }
      if (event.key === "Escape") {
        // Esc 分级：先取消进行中的创建（含 CAD 命令），再关掉指引，最后才清空选择。
        if (creationStep || activeCommand) { setCreationStep(null); setActiveCommand(null); setGuidance(null); return }
        if (guidance) { setGuidance(null); return }
        if (selectedIds.length > 0) { setSelectedIds([]); return }
        return
      }
      if ((event.key === "Delete" || event.key === "Backspace") && selectedIds.length > 0 && !isTextEditingTarget(event.target)) {
        event.preventDefault()
        deleteSelected()
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [creationStep, activeCommand, guidance, selectedIds, spatialSession, solidWizardOpen, onCancelSolidWizard, onCancelSpatialCreation, onFinishSpatialCreation, onRemoveSpatialAnchor, onSelectAll, onRename, undo, redo, deleteSelected, setCreationStep, setActiveCommand, setGuidance, setSelectedIds])
}
