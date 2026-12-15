import {
  createCommitterAdapter,
  createCoordinator,
  createSceneObservation,
  createSceneTools,
  createToolDispatcher,
  MAX_DERIVED_STATUS_LIMIT,
  SKILL_MANIFESTS,
  type AgentCoordinator,
  type Budget,
  type CommitterPort,
  type CommitOutcome,
  type CommitterAdapter,
  type ConversationContextSource,
  type DocumentHandle,
  type DraftStageOutcome,
  type DraftStorePort,
  type ExportPreflightPort,
  type ObservedDerivedStatus,
  type ObserverPort,
  type PlanEnvelope,
  type PlannerPort,
  type RunEvent,
  type SceneDocumentSnapshot,
  type SelectedRef,
  type SkillCatalog,
  type ToolResult
} from "@draw/agent-core"
import type { GeometryDocument } from "@draw/dsl"
import { contentFingerprint } from "@draw/scene-graph"
import { createDraftStore, type DraftStore } from "./draftStore"
import { agentNextPhaseFlags, type AgentNextPhaseFlags } from "./featureFlags"
import { createWorkerCompileStrategy } from "./geometryWorkerHost"
import type { WorkerLike } from "./geometryWorkerClient"
import { createHostBridge, type CandidateRenderEvidencePort, type HostBridge } from "./hostBridge"

/**
 * 把 Agent 的各个部件真正组装起来：到这里为止，协调器、草稿存储、宿主桥、工具、观察层、技能目录各自都有测试，但没有一处把它们连起来 ——
 * 也就是说，"这套东西能不能一起跑"此前从未被验证过。
 */

export interface AgentRuntimeDependencies {
  /** 取**当前**活跃文档。每次调用现取，不要传快照。 */
  readDocument(): GeometryDocument | null
  /**
   * 提交成功后把候选文档落盘。
   *
   * 传的是**已提交的文档**（`HostBridge` 已经重放过动作），宿主只需写进去。
   * 用 `commitCandidate` 而不是 `replace`：前者压一步历史（撤销得回去），后者是"导入/新建"。
   */
  writeDocument(candidate: GeometryDocument): void
  planner: PlannerPort
  /** One shared run budget, including provider retries and coordinator repairs. */
  budget?: Budget
  /** Read-only diagnostics: reports the actual product stage result without recompilation. */
  onStageOutcome?: (outcome: Awaited<ReturnType<CommitterPort["stage"]>>) => void
  observer?: ObserverPort
  /** 导出预检：由 app 侧用真实的 `buildExportPlan` 实现（它需要投影结果，只有 app 知道怎么取）。 */
  exportPreflight: ExportPreflightPort
  /** 观察用的文档快照（目标 + 来源）。每次 `observe` 现取。 */
  readSceneDocuments(): SceneDocumentSnapshot[]
  projectId: string
  runId: string
  /**
   * **几何 Worker 的建法**（方案 3 的测试注入点）。
   *
   * 默认走 `spawnGeometryWorker()`（`new Worker(new URL(...), { type: "module" })`）——
   * 那是 bundler 语法，在 node/vitest 里没有意义。测试注入一个假 Worker
   *（把消息交给 `handleGeometryRequest`），于是**真链路**（契约 → 运行时 → 结果）能被覆盖，
   * 只把"线程"换成函数调用。不传就按生产路径建。
   */
  geometryWorkerFactory?: () => WorkerLike
  /** 下一阶段能力开关的注入点：缺省取 `agentNextPhaseFlags`（应用层持有的那一份，五个开关默认全关）。 */
  agentNextPhaseFlags?: AgentNextPhaseFlags
  enableCompleteCertificate?: boolean
  /** 这一轮钉住的那条会话：同意要绑定它：确认时如果用户已经切到别条会话，提交必须按 stale 拒绝，而不是拿 B 的会话去落一份属于 A 的草稿。 */
  conversationId?: string
  /** **当前**会话（用户可能已经切走）；与同意里的会话不一致时提交被拒。 */
  readConversationId?: () => string | null
  consentTtlMs?: number
  now?: () => number
  /** 与 HostBridge 同一语义的候选渲染证据端口；没注入时按 fail-closed 处理。 */
  candidateRenderEvidence?: CandidateRenderEvidencePort
  /**
   * **这次运行请求哪些技能**（`SKILL_MANIFESTS` 里的 id）。
   *
   * 缺省为空：**没有请求的技能就不进上下文**。技能是"这次允许模型用哪一小撮动作"的声明
   *（见 `skills/manifest.ts`），所以它必须由**知道用户想干什么**的那一层给出来，
   * 而不是由运行时把所有九个都塞进去 —— 把整张菜单摊开正是清单要解决的问题。
   *
   * 给了之后，清单里声明的 `actionIds` 会成为上下文里**唯一**的可用动作列表（见下）。
   */
  requestedSkillIds?: readonly string[]
  /**
   * 编译**之前**的一次准备机会，用来把工作区切到这条计划需要的那个。
   *
   * 可选：不传时协调器照常跑（工作区不匹配的动作会被编译器拒 —— 那是**如实**的失败）。
   */
  prepare?: (plan: PlanEnvelope) => { ok: true; switched?: boolean } | { ok: false; detail: string }
  /**
   * **观察层的诊断出口**（可选）。
   *
   * 观察是"模型看到了什么"的定义，而它在界面上**没有任何症状** —— 少了读数，模型只会
   * 表现得像没看见；有了它，也不会有第二个地方显示出来。所以观察层把"这一轮带走了哪些
   * 派生读数"写成一行诊断，宿主把它接进既有的诊断通道（`useAgentStore.recordDiagnostic`
   * → 默认折叠的开发者详细视图）。这一行是浏览器用例唯一能断言"观察路径真的走过"的地方。
   */
  diagnostics?: (line: string) => void
  /** 这一次运行的会话上下文来源：函数而不是快照：协调器一次运行只调一次，把"哪条会话、说到哪儿了"钉在运行开始时。 */
  conversation?: () => ConversationContextSource
  /** 界面当前选中的引用。由宿主按需提供，供协调器判断“继续操作选中对象” vs “新建独立图形”。 */
  selectedRefs?: () => SelectedRef[]
  /** 是否在提出新题作图前自动清理旧图元（默认关闭，仅当用户在设置里明确开启时传入 true）。 */
  autoClearExistingScene?: boolean
}

/**
 * 宿主确认的结果：提交结论 + **协调器在确认之后补记的那几步账本事件**（外部审查 A4）。
 *
 * 事件必须交回宿主：**落库的 `run_events` 就是协调器那份账本**，不回流的话生产账本
 * 永远停在"等用户确认"，即使文档真的提交了（`committing` / `completed` 只有测试够得到）。
 */
export type ConfirmOutcome = CommitOutcome & { events?: RunEvent[] }

export interface AgentRuntime {
  coordinator: AgentCoordinator
  /** 给模型/工具用的草稿工具（与协调器**共用**同一个草稿存储）。 */
  draftTools: DraftStorePort
  drafts: DraftStore
  host: HostBridge
  /**
   * 接线用的提交适配器。类型是**适配器本体**而不只是 `CommitterPort`：
   * `draftIdFor()`（"这一轮用的是哪个草稿"）是它自己的诊断能力，端口契约里没有，
   * 而排障与用例都需要问这个 —— 把类型收窄成端口就等于把这个能力从类型上藏起来。
   */
  committer: CommitterAdapter
  /** 观察工具，基于注入的场景快照。 */
  scene: ReturnType<typeof createSceneTools>
  /**
   * 只读工具的唯一入口（Task 2.4 接线）。 为什么是方法而不是把 `scene` 直接递出去：调用方（将来的 provider 适配器 / worker） 只应该按"工具名 +
   * 参数"用工具，因为那正是登记过、可校验、可记录的那一层 —— `toolDispatch.ts` 拒绝未登记的名字、拒绝畸形参数，并且不认任何写文档的工具。
   */
  callTool(toolId: string, input: Record<string, unknown>): ToolResult<unknown>
  /** 这次运行正在用的草稿 id（没有则为 null）。界面靠它去取预览。 */
  draftId(): string | null
  /**
   * **规划器替用户做的假设**（已通过校验的计划里声明的那些）。
   *
   * 为什么由运行时保管而不是让界面自己找：假设在**计划解析成功那一刻**就知道，
   * 而界面是在运行**结束之后**才拿到草稿。中间隔着"编译 → 校验 → 等确认"，
   * 界面没有第二条路能拿到它 —— 除非再问一次规划器，那等于把模型跑两遍。
   *
   * 没有草稿的只读运行也会拿到假设（例如"我按直角理解这张图"），所以界面**不能**
   * 假设"有假设就一定有草稿"。
   */
  assumptions(): string[] | undefined
  /**
   * **规划器要问用户的问题**（`kind: "clarification"` 的计划里那些）。
   *
   * 与假设同一处产生、同一条理由：问题在计划解析那一刻就到手了，而它要被**显示出来** ——
   * 在此之前，界面只能显示一句写死的"当前没有接入模型服务"，而那在接上模型之后就是**假话**
   *（模型真的问了"半径是多少"，界面却说"没有模型服务"）。
   */
  questions(): string[] | undefined
  /** Validated answer text, retained independently of document changes. */
  answer(): string | undefined
  /**
   * 用户点了确认之后**真正落盘**。
   *
   * 两步都必须走宿主桥：先 `requestConsent` 铸造一次性凭据，再 `commit` 提交。
   * 界面上那个按钮**没有**绕过这一层的能力 —— 它只能调这个方法，而这个方法只能调宿主桥。
   */
  confirmDraft(): ConfirmOutcome
  /** 用户点了丢弃：草稿失效，文档一个字节都不动。 */
  discardDraft(): boolean
  /** 供诊断：一次运行之后看宿主桥记下了什么。 */
  hostBridge(): HostBridge
}

function handleFor(document: GeometryDocument, projectId: string): DocumentHandle {
  // 每次现算：句柄里的内容哈希就是 CAS 的依据，缓存它就等于关掉 CAS。
  return {
    projectId,
    documentId: document.metadata.id,
    workspace: document.workspace as DocumentHandle["workspace"],
    epoch: `epoch:${document.metadata.id}`,
    generation: document.revision,
    contentHash: contentFingerprint(document)
  }
}

export function createAgentRuntime(dependencies: AgentRuntimeDependencies): AgentRuntime {
  /**
   * **编译交给几何 Worker**（方案 3）。
   *
   * 为什么值得：实测编译在真实大文档（约 2800 图元，即评审点名的"约 100 个三维实体"）上要
   * **73 ms**，而过线程边界的复制只要 **1.0 ms**（76 倍）。这一轮跑在 `compilePlan` 上，
   * 会在用户点「确认」时把主线程卡住那 73 ms；搬进 Worker 就把它挪走了。
   *
   * **Worker 的生命周期不在这一层**（`geometryWorkerHost.ts` 有详述）：这个函数**每轮运行**
   * 建一次，在这里 `new Worker` 会变成"每轮泄漏一个 Worker"。所以这里只拿一个**每页面一份的
   * 单例**（懒建、随页面卸载终止），并按这一轮的 `runId` 绑一条编译策略。
   *
   * 一次性同意与 CAS **一个字都没变**：Worker 只是一条"算出候选结果"的路径，
   * 它不提交、不铸造凭据。
   */
  /**
   * 应用层持有的开关取一次：为什么在这一层取：`agent-core` 是纯函数库、不读应用级
   * flag（否则同一份输入在不同环境给出不同结果、测试也钉不住），所以"开关现在是什么"只能由应用侧回答。
   */
  const nextPhase = dependencies.agentNextPhaseFlags ?? agentNextPhaseFlags()
  const drafts = createDraftStore(undefined, createWorkerCompileStrategy(dependencies.runId, dependencies.geometryWorkerFactory))

  const live = () => {
    const document = dependencies.readDocument()
    return document ? { handle: handleFor(document, dependencies.projectId), document } : null
  }

  // ---- 宿主桥：唯一能写文档的入口。它自己做同意检查与 CAS。 ----
  const host = createHostBridge({
    drafts,
    live,
    replace: (candidate) => dependencies.writeDocument(candidate),
    runId: dependencies.runId,
    // 同意绑定这一轮的会话；提交时与**当前**会话比对（规格 §5.4 的会话检查）。
    ...(dependencies.conversationId === undefined ? {} : { conversationId: dependencies.conversationId }),
    ...(dependencies.readConversationId === undefined ? {} : { readConversationId: dependencies.readConversationId }),
    now: dependencies.now,
    consentTtlMs: dependencies.consentTtlMs,
    ...(dependencies.candidateRenderEvidence === undefined ? {} : { candidateRenderEvidence: dependencies.candidateRenderEvidence })
  })

  // ---- 草稿工具：**共用同一个 `drafts`**，否则模型看到的草稿与提交的不是一回事。 ----
  const draftTools: DraftStorePort = {
    create(baseHandle) {
      const record = drafts.create(dependencies.readDocument() ?? ({} as GeometryDocument), baseHandle)
      return { draftId: record.draftId, draftVersion: record.draftVersion, previewHash: "" }
    },
    async stage(draftId, actions, expectedDraftVersion) {
      // `DraftStore` 的签名收可变数组（它会与已有动作拼接），这里把只读入参拷一份。
      // 第六个参数是 N1 的统一 IR 开关（R6）、第七个是 N2 的见证搜索开关（R11）、
      // 第八个是 N5/§3-D 的形式证明开关：**三者都必须由应用层显式传**，不能靠编译层兜底。
      // （第八个此前**一个调用点都没传** ⇒ 设置里打开"形式证明导出"什么也不会发生。）
      const result = await drafts.stage(draftId, [...actions], expectedDraftVersion, undefined, undefined, nextPhase.obligationIR, nextPhase.witnessSearch, nextPhase.proofExport)
      if (!result.ok) {
        const failure: DraftStageOutcome = { ok: false, reason: result.reason, diagnostics: result.diagnostics ?? [], detail: result.detail, unchanged: true }
        return failure
      }
      return { ok: true, diagnostics: [], handle: { draftId, draftVersion: result.preview.draftVersion, previewHash: result.preview.previewHash }, unchanged: false }
    },
    async preflight(actions) {
      // 只校验不落草稿：用一个临时草稿走同一套编译，然后立刻失效掉它。
      const base = dependencies.readDocument()
      if (!base) return { ok: false, diagnostics: [{ code: "no_document", message: "there is no active document" }], detail: "there is no active document" }
      const probe = drafts.create(base, handleFor(base, dependencies.projectId))
      /**
       * **预检不跑形式证明**（第八个参数显式 `false`）：预检的用途是"这份计划能不能编"，
       * 而证明是**跑完作图之后**那一次顺手问的事 —— 在这里跑会让同一轮计划去起两次进程，
       * 而预检的结果本来就要丢掉。
       */
      const result = await drafts.stage(probe.draftId, [...actions], probe.draftVersion, undefined, undefined, nextPhase.obligationIR, nextPhase.witnessSearch, false)
      // `DraftStore` 只有 `invalidate`（不是 `discard`）：它把草稿从表里删掉并记下原因。
      drafts.invalidate(probe.draftId, "preflight probe")
      return result.ok
        ? { ok: true, diagnostics: [] }
        : { ok: false, diagnostics: result.diagnostics ?? [], detail: result.detail }
    },
    /**
     * `DraftStore` 没有"丢弃"这个方法 —— 它的 `invalidate(draftId, reason)` 就是丢弃
     * （删掉记录并记下原因）。所以这里映射过去，并**如实返回**是否真的丢弃了。
     */
    discard(draftId) {
      const existed = drafts.getPreview(draftId) !== null
      if (existed) drafts.invalidate(draftId, "discarded by a tool")
      return existed
    }
  }

  // ---- 观察：每次现取快照，不缓存（缓存会让"过期"检测失效）。 ----
  const observer: ObserverPort = dependencies.observer ?? {
    async observe() {
      const documents = dependencies.readSceneDocuments()
      // 观察层本体与工具层**共用同一个** `SceneObservation`：读数是纯函数，但句柄校验
      // 与内容指纹只该算一次，两处各建一个实例就意味着两套"过期"判定。
      const observation = createSceneObservation(documents)
      const scene = createSceneTools(observation)
      const target = live()
      const facts: { id: string; text: string; origin: "user" | "inferred" | "assumed" }[] = []
      let summary = "no document in scope"
      /** 派生立体读数（规格 §3.4 / §6.2）：内核那三个求解器的四态结论。 */
      let derived: readonly ObservedDerivedStatus[] = []
      if (target) {
        const inspected = scene.inspect(target.handle.documentId)
        summary = inspected.summary
        // 可确认的事实就是"场景里确实存在的对象"，逐条带上来源文档，供计划引用。
        for (const entity of inspected.payload) facts.push({ id: entity.entityId, text: entity.label, origin: "user" })
        const readings = observation.derivedStatuses(target.handle.documentId, { derived: MAX_DERIVED_STATUS_LIMIT })
        if (readings.ok) derived = readings.result.payload
        // 读数条数与"截断"都要说出来：模型（与人）必须知道这一份不是全量。
        const truncated = readings.ok ? readings.result.diagnostics.some((entry) => entry.code === "truncated") : false
        if (truncated) summary = `${summary} (derived readings truncated to ${derived.length})`
        dependencies.diagnostics?.(`[observation] ${summary} · derived: ${derived.length === 0 ? "(none)" : derived.map((entry) => `${entry.entityId} ${entry.code}=${entry.status}`).join(", ")}${truncated ? " (truncated)" : ""}`)
      }
      /**
       * `facts` 必须一起交出去（2026-09-21 补）。 上面那个数组从第一版起就在算，但没有进返回值 —— 于是协调器组装上下文时 `observation.facts` 是
       * `undefined`，模型看到的事实只剩一串实体 id （"有一个事实 point-1"），看不到它的文本（"点 A"）。
       */
      return { factIds: facts.map((fact) => fact.id), summary, facts, derived: [...derived] }
    }
  }

  const committer = createCommitterAdapter({
    drafts,
    host,
    live,
    /** 协调器那条路也必须带上编译期开关（N2 / 裁决 R11）。 这条链才是生产的主路：协调器把计划交给 `CommitterPort.stage` → 适配器 → `DraftStore.stage`。 */
    nextPhaseFlags: { obligationIR: nextPhase.obligationIR, witnessSearch: nextPhase.witnessSearch, proofExport: nextPhase.proofExport },
    ...(dependencies.enableCompleteCertificate === undefined ? {} : { enableCompleteCertificate: dependencies.enableCompleteCertificate }),
    runId: dependencies.runId,
    ...(dependencies.conversationId === undefined ? {} : { conversationId: dependencies.conversationId })
  })

  /**
   * 技能 → 可用动作：为什么在运行时这一层做，而不是让调用方给一串 `availableActions`：调用方给字符串数组就等于绕过了清单（它可以声明任何动作名），而清单正是"这次允许用哪一小撮"的那份声明。
   */
  const requestedSkillIds = (dependencies.requestedSkillIds ?? []).filter((id) => SKILL_MANIFESTS.some((manifest) => manifest.id === id))
  const availableActions = [...new Set(SKILL_MANIFESTS.filter((manifest) => requestedSkillIds.includes(manifest.id)).flatMap((manifest) => manifest.actionIds))]

  /**
   * 规划器声明的假设，由协调器在**计划通过校验**时交过来（见 `onPlanParsed`）。
   *
   * 每次运行新建一个运行时，所以这里不需要清理 —— 上一轮的假设不会漏到这一轮。
   */
  let declaredAssumptions: string[] | undefined
  /** 规划器要问用户的问题（同上，一条路径）。 */
  let declaredQuestions: string[] | undefined
  let declaredAnswer: string | undefined
  let committedOnce = false

  const coordinator = createCoordinator({
    planner: dependencies.planner,
    observer,
    committer: dependencies.onStageOutcome === undefined ? committer : {
      async stage(request) {
        const outcome = await committer.stage(request)
        dependencies.onStageOutcome?.(outcome)
        return outcome
      },
      commit: (request) => committer.commit(request)
    },
    ...(dependencies.budget === undefined ? {} : { budget: dependencies.budget }),
    tools: {
      async call({ toolId, input, signal }) {
        if (signal.aborted) throw new Error("tool call cancelled")
        return createToolDispatcher({ scene: createSceneTools(createSceneObservation(dependencies.readSceneDocuments())) }).call(toolId, input)
      }
    },
    prepare: dependencies.prepare,
    // 会话上下文：一次运行只取一次，两次尝试共用同一份（规格 §5.3/§5.4）。
    ...(dependencies.conversation === undefined ? {} : { conversation: dependencies.conversation }),
    onPlanParsed: (plan) => {
      declaredAssumptions = plan.assumptions
      // 只有澄清分支才有问题；另外两个分支即使带 `questions` 也不是合法的信封（schema 会拒）。
      declaredQuestions = plan.kind === "clarification" ? [...plan.questions] : undefined
      declaredAnswer = plan.kind === "clarification" ? undefined : plan.answer
    },
    requestedSkillIds,
    availableActions,
    ...(dependencies.selectedRefs === undefined ? {} : { selectedRefs: dependencies.selectedRefs }),
    ...(dependencies.autoClearExistingScene === undefined ? {} : { autoClearExistingScene: dependencies.autoClearExistingScene }),
    consent: undefined // 同意凭据由宿主在用户确认后创建，协调器不构造它。
  })

  return {
    coordinator,
    draftTools,
    drafts,
    host,
    committer,
    scene: createSceneTools(createSceneObservation(dependencies.readSceneDocuments())),
    /**
     * 每个工具调用都**现取**场景：缓存快照会让工具看到"运行开始那一刻"的场景，
     * 而观察层的过期检测正是靠现取才成立的。
     */
    callTool: (toolId, input) => createToolDispatcher({ scene: createSceneTools(createSceneObservation(dependencies.readSceneDocuments())) }).call(toolId, input),
    draftId: () => committer.draftIdFor(),
    /** 规划器声明的假设 + 编译期补出来的假设：两处必须合在一起说，因为用户看到的是一列假设。 */
    assumptions: () => {
      const declared = declaredAssumptions ?? []
      const draftId = committer.draftIdFor()
      const compiled = draftId ? (drafts.getPreview(draftId)?.completionAssumptions ?? []).map((assumption) => assumption.text) : []
      const merged = [...declared, ...compiled.filter((text) => !declared.includes(text))]
      return merged.length > 0 ? merged : undefined
    },
    questions: () => declaredQuestions,
    answer: () => declaredAnswer,
    confirmDraft(): ConfirmOutcome {
      if (committedOnce) {
        return { status: "rejected" as const, detail: "already_committed: 该草稿已确认并提交过一次，不重复写入场景。" }
      }
      if (coordinator.phase() === "failed") {
        return { status: "rejected" as const, detail: "cannot confirm draft after run failed (coordinator phase: failed)" }
      }
      const id = committer.draftIdFor()
      /**
       * 拒绝时说出运行时知道的事实：原先只有一句"没有草稿可确认"，而它在真机上出现时界面上明明有草稿面板
       * ——一句话同时要解释"面板为什么在"与"运行时为什么说没有"，谁也猜不出来。
       */
      if (!id) return { status: "rejected" as const, detail: `there is no staged draft to confirm (coordinator phase: ${coordinator.phase()})` }
      const consent = host.requestConsent(id)
      if (!consent.ok) {
        // 没有可授权的预览（例如草稿已经失效）→ 如实拒绝，而不是硬着头皮提交。
        return { status: "rejected" as const, detail: `cannot mint consent for ${id}: ${consent.reason}` }
      }
      const result = host.commit(id, consent.record)
      if (result.ok) {
        committedOnce = true
        const status = result.receipt.changed ? "committed" as const : "no_change" as const
        /**
         * **确认之后把账本走完**（外部审查 A4）。
         *
         * `coordinator.start()` 在 `awaiting_confirmation` 就返回了 —— 这是对的（同意凭据要等
         * 用户点确认才存在），但**落库的 `run_events` 就是那份账本**：少了这一步，生产账本永远
         * 停在"等用户确认"，**即使文档真的提交了**，`committing` / `completed` 只有测试够得到。
         * 事件交回宿主回流（`agentRunner.confirm` 负责记进 store / 仓储）。
         *
         * 只在**成功**时补记：被拒时这一轮仍停在"等用户确认"（面板还挂着、还能再点一次），
         * 见 `AgentCoordinator.settleConfirmation` 的说明。
         */
        return { status, events: coordinator.settleConfirmation({ status }) }
      }
      if (result.reason === "stale_source") return { status: "stale_source" as const, detail: result.detail }
      // 会话对不上（用户切走了）：同样是"世界变了"，按 stale 如实回，而不是硬着头皮提交。
      if (result.reason === "stale_conversation") return { status: "stale_source" as const, detail: result.detail }
      return { status: "rejected" as const, detail: `${result.reason}${result.detail ? `: ${result.detail}` : ""}` }
    },
    discardDraft() {
      const id = committer.draftIdFor()
      if (!id) return false
      const existed = drafts.getPreview(id) !== null
      if (existed) drafts.invalidate(id, "discarded by the user")
      return existed
    },
    hostBridge: () => host
  }
}

export type { DraftStore, SkillCatalog }
