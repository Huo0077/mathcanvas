import { useCallback, useEffect, useRef, useState } from "react"

import { createEmptyDocument, type GeometryDocument, type Workspace } from "@draw/dsl"
import { contentFingerprint } from "@draw/scene-graph"
import { discardDraft, loadActiveWorkspace, loadDraftRecovery, loadLastDocumentId, saveDraft } from "./persistence/draftStorage"
import { createDocumentRepository } from "./services/documentRepository"
import { createDocumentPersistence, type DocumentPersistence } from "./services/documentPersistence"
import { invokeDesktop } from "./services/desktopRuntime"
import { migrateLegacySolids } from "./solidTemplates"
import { useSceneStore } from "./store"

/**
 * 启动恢复 + 自动保存：这是整个 App 里时序最敏感的一段：它有两个 effect，而它们之间隔着一条异步的恢复，
 * 于是"谁先跑"直接决定数据会不会丢。
 */
export interface DraftPersistenceDeps {
  /** 当前这份文档（决定草稿写在哪个工作区、以及要不要写）。 */
  document: GeometryDocument
  replace: (document: GeometryDocument) => void
  switchWorkspace: (workspace: Workspace) => void
  setFileError: (message: string | null) => void
  /** 测试缝：直接给一个仓储适配器（默认按下面的方式真建一个）。 */
  persistence?: DocumentPersistence
  /** 测试缝：读"当前那一份"store。守卫必须读它，而不是 effect 闭包里的 `document`。 */
  readLive?: () => { document: GeometryDocument; documentChangeReason?: "user" | "agent" }
}

export interface DraftRecoveryAction {
  workspace: Workspace
  status: "backup_failed_readonly"
  message: string
  download: () => void
  discard: () => void
}

export interface DraftPersistenceHandle {
  /**
   * 打开文件 / 导入 = **换一世**：作废在途保存、把新内容建为新的一版。
   * 留在仓储里的会是新文档的 epoch，于是上一次编辑那次**可能还在途**的自动保存会立刻 CAS 失败 ——
   * 否则用户刚打开的文档会被旧内容覆盖（界面上表现为"打开的文件又变回去了"，几乎无法复现）。
   */
  reset: (document: GeometryDocument) => void
  /** 旁路备份失败时暴露的只读保护恢复操作（下载唯一原文 / 确认舍弃解锁）。 */
  recovery: DraftRecoveryAction | null
}

const defaultReadLive = () => useSceneStore.getState()

export function useDraftPersistence({ document, replace, switchWorkspace, setFileError, persistence, readLive = defaultReadLive }: DraftPersistenceDeps): DraftPersistenceHandle {
  const draftLoadedRef = useRef(false)
  const hydratedWorkspacesRef = useRef(new Set<Workspace>())
  const restoringWorkspacesRef = useRef(new Set<Workspace>())
  const protectedDraftsRef = useRef(new Map<Workspace, { raw: string; message: string }>())
  const readLiveRef = useRef(readLive)
  readLiveRef.current = readLive
  const setFileErrorRef = useRef(setFileError)
  setFileErrorRef.current = setFileError
  const [recovery, setRecovery] = useState<DraftRecoveryAction | null>(null)
  const [startupReady, setStartupReady] = useState(false)
  const [workspaceRestoreTick, setWorkspaceRestoreTick] = useState(0)
  const skipNextDraftSaveRef = useRef(false)
  /**
   * 启动恢复**是否已经结束**。
   *
   * 自动保存那个 effect 在挂载时就会跑一次，而那时恢复还没回来 ——
   * 没有这道闸，它会把初始的空文档写进 localStorage，**覆盖掉上一轮的草稿**
   * （实测：刷新后草稿从 3044 字符变成 2663、`图层 1` 消失，而页面没有任何报错）。
   */
  const restoreSettledRef = useRef(false)
  /** 项目仓储的适配器。惰性建：在浏览器里它只会如实报"没有桌面外壳"。*/
  const persistenceRef = useRef<DocumentPersistence | null>(null)
  /** 保存失败的提示**只报一次**：反复弹同一条没有任何意义，还会把状态栏刷掉。 */
  const persistenceErrorShownRef = useRef(false)

  const buildRecoveryAction = useCallback((targetWorkspace: Workspace, entry: { raw: string; message: string }): DraftRecoveryAction => ({
    workspace: targetWorkspace,
    status: "backup_failed_readonly",
    message: entry.message,
    download: () => {
      const blob = new Blob([entry.raw], { type: "application/json" })
      const url = URL.createObjectURL(blob)
      try {
        const anchor = globalThis.document.createElement("a")
        anchor.href = url
        anchor.download = `mathcanvas-recovery-${targetWorkspace}.mgeo.json`
        anchor.click()
      } finally {
        URL.revokeObjectURL(url)
      }
    },
    discard: () => {
      if (typeof window === "undefined" || typeof window.confirm !== "function") return
      if (!window.confirm("确认舍弃未能备份的原草稿并解除自动保存只读保护吗？此操作无法撤销。")) return
      discardDraft(targetWorkspace)
      protectedDraftsRef.current.delete(targetWorkspace)
      if (readLiveRef.current().document.workspace === targetWorkspace) {
        setRecovery(null)
        setFileErrorRef.current(null)
      }
    }
  }), [])

  const registerProtectedDraft = useCallback((targetWorkspace: Workspace, raw: string, message: string) => {
    const entry = { raw, message }
    protectedDraftsRef.current.set(targetWorkspace, entry)
    if (readLiveRef.current().document.workspace === targetWorkspace) {
      setRecovery(buildRecoveryAction(targetWorkspace, entry))
    }
  }, [buildRecoveryAction])

  useEffect(() => {
    const entry = protectedDraftsRef.current.get(document.workspace)
    setRecovery(entry ? buildRecoveryAction(document.workspace, entry) : null)
  }, [document.workspace, buildRecoveryAction])
  useEffect(() => {
    if (draftLoadedRef.current) return
    draftLoadedRef.current = true
    const workspace = loadActiveWorkspace()
    if (workspace && workspace !== document.workspace) switchWorkspace(workspace)
    /**
     * 恢复期间**用户**已经动过手吗？
     *
     * **这条守卫是被 e2e 抓出来的**：`restore()` 是异步的，而它一完成就 `replace(...)`。
     * 如果用户在它返回之前建了一个对象，那次 `replace` 会把用户刚做的事情**整个盖掉**。
     *
     * 判据用 `document.revision`：**任何一次改动都会推进它** ——
     * 包括**我们在上面那行自己做的** `switchWorkspace(workspace)`。
     *
     * 所以这里有一个顺序上的坑，是第二次才被 e2e 抓出来的（`显示 图层 1` 找不到）：
     * 用 `document`（effect 闭包里的那个值，是**切换工作区之前**的 revision）当基准，
     * 那么"切回上次的工作区"这一步本身就会被判成"用户动过手"，
     * 于是**刷新之后永远不恢复草稿** —— 表现正是那三条用例失败。
     *
     * 修法：基准要在**自己那一步之后**取。`readLive()` 拿的是当前值，
     * 而 effect 的闭包是旧的 —— 这个区别在这里就是正确与错误的区别。
     */
    const revisionAtStartup = readLive().document.revision
    const workspaceAtStartup = readLive().document.workspace
    const actedSinceStartup = () => readLive().document.revision !== revisionAtStartup
    const stillOnTheSameWorkspace = () => readLive().document.workspace === workspaceAtStartup
    /**
     * 先从项目仓储恢复，再退回 localStorage 草稿：顺序是有意义的：仓储是事务性的那一层（有历史、有 CAS），localStorage
     * 只是"会话内别丢"的兜底。
     */
    void (async () => {
      if (!persistenceRef.current) persistenceRef.current = persistence ?? createDocumentPersistence({
        repository: createDocumentRepository(invokeDesktop),
        projectId: "local",
        emptyDocument: () => createEmptyDocument(workspaceAtStartup),
        /**
         * 探测要用"这一世真正会用的那个 documentId"：原先这里没有这一项，`restore` 拿
         * `createEmptyDocument("conics")` 刚生成的新随机 id 去 `readHead`。
         */
        documentId: () => loadLastDocumentId() ?? readLive().document.metadata.id
      })
      const restored = await persistenceRef.current.restore()
      const targetWorkspace = workspace ?? document.workspace
      /**
       * **用户已经动过手就不再覆盖**（见上面那段注释：这条守卫是被 e2e 抓出来的）。
       * 只在"什么都没发生"和"还在同一个工作区"时才应用恢复结果 ——
       * 前者保证不丢用户的工作，后者保证不会把 B 工作区的文档盖到 A 工作区上。
       */
      if (actedSinceStartup() || !stillOnTheSameWorkspace()) {
        if (restored.created) {
          const outcome = loadDraftRecovery(targetWorkspace)
          if (outcome.status === "backup_saved") setFileError(outcome.message)
          else if (outcome.status === "backup_failed_readonly") {
            registerProtectedDraft(targetWorkspace, outcome.raw, outcome.message)
            setFileError(outcome.message)
          }
        }
        return
      }
      if (!restored.created) {
        // 仓储里有东西：用它，并跳过下一次自动保存（刚恢复的内容不该立刻回写一遍）。
        skipNextDraftSaveRef.current = true
        const recovered = migrateLegacySolids(restored.document)
        replace(recovered)
        try { saveDraft(recovered) } catch (error) { setFileError(error instanceof Error ? error.message : "无法记住恢复的文档") }
        return
      }
      // 仓储里没有（网页版就是这样）：退回 localStorage 草稿。
      // 读不出来的草稿会被**保留**在旁路键上；若旁路键写入失败则保持原键只读保护。
      const outcome = loadDraftRecovery(targetWorkspace)
      if (outcome.status === "restored") {
        const restoredDraft = migrateLegacySolids(outcome.document)
        /**
         * 草稿也要过同一条守卫，而且这里**额外**比对一次工作区：
         * `loadDraftRecovery` 是按工作区读的，而用户可能在读盘期间切走了 ——
         * 把一个工作区的草稿 `replace` 到另一个工作区上就是这个功能最容易犯的错。
         */
        if (!actedSinceStartup() && readLive().document.workspace === targetWorkspace) {
          skipNextDraftSaveRef.current = true
          replace(restoredDraft)
          saveDraft(restoredDraft)
        }
      } else if (outcome.status === "backup_saved") {
        setFileError(outcome.message)
      } else if (outcome.status === "backup_failed_readonly") {
        registerProtectedDraft(targetWorkspace, outcome.raw, outcome.message)
        setFileError(outcome.message)
      }
      if (restored.failure && restored.failure.code !== "not_a_desktop_shell") {
        // 仓储**本该可用**却失败了：如实说，用户才知道"这次改动关掉就没了"。
        setFileError(`本地项目库不可用，改动只保留在会话内：${restored.failure.detail}`)
      }
    })().finally(() => {
      /**
       * 恢复这一段结束了，自动保存从这一刻起可以写：自动保存那个 effect 挂在 `[document]` 上，而它在挂载时就会跑一次
       * ——那时恢复还没回来，于是它把初始的空文档写进了 localStorage。
       */
      restoreSettledRef.current = true
      if (stillOnTheSameWorkspace()) hydratedWorkspacesRef.current.add(workspaceAtStartup)
      setStartupReady(true)
    })
  }, [document.workspace, replace, switchWorkspace, persistence, readLive, setFileError, registerProtectedDraft])

  // First visits after restart must hydrate before an empty placeholder can be saved.
  // This is read-only until the result is admitted against the still-current document.
  useEffect(() => {
    const workspace = document.workspace
    if (!startupReady || hydratedWorkspacesRef.current.has(workspace) || restoringWorkspacesRef.current.has(workspace)) return
    const liveAtStart = readLive()
    if (liveAtStart.documentChangeReason === "agent") return
    const baseline = liveAtStart.document
    if (baseline.workspace !== workspace) return
    // Edits made before startup settled already belong to the user, not to recovery.
    if (baseline.revision > 0 || baseline.primitives.length > 0) {
      hydratedWorkspacesRef.current.add(workspace)
      setWorkspaceRestoreTick((tick) => tick + 1)
      return
    }
    restoringWorkspacesRef.current.add(workspace)
    const baselineContent = contentFingerprint(baseline)
    void (async () => {
      const outcome = loadDraftRecovery(workspace)
      let fallback: GeometryDocument | null = null
      if (outcome.status === "restored") fallback = outcome.document
      else if (outcome.status === "backup_saved") setFileError(outcome.message)
      else if (outcome.status === "backup_failed_readonly") {
        registerProtectedDraft(workspace, outcome.raw, outcome.message)
        setFileError(outcome.message)
      }
      const restored = await persistenceRef.current!.restoreWorkspace(workspace, fallback?.metadata.id)
      const liveState = readLive()
      const live = liveState.document
      if (live.workspace !== workspace || liveState.documentChangeReason === "agent") return
      // Import, editing, undo or navigation may have changed this document while IO waited.
      if (live.metadata.id !== baseline.metadata.id || live.revision !== baseline.revision || contentFingerprint(live) !== baselineContent) return
      const recovered = restored.created ? fallback : restored.document
      if (recovered && recovered.workspace === workspace) replace(migrateLegacySolids(recovered))
      if (restored.failure && restored.failure.code !== "not_a_desktop_shell") {
        setFileError(`本地项目库不可用，改动只保留在会话内：${restored.failure.detail}`)
      }
    })().catch((error: unknown) => {
      setFileError(error instanceof Error ? error.message : "无法恢复工作区")
    }).finally(() => {
      restoringWorkspacesRef.current.delete(workspace)
      if (readLive().document.workspace === workspace) hydratedWorkspacesRef.current.add(workspace)
      setWorkspaceRestoreTick((tick) => tick + 1)
    })
  }, [document.workspace, startupReady, workspaceRestoreTick, readLive, replace, setFileError, registerProtectedDraft])

  useEffect(() => {
    /**
     * "跳过一次"必须排在"恢复还没结束"之前消费（2026-09-29 修，缺陷现场见下）。 恢复那一侧先 `skipNextDraftSaveRef = true` 再
     * `replace(...)`，而 `restoreSettledRef` 是在 restore 那个 promise 的 `.finally()` 里才置位的 —— 两者是赛跑。
     */
    if (skipNextDraftSaveRef.current) { skipNextDraftSaveRef.current = false; return }
    if (!restoreSettledRef.current) return
    if (!hydratedWorkspacesRef.current.has(document.workspace)) {
      // Block untouched placeholders, not an actual edit followed by navigation.
      // The late recovery admission check will reject this edited document.
      if (document.revision === 0 && document.primitives.length === 0) return
      hydratedWorkspacesRef.current.add(document.workspace)
    }
    if (protectedDraftsRef.current.has(document.workspace)) return
    // localStorage 那一份照旧：它是网页版的**唯一**持久化，也是桌面版的兜底。
    try { saveDraft(document) } catch (error) { setFileError(error instanceof Error ? error.message : "无法自动保存草稿") }
    /**
     * 项目仓储那一份：**每次改动都写**（防丢），但适配器会在内容没变时**在本地挡掉**，
     * 所以高频拖动不会在仓储里留下几百个 generation。
     *
     * 这里刻意**不 await**：自动保存是后台动作，让它挡住渲染没有任何好处。
     * 失败**不静默** —— 一次失败就够告诉用户"本地项目库写不进去了"（反复弹同一条没有意义）。
     */
    void persistenceRef.current?.save(document, document.primitives.length).then((result) => {
      if (!result.ok && result.code !== "not_a_desktop_shell" && !persistenceErrorShownRef.current) {
        persistenceErrorShownRef.current = true
        setFileError(`本地项目库保存失败，改动只保留在会话内：${result.detail}`)
      }
    })
  }, [document, setFileError, workspaceRestoreTick])

  /** 打开文件那一侧要用的"换一世"入口（见 `DraftPersistenceHandle`）。 */
  return {
    reset: (next) => { void persistenceRef.current?.reset(next) },
    recovery
  }
}
