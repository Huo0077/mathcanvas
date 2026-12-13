import { useEffect } from "react"

import type { GeometryDocument } from "@draw/dsl"

import { useAgentStore } from "./agentStore"
import { useSceneStore } from "./store"

/** 把 Agent 的会话绑定钉在当前文档上。 */
export function useAgentDocumentBinding(document: GeometryDocument, projectId = "local"): void {
  // 有未结束的一轮（在途回复 / 等待确认的草稿）时不动绑定。
  const busy = useAgentStore((state) => state.pendingReplyId !== null)
  const reason = useSceneStore((state) => state.documentChangeReason)
  const documentId = document.metadata.id
  const workspace = document.workspace

  useEffect(() => {
    if (busy) return
    // 只有 Agent 面向的三个工作区才有会话绑定（`calculus` 已退役，见 WorkspaceId）。
    if (workspace !== "conics" && workspace !== "geometry3d" && workspace !== "cad") return
    const current = useAgentStore.getState().binding
    if (current.projectId === projectId && current.documentId === documentId && current.workspace === workspace) return
    /**
     * **Agent 自己切的工作区不换列表**（见文件头第 1 条）。
     *
     * 判断放在"要不要换"之后：绑定已经是这一份文档时什么都不用做（例如用户手动切回 Agent
     * 执行过的那份工作区，文档没变），只有真的要换时才需要看是谁引起的。
     */
    if (reason === "agent") return
    void useAgentStore.getState().setBinding({ projectId, documentId, workspace })
  }, [busy, documentId, workspace, projectId, reason])
}
