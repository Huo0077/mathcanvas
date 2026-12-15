import "../../styles/agent.css"
import { useEffect, useRef, useState } from "react"

import { useAgentStore } from "../../agentStore"
import { IMAGE_READER_UI_ENABLED } from "../../featureFlags"
import { AgentComposer } from "./AgentComposer"
import { ProblemImageComposer } from "./ProblemImageComposer"
import { AgentConversationSidebar } from "./AgentConversationSidebar"
import { AgentMessageList } from "./AgentMessageList"

/** 模块 B：Agent 工作区（参考 DSH / Codex 的干净版式）。 */
interface AgentWorkspaceProps {
  onBackToWorkspace: () => void
  /** 跑一轮真实运行：`promptMessageId` 是这一轮用户消息的 id：运行账本与界面消息靠它对应。 */
  onRun?: (prompt: string, promptMessageId: string) => void | Promise<void>
  /** 用户在草稿预览上点了"确认并提交"。 组件不自己提交：它只把这个意图转给上层（`agentRunner.confirm`）。 */
  onConfirm?: (runId?: string) => void
  onDiscard?: (runId?: string) => void
  onStop?: (runId?: string) => void
  onRetry?: () => void
  initialImageReaderOpen?: boolean
}

export function AgentWorkspace({ onBackToWorkspace, onRun, onConfirm, onDiscard, onStop, onRetry, initialImageReaderOpen }: AgentWorkspaceProps) {
  const conversations = useAgentStore((state) => state.conversations)
  const activeConversation = useAgentStore((state) => state.activeConversation)
  const activeConversationId = useAgentStore((state) => state.activeConversationId)
  const pendingReplyId = useAgentStore((state) => state.pendingReplyId)
  const createConversation = useAgentStore((state) => state.createConversation)
  const selectConversation = useAgentStore((state) => state.selectConversation)
  const deleteConversation = useAgentStore((state) => state.deleteConversation)
  const sendPrompt = useAgentStore((state) => state.sendPrompt)
  const [draft, setDraft] = useState("")
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  /** 已经发起过运行的那条用户消息：StrictMode 的二次挂载不能让同一轮跑两遍。 */
  const startedRef = useRef<string | null>(null)

  useEffect(() => {
    if (!mobileSidebarOpen) return
    const handleAndroidBack = (event: Event) => {
      event.preventDefault()
      setMobileSidebarOpen(false)
    }
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileSidebarOpen(false)
    }
    window.addEventListener("mathcanvas:android-back", handleAndroidBack)
    window.addEventListener("keydown", handleEscape)
    return () => {
      window.removeEventListener("mathcanvas:android-back", handleAndroidBack)
      window.removeEventListener("keydown", handleEscape)
    }
  }, [mobileSidebarOpen])

  const pendingMessage = pendingReplyId
    ? conversations.flatMap((conversation) => conversation.messages).find((message) => message.id === pendingReplyId)
    : undefined
  const isGenerating = pendingMessage?.pending === true

  // 发起运行：只在**出现新的在途消息**时做一次。
  useEffect(() => {
    // 切回工作区会重新挂载组件，ref 会重置；已绑定运行的消息继续使用原来的草稿。
    if (!pendingReplyId || pendingMessage?.runId || startedRef.current === pendingReplyId) return
    startedRef.current = pendingReplyId
    // 在途助手消息的前一条就是刚才那条用户消息 —— 它的 id 要交给运行账本。
    const messages = activeConversation?.messages ?? []
    const pendingIndex = messages.findIndex((message) => message.id === pendingReplyId)
    const promptMessage = pendingIndex > 0 ? messages[pendingIndex - 1] : undefined
    if (!promptMessage) return
    void onRun?.(promptMessage.text, promptMessage.id)
  }, [pendingReplyId, pendingMessage?.runId, activeConversation, onRun])

  // 有新内容就滚到底：用户永远先看到最新的一条。
  // `?.()`：`scrollTo` 不是每个环境都有（jsdom 就没有），而"滚动失败"不该把一次渲染炸掉。
  useEffect(() => {
    globalThis.requestAnimationFrame(() => { scrollRef.current?.scrollTo?.({ top: scrollRef.current.scrollHeight }) })
  }, [pendingMessage?.trace?.length, pendingMessage?.draft, pendingMessage?.commit, pendingMessage?.failure])

  const handleSelectConversation = (id: string) => {
    selectConversation(id)
    setMobileSidebarOpen(false)
  }

  const handleCreateConversation = () => {
    createConversation()
    setMobileSidebarOpen(false)
  }

  return <div className="agent-workspace" data-mobile-sidebar-open={mobileSidebarOpen ? "true" : "false"}>
    {mobileSidebarOpen && (
      <button
        type="button"
        className="agent-mobile-backdrop"
        aria-label="关闭对话列表"
        onClick={() => setMobileSidebarOpen(false)}
      />
    )}
    <AgentConversationSidebar
      conversations={conversations}
      activeId={activeConversation?.id ?? activeConversationId}
      onSelect={handleSelectConversation}
      onCreate={handleCreateConversation}
      onDelete={deleteConversation}
    />
    <div className="agent-stage">
      <header className="agent-stage-head">
        <div className="agent-stage-leading">
          <button
            type="button"
            className="agent-mobile-menu"
            aria-label="对话列表"
            aria-expanded={mobileSidebarOpen}
            onClick={() => setMobileSidebarOpen((open) => !open)}
          >
            对话 ({conversations.length})
          </button>
          <div className="agent-stage-title">
            <h1>{activeConversation?.title ?? "新对话"}</h1>
            <p>{isGenerating ? "正在运行…" : "Agent 工作区 · 对话式作图"}</p>
          </div>
        </div>
        <div className="agent-stage-actions">
          <button type="button" className="agent-mobile-new" onClick={handleCreateConversation}>＋ 新对话</button>
          <button type="button" className="agent-back" onClick={onBackToWorkspace}>返回画布</button>
        </div>
      </header>
      <div className="agent-stage-scroll" ref={scrollRef}>
        <AgentMessageList
          conversation={activeConversation}
          onExample={setDraft}
          onStop={onStop}
          onRetry={onRetry}
          onConfirm={onConfirm}
          onDiscard={onDiscard}
        />
      </div>
      <div className="agent-stage-composer">
        {IMAGE_READER_UI_ENABLED
          ? <ProblemImageComposer key={activeConversation?.id ?? activeConversationId} draft={{ value: draft, onChange: setDraft }}
              onSend={sendPrompt} busy={isGenerating} initialOpen={initialImageReaderOpen} />
          : <AgentComposer key={activeConversation?.id ?? activeConversationId} draft={{ value: draft, onChange: setDraft }}
              onSend={sendPrompt} busy={isGenerating} />}
      </div>
    </div>
  </div>
}
