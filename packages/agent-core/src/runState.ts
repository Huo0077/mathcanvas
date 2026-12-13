import type { DocumentHandle, RunId, ToolResult, VerificationReport } from "./contracts"
import type { RepairScopeDirective } from "./repairProgress"

/**
 * 运行账本：计划原文："`RunLedger` transitions exactly through`created → preflight →
 * observing → planning → compiling → validating → awaiting_confirmation →
 * committing → completed`,or an explicit
 * waiting/failed/cancelled/interrupted terminal path.
 */

export type RunPhase =
  | "created"
  | "preflight"
  | "observing"
  | "planning"
  /** 只读回答：计划信封是 `answer`，**没有动作**，因此不进编译/确认/提交。 */
  | "answering"
  | "compiling"
  | "validating"
  | "awaiting_confirmation"
  | "committing"
  | "completed"
  | "waiting"
  | "failed"
  | "cancelled"
  | "interrupted"

/** 一次运行真正结束的状态。到了这里就不再接受任何转移或事件。 */
export const TERMINAL_PHASES: ReadonlySet<RunPhase> = new Set<RunPhase>(["completed", "failed", "cancelled", "interrupted"])

/**
 * 合法转移表。**这是唯一的一份**：`transition` 与 UI 的"下一步能做什么"都读它。
 *
 * 几条刻意的取舍：
 * - `created → preflight` 是唯一入口：不允许从 `created` 直接进 `observing`，
 *   否则"运行前先做前置检查"（能力注册表版本、文档句柄是否还有效）会被绕过。
 * - `planning → answering → completed` 是**只读回答**的专用路径。它不能从 `planning` 直接
 *   跳到 `completed`：那样一来"这次运行有没有产生草稿"就无从判断（两种完全不同的运行
 *   会留下同一条事件序列），事后无法区分"回答完了"与"提交完了"。显式多一个状态，
 *   是为了让账本能自证"这次没有写过文档"。
 * - `compiling → validating` 不可跳过：编译出来的操作**必须**过校验才算数。
 * - `awaiting_confirmation → compiling`：用户在预览里改了要求，回到编译而不是回到规划 ——
 *   规划产物（计划信封）本身没变，变的是要编译的动作。
 * - `waiting → observing`：用户回答了澄清，需要重新观察场景才能继续。
 * - `* → cancelled` / `* → interrupted`：用户取消与应用被中断可以从任何活跃状态发生。
 * - `* → failed`：任何活跃状态都可能失败。
 */
const TRANSITIONS: Record<RunPhase, readonly RunPhase[]> = {
  created: ["preflight", "waiting", "failed", "cancelled", "interrupted"],
  preflight: ["observing", "waiting", "failed", "cancelled", "interrupted"],
  observing: ["planning", "waiting", "failed", "cancelled", "interrupted"],
  planning: ["compiling", "answering", "waiting", "failed", "cancelled", "interrupted"],
  /**
   * `answering → waiting` 是**澄清**的必经之路：协调器先进入作答分支，问完问题就落到"等用户回答"。
   *
   * 我第一版漏了这条边，于是"问澄清问题"这条路径**永远走不到 `waiting`** ——
   * 运行会停在 `answering`（账本上看起来"答完了"，其实什么都没答），
   * 用户看到一条空的助手消息且**无处可答**。是 `agentRunner` 的用例抓出来的。
   */
  answering: ["completed", "waiting", "failed", "cancelled", "interrupted"],
  /** `compiling → planning` 是编译阶段那次一次性修复的返程边。 */
  compiling: ["validating", "planning", "failed", "cancelled", "interrupted"],
  validating: ["awaiting_confirmation", "compiling", "planning", "failed", "cancelled", "interrupted"],
  awaiting_confirmation: ["committing", "compiling", "cancelled", "failed", "interrupted"],
  committing: ["completed", "failed", "cancelled", "interrupted"],
  waiting: ["observing", "planning", "cancelled", "failed", "interrupted"],
  completed: [],
  failed: [],
  cancelled: [],
  interrupted: []
}

export function nextPhases(phase: RunPhase): readonly RunPhase[] {
  return TRANSITIONS[phase]
}

/** 每条事件都必须携带的标识。 */
export interface RunEventIds {
  runId: RunId
  promptMessageId: string
  requestId: string | null
  attemptId: string | null
  toolCallId: string | null
  toolId: string | null
  draftVersion: number | null
  handle: DocumentHandle | null
}

export interface RunEvent extends RunEventIds {
  /** 单调递增，从 1 开始。 */
  sequence: number
  at: number
  phase: RunPhase
  from: RunPhase
  detail: string
  /**
   * 这次运行是在哪几个版本下跑的：计划原话："每次运行记录 prompt version、tool registry revision、action
   * schema revision、provider capability revision.
   */
  revisions: RunRevisions
}

/**
 * 一次工具调用的痕迹：计划原话："每个 tool call 记录输入摘要、结果摘要、diff、verification、draft version
 * 和耗时.
 */
export interface ToolCallTrace {
  toolCallId: string
  toolId: string
  /** 输入摘要（有界）。**不是**完整参数体。 */
  inputSummary: string
  /** 结果摘要（有界）。 */
  resultSummary: string
  status: ToolResult<unknown>["status"]
  /** 这次调用涉及的草稿版本（没有草稿类工具时为 `null`）。 */
  draftVersion: number | null
  /** 验证结论的**概要**（状态 + 条数），不带逐条正文。 */
  verification: { status: VerificationReport["status"]; checks: number } | null
  /** 改动概要（新增/删除的对象 id，**去重且有界**）。 */
  diff: { added: number; removed: number } | null
  durationMs: number
}

/** 摘要与数组的上限。**只有一处** —— 两处上限必然漂移出两个不同的数字。 */
export const MAX_TRACE_SUMMARY = 240
export const MAX_TRACE_IDS = 8

/** 这次运行是在哪几个版本下跑的：四个字段对应计划点名的四样东西，取值都来自已经存在的常量，而不是在这里新造一份版本号（新造一份就是第二处真源）。 */
export interface RunRevisions {
  promptVersion: string
  toolRegistryRevision: string
  actionSchemaRevision: string
  providerCapabilityRevision: string
  /**
   * 这一轮运行是在哪组 feature flag 下跑的：为什么它属于 `RunRevisions`
   * 而不是别处：这一节回答的就是"这次运行是在什么条件下发生的" ——而开关状态与版本号是同一种事后对账信息。
   */
  nextPhaseFlags?: RunNextPhaseFlags
}

/**
 * 五个开关的结构声明。
 *
 * **不 import `apps/web` 的 `AgentNextPhaseFlags`**：agent-core 不依赖应用层
 *（同 `committerAdapter` 的处理），所以在这里只声明布尔形状。
 */
export interface RunNextPhaseFlags {
  obligationIR: boolean
  witnessSearch: boolean
  constrainedDrag: boolean
  openProblemCompiler: boolean
  proofExport: boolean
}

/** 把一段文本收敛成有界的摘要：先折叠空白，再截断并显式标出截断。 */
export function boundTrace(text: string, limit = MAX_TRACE_SUMMARY): string {
  const collapsed = text.replace(/\s+/g, " ").trim()
  return collapsed.length <= limit ? collapsed : `${collapsed.slice(0, limit)}…(+${collapsed.length - limit})`
}

export type TransitionRejection = { ok: false; reason: "illegal_transition" | "run_finished"; from: RunPhase; allowed: readonly RunPhase[] }
export type TransitionResult = { ok: true; event: RunEvent } | TransitionRejection

export interface RunLedger {
  readonly runId: RunId
  phase(): RunPhase
  /** 是否已到终态（终态之后 `transition` 与 `record` 都会被拒）。 */
  finished(): boolean
  ledger(): readonly RunEvent[]
  transition(to: RunPhase, detail?: string, ids?: Partial<RunEventIds>): TransitionResult
  /** 只记录不换状态（例如"工具返回了一条诊断"）。终态之后返回 null 并丢弃。 */
  record(detail: string, ids?: Partial<RunEventIds>): RunEvent | null
  /**
   * 记一次工具调用的痕迹：与 `record` 分开，是因为两者的消费者不同：`record` 是人读的一句话，
   * 而这条是"事后能重放这次运行"的结构化记录。
   */
  recordToolTrace(trace: ToolCallTrace): ToolCallTrace | null
  /** 这次运行已经记下的工具痕迹（按记录顺序）。 */
  toolTraces(): readonly ToolCallTrace[]
  /** Records bounded targeted-repair progress telemetry without altering transition phases. */
  recordRepairProgress(directive: RepairScopeDirective, ids?: Partial<RunEventIds>): RunEvent | null
}

export interface RunLedgerInit {
  runId: RunId
  promptMessageId: string
  handle?: DocumentHandle | null
  /**
   * 这次运行的版本标识。缺省时四个字段都留空字符串（见 `RunRevisions` 的注释：
   * 宁可留空，也不编一个假版本号）。
   */
  revisions?: RunRevisions
  now?: () => number
}

export function createRunLedger(init: RunLedgerInit): RunLedger {
  const now = init.now ?? (() => Date.now())
  let phase: RunPhase = "created"
  let sequence = 0
  const events: RunEvent[] = []
  const traces: ToolCallTrace[] = []
  const revisions: RunRevisions = init.revisions ?? { promptVersion: "", toolRegistryRevision: "", actionSchemaRevision: "", providerCapabilityRevision: "" }
  /** 随事件累积的标识：新的覆盖旧的，没给的沿用上一次（避免每个调用点都要重填一遍）。 */
  let ids: RunEventIds = {
    runId: init.runId,
    promptMessageId: init.promptMessageId,
    requestId: null,
    attemptId: null,
    toolCallId: null,
    toolId: null,
    draftVersion: null,
    handle: init.handle ?? null
  }

  const finished = () => TERMINAL_PHASES.has(phase)

  return {
    runId: init.runId,
    phase: () => phase,
    finished,
    ledger: () => [...events],

    transition(to, detail = "", patch) {
      if (finished()) return { ok: false, reason: "run_finished", from: phase, allowed: [] }
      const allowed = TRANSITIONS[phase]
      if (!allowed.includes(to)) return { ok: false, reason: "illegal_transition", from: phase, allowed }

      const from = phase
      if (patch) ids = { ...ids, ...patch, runId: init.runId, promptMessageId: patch.promptMessageId ?? ids.promptMessageId }
      phase = to
      sequence += 1
      const event: RunEvent = { ...ids, revisions, sequence, at: now(), phase: to, from, detail }
      events.push(event)
      return { ok: true, event }
    },

    record(detail, patch) {
      // 终态之后丢弃：迟到的模型响应 / worker 结果不许写进一份已经结束的账本。
      if (finished()) return null
      if (patch) ids = { ...ids, ...patch, runId: init.runId, promptMessageId: patch.promptMessageId ?? ids.promptMessageId }
      sequence += 1
      const event: RunEvent = { ...ids, revisions, sequence, at: now(), phase, from: phase, detail }
      events.push(event)
      return event
    },

    recordToolTrace(trace) {
      if (finished()) return null
      traces.push(trace)
      return trace
    },

    toolTraces: () => [...traces],

    recordRepairProgress(directive, patch) {
      if (finished()) return null
      if (patch) ids = { ...ids, ...patch, runId: init.runId, promptMessageId: patch.promptMessageId ?? ids.promptMessageId }
      sequence += 1
      const event: RunEvent = {
        ...ids,
        revisions,
        sequence,
        at: now(),
        phase,
        from: phase,
        detail: boundTrace(directive.summary)
      }
      events.push(event)
      return event
    }
  }
}
