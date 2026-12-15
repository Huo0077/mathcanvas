import type { GeometryDocument } from "@draw/dsl"
import { canonicalContentHash, certifyDrawingAgainstContract, compilePlan, hasExplicitHigherMathIntent, hasExplicitSolidConditions, normalizeGeometryPrompt, NUMERIC_POLICY_VERSION, planHasVerifiableFigure, parseObligationWithLegacy, proofAttemptStaleness, proofScopeOf, readFoldTransformations, readNamedFold, resolveInfeasibleEllipseFallbackScope, routeDeterministicProblem, solidDimensionGate, verifyDiagramObligations, PLAN_SCHEMA_VERSION, applyNormalisation, parseDiagramObligations, parseNormalisationReply, type CertificateBinding, type DrawingCertificateResult, type PlanCompileResult, type PlanDiagnostic, type PlanEnvelope, type PlanRelations, type PromptNormalisations, type RepairRequest, type StructuredAssumption, type DiagramVerificationReport } from "@draw/agent-core"
import { commitTransaction, createIdAllocator, type DocumentHandle } from "@draw/scene-graph"

import type { DraftAction, DomainOperation, IdAllocator } from "@draw/scene-graph"
import type { ProofChannel } from "@draw/agent-core"

import { attemptProofForStage, type DraftProofAttempt } from "./automaticProofStage"
/** 隔离草稿。 */

export interface DraftRecord {
  draftId: string
  /** 每次成功 `stage` 递增；下一次 `stage` 必须带这个值。 */
  draftVersion: number
  /** 克隆自基础文档的候选：**隔离副本**，调用方拿不到基础文档的引用。 */
  candidate: GeometryDocument
  /** 已暂存的动作（面向用户/重试的原始形式）。 */
  operations: DraftAction[]
  /** `stage` 时编译出来的**领域操作**：提交时重放的是它，而不是原始动作。 */
  compiledOperations: DomainOperation[]
  /**
   * **草稿级** id 分配器。
   *
   * 必须跨 `stage` 持久：每次 `stage` 新建一个分配器会让 id 从 1 重新开始，
   * 于是同一草稿的第二次暂存分配出 `point-1`（候选里已经有了）→ 被 `validatePatch`
   * 判为重复 id → `compile_failed`，用户看到的却是"暂存成功但内容没变"。
   * （这个缺陷是被 `stale_preview` 那条用例逼出来的：它需要第二次暂存真的生效。）
   */
  allocator: IdAllocator
  /** 创建草稿时的基础句柄；用于 `assertFresh` 判断"基础是否已被改过"。 */
  baseHandle?: DocumentHandle
  /** 编译期补全出来的假设（跨 `stage` 累积，随预览回带）。 */
  completionAssumptions: StructuredAssumption[]
  diagramVerification?: DiagramVerificationReport
  drawingCertificate?: DrawingCertificateResult
  certificateBinding?: CertificateBinding
  /**
   * 题面改写（原件 → 我这样读）：与 `diagramVerification` / `proofAttempt`
   * 同一条纪律：模型没给改写时这一栏根本不存在（不是 `undefined`）。
   */
  promptNormalisation?: import("@draw/agent-core").NormalisationReport
  /**
   * **形式证明的一次尝试**（V2 GREEN 缺口③ 的产品调用点）。
   *
   * **旗关着时这个字段根本不存在**（不是 `undefined` 而是没有这一栏）—— "默认路径逐字不变"
   * 这条验收条件靠的就是它，与 `diagramVerification` 同一条纪律（`previewOf` 里那个
   * `...(x === undefined ? {} : { x })`）。
   */
  proofAttempt?: DraftProofAttempt
  /**
   * 那次证明是给哪一份图跑的：草稿 id + 候选内容哈希 + 版本 + claim/条件出处。
   *
   * 留着它才能在后续 `stage` 里复查"这一栏还配不配写'已验证'"（见 `proofAttemptFor`）。
   */
  proofAttemptIdentity?: import("@draw/agent-core").ProofAttemptIdentity
  /** Prompt identity is separate from the formal proposition hash: even unparsed edits invalidate it. */
  promptHash?: string
  proofPromptHash?: string
  /** Raw user wording identity; normalization must never make two source prompts equivalent. */
  rawPromptHash?: string
  proofRawPromptHash?: string
  /** Marked true only for unpromoted exploratory candidates blocked from main canvas commit. */
  speculativeOnly?: boolean
}

export interface DraftPreview {
  draftId: string
  draftVersion: number
  candidate: GeometryDocument
  /** 预览内容哈希：`stage` 与失效都会改变它。 */
  previewHash: string
  stageCount: number
  /**
   * `stage` 时编译出来的**领域操作**。提交方在当前活跃文档上重放的是它 ——
   * 不是 `DraftAction`（那是动作层的形状，`commitTransaction` 会判它 `unknown operation`）。
   */
  operations: DomainOperation[]
  /**
   * **这一批补全出来的假设**（缺省字段的默认值、欠定特值）。
   *
   * 为什么要由草稿带着它：补全发生在**编译期**，而用户是在看到确认面板时才知道
   * "系统替他定了什么"。运行时的 `assumptions()` 只有规划器声明的那几条，
   * 少掉编译期补出来的这些，用户就会确认一件他没看过的事。
   */
  completionAssumptions: StructuredAssumption[]
  diagramVerification?: DiagramVerificationReport
  drawingCertificate?: DrawingCertificateResult
  certificateBinding?: CertificateBinding
  /** 同 `DraftRecord`：改写要看得见，所以随预览一起回带。 */
  promptNormalisation?: import("@draw/agent-core").NormalisationReport
  /** 同 `DraftRecord`：预览是给界面看的，所以那一次证明尝试也跟着走。 */
  proofAttempt?: DraftProofAttempt
  /** Exploratory-only flag blocking direct HostBridge consent/commit when true. */
  speculativeOnly?: boolean
}

export type StageReason = "unknown_draft" | "stale_draft_version" | "compile_failed"

export type StageResult =
  | { ok: true; preview: DraftPreview }
  | {
      ok: false
      reason: StageReason
      /** 动作层/补丁层的原始诊断（一句话一句）。 */
      diagnostics?: { code: string; message: string }[]
      detail?: string
      /**
       * 编译器给的一次性修复请求（Agent DSL 切片 Task 4 的接线）。 六层编译在这里被调用，所以"允许改哪几处"（`RepairRequest.allowedChanges`）
       * 只有这一层拿得到。
       */
      repair?: RepairRequest
      /** 编译器的逐层诊断（层 + 原因码 + 路径），修复提示据此说清卡在哪一层。 */
      planDiagnostics?: PlanDiagnostic[]
      /** 编译器在失败前补出来的假设（"系统替你定了什么"不能在修复时丢掉）。 */
      assumptions?: StructuredAssumption[]
    }

/** 草稿为什么过期：原先只能从 `detail` 那句话里猜，而两种过期的处置完全不同。 */
export type FreshnessKind = "invalidated" | "epoch" | "generation" | "content" | "prompt"

export type FreshnessResult = { ok: true } | { ok: false; reason: "stale_source"; kind: FreshnessKind; detail: string }

export interface DraftStore {
  create(base: GeometryDocument, baseHandle?: DocumentHandle): DraftRecord
  /**
   * 暂存（= 编译）。第四个参数是用户原话：参数审计要看用户说了什么（"任意/恒定/定值"必须保留符号参数、没说全的尺寸从原话里读、"采样不是证明"的披露）。可选：工具调用那条路径没有"用户原话"这种东西。
   */
  stage(
    draftId: string,
    actions: DraftAction[],
    expectedDraftVersion: number,
    userMessage?: string,
    relations?: PlanRelations,
    obligationIR?: boolean,
    witnessSearch?: boolean,
    proofExport?: boolean,
    /**
     * 模型给的题面改写：只换说法、不许改条件：为什么要走到这一层：草稿层会自己重算一遍题设核验（Worker 那条路只回带候选文档与操作），
     * 而编译器那边已经在用它了。
     */
    normalisations?: PromptNormalisations,
    options?: {
      enableCompleteCertificate?: boolean
      runId?: string
      conversationId?: string
      requiredEntityLabels?: readonly string[]
      selectedScopeId?: string
      speculativeOnly?: boolean
      replaceExistingScene?: boolean
    }
  ): Promise<StageResult>
  /** 基础文档或题文变了（手工编辑、撤销、切工作区、改题）→ 草稿过期，不能再提交。 */
  assertFresh(draftId: string, liveHandle: DocumentHandle, options?: { promptHash?: string }): FreshnessResult
  /**
   * **这份草稿是对哪一份文档编译出来的**（即 `create` 时记下的那个句柄）。
   *
   * 一次性同意必须绑定**这个**句柄，而不是"用户点确认时"的那一份 ——
   * 两者在"看预览期间用户又改了画布"这种情况下的取值不同，而这正是要拦下的情形。
   * 详见 `hostBridge.requestConsent` 里的推导。草稿不存在时为 `null`。
   */
  baseHandleOf(draftId: string): DocumentHandle | null
  invalidate(draftId: string, reason: string): void
  getPreview(draftId: string): DraftPreview | null
}

let draftCounter = 0

function cloneDocument(document: GeometryDocument): GeometryDocument {
  // 结构化克隆：草稿与真文档之间不能共享任何可变对象。
  return structuredClone(document) as GeometryDocument
}

function hasNonFiniteValue(value: unknown, seen = new Set<unknown>()): boolean {
  if (typeof value === "number") return !Number.isFinite(value)
  if (typeof value !== "object" || value === null || seen.has(value)) return false
  seen.add(value)
  if (Array.isArray(value)) return value.some((item) => hasNonFiniteValue(item, seen))
  return Object.entries(value as Record<string, unknown>).some(([key, entry]) =>
    key !== "updatedAt" && key !== "revision" && hasNonFiniteValue(entry, seen)
  )
}

/**
 * **`stage` 真正需要的那几个字段**（不是整份 `PlanCompileResult`）。
 *
 * 为什么收窄：`PlanCompileResult` 有 13 个字段，而 `stage` 只读其中 7 个（其余 `actions` /
 * `aliases` / `plan` / `completions` / `verification` 它一个都不看）。
 * 而**几何 Worker 的响应并不携带那 5 个** —— 如果策略的返回类型写成完整的 `PlanCompileResult`，
 * 那么"从 Worker 那条路返回"就必然要**编造**那些字段（或者断言成 `as`），
 * 那是一句类型谎话：今天没人读它，明天有人读就成了静默的 `undefined`。
 *
 * 收窄之后两件事同时成立：①两条实现都只要交出真正被用到的东西；
 * ②哪天 `stage` 真需要新字段，这里会**编译不过** —— 而不是悄悄拿到 `undefined`。
 */
export interface StagedCompileResult {
  ok: boolean
  /** 应用完这批动作之后的候选文档（失败时为 `null`）。 */
  draftDocument: GeometryDocument | null
  /** 已编译的操作，顺序即执行顺序。 */
  operations: PlanCompileResult["operations"]
  /** 逐层诊断（层 + 原因码 + 路径）。 */
  diagnostics: PlanCompileResult["diagnostics"]
  /** 澄清问题：有它才能把"本该问用户"与"真的编不过"分开。 */
  questions: PlanCompileResult["questions"]
  /** 编译期补出来的假设（"系统替你定了什么"）。 */
  assumptions: PlanCompileResult["assumptions"]
  /**
   * **被物化出 `draftDocument` 的那份动作**（Phase N2）。只有救回路径会带它 ——
   * 见 `PlanCompileResult.materialisedActions`。缺省表示"调用方给的那份就是被物化的那份"。
   */
  materialisedActions?: PlanCompileResult["materialisedActions"]
  /** 一次性修复请求（有可修的字段错误时才给）。 */
  repair?: PlanCompileResult["repair"]
}

const EXISTING_REF_KEYS = new Set([
  "id", "ids", "targetId", "targets", "hostId", "pathId", "sourceId", "sourceIds",
  "pointId", "pointIds", "lineId", "planeId", "solidId", "circleId", "curveId",
  "anchorId", "baseIds", "vertexIds", "edgeIds", "faceIds", "axisId", "pivotId",
  "segmentId", "fromId", "toId"
])

function collectsExistingIdRef(value: unknown, existingIds: Set<string>, inIdField = false): boolean {
  if (typeof value === "string") return inIdField && existingIds.has(value)
  if (Array.isArray(value)) return value.some((item) => collectsExistingIdRef(item, existingIds, inIdField))
  if (value && typeof value === "object") {
    const rec = value as Record<string, unknown>
    if (rec.scope === "scene") return true
    return Object.entries(rec).some(([key, entry]) =>
      collectsExistingIdRef(entry, existingIds, inIdField || EXISTING_REF_KEYS.has(key))
    )
  }
  return false
}

function planTargetsExistingDocument(actions: readonly DraftAction[], document: GeometryDocument): boolean {
  if (actions.length === 0) return true
  if (actions.every((action) => /^(?:object|view|constraint|measurement|engineering)\./.test(action.actionId))) return true
  const existingIds = new Set<string>([
    ...document.primitives.map((primitive) => primitive.id),
    ...document.constraints.map((constraint) => constraint.id),
    ...document.measurements.map((measurement) => measurement.id),
    ...document.annotations.map((annotation) => annotation.id),
    ...(document.engineeringAnnotations ?? []).map((annotation) => annotation.id),
    ...document.groups.map((group) => group.id)
  ])
  if (existingIds.size === 0) return false
  return actions.some((action) => collectsExistingIdRef(action, existingIds))
}

function clearDocumentOperations(base: GeometryDocument): { document: GeometryDocument; operations: DomainOperation[] } | null {
  const ops: DomainOperation[] = []
  const lockedIds = base.primitives.filter((primitive) => primitive.locked).map((primitive) => primitive.id)
  if (lockedIds.length > 0) ops.push({ op: "setPrimitivesLocked", ids: lockedIds, locked: false })
  if (base.primitives.length > 0) ops.push({ op: "deleteObjects", ids: base.primitives.map((primitive) => primitive.id) })

  let working = base
  if (ops.length > 0) {
    const firstPass = commitTransaction({ base: working, operations: ops })
    if (firstPass.errors.length > 0 || (!firstPass.changed && base.primitives.length > 0)) return null
    working = firstPass.document
  }

  const extraOps: DomainOperation[] = [
    ...working.annotations.map((annotation) => ({ op: "deleteAnnotation" as const, id: annotation.id })),
    ...working.constraints.map((constraint) => ({ op: "deleteConstraint" as const, id: constraint.id })),
    ...working.measurements.map((measurement) => ({ op: "deleteMeasurement" as const, id: measurement.id })),
    ...(working.engineeringAnnotations ?? []).map((annotation) => ({ op: "deleteEngineeringAnnotation" as const, id: annotation.id })),
    ...Object.keys(working.parameters).map((id) => ({ op: "deleteParameter" as const, id }))
  ]
  if (extraOps.length > 0) {
    const secondPass = commitTransaction({ base: working, operations: extraOps })
    if (secondPass.errors.length > 0) return null
    working = secondPass.document
  }
  return { document: working, operations: [...ops, ...extraOps] }
}

/**
 * **编译策略**：`stage` 把"怎么算这份计划"外置成一个可替换的步骤。
 *
 * 为什么要有这个缝（方案 3 的实测读数）：编译在**真实大文档**（约 2800 图元，
 * 也就是评审点名的"约 100 个三维实体"）上要 **73 ms**，而把文档交给另一个线程只要 **1.0 ms**
 *（76 倍）。所以它值得搬进几何 Worker —— 但 Worker 是异步的，`stage` 必须先是异步的
 *（已经是了），而"用哪条路算"必须是**显式替换**而不是散在各处的 `if`。
 *
 * 默认就是**在调用方线程上同步算**（`compilePlan`），也就是改动之前的行为；
 * 换一条路只影响这一个参数，`stage` 之后的全部逻辑（重算索引、假设合并、版本推进）一行都不用动。
 */
export type StagedPlanEnvelope = Extract<PlanEnvelope, { kind: "plan" }>

export type CompileStrategy = (input: {
  /**
   * **只可能是 `kind: "plan"` 的那一支** —— 这里刻意收窄，而不是收 `PlanEnvelope`。
   *
   * `stage` 编的是"这一批动作"，它构造信封时 `kind` 写死 `"plan"`（见下面 `stage` 里那一行）。
   * 而 `PlanEnvelope` 是判别联合，还含澄清等变体：写成 `PlanEnvelope` 的话，**编译策略内部
   * 就必须先自己判一次 `kind`**（或者断言），而"澄清信封不可编译"本来在调用点就已经成立了。
   * 收窄之后，`compileInProcess` / `compileInWorker` 都能直接吃这个字段，两处 `as` 都不需要。
   */
  plan: StagedPlanEnvelope
  document: GeometryDocument
  capabilityRevision: string
  conversationId: string
  userMessage?: string
  allocator: IdAllocator
  /**
   * **这份草稿在本次编译之前的版本号**（`stage` 里就是 `record.draftVersion`）。
   *
   * Worker 那条路需要一个信封（`runId` / `draftId` / `draftVersion`），而
   * `draftId` 与 `draftVersion` **只有 `stage` 知道**（它们随每次暂存变化，工厂建策略时还不知道）。
   * 所以由这里把它们交给策略 —— 与 `conversationId` 同一个道理：那是 `record.draftId`。
   */
  draftVersion: number
  /**
   * **Phase N1 的统一 IR 开关**，由应用层传进两条编译路（R6）。
   * 缺省 = 关：策略实现必须按 `=== true` 处理，不许自己兜底成 true。
   */
  obligationIR?: boolean
  /**
   * **Phase N2 的见证搜索开关**（R11）。同一条口径：缺省 = 关，
   * 策略实现必须按 `=== true` 处理；Worker 那条路要把它放进信封。
   */
  witnessSearch?: boolean
  /** Selected scope/subquestion id (`subquestion:2`, `shared`, etc.) for scoped obligations. */
  selectedScopeId?: string
}) => Promise<StagedCompileResult> | StagedCompileResult

/**
 * **编译一次计划所需的一切**（同步路径的真实入参）。
 *
 * 与 `CompileStrategy` 的入参**不是两套东西**：策略的入参就是这个类型再加上
 * `draftVersion`（只有 `stage` 知道的值）。分开写是因为 `compileInWorker` 那条路
 * 只要 `plan` + `document` 两项 —— 它不需要分配器（Worker 按基准文档现建一只、
 * 跨进程也搬不过去），也不需要版本号。见 `geometryCompileStrategy.ts`。
 */
export interface CompileInput {
  plan: StagedPlanEnvelope
  document: GeometryDocument
  conversationId: string
  capabilityRevision: string
  /** 用户这一轮的原话。必须往编译管线里传：符号参数判定、"从原话读尺寸"、以及"采样 ≠ 证明"的披露都看它。 */
  userMessage?: string
  /**
   * 草稿自己的分配器（跨 `stage` 幂等：同一个 alias 永远同一个 id）。
   * **只用于同步路径** —— Worker 那边按 `takenIds` 现建一个。
   */
  allocator?: IdAllocator
  /**
   * **Phase N1 的统一 IR 开关**（R6）。缺省 = 关；只有显式 `true` 才让编译期产出 IR。
   * 这一项**必须**原样传给 `compilePlan`（见下面那一行），否则"两条路都打开了 IR"
   * 会在就地路径上静默失效 —— 而那正是 R6 要消灭的那种"开关从不生效"。
   */
  obligationIR?: boolean
  /**
   * **Phase N2 的见证搜索开关**（R11）。缺省 = 关，只有显式 `true` 才让编译期
   * 在模型坐标没通过核验时自己搜一组坐标。同样**必须**原样传下去。
   */
  witnessSearch?: boolean
  /** Selected scope/subquestion id (`subquestion:2`, `shared`, etc.) for scoped obligations. */
  selectedScopeId?: string
}

/**
 * **在调用方线程上跑六层编译管线**。这是唯一一处"就地编译"的实现：
 * `DraftStore` 的默认策略、几何 Worker 起不来时的兜底，都调它。
 */
export function compileInProcess(input: CompileInput): PlanCompileResult {
  return compilePlan(input.plan, {
    document: input.document,
    workspace: input.document.workspace,
    capabilityRevision: input.capabilityRevision,
    conversationId: input.conversationId,
    documentGeneration: input.document.revision,
    ...(input.allocator === undefined ? {} : { idAllocator: input.allocator }),
    ...(input.userMessage === undefined ? {} : { prompt: input.userMessage }),
    ...(input.obligationIR === undefined ? {} : { diagramObligationIR: input.obligationIR }),
    ...(input.witnessSearch === undefined ? {} : { diagramWitnessSearch: input.witnessSearch }),
    ...(input.selectedScopeId === undefined ? {} : { selectedScopeId: input.selectedScopeId })
  })
}

/** 默认策略：在**当前线程**上同步算（与接线之前逐字相同的行为）。 */
const compileOnCallerThread: CompileStrategy = (input) => compileInProcess(input)

/** `createDraftStore` 的可选依赖：证明通道与实测后端版本（只在 `proofExport` 开着时才会用到）。 */
export interface DraftStoreProofOptions {
  channel?: ProofChannel
  backendVersion?: string
}

function inferCandidatePremiseScopeIds(prompt: string | undefined): string[] {
  if (!prompt) return []
  const parsed = parseDiagramObligations(prompt)
  if (!parsed.parts || parsed.parts.length < 2) return []
  const shared = parseDiagramObligations(prompt, { selectedScopeId: "shared" })
  const partsWithPremise = parsed.parts.filter((part) => {
    const boundary = /(?:求证|试?证明|^\s*求|(?<=[，,。；;\n])\s*求)/.exec(part.text)
    const premiseText = (boundary === null ? part.text : part.text.slice(0, boundary.index)).trim()
    return (
      premiseText.length > 0 ||
      part.obligations.givens.length > shared.givens.length ||
      part.obligations.freeChoices.length > shared.freeChoices.length ||
      part.obligations.unverified.length > shared.unverified.length
    )
  })
  return [...partsWithPremise].reverse().map((part) => `subquestion:${part.number}`)
}

export function createDraftStore(allocatorFactory: (taken?: Iterable<string>) => IdAllocator = createIdAllocator, compile: CompileStrategy = compileOnCallerThread, proof: DraftStoreProofOptions = {}): DraftStore {
  const drafts = new Map<string, DraftRecord>()
  const invalidated = new Map<string, string>()
  const stageLeases = new Map<string, object>()

  /**
   * 证明那一栏在每一次读预览时重新判一次过期：为什么不是"设置时判一次就完"：`proofAttempt` 会留在草稿记录上，而草稿的候选内容在后续
   * `stage` 里还会变（改题、补一笔、换一句题面）。
   */
  const proofAttemptFor = (record: DraftRecord): DraftProofAttempt | undefined => {
    if (record.proofAttempt === undefined) return undefined
    const identity = record.proofAttemptIdentity
    const markStale = (kind: string, detail: string): DraftProofAttempt => ({
      ...record.proofAttempt!,
      outcome: "stale",
      detail: record.proofAttempt!.detail.includes("【过期：") ? record.proofAttempt!.detail : `${record.proofAttempt!.detail}【过期：${detail}】`,
      stale: { kind, detail }
    })
    if (identity === undefined) {
      // 没有身份的旧记录：如实标过期（说不清它说的是哪一张图）。
      return markStale("document_changed", "这条证明没有记录它是给哪一份图的（旧记录）—— 不能据此升级现在这张图。")
    }
    const verdict = proofAttemptStaleness(identity, { ...identity, documentHash: canonicalContentHash(record.candidate), revision: record.candidate.revision })
    if (verdict.stale) return markStale(verdict.kind, verdict.detail)
    if (record.proofPromptHash !== record.promptHash || record.proofRawPromptHash !== record.rawPromptHash) {
      return markStale("input_changed", "题面已改变，旧证明不能据此升级当前目标。")
    }
    return record.proofAttempt
  }

  const previewOf = (record: DraftRecord): DraftPreview => ({
    draftId: record.draftId,
    draftVersion: record.draftVersion,
    candidate: cloneDocument(record.candidate),
    previewHash: canonicalContentHash(record.candidate),
    stageCount: record.operations.length,
    operations: [...record.compiledOperations],
    completionAssumptions: [...record.completionAssumptions],
    ...(record.diagramVerification === undefined ? {} : { diagramVerification: structuredClone(record.diagramVerification) }),
    ...(record.drawingCertificate === undefined ? {} : { drawingCertificate: structuredClone(record.drawingCertificate) }),
    ...(record.certificateBinding === undefined ? {} : { certificateBinding: structuredClone(record.certificateBinding) }),
    ...(record.promptNormalisation === undefined ? {} : { promptNormalisation: structuredClone(record.promptNormalisation) }),
    ...(record.proofAttempt === undefined ? {} : { proofAttempt: structuredClone(proofAttemptFor(record) ?? record.proofAttempt) }),
    ...(record.speculativeOnly === true ? { speculativeOnly: true } : {})
  })

  return {
    create(base, baseHandle) {
      draftCounter += 1
      const draftId = `draft_${draftCounter}`
      const candidate = cloneDocument(base)
      /**
       * 分配器必须知道基础文档里已有哪些 id：以前这里是无参的 `createIdAllocator`：计数器从 1 开始数，于是在一个已经有手工建的
       * `solid-1` 的画布上，Agent 新建的第一个立体又被发成 `solid-1` →`duplicate object id` → 整轮
       * `compile_failed`（账本 `run-6-mubf109e`）。
       */
      const record: DraftRecord = { draftId, draftVersion: 1, candidate, operations: [], compiledOperations: [], completionAssumptions: [], allocator: allocatorFactory(base.primitives.map((primitive) => primitive.id)), baseHandle }
      drafts.set(draftId, record)
      return { ...record, candidate: cloneDocument(record.candidate) }
    },

    async stage(draftId, actions, expectedDraftVersion, userMessage, relations, obligationIR, witnessSearch, proofExport, normalisations, stageOptions) {
      const source = drafts.get(draftId)
      if (!source) return { ok: false, reason: "unknown_draft", detail: `no draft ${draftId}` }
      if (source.draftVersion !== expectedDraftVersion) {
        return { ok: false, reason: "stale_draft_version", detail: `draft is at version ${source.draftVersion}, not ${expectedDraftVersion}` }
      }
      // Work privately across both awaits. A newer stage owns a new lease; a deleted
      // draft can never be resurrected by a late compiler/proof result.
      const lease = {}
      stageLeases.set(draftId, lease)
      const record = { ...source, candidate: cloneDocument(source.candidate) }
      let preClearOperations: DomainOperation[] = []
      if (
        stageOptions?.replaceExistingScene === true
        && record.operations.length === 0
        && !planTargetsExistingDocument(actions, record.candidate)
      ) {
        const cleared = clearDocumentOperations(record.candidate)
        if (cleared && cleared.operations.length > 0) {
          record.candidate = cleared.document
          preClearOperations = cleared.operations
        }
      }

      /**
       * 编译走六层管线：以前这里是 `compileActions(working, actions)`：动作编译器逐笔对着同一份工作文档编，
       * 所以同一批里"先建棱柱、再在中点建点、最后作截面"这种计划在第二步就会报 `host_not_found`（它看不到同一批里前面的动作）。
       */
      const plan: StagedPlanEnvelope = {
        schemaVersion: PLAN_SCHEMA_VERSION,
        kind: "plan",
        goal: "staged batch",
        factIds: [],
        // **关系表必须一起带上**：下面这层是"按 actions 重造信封"，而关系核验发生在编译期。
        // 实测踩到的正是这里 —— 协调器把 relations 交给了 committer，但这一行只传 actions，
        // 于是每一份声明了关系的计划都在真实路径上被报 `relation_not_declared`
        // （直接调 `compilePlan` 却一切正常，所以单元测试全绿也发现不了）。
        ...(relations === undefined ? {} : { relations }),
        // **题面改写也要一起带上**（同上）：编译期读的就是这一份信封。
        ...(normalisations === undefined || normalisations.length === 0 ? {} : { normalisations }),
        actions
      }
      const matchedRoute = userMessage === undefined ? null : routeDeterministicProblem(userMessage)
      const effectiveUserMessage = matchedRoute?.diagramPrompt ?? userMessage
      const effectiveSelectedScopeId = stageOptions?.selectedScopeId ?? matchedRoute?.selectedScopeId
      const compiled = await compile({
        plan,
        document: record.candidate,
        capabilityRevision: "draft",
        conversationId: record.draftId,
        draftVersion: record.draftVersion,
        allocator: record.allocator,
        ...(effectiveUserMessage === undefined ? {} : { userMessage: effectiveUserMessage }),
        // **N1 的开关随编译入参一起过边界**（R6）：Worker 那条路读不到主线程的
        // 应用级 flag，所以它必须搭这条既有的参数通道过去；就地那条路由
        // `compileInProcess` 转交给 `compilePlan`。两条路都**只在显式 true 时**开。
        ...(obligationIR === undefined ? {} : { obligationIR }),
        // **N2 的开关走同一条通道**（R11）。
        ...(witnessSearch === undefined ? {} : { witnessSearch }),
        ...(effectiveSelectedScopeId === undefined ? {} : { selectedScopeId: effectiveSelectedScopeId })
      })
      if (!compiled.ok || compiled.draftDocument === null) {
        // 编译失败时草稿保持原样 —— 不留"半成品"。
        const diagnostics = compiled.diagnostics
          .filter((entry) => entry.severity === "error")
          // 层 + 路径 + 原因：`stage` 以前在这里被丢掉，"卡在哪一层"就查不到了。
          .map((entry) => ({ code: entry.code, message: `${entry.stage}: ${entry.path}: ${entry.detail}` }))
        const questions = compiled.questions.map((question) => question.text)
        /**
         * 编译器的那一份原样带出去：修复请求（`reason`/`errors`/`allowedChanges`/`attempt`）、逐层诊断，
         * 以及失败前已经补出来的假设。合不合并、要不要再问模型由协调器决定（它掌握"整次运行只修一次"与预算），这一层只如实转交。
         */
        const compilerFields = {
          ...(compiled.repair === undefined ? {} : { repair: compiled.repair }),
          ...(compiled.diagnostics.length === 0 ? {} : { planDiagnostics: compiled.diagnostics }),
          ...(compiled.assumptions.length === 0 ? {} : { assumptions: compiled.assumptions })
        }
        if (diagnostics.length === 0 && questions.length > 0) {
          return { ok: false, reason: "compile_failed", diagnostics: questions.map((text) => ({ code: "needs_more_information", message: text })), ...compilerFields }
        }
        return { ok: false, reason: "compile_failed", ...(diagnostics.length > 0 ? { diagnostics } : {}), detail: diagnostics.length > 0 ? undefined : "the plan produced no compilable action", ...compilerFields }
      }

      // The Worker and in-process compiler share one pure checker. Re-evaluate on the exact
      // staged candidate so a successful Worker response cannot silently lose its report.
      //
      // Phase N1：解析走 `parseObligationWithLegacy`（一次解析同时给出旧结构与统一 IR），
      // 但**核验仍然在草稿这一层重算** —— Worker 那条路只回带 `draftDocument` 与 `operations`，
      // 所以"两条路等价"靠的还是同一个纯判据在这里重跑，而不是靠把报告搬过线程边界。
      //
      // Phase N2：这一遍必须对着**被物化的那份动作**。救回路径会替换多面体的坐标与点名，
      // 而核验器的点名映射（`candidatePoints`）正是拿计划里的 `vertexNames` 与候选图的顶点
      // 按下标配对的 —— 拿模型的原始动作去核验救回来的图，会把顶点认错，于是救回来的图
      // 被报告成"未核验"甚至"失败"（编译器说 passed、草稿层说 failed，两句话打架）。
      // 缺省时 `materialisedActions` 不存在，用的一直是调用方给的那份（与改动之前逐字相同）。
      /**
       * 题面改写在这里对"重算用的题面"生效：编译器那边已经用了同一份改写；这一层必须读同一份题面 —— 否则编译器说"读懂了"、草稿层说"没读懂"，
       * 两句话打架，门禁反而不放行（与 `stage` 签名上那段注释同源）。
       */
      const basePromptForNorm = effectiveUserMessage === undefined ? undefined : normalizeGeometryPrompt(effectiveUserMessage)
      const unreadClauses = basePromptForNorm === undefined
        ? []
        : parseDiagramObligations(
            basePromptForNorm,
            effectiveSelectedScopeId === undefined ? {} : { selectedScopeId: effectiveSelectedScopeId }
          ).unverified
      const normalisation = basePromptForNorm === undefined || normalisations === undefined || normalisations.length === 0 || unreadClauses.length === 0
        ? null
        : parseNormalisationReply({ clauses: normalisations }, basePromptForNorm, unreadClauses)
      const effectivePrompt = normalisation === null || normalisation.accepted.length === 0 || basePromptForNorm === undefined
        ? effectiveUserMessage
        : applyNormalisation(basePromptForNorm, normalisation.accepted)
      record.rawPromptHash = canonicalContentHash({ prompt: userMessage ?? null })
      record.promptHash = canonicalContentHash({ prompt: effectivePrompt ?? null })
      if (normalisation !== null && (normalisation.accepted.length > 0 || normalisation.rejected.length > 0)) record.promptNormalisation = normalisation

      /**
       * 没有折后点名的折也在题设账上：`沿对角线 AC 把 △ABC 折起` 没有给折后点名，`readFoldTransformations`
       * 因此返回空 ——但折片、折痕与折角都是确定性的。
       */
      const parserPrompt = effectivePrompt === undefined ? undefined : normalizeGeometryPrompt(effectivePrompt)
      const namedFoldDeclared = parserPrompt !== undefined && readNamedFold(parserPrompt).status === "ok"
      /**
       * 明确给出的球 / 棱柱及实体尺寸条件也必须在草稿层重算一遍（2026-11-01）。 编译期已经用同一个 `verifyDiagramObligations` 判过；这里不能因为“球 /
       * 棱柱 / 模板不在 `planHasVerifiableFigure` 白名单里”就让预览丢报告 —— 那正是编译器说 passed、面板什么都没有的分叉。
       */
      const materialised = compiled.materialisedActions === undefined ? plan : { ...plan, actions: compiled.materialisedActions }
      const onlyParameterActions = materialised.actions.length > 0 && materialised.actions.every((action) => action.actionId.startsWith("parameter."))
      const explicitSolidDeclared = parserPrompt !== undefined && (hasExplicitSolidConditions(parserPrompt) || solidDimensionGate(parserPrompt, materialised.actions))
      const hasMathContractSignal = parserPrompt !== undefined && !onlyParameterActions && /(?:\$|(?<![A-Za-z])[xy]\s*(?:\^|²)|f\s*\(|(?<![A-Za-z0-9_])y\s*=|切线|椭圆|双曲线|抛物线|二面角|最长弦|最短弦|[A-Z]{2}\s*=|⊥|∥)/.test(parserPrompt)
      const hasExplicitRelationalContractSignal = parserPrompt !== undefined && !onlyParameterActions && /(?:\$|(?<![A-Za-z])[xy]\s*(?:\^|²)|(?<![A-Za-z0-9_])[fgh]\s*\(|(?<![A-Za-z0-9_])y\s*=|=|⊥|∥|∠|切线|二面角|最长弦|最短弦|[A-Z]{2}\s*=)/.test(parserPrompt)
      const verifiedUniquePremiseScopeId = (() => {
        if (effectiveSelectedScopeId !== undefined || parserPrompt === undefined) return undefined
        for (const inferredScopeId of inferCandidatePremiseScopeIds(parserPrompt)) {
          const probeObligations = parseObligationWithLegacy(parserPrompt, {
            spatialPointConditions: witnessSearch === true,
            selectedScopeId: inferredScopeId
          }).legacy
          const probeReport = verifyDiagramObligations(probeObligations, materialised, compiled.draftDocument, record.candidate, {
            prompt: parserPrompt,
            activeScopeId: inferredScopeId
          })
          if (probeReport.status === "passed") return inferredScopeId
        }
        return undefined
      })()
      const candidateScopeId = effectiveSelectedScopeId ?? verifiedUniquePremiseScopeId
      const resolvedFallbackScopeId = parserPrompt !== undefined
        ? resolveInfeasibleEllipseFallbackScope({
            prompt: parserPrompt,
            document: compiled.draftDocument,
            plan: materialised,
            baseDocument: record.candidate,
            ...(candidateScopeId === undefined ? {} : { requestedScopeId: candidateScopeId })
          })
        : candidateScopeId
      const isHigherMathPrompt = Boolean(parserPrompt && hasExplicitHigherMathIntent(parserPrompt))
      const parsed = parserPrompt && !onlyParameterActions && !isHigherMathPrompt && (
        planHasVerifiableFigure(materialised.actions)
        || explicitSolidDeclared
        || readFoldTransformations(parserPrompt).length > 0
        || namedFoldDeclared
        || hasMathContractSignal
      )
        ? parseObligationWithLegacy(parserPrompt, {
            spatialPointConditions: witnessSearch === true,
            ...(resolvedFallbackScopeId === undefined ? {} : { selectedScopeId: resolvedFallbackScopeId })
          })
        : null
      const obligations = parsed?.legacy ?? null
      const hasParsedMathObligations = obligations !== null && (obligations.givens.length > 0 || obligations.unverified.length > 0)
      const baseEntityIds = new Set(record.candidate.primitives.map((p) => p.id))
      const labelCounts = new Map<string, string[]>()
      for (const primitive of compiled.draftDocument.primitives) {
        if (baseEntityIds.has(primitive.id)) continue
        const label = (primitive as { label?: unknown }).label
        if (typeof label === "string" && label.length > 0) {
          labelCounts.set(label, [...(labelCounts.get(label) ?? []), primitive.id])
        }
      }
      const entityBindings: Record<string, string> = {}
      for (const [label, ids] of labelCounts) {
        if (ids.length === 1) entityBindings[label] = ids[0]!
      }
      const checked = obligations && (hasParsedMathObligations || readFoldTransformations(parserPrompt ?? "").length > 0 || namedFoldDeclared)
        ? verifyDiagramObligations(obligations, materialised, compiled.draftDocument, record.candidate, {
            obligationIR: obligationIR === true,
            prompt: parserPrompt,
            ...(Object.keys(entityBindings).length > 0 ? { entityBindings } : {}),
            ...(resolvedFallbackScopeId === undefined ? {} : { activeScopeId: resolvedFallbackScopeId })
          })
        : undefined
      if (checked?.status === "failed") {
        const failedDiags = checked.checks.filter((item) => item.status === "failed").map((item) => ({
          code: "diagram_condition_failed",
          message: `${item.sourceText}：${item.reason}`
        }))
        const isTetraPrompt = typeof parserPrompt === "string" && /(三棱锥|四面体)/.test(parserPrompt)
        const has3dFailure = checked.checks.some((item) => item.status === "failed" && (item.kind === "perpendicular" || item.kind === "fixedLength" || item.kind === "planarAngle"))
        const fixedLenFailed = checked.checks.filter(
          (item) => item.status === "failed" && item.kind === "fixedLength" && typeof item.actual === "number" && typeof item.expected === "number"
        )
        const hasSwappedSegments = fixedLenFailed.some((a, i) =>
          fixedLenFailed.some((b, j) => i !== j && Math.abs((a.actual ?? 0) - (b.expected ?? 0)) <= 1e-3 && Math.abs((b.actual ?? 0) - (a.expected ?? 0)) <= 1e-3)
        )
        const hintParts = [
          isTetraPrompt && has3dFailure
            ? "若是三棱锥/四面体顶点长度或垂直不成立，切勿继续手算四顶点 construct_point 坐标；请按 vertexNames=[V0,V1,V2,V3] 对应 pa=|V0V1|,pb=|V0V2|,pc=|V0V3|,ab=|V1V2|,ac=|V1V3|,bc=|V2V3| 直接传 6 边长调用 construct_solid(kind:\"tetrahedron\") 由几何内核精确解坐标。"
            : "",
          hasSwappedSegments
            ? "两条线段实测长度恰好互换（如分点比例/方向写反）：请在 construct_point({ from, to, ratio }) 中反转 ratio 为 1-ratio 或互换 from/to 顶点，保留其余已成立顶点。"
            : ""
        ].filter(Boolean)
        const hintSuffix = hintParts.length > 0 ? `（${hintParts.join(" ")}）` : ""
        return {
          ok: false,
          reason: "compile_failed",
          diagnostics: failedDiags,
          planDiagnostics: failedDiags.map((d) => ({
            stage: "geometry_validation" as const,
            code: d.code,
            path: "envelope.actions",
            detail: d.message,
            severity: "error" as const
          })),
          repair: {
            reason: "compile_failed",
            errors: failedDiags.map((d) => ({ code: d.code, path: "envelope.actions", detail: d.message })),
            allowedChanges: ["envelope.actions", "envelope.assumptions", "envelope.normalisations"],
            attempt: 1,
            ...(hintSuffix ? { hint: `上一版候选图未通过几何条件核验：${failedDiags.map((d) => d.message).join("；")}${hintSuffix}` } : {})
          }
        }
      }
      // A second stage changes the candidate document. Until all earlier obligations can
      // be rechecked against their original named solid, evidence from an earlier version
      // is stale. Preserve the trace, but never silently erase it and bypass the gate.
      const earlier = record.diagramVerification
      record.diagramVerification = earlier === undefined ? checked : {
        status: "unverified",
        checks: [...earlier.checks, ...(checked?.checks ?? []), {
          kind: "unparsed", sourceText: "前一批题设", status: "unverified",
          reason: "草稿追加了操作，之前的题设尚未在最终候选图上重新核验。"
        }],
        sampleValues: [...earlier.sampleValues, ...(checked?.sampleValues ?? [])],
        // 证据范围与全称状态**只从 `proofScopeOf` 来**：这条路拼出来的报告与核验器那份
        // 必须是同一个口径，否则用户在两条路径上看到两种范围说法。
        ...proofScopeOf(record.candidate.parameters)
      }
      const nextDocumentHash = canonicalContentHash(compiled.draftDocument)
      if (userMessage !== undefined || stageOptions?.enableCompleteCertificate === false || stageOptions?.requiredEntityLabels !== undefined) {
        const sourceHash = record.rawPromptHash ?? canonicalContentHash({ prompt: userMessage ?? "" })
        const hasRelationalContract = !isHigherMathPrompt && (checked !== undefined || stageOptions?.requiredEntityLabels !== undefined || hasExplicitRelationalContractSignal)
        if (stageOptions?.enableCompleteCertificate === false) {
          record.drawingCertificate = certifyDrawingAgainstContract({
            prompt: effectivePrompt ?? "",
            document: compiled.draftDocument,
            candidateHash: nextDocumentHash,
            sourceHash,
            enableCompleteCertificate: false
          })
        } else if (earlier !== undefined) {
          record.drawingCertificate = certifyDrawingAgainstContract({
            prompt: effectivePrompt ?? "",
            document: compiled.draftDocument,
            candidateHash: nextDocumentHash,
            sourceHash,
            staleEarlierObligations: true
          })
        } else if (hasRelationalContract) {
          record.drawingCertificate = certifyDrawingAgainstContract({
            prompt: effectivePrompt ?? "",
            document: compiled.draftDocument,
            baseDocument: record.candidate,
            plan: materialised,
            candidateHash: nextDocumentHash,
            sourceHash,
            obligationIR: obligationIR === true,
            witnessSearch: witnessSearch === true,
            ...(resolvedFallbackScopeId === undefined ? {} : { selectedScopeId: resolvedFallbackScopeId }),
            ...(stageOptions?.requiredEntityLabels === undefined ? {} : { requiredEntityLabels: stageOptions.requiredEntityLabels })
          })
        } else {
          const baseCert = certifyDrawingAgainstContract({
            prompt: "",
            document: compiled.draftDocument,
            candidateHash: nextDocumentHash,
            sourceHash
          })
          const hasNonFinite = hasNonFiniteValue(compiled.draftDocument.primitives)
          record.drawingCertificate = hasNonFinite
            ? {
                ...baseCert,
                certificateStatus: "blocked",
                gate: { status: "blocked", blockers: ["non_finite_geometry"], binding: baseCert.gate.binding },
                summary: "数学证书未通过（blocked）：non_finite_geometry"
              }
            : baseCert
        }
        record.certificateBinding = {
          runId: stageOptions?.runId ?? record.draftId,
          draftId: record.draftId,
          draftVersion: record.draftVersion + 1,
          documentHash: nextDocumentHash,
          ...(record.promptHash === undefined ? {} : { promptHash: record.promptHash }),
          ...(resolvedFallbackScopeId === undefined ? {} : { scopeId: resolvedFallbackScopeId }),
          ...(stageOptions?.conversationId === undefined ? {} : { conversationId: stageOptions.conversationId }),
          baseRevision: source.baseHandle?.generation ?? record.candidate.revision,
          policyVersion: NUMERIC_POLICY_VERSION
        }
      }
      record.candidate = compiled.draftDocument
      record.operations = [...record.operations, ...actions]
      record.compiledOperations = [...record.compiledOperations, ...preClearOperations, ...compiled.operations]
      /**
       * 假设要按 `id` 去重（Fix round 1）：重复暂存同一份计划（重试 / 用户重发）会在 列表里堆出多条一模一样的"我替你定了…"，而用户看到的是一列假设，重复条目只会让他
       * 以为系统定了两次。
       */
      /** 形式证明那一次尝试：跑完作图、题设也核验过了之后，如果开关开着，就顺手问一次"这道题的目标能不能形式证明"。 */
      if (proofExport === true && parsed !== null) {
        /** 发起之前先捕获"这次证明是给哪一份图的"，跑完之后复查实时句柄。 */
        const attemptIdentity = { draftId: record.draftId, documentHash: canonicalContentHash(record.candidate), revision: record.candidate.revision }
        const claimId = `draft-goal:${record.draftId}:${record.rawPromptHash}`
        const attempt = await attemptProofForStage({
          prompt: effectivePrompt ?? "",
          obligations: parsed.legacy,
          flagEnabled: true,
          claimId,
          ...(proof.channel === undefined ? {} : { channel: proof.channel }),
          ...(proof.backendVersion === undefined ? {} : { backendVersion: proof.backendVersion })
        })
        if (attempt !== null) {
          // The adapter already verifies inputHash/claim/backend against the exact
          // original proposition. Preserve that binding, not empty placeholders or
          // a comparison of the returned claim with itself. Publication uses CAS below.
          record.proofAttempt = attempt
          record.proofPromptHash = record.promptHash
          record.proofRawPromptHash = record.rawPromptHash
          record.proofAttemptIdentity = {
            ...attemptIdentity, claimId, goalSourceId: attempt.scope?.goalSourceId ?? null,
            inputHash: attempt.binding?.inputHash ?? "",
            backendVersion: attempt.binding?.backendVersion ?? proof.backendVersion ?? ""
          }
        }
      }

      const merged = new Map(record.completionAssumptions.map((assumption) => [assumption.id, assumption]))
      for (const assumption of compiled.assumptions) merged.set(assumption.id, assumption)
      record.completionAssumptions = [...merged.values()]
      if (!drafts.has(draftId) || invalidated.has(draftId)) {
        return { ok: false, reason: "unknown_draft", detail: `draft ${draftId} was invalidated while staging` }
      }
      if (drafts.get(draftId) !== source || stageLeases.get(draftId) !== lease) {
        return { ok: false, reason: "stale_draft_version", detail: "a newer stage superseded this asynchronous result" }
      }
      if (stageOptions?.speculativeOnly === true) {
        record.speculativeOnly = true
      } else {
        delete record.speculativeOnly
      }
      record.draftVersion += 1
      drafts.set(draftId, record)
      stageLeases.delete(draftId)
      return { ok: true, preview: previewOf(record) }
    },

    assertFresh(draftId, liveHandle, options) {
      const record = drafts.get(draftId)
      if (!record) return { ok: false, reason: "stale_source", kind: "invalidated", detail: `no draft ${draftId}` }
      if (invalidated.has(draftId)) return { ok: false, reason: "stale_source", kind: "invalidated", detail: `draft was invalidated: ${invalidated.get(draftId)}` }
      if (options?.promptHash !== undefined && record.promptHash !== undefined && record.promptHash !== options.promptHash) {
        return { ok: false, reason: "stale_source", kind: "prompt", detail: "the prompt or scope changed since the draft was staged" }
      }
      if (!record.baseHandle) return { ok: true }
      if (record.baseHandle.epoch !== liveHandle.epoch) return { ok: false, reason: "stale_source", kind: "epoch", detail: "the document was replaced since the draft was created" }
      if (record.baseHandle.generation !== liveHandle.generation) return { ok: false, reason: "stale_source", kind: "generation", detail: "the document changed since the draft was created" }
      if (record.baseHandle.contentHash !== liveHandle.contentHash) return { ok: false, reason: "stale_source", kind: "content", detail: "the document content changed since the draft was created" }
      return { ok: true }
    },

    baseHandleOf(draftId) {
      // 失效的草稿已经从 `drafts` 里删掉，所以这里天然返回 `null`（与 `assertFresh` 同一判据）。
      return drafts.get(draftId)?.baseHandle ?? null
    },

    invalidate(draftId, reason) {
      invalidated.set(draftId, reason)
      stageLeases.delete(draftId)
      drafts.delete(draftId)
    },

    getPreview(draftId) {
      const record = drafts.get(draftId)
      return record ? previewOf(record) : null
    }
  }
}
