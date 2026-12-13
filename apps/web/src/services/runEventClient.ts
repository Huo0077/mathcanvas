/**
 * 运行账本客户端：Rust 侧的三条命令（`append_run_event` / `read_run_events` /
 * `run_event_count`）在这一层被包成前端能用的形状。
 */

import { invokeDesktop, NoDesktopShellError } from "./desktopRuntime"

export type LedgerResult<T> =
  | { ok: true; value: T }
  /** 预期状态：这是浏览器，没有项目库。 */
  | { ok: false; code: "no_desktop_shell"; detail: string }
  /** 真的出错了，要有人知道。 */
  | { ok: false; code: "ipc_failed"; detail: string }

/** 一条事件的**全部**字段。与 Rust 侧的 `RunEventInput` 一一对应。 */
export interface RunEventInput {
  eventId: string
  runId: string
  conversationId: string
  phase: string
  status: string
  /** 一句话说明。**Rust 侧会在落盘前脱敏**，所以这里不必（也不该）自己拼脱敏逻辑。 */
  detail: string
  at: number
  promptMessageId?: string
  requestId?: string
  attemptId?: string
  draftVersion?: number
  /** 这次运行是在哪几个版本下跑的：计划点名四样：提示词、工具目录、动作 schema、provider 能力。 */
  versions?: {
    capabilityRevision: string
    policyRevision: string
    promptVersion: string
    toolRegistryRevision: string
    actionSchemaRevision: string
    appBuild?: string
  }
  usage?: { inputTokens?: number; outputTokens?: number }
  /**
   * 一次工具调用的痕迹：它是一个声明过的结构，而不是塞进 `detail` 的一句自由文本：Rust
   * 侧这个结构带`deny_unknown_fields`，正是为了让"顺手把 `reasoning` / `imageBytes`
   * 塞进一条事件"变成一次响亮的拒绝。
   */
  trace?: {
    toolCallId: string
    toolId: string
    inputSummary: string
    resultSummary: string
    status: string
    draftVersion?: number
    verification?: { status: string; checks: number }
    /** 改动**计数**（不是清单）。 */
    added?: number
    removed?: number
    durationMs: number
  }
}

export interface RunEventRecord {
  eventId: string
  runId: string
  payload: unknown
  createdAt: number
}

async function asResult<T>(run: () => Promise<T>): Promise<LedgerResult<T>> {
  try {
    return { ok: true, value: await run() }
  } catch (error) {
    if (error instanceof NoDesktopShellError) return { ok: false, code: "no_desktop_shell", detail: error.message }
    return { ok: false, code: "ipc_failed", detail: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * **追加一条事件**。
 *
 * 返回值里那个布尔是"这次真的写了一行吗"：同一个 `eventId` 第二次是 `false`
 *（幂等，**不是错误** —— 重试与重启后的补写都会走到这里）。
 */
export async function appendRunEvent(event: RunEventInput): Promise<LedgerResult<boolean>> {
  const appBuild = import.meta.env.VITE_MATHCANVAS_BUILD
  const payload = event.versions && appBuild ? { ...event, versions: { ...event.versions, appBuild } } : event
  return asResult(async () => (await invokeDesktop<unknown>("append_run_event", { event: payload })) === true)
}

/** 读一条运行的事件（有界、按写入顺序）。 */
export async function readRunEvents(runId: string): Promise<LedgerResult<RunEventRecord[]>> {
  return asResult(async () => {
    const raw = await invokeDesktop<unknown>("read_run_events", { runId })
    return Array.isArray(raw) ? (raw as RunEventRecord[]) : []
  })
}

/** 账本里一共多少条。 */
export async function runEventCount(): Promise<LedgerResult<number>> {
  return asResult(async () => {
    const raw = await invokeDesktop<unknown>("run_event_count")
    return typeof raw === "number" ? raw : 0
  })
}
