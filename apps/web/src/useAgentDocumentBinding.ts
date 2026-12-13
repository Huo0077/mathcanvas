import { useEffect, useSyncExternalStore } from "react"

import type { GeometryDocument } from "@draw/dsl"

import {
  getAgentBusy,
  requestAgentDocumentBinding,
  subscribeAgentBusy
} from "./agent/agentBridge"
import { useSceneStore } from "./store"

/** 把 Agent 的会话绑定钉在当前文档上（通过轻量桥接层延迟同步，避免首屏加载会话仓）。 */
export function useAgentDocumentBinding(document: GeometryDocument, projectId = "local"): void {
  const busy = useSyncExternalStore(subscribeAgentBusy, getAgentBusy, getAgentBusy)
  const reason = useSceneStore((state) => state.documentChangeReason)
  const documentId = document.metadata.id
  const workspace = document.workspace

  useEffect(() => {
    if (busy) return
    // 只有 Agent 面向的三个工作区才有会话绑定。
    if (workspace !== "conics" && workspace !== "geometry3d" && workspace !== "cad") return
    // Agent 自己切换工作区时不主动切走当前会话列表。
    if (reason === "agent") return
    requestAgentDocumentBinding({ projectId, documentId, workspace })
  }, [busy, documentId, workspace, projectId, reason])
}
