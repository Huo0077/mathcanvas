import { createDocumentHandle, type DocumentHandle } from "@draw/scene-graph"

import type { CommitOutcome, CommitRequest, CommitterPort, ConsentToken } from "./coordinatorPorts"
import type { PlanDiagnostic, PlanRelations, PromptNormalisations, RepairRequest, StructuredAssumption, VerificationReport } from "./contracts"
import type { DiagramVerificationReport } from "./diagramVerification"
import type { CertificateBinding, DrawingCertificateResult } from "./verification/drawingCertificate"
import { runAcceptance, type AcceptanceDocument } from "./verification/taskAcceptance"

/** 把协调器的 `CommitterPort` 接到 G0.5 的 `DraftStore` + `HostBridge`。 */

/** 适配器需要的草稿存储面（与 G0.5 的 `DraftStore` 一致，用结构类型避免跨包依赖）。 */
export interface DraftStoreLike {
  create(base: unknown, baseHandle?: DocumentHandle): { draftId: string; draftVersion: number }
  /**
   * 第四个参数是用户原话：暂存就是编译，而参数审计要看用户说了什么（普遍证明要保留符号参数、静态示意图可选见证，没说全的尺寸要从原话里读）。可选，
   * 因为不是每个调用方都有原话。
   */
  stage(draftId: string, actions: readonly unknown[], expectedDraftVersion: number, userMessage?: string, relations?: PlanRelations, obligationIR?: boolean, witnessSearch?: boolean, proofExport?: boolean, normalisations?: PromptNormalisations, options?: { enableCompleteCertificate?: boolean; runId?: string; conversationId?: string; replaceExistingScene?: boolean }): Promise<
    | {
        ok: true
        preview: {
          draftVersion: number
          previewHash: string
          candidate?: unknown
          diagramVerification?: DiagramVerificationReport
          drawingCertificate?: DrawingCertificateResult
          certificateBinding?: CertificateBinding
        }
      }
    | {
        ok: false
        reason: "unknown_draft" | "stale_draft_version" | "compile_failed"
        diagnostics?: { code: string; message: string }[]
        detail?: string
        /**
         * **编译器给的一次性修复请求**（`compilePlan` 的 `repair`）。
         *
         * 为什么它必须在这一层就有形状：适配器是协调器与草稿存储之间**唯一**的一段代码，
         * 而修复请求只有草稿存储那一侧（真的调了 `compilePlan` 的那一侧）才拿得到。
         * 少了它，"编译失败 → 把修复请求发回模型"这条路径在适配器里就断了。
         */
        repair?: RepairRequest
        /** 编译器的逐层诊断（层 + 原因码 + 路径），供提示说清卡在哪一层。 */
        planDiagnostics?: readonly PlanDiagnostic[]
        /** 编译器在失败前补出来的假设（见 `PlanRequest.repair.assumptions`）。 */
        assumptions?: readonly StructuredAssumption[]
      }
  >
  /** 基础文档变了（手工编辑 / 撤销 / 切工作区 / 改题）→ 草稿过期。 */
  assertFresh?(draftId: string, liveHandle: DocumentHandle, options?: { promptHash?: string }): { ok: true } | { ok: false; reason: "stale_source"; kind?: "invalidated" | "epoch" | "generation" | "content" | "prompt"; detail: string }
}

/** `HostBridge` 里适配器用到的部分。 */
export interface HostBridgeLike {
  preview(draftId: string): { ok: true; artifact: { draftVersion: number; previewHash: string } } | { ok: false; reason: "unknown_draft" }
  requestConsent(draftId: string): { ok: true; record: unknown } | { ok: false; reason: string; detail?: string }
  commit(draftId: string, consent: unknown): { ok: true; receipt: { changed: boolean; draftId: string } } | { ok: false; reason: string; detail?: string }
}

export interface CommitterAdapterDependencies {
  drafts: DraftStoreLike
  host: HostBridgeLike
  /** 取**当前**活跃文档的句柄 + 本体。每次调用现取，不用快照（快照会让 CAS 永远通过）。 */
  live(): { handle: DocumentHandle; document: unknown } | null
  /** 应用层持有的下一阶段能力开关（N1 的 `obligationIR` / N2 的 `witnessSearch`； 裁决 R6 / R11）。 */
  nextPhaseFlags?: { obligationIR?: boolean; witnessSearch?: boolean; proofExport?: boolean }
  enableCompleteCertificate?: boolean
  runId?: string
  conversationId?: string
}

export interface CommitterAdapter extends CommitterPort {
  /** 这次运行正在用的草稿 id（没有则为 null）。供诊断与 UI 使用。 */
  draftIdFor(): string | null
}

/**
 * 同意凭据在协调器里是**不透明**的（它不构造、也不读）。适配器把它原样转交给 `HostBridge` ——
 * 也**不**检查它，因为检查是 `HostBridge` 的职责，这里再看一遍只会造出第二个真相。
 */
function passThroughConsent(consent: ConsentToken): unknown {
  return consent
}

export function createCommitterAdapter(dependencies: CommitterAdapterDependencies): CommitterAdapter {
  let draftId: string | null = null
  const committedDraftIds = new Set<string>()

  return {
    draftIdFor: () => draftId,

    async stage(request: CommitRequest) {
      const live = dependencies.live()
      if (!live) return { ok: false, reason: "unsupported" as const, detail: "there is no active document to draft against" }

      /** 第一次阶段调用建草稿；之后复用同一个 —— 否则 `commit` 会提交一个用户没看过的预览。 */
      if (draftId === null || request.replaceDraft === true) {
        draftId = dependencies.drafts.create(live.document, live.handle).draftId
      }

      // 手工编辑过的基础文档 → 草稿过期。**不静默重建**：重建等于把用户看过的预览换掉。
      // （不变式：**每一次**暂存之前，草稿都必须相对当前文档是新鲜的 —— 上面那次刚建的
      //   草稿在这里必然通过，因为它的 `baseHandle` 就是刚取到的这个句柄。）
      const freshness = dependencies.drafts.assertFresh?.(draftId, live.handle)
      if (freshness && !freshness.ok) {
        if (!(request.runSwitchedWorkspace === true && freshness.kind === "epoch")) {
          return { ok: false, reason: "stale_draft" as const, detail: freshness.detail }
        }
        // 这一轮自己换了工作区 ⇒ 换了一份文档 ⇒ 草稿必须对着**新的**那一份重来。
        draftId = dependencies.drafts.create(live.document, live.handle).draftId
      }

      const preview = dependencies.host.preview(draftId)
      const expectedVersion = preview.ok ? preview.artifact.draftVersion : 1

      /**
       * 编译期开关随暂存一起下去：`DraftStore.stage` 是编译管线唯一的入口，而"编译期要不要产出 IR /
       * 要不要在模型坐标不成立时自己搜一组坐标 / 跑完作图要不要顺手证一次"都是它那一侧的事。
       */
      const stageOptions = (dependencies.enableCompleteCertificate === undefined && dependencies.runId === undefined && dependencies.conversationId === undefined && request.selectedScopeId === undefined && request.replaceExistingScene !== true)
        ? undefined
        : {
            ...(dependencies.enableCompleteCertificate === undefined ? {} : { enableCompleteCertificate: dependencies.enableCompleteCertificate }),
            ...(dependencies.runId === undefined ? {} : { runId: dependencies.runId }),
            ...(dependencies.conversationId === undefined ? {} : { conversationId: dependencies.conversationId }),
            ...(request.selectedScopeId === undefined ? {} : { selectedScopeId: request.selectedScopeId }),
            ...(request.replaceExistingScene === true ? { replaceExistingScene: true } : {})
          }
      const staged = await dependencies.drafts.stage(
        draftId,
        request.actions,
        expectedVersion,
        request.userMessage,
        request.relations,
        dependencies.nextPhaseFlags?.obligationIR,
        dependencies.nextPhaseFlags?.witnessSearch,
        dependencies.nextPhaseFlags?.proofExport,
        request.normalisations,
        stageOptions
      )
      if (!staged.ok) {
        const detail = staged.detail ?? staged.diagnostics?.map((entry) => `${entry.code}: ${entry.message}`).join("; ")
        // 原因码原样映射：`stale_draft_version`（版本对不上）与 `stale_draft`（基础文档变了）是两回事。
        if (staged.reason === "stale_draft_version") return { ok: false, reason: "stale_draft_version" as const, detail }
        /**
         * `compile_failed` 带编译器的那一份：`repair` 是"允许改哪几处"的唯一真源，`planDiagnostics`
         * 说清卡在哪一层，`assumptions` 是编译到一半已经替用户定下来的东西。
         */
        if (staged.reason === "compile_failed") {
          return {
            ok: false,
            reason: "compile_failed" as const,
            detail,
            ...(staged.repair === undefined ? {} : { repair: staged.repair }),
            ...(staged.planDiagnostics === undefined ? {} : { planDiagnostics: staged.planDiagnostics }),
            ...(staged.assumptions === undefined ? {} : { assumptions: staged.assumptions })
          }
        }
        return { ok: false, reason: "unsupported" as const, detail: detail ?? staged.reason }
      }

      /**
       * **验收判定在这里跑**（Phase 3 接线）：候选文档只有这一层拿得到，
       * 而报告要随成功结果回给协调器（让它过 `verificationGate`）。
       *
       * 判据的三条落在别处、这里只负责调用，所以这一层不引入第二个真相：
       * - "要满足哪几条" = `AcceptanceCheck[]`（调用方声明，随 `stage` 传下来）；
       * - "怎么判" = `runAcceptance`（`verification/taskAcceptance.ts`）；
       * - "算不算证据" = `verificationGate`（协调器在 `validating` 之后读它）。
       *
       * 没有外部验收条件时仍必须读取草稿内系统生成的题设报告；两者都没有时才保持原来的可选门禁行为。
       * 这与"声明了空数组"是两回事：空数组会产出一份 `not_supported` 报告并被拦下。
       */
      const acceptanceReport = request.acceptance === undefined
        ? undefined
        : runAcceptance((staged.preview as { candidate?: unknown }).candidate as AcceptanceDocument | null ?? null, request.acceptance)
      const diagram = staged.preview.diagramVerification
      const certificate = staged.preview.drawingCertificate
      const diagramReport: VerificationReport | undefined = diagram === undefined ? undefined : {
        status: diagram.status === "unverified" ? "not_supported" : diagram.status,
        checks: diagram.checks.map((check, index) => ({ id: `diagram:${index}`, status: check.status === "unverified" ? "not_supported" : check.status, detail: `${check.sourceText}：${check.reason}` })),
        next_actions: diagram.checks.filter((check) => check.status !== "passed").map((check) => `${check.sourceText}：${check.reason}`)
      }
      const firstDiagramIssue = diagramReport?.checks.find((check) => check.status !== "passed")?.detail
      const hasDiagramIssueInChecks = Boolean(diagramReport?.checks.some((check) => check.status !== "passed"))
      const certDetail = hasDiagramIssueInChecks || !firstDiagramIssue
        ? certificate?.summary ?? ""
        : `${firstDiagramIssue}；${certificate?.summary ?? ""}`
      const certificateReport: VerificationReport | undefined =
        certificate === undefined || certificate.gate.status === "not_applicable"
          ? undefined
          : certificate.certificateStatus === "passed"
            ? {
                status: "passed",
                checks: [{ id: "drawingCertificate", status: "passed", detail: certificate.summary }],
                next_actions: []
              }
            : {
                status: certificate.certificateStatus === "blocked" ? "failed" : "not_supported",
                checks: [{
                  id: "drawingCertificate",
                  status: certificate.certificateStatus === "blocked" ? "failed" : "not_supported",
                  detail: certDetail
                }],
                next_actions: [certDetail]
              }
      const checks = [...(acceptanceReport?.checks ?? []), ...(diagramReport?.checks ?? []), ...(certificateReport?.checks ?? [])]
      const verification: VerificationReport | undefined = checks.length === 0 && acceptanceReport === undefined && diagramReport === undefined && certificateReport === undefined
        ? undefined
        : { status: checks.some((check) => check.status === "failed") ? "failed" : checks.some((check) => check.status === "not_supported") ? "not_supported" : checks.some((check) => check.status === "unknown") ? "unknown" : "passed", checks, next_actions: [...(acceptanceReport?.next_actions ?? []), ...(diagramReport?.next_actions ?? []), ...(certificateReport?.next_actions ?? [])] }

      return {
        ok: true,
        draftVersion: staged.preview.draftVersion,
        previewHash: staged.preview.previewHash,
        ...(verification === undefined ? {} : { verification })
      }
    },

    async commit(request: CommitRequest & { consent: ConsentToken }): Promise<CommitOutcome> {
      if (draftId === null) return { status: "rejected", detail: "no draft was staged for this run" }
      if (committedDraftIds.has(draftId)) {
        return { status: "rejected", detail: "this staged draft was already committed once (double-confirm blocked)" }
      }

      const result = dependencies.host.commit(draftId, passThroughConsent(request.consent))
      if (result.ok) {
        committedDraftIds.add(draftId)
        // `changed: false` 是"没什么需要改"，不是失败 —— 协调器据此走 `no_change` 而不是报错。
        return { status: result.receipt.changed ? "committed" : "no_change" }
      }

      // 拒绝原因原样带出：`stale_source`（文档被动过）与 `missing_consent`（没授权）完全不同。
      if (result.reason === "stale_source") return { status: "stale_source", detail: result.detail }
      return { status: "rejected", detail: `${result.reason}${result.detail ? `: ${result.detail}` : ""}` }
    }
  }
}

/** 便捷构造函数：从"实时读 store"的闭包建句柄，避免调用方各处手写 `createDocumentHandle`。 */
export function handleOf(document: { metadata: { id: string }; workspace: string; revision: number }, projectId: string, epoch?: string): DocumentHandle {
  return createDocumentHandle(document as never, projectId, epoch)
}
