import type { DocumentHandle, PlanDiagnostic, PlanEnvelope, PlanRelations, PromptNormalisations, RepairRequest, RunContext, StructuredAssumption, ToolResult, VerificationReport } from "./contracts"
import type { PlanFailure } from "./outputParser"
import type { DraftAction } from "@draw/scene-graph"
import type { Budget } from "./budget"
import { buildContext, buildConversationContext, conversationLimitsFor, type ConversationContext, type ConversationContextSource, type ModelContext, type ObservationSummary } from "./contextBuilder"
import { parseDiagramObligations } from "./diagramObligations"
import type { RunEvent } from "./runState"
import type { RepairTargetScope } from "./repairProgress"
import type { ObservedDerivedStatus } from "./sceneObservation"
import { createToolRegistry, type ToolDescriptor, type ToolRegistry } from "./toolRegistry"
import type { AcceptanceCheck } from "./verification/taskAcceptance"

/** 协调器的四组端口：计划原文只给了一个接口签名（`AgentCoordinator. */

export interface PlanRequest {
  run: RunContext
  userMessage: string
  budget: Budget
  signal: AbortSignal
  /** 模型这一次能看到的一切。 */
  /** Scoped read-only tool execution provided by the coordinator, never by model output. */
  executeTool?: ToolPort["call"]
  /**
   * Optional guard used by harnesses that invoke a planner without the coordinator.
   * It runs immediately before each real provider request; returning false must prevent
   * the transport call. The normal coordinator leaves this unset because it charges the
   * initial request and retry requests at its own provider boundary.
   */
  beforeProviderRequest?: (amount?: number) => boolean
  model: {
    context: ModelContext
    /** 当前阶段发布的工具。只读阶段没有写入工具，观察阶段连计划工具都没有。 */
    tools: readonly ToolDescriptor[]
  }
  /** 这一轮的会话上下文。 */
  conversation: ConversationContext
  /** 上一次尝试为什么没被接受（只有第二次尝试才有）。 */
  repair?: RepairRequest & {
    /** 可直接拼进下一次提示的可执行修复建议（来自已注册的提示构造函数）。 */
    hint: string
    /** 编译器的逐层诊断（层 + 原因码 + 路径）；传输解析失败时缺省（那一层还没有编译诊断）。 */
    diagnostics?: readonly PlanDiagnostic[]
    /**
     * **编译器在失败前已经补出来的假设**（"拉伸向量未指定，取高 3"）。
     *
     * 为什么修复请求要带上它们：修复的题目是"改哪几处"，而系统已经替用户定过的那几样
     * 必须仍然可见 —— 否则模型会以为那是它可以重新选择的字段，第二次尝试就会把
     * 一条已经写进 `assumptions` 的决定悄悄改掉。
     */
    assumptions?: readonly StructuredAssumption[]
    /** Targeted failing entity/constraint scope and locked passed obligations from repairProgress. */
    targetedScope?: RepairTargetScope & { readonly round: number }
  }
}

/**
 * 一次规划的结局：成功或失败，判别联合：旧合同只有 `plan: PlanEnvelope`，
 * 于是"解析失败"只能伪装成一份计划：规划器把模型的原值（半截字符串 / 解出来的对象）用 `as PlanEnvelope` 硬塞进来，
 * 再让协调器 `parsePlanEnvelope` 一遍。
 */
export interface CandidatePlanSlice {
  readonly scopeId: string
  readonly stateId?: string
  readonly branchId?: string
  readonly plan: PlanEnvelope
  readonly answerText?: string
}

export type PlanOutcome =
  | { plan: PlanEnvelope; requestId: string; attemptId: string; candidateSlices?: readonly CandidatePlanSlice[]; selectedScopeId?: string }
  | { failure: PlanFailure; requestId: string; attemptId: string }

/**
 * **一次规划请求里"场景看到什么"**（N4d）。
 *
 * 与 `ObservationSummary`（`contextBuilder.ts`）**同一个形状**，但意图不同：这一份说的是
 * "调用方手里关于这一轮场景的那几个值"。`factIds` 不在其中 —— 它是协调器做
 * "计划引用的都是已确认事实"那道检查用的，规划器看不到它（`PlanRequest` 里从来没有这个字段）。
 *
 * 为什么要单独起个名字而不是直接写 `ObservationSummary`：两者今天恰好同形，
 * 但它们的**归属**不同 —— `ObservationSummary` 属于上下文组装，这一份属于请求构造。
 * 合成一个类型之后，"请求构造该收哪些输入"就只能靠读 `contextBuilder` 才能回答。
 */
export interface PlanObservationSource {
  facts: ObservationSummary["facts"]
  summary: string
  /** 派生立体读数（规格 §3.4 / §6.2）。缺省 = 这一轮没有读数，老调用方行为不变。 */
  derived?: readonly ObservedDerivedStatus[]
}

/**
 * **组装一条 `PlanRequest` 需要什么**（N4d）。
 *
 * 每一项都是**协调器在构造请求时真正用到的东西** —— 没有"整个依赖对象"这种偷懒的口子，
 * 否则这个函数就变成了"把协调器搬过来"，而不是"把请求的形状收成一处"。
 *
 * 三样**不在**这里，因为选择它们的不是规划请求：
 * - `repair` / `executeTool`：协调器在**每次尝试**之间才决定（第一次尝试没有修复请求；
 *   没接只读工具端口时没有 `executeTool`）。它们是"这一次尝试"的输入，由调用方在
 *   `planner.plan(...)` 那一行补上 —— 见 `coordinator.ts` 的循环体；
 * - `reportContextSpend`：**计费**不是形状。协调器把 `estimatedCharacters` 折算成 token
 *   去扣共享预算，而"这是评测，不该扣谁的预算"的那一侧传 `undefined`。计费留在调用方，
 *   是因为它决定的是"这一次运行为什么停下"，不是"模型看到什么"。
 */
export interface PlanRequestInputs {
  run: RunContext
  userMessage: string
  budget: Budget
  signal: AbortSignal
  observation: PlanObservationSource
  /**
   * 这一轮请求的技能 id。**技能目录校验发生在 `buildContext` 里**：这里给的是"请求了哪些"，
   * 加载失败的会在上下文的 `warnings` 里留痕，而不是被这个函数静默丢掉。
   */
  requestedSkillIds: readonly string[]
  /**
   * 只读阶段可用的动作名（来自能力注册表 / 技能清单）。
   *
   * 由调用方给，因为"哪些动作现在可用"是**环境的事实**，不是请求构造能推出来的：
   * 协调器从依赖里拿（`CoordinatorDependencies.availableActions`），应用侧那条运行时路径
   * 从 `SKILL_MANIFESTS` 按 `requestedSkillIds` 现算（`agentRuntime.ts`）。
   * 缺省 `[]` 与协调器一直以来的缺省一致。
   */
  availableActions?: readonly string[]
  /** 有序的选中引用。缺省 `[]`：没有宿主给出的选中集时，上下文里就没有引用。 */
  selectedRefs?: Parameters<typeof buildContext>[0]["selectedRefs"]
  /**
   * **这一轮有没有接上只读工具端口**。
   *
   * 它决定 `createToolRegistry().forModelPhase` 会不会把只读工具发布给模型
   * （注册表自己的判据：`environment.readToolsAvailable`）。缺省 `false` ——
   * 与"没接工具端口的调用方"一致。协调器传的是 `dependencies.tools !== undefined`。
   */
  readToolsAvailable?: boolean
  /**
   * 会话上下文的来源（缺省时按 `run` 造一份最小的）：计费时机在 `buildContext`
   * 之后（`reportContextSpend`），而会话来源必须在计费之后才被碰 —— 这是协调器一直以来的顺序（旧代码里
   * `dependencies.
   */
  conversation?: () => ConversationContextSource | undefined
  /** 上下文条数上限。只有协调器会传它 —— "这一轮该看多少"是运行那一层的事。 */
  contextLimits?: { facts?: number; refs?: number; derived?: number }
  /**
   * 工具注册表。缺省用真实目录（`createToolRegistry()`）。
   *
   * 为什么它必须是**可注入**的：协调器自己有一个可替换的注册表
   *（`CoordinatorDependencies.toolRegistry`，测试用它观察"哪个阶段发布了哪些工具"），
   * 而"发布哪些工具"正是 `PlanRequest.model.tools` 的一半内容。不把它递进来，
   * 协调器就只能绕开这个函数去另拼一次 `model.tools` —— 那正是本批要消灭的"第二份请求构造"。
   * 应用侧两处调用方不传，用真实目录。
   */
  toolRegistry?: ToolRegistry
  /**
   * **上下文组装完那一刻的计费机会**（同步）。
   *
   * 时机是刻意的：协调器必须在**会话上下文组装之前**就知道预算够不够
   *（`coordinator.ts` 的 `budget_context` 那一支），所以回调放在 `buildContext` 之后、
   * `buildConversationContext` 之前。它抛错就是"这一轮不该继续"，调用方自己决定抛什么。
   * 不传 = 不计费（评测通道就是这样：它没有共享预算可扣）。
   */
  reportContextSpend?: (estimatedTokens: number) => void
}

/**
 * 一条规划请求只有这一处构造（N4d）：2026-10-05 复核 I-2 与控制器各自独立复现的缺陷：旧那条「agent
 * 工具环」通道（`apps/web/src/agent/fixtures/offlineAgentEval.
 */
export function buildPlanRequest(inputs: PlanRequestInputs): PlanRequest {
  const { run, userMessage, budget, signal } = inputs
  const observation: ObservationSummary = {
    facts: inputs.observation.facts,
    summary: inputs.observation.summary,
    ...(inputs.observation.derived === undefined ? {} : { derived: inputs.observation.derived })
  }
  const context = buildContext({
    run,
    observation,
    requestedSkillIds: inputs.requestedSkillIds,
    selectedRefs: inputs.selectedRefs ?? [],
    availableActions: inputs.availableActions ?? [],
    budget,
    /**
 * 题面里"我们读不懂"的从句：从同一份题面上算一次，交给模型，
     * 让它在计划里给出 `normalisations`。判据不在这里 —— 改写要过 `promptNormalization` 的四道阀。
     */
    unreadClauses: parseDiagramObligations(userMessage).unverified,
    ...(inputs.contextLimits === undefined ? {} : { limits: inputs.contextLimits })
  })
  /**
   * 协调器在这里决定"上下文这一笔预算够不够"。放在会话上下文组装**之前**，
   * 与它原来的顺序逐字相同（那时被拒的运行不会继续组装下去）。
   */
  inputs.reportContextSpend?.(Math.ceil(context.estimatedCharacters / 4))
  /**
   * **宿主的会话来源在计费之后才被碰**（见 `PlanRequestInputs.conversation` 的注释）：
   * 预算被拒的那一轮，这个 thunk 一次都不会被调用。
   */
  const source = inputs.conversation?.()
  // 上限的合并口径只有一处（`conversationLimitsFor`）：协调器从前在这里内联过一遍。
  const conversationLimits = conversationLimitsFor(source, inputs.contextLimits)
  const conversation = buildConversationContext({
    binding: source?.binding ?? {
      conversationId: run.conversationId,
      projectId: run.target.projectId,
      documentId: run.target.documentId,
      workspace: run.target.workspace,
      generation: run.target.generation
    },
    summary: source?.summary ?? "",
    facts: source?.facts ?? [],
    messages: source?.messages ?? [],
    ...(source?.draft === undefined ? {} : { draft: source.draft }),
    ...(conversationLimits === undefined ? {} : { limits: conversationLimits }),
    observation,
    request: userMessage
  })
  const tools = (inputs.toolRegistry ?? createToolRegistry()).forModelPhase("planning", {
    workspace: run.target.workspace,
    confirmed: false,
    readToolsAvailable: inputs.readToolsAvailable ?? false,
    capabilityRevision: run.capabilityRevision
  })
  return { run, userMessage, budget, signal, model: { context, tools }, conversation }
}

export interface PlannerPort {
  /** 产出计划信封。**不可信输出**：协调器必须用 `parsePlanEnvelope` 校验之后才认。 */
  plan(request: PlanRequest): Promise<PlanOutcome>
}

export interface ObservationRequest {
  run: RunContext
  signal: AbortSignal
}

export interface Observation {
  /** 已确认的事实 id（计划信封里的 `factIds` 必须都在这里，否则就是"缺事实"）。 */
  factIds: string[]
  /** 供模型使用的场景摘要（有界）。 */
  summary: string
  /**
   * 事实的文本与来源（可选，但给了就会被带进模型上下文）：`buildContext` 的 `Fact` 有 `text` 与
   * `origin`（用户明说 / 视觉推断 / 系统假设），而观察端口原先只有 id 列表。
   */
  facts?: readonly { id: string; text: string; origin: "user" | "inferred" | "assumed" }[]
  /**
   * **派生立体读数**（规格 §3.4 / §6.2；可选，给了就进模型上下文）。
   *
   * 与 `facts` 同一条理由、同一个教训：读数只在观察端口产出，而**消费它的地方在协调器**
   * （组装 `ModelContext` / `ConversationContext`）。端口不带这个字段，观察层算得再对，
   * 模型看到的也还是"场景里有三只多面体"——"它有没有外接球"只能靠猜。
   * 状态由内核给出（`sceneObservation.derivedStatuses` → `solidStatusReport`），
   * 这一层不重新解释几何语义。
   */
  derived?: readonly ObservedDerivedStatus[]
}

export interface ObserverPort {
  observe(request: ObservationRequest): Promise<Observation>
}

export interface CommitOutcome {
  status: "committed" | "no_change" | "stale_source" | "rejected"
  detail?: string
  /** 提交成功后的新句柄；失败时为 null。 */
  handle?: DocumentHandle | null
}

export interface CommitRequest {
  run: RunContext
  /** 已通过校验、即将落盘的动作数（用于预算与说明）。 */
  actionCount: number
  /** 这一次请求的用户原话：为什么它必须一路走到暂存：参数审计的三条判据都只看用户说了什么 ——"任意/恒定/定值必须保留符号参数"（规格 §6. */
  userMessage?: string
  /**
   * 模型给的题面改写：随 `stage` 一路传到草稿层：那里会自己重算一遍题设核验，
   * 必须读与编译器同一份题面（否则编译器说"读懂了"、草稿层说"没读懂"，门禁反而不放行）。
   */
  normalisations?: PromptNormalisations
  /**
   * **这次运行要用哪几条验收条件来判定"做完了"**（Phase 3 接线）。
   *
   * 只有协调器的调用方说得清这件事，而**跑验证需要候选文档**（只有适配器有），
   * 所以它随 `stage` 一路传下去，报告再随成功结果回来。
   *
   * 缺省 = 调用方没有声明验收条件。那时不跑验证、也不拦 —— 行为与接线之前逐字相同。
   * 这与"声明了空数组"不同：空数组会得到一份 `not_supported` 报告，从而被门禁拦住。
   */
  acceptance?: readonly AcceptanceCheck[]
  /**
   * 要落盘的**动作本身**。
   *
   * 第一版这里只有 `actionCount` —— 那是个真实的设计缺口：适配器拿不到动作，
   * 于是"暂存"这一步在真实接线时**无中生有**。计数是给人看的说明，动作才是要编译的东西，
   * 两者都要有，而动作不能靠计数推出来。
   */
  actions: DraftAction[]
  /**
   * 题目显式给出的关系表，随 `actions` 一起下去：与 `userMessage` 是同一类东西：判据发生在编译期（关系核验那一层），
   * 而这张表只有协调器手里的计划有。
   */
  relations?: PlanRelations
  /**
   * **这一轮为了执行这条计划，自己把工作区切了**（由 `prepare` 如实报回来）。
   *
   * 为什么要一路带到暂存：切工作区在这个应用里**就是换文档**，而草稿绑在文档上 ——
   * 适配器必须能把"是这一轮为了画出这张图换的"与"是用户自己换了文档"分开。
   * 只有前者可以重建草稿（那份预览从来没给用户看过），后者必须拒绝。
   *
   * 缺省 = 这一轮没切过（或调用方没接线）⇒ 行为与接线之前逐字相同：一律拒绝。
   * 判据宁可严一点也不放松。
   */
  runSwitchedWorkspace?: boolean
  /** Selected subquestion/scope id (`subquestion:2`, `shared`, etc.) for scoped obligation checks. */
  selectedScopeId?: string
  /** True on validating-phase repair re-staging so the unshown failed candidate draft is discarded before re-verifying from scratch. */
  replaceDraft?: boolean
  /** True when staging a fresh standalone request with no selected targets or edit intent so stale canvas objects are cleared inside the staged draft. */
  replaceExistingScene?: boolean
  signal: AbortSignal
}

const EDIT_OR_PRESERVE_SCENE_RE = /(?:选中|选中的|此点|该点|此线|该线|此面|该面|刚才|之前|已有|当前画布|原图|旧图|现有|修改|调整|删除|删掉|移除|去掉|隐藏|显示|锁定|解锁|在此基础上|在原图|在当前|在已有|保留原图|保留旧图|不要清|别删|不清除|再建|再画|再添|再加|补充一条|添加一条|\bselected\b|\bthis point\b|\bthis line\b|\bmodify\b|\bedit\b|\bdelete\b|\bremove\b|\bkeep existing\b|\bpreserve existing\b)/i
const FULL_PROBLEM_AUTO_CLEAR_RE = /(?:(?:^\s*\d+[．.\s]|（1）|\(1\)|（Ⅰ）|\(Ⅰ\)|①|已知|设|如图|在[^\n，,。；;]{1,28}中|将[^\n，,。；;]{1,28}(?:翻折|折叠|折起))[\s\S]*(?:求证|证明|求|判断|是否存在|则|的(?:值|范围|方程|面积|体积|距离|正弦|余弦|正切|角|最大|最小)|（1）|\(1\)|（Ⅰ）|\(Ⅰ\)|[=＝⊥∥])|(?:绘制|画出|作出)[^\n。；;]*?(?:函数|圆心|椭圆|双曲线|抛物线|[xy]\s*=))/i

/** Shared predicate telling whether a prompt modifies/keeps existing canvas items rather than asking for a clean new figure. */
export function isEditOrPreserveScenePrompt(prompt: string): boolean {
  return EDIT_OR_PRESERVE_SCENE_RE.test(prompt)
}

/** True when a prompt is a standalone complete math problem that should proactively clear stale old primitives inside the staged draft. */
export function shouldAutoClearSceneForPrompt(prompt: string, hasSelectedRefs: boolean): boolean {
  if (hasSelectedRefs) return false
  if (isEditOrPreserveScenePrompt(prompt)) return false
  return FULL_PROBLEM_AUTO_CLEAR_RE.test(prompt)
}

export interface CommitterPort {
  /** 草稿阶段：只产生隔离草稿与预览，绝不写文档。返回失效原因（例如手工编辑之后草稿过期），供协调器决定是回到编译还是失败。 */
  stage(request: CommitRequest): Promise<
    | {
        ok: true
        draftVersion: number
        previewHash: string
        /**
         * **这次暂存出来的候选文档"满足了哪几条验收条件"**（Phase 3 接线的回程通道）。
         *
         * 为什么报告要从这里回来，而不是协调器自己算：**协调器手里从来就没有候选文档**
         *（`stage` 成功只回版本与预览哈希），而验证必须对着文档跑。
         * 适配器那一侧拿得到（`staged.preview.candidate`），所以验证在那一侧跑、
         * **只把结论带回来** —— 候选文档本身不进协调器，也就不进任何模型上下文。
         *
         * `undefined` 表示**这次运行没有声明验收条件**：调用方没接线。
         * 那种情况下协调器**不拦**（行为与接线之前逐字相同），
         * 但也因此没有任何验证证据 —— 这是如实缺口，不是"验证通过"。
         */
        verification?: VerificationReport
      }
    | {
        ok: false
        reason: StageFailureReason
        detail?: string
        /** 编译器给的一次性修复请求；只有 `reason === "compile_failed"` 且失败可修时才有。 */
        repair?: RepairRequest
        /** 编译器的逐层诊断（层 + 原因码 + 路径），修复提示据此说清"卡在哪一层"。 */
        planDiagnostics?: readonly PlanDiagnostic[]
        /** 编译器在失败前补出来的假设（见 `PlanRequest.repair.assumptions`）。 */
        assumptions?: readonly StructuredAssumption[]
      }
  >
  /** 提交阶段：**唯一能写文档的调用**，必须带用户同意与幂等键。 */
  commit(request: CommitRequest & { consent: ConsentToken }): Promise<CommitOutcome>
}

/** 暂存可能失败的原因。与 G0.5 的 `DraftStore.StageReason` 同一套名字。 */
export type StageFailureReason = "unknown_draft" | "stale_draft" | "stale_draft_version" | "compile_failed" | "unsupported"

/** 用户同意的凭据：它只能由宿主/UI 创建（G0. */
export interface ConsentToken {
  readonly kind: "user_consent"
  readonly nonce: string
  readonly previewHash: string
}

/**
 * 一次只读工具调用。
 *
 * `toolId` 与 `input` 曾经**不在这个类型里** —— 第一版只有 `run` / `toolCallId` /
 * `actionCount` / `signal`，于是"接上 `ToolPort`"是一句空话：端口根本不知道要执行哪个工具，
 * 也没有参数。名称与宿主侧的分发表（`toolDispatch.ts` 的 `DISPATCHABLE_TOOL_IDS`）
 * 对应；分发器**不认**任何写文档的工具（`draft.confirm_commit` 在其中被明确拒绝）。
 */
export type ToolCallRequest = {
  run: RunContext
  toolCallId: string
  /** 要执行的工具名，必须是宿主分发表里认识的只读工具。 */
  toolId: string
  /** 工具参数。**不可信输入**：分发器逐项校验后才交给下层。 */
  input: Record<string, unknown>
  actionCount: number
  signal: AbortSignal
}

export interface ToolPort {
  /** 只读工具（观察类）。**不许改文档** —— 写入只有 `CommitterPort.commit` 一条路。 */
  call(request: ToolCallRequest): Promise<ToolResult<unknown>>
}

export type CancelReason = "user" | "interrupted"

export type CancelResult = {
  cancelled: boolean
  phase: RunPhaseAtCancel
}

/** 只为本模块的类型自足而引；语义见 `runState.ts`。 */
type RunPhaseAtCancel = RunEvent["phase"]
