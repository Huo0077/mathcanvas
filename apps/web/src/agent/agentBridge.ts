/**
 * Agent 运行时与会话状态懒加载桥接层：向主入口提供轻量订阅快照与按需加载的 runner/store 入口，避免首屏静态拉入 AI 管线与会话持久化。
 */
import type { CommitOutcome } from "@draw/agent-core"
import type { GeometryDocument } from "@draw/dsl"

import type { AgentRunner, RunPromptOptions, RunPromptResult } from "./agentRunner"

/**
 * **轻量 Agent 桥接层（< 2 KB，零重型依赖）**。
 *
 * 将首屏主壳（`App.tsx`、`useActiveGhostDraft.ts`）与重型 AI 编排内核（`agentRunner`、
 * `dsActionTools`、`@draw/agent-core`、四域 AI 引擎）彻底解耦：
 * - 用户未打开 AI 抽屉 / Agent 工作区时，首屏 0 字节加载 AI 代码、0 个 Worker 线程；
 * - 一旦 `agentRunner` 模块被加载（无论是用户点击触发动态 `import()`，还是单测直接 `import { agentRunner }`），
 *   都会注册同一份单例引用，保证生产与测试行为逐字一致。
 */
let loadedRunner: AgentRunner | null = null
let pendingLoad: Promise<AgentRunner> | null = null
let documentGenerationReader: (() => number | undefined) | null = null

export interface ActiveGhostDraftRef {
  readonly runId: string | undefined
  readonly draftId: string
}

export interface AgentDocumentBindingTarget {
  readonly projectId: string
  readonly documentId: string
  readonly workspace: "conics" | "geometry3d" | "cad"
}

let activeGhostDraftRef: ActiveGhostDraftRef | null = null
const ghostDraftListeners = new Set<() => void>()
let agentBusy = false
const agentBusyListeners = new Set<() => void>()
let desiredBinding: AgentDocumentBindingTarget | null = null
let applyBindingFn: ((binding: AgentDocumentBindingTarget) => void) | null = null
let retryLastPromptFn: ((options?: RunPromptOptions) => void) | null = null

export function publishAgentBusy(busy: boolean): void {
  if (agentBusy === busy) return
  agentBusy = busy
  for (const listener of agentBusyListeners) listener()
}

export function getAgentBusy(): boolean {
  return agentBusy
}

export function subscribeAgentBusy(listener: () => void): () => void {
  agentBusyListeners.add(listener)
  return () => {
    agentBusyListeners.delete(listener)
  }
}

export function requestAgentDocumentBinding(binding: AgentDocumentBindingTarget): void {
  desiredBinding = binding
  applyBindingFn?.(binding)
}

export function registerAgentStoreBridge(handlers: {
  applyBinding: (binding: AgentDocumentBindingTarget) => void
  retryLastPrompt: (options?: RunPromptOptions) => void
}): void {
  applyBindingFn = handlers.applyBinding
  retryLastPromptFn = handlers.retryLastPrompt
  if (desiredBinding) {
    applyBindingFn(desiredBinding)
  }
}

export function registerDocumentGenerationReader(reader: (() => number | undefined) | null): void {
  documentGenerationReader = reader
}

export function readDocumentGenerationViaBridge(): number | undefined {
  return documentGenerationReader?.()
}

export function publishActiveGhostDraftRef(next: ActiveGhostDraftRef | null): void {
  if (
    activeGhostDraftRef?.runId === next?.runId &&
    activeGhostDraftRef?.draftId === next?.draftId
  ) {
    return
  }
  activeGhostDraftRef = next
  for (const listener of ghostDraftListeners) listener()
}

export function getActiveGhostDraftRef(): ActiveGhostDraftRef | null {
  return activeGhostDraftRef
}

export function subscribeActiveGhostDraftRef(listener: () => void): () => void {
  ghostDraftListeners.add(listener)
  return () => {
    ghostDraftListeners.delete(listener)
  }
}

export function registerAgentRunner(runner: AgentRunner): void {
  loadedRunner = runner
}

export function getLoadedAgentRunner(): AgentRunner | null {
  return loadedRunner
}

export async function loadAgentRunner(): Promise<AgentRunner> {
  if (loadedRunner) return loadedRunner
  if (!pendingLoad) {
    pendingLoad = import("./agentRunner").then((mod) => {
      loadedRunner = mod.agentRunner
      return mod.agentRunner
    }).finally(() => {
      pendingLoad = null
    })
  }
  return pendingLoad
}

export async function runAgentPromptViaBridge(
  prompt: string,
  promptMessageId: string,
  options?: RunPromptOptions
): Promise<RunPromptResult> {
  const runner = await loadAgentRunner()
  return runner.run(prompt, promptMessageId, options)
}

export async function retryAgentPromptViaBridge(
  prompt: string,
  promptMessageId: string,
  options?: RunPromptOptions
): Promise<RunPromptResult> {
  const runner = await loadAgentRunner()
  return runner.retry(prompt, promptMessageId, options)
}

export async function retryLastUserPromptViaBridge(options?: RunPromptOptions): Promise<void> {
  if (!retryLastPromptFn) {
    await loadAgentRunner()
  }
  retryLastPromptFn?.(options)
}

export function confirmAgentDraft(runId?: string): CommitOutcome | null {
  return loadedRunner ? loadedRunner.confirm(runId) : null
}

export function discardAgentDraft(runId?: string): boolean {
  return loadedRunner ? loadedRunner.discard(runId) : false
}

export function stopAgentRun(runId?: string): boolean {
  return loadedRunner ? loadedRunner.stop(runId) : false
}

export function getActiveDraftCandidateViaBridge(
  runId?: string
): { candidate: GeometryDocument; runId: string; draftId: string } | null {
  return loadedRunner ? loadedRunner.getActiveDraftCandidate(runId) : null
}
