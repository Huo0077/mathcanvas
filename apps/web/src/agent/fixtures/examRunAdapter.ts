import {
  compilePlan,
  errorDiagnostics,
  examTrialVerdictOf,
  type ExamCase,
  type ExamRunCaseResult,
  type ExamRunBudget,
  type PlanOutcome
} from "@draw/agent-core"
import { createEmptyDocument } from "@draw/dsl"

import { planWorkspaceFor } from "../agentRunner"
import { planRequestFor } from "./benchmarkPlanningEval"
import { budgetWithProviderRequestCap } from "./examRequestBudget"
import { createCoordinatedExamRunCase } from "./examRunCoordinated"
export { classifyCoordinatedRunBoundary } from "./examRunCoordinated"
import { workspaceForFamily, type ExamRunAdapterDeps } from "./examRunContracts"
export { workspaceForFamily, type ExamRunAdapterDeps } from "./examRunContracts"
import { planOf } from "@draw/agent-core"

/** 把一次试验接到 Task 20 的记账上（授权到了就是"跑一条命令"里的那一步）。*/



/** 一次试验的适配器（`runExamEvaluation` 的 `runCase` 就是它）。 */
export function createExamRunCase(deps: ExamRunAdapterDeps): (examCase: ExamCase, trial: number, budget?: ExamRunBudget) => Promise<ExamRunCaseResult> {
  if (deps.repairPath === "coordinator-driven") return createCoordinatedExamRunCase(deps)
  const now = deps.now ?? (() => Date.now())
  return async (examCase, trial, budget) => {
    const started = now()
    const runId = `exam-${examCase.id}-${trial}`
    const workspace = deps.workspaceOf?.(examCase) ?? workspaceForFamily(examCase.family)
    const document = createEmptyDocument(workspace)
    const cost = (outcome: PlanOutcome | null, error: unknown) => deps.costOf({ examCase, trial, outcome, error })

    let outcome: PlanOutcome
    try {
      const request = planRequestFor(examCase.prompt, workspace, runId, document)
      if (budget !== undefined) {
        const capped = budgetWithProviderRequestCap(request.budget, budget)
        request.budget = capped
        request.beforeProviderRequest = capped.beforeProviderRequest
      }
      outcome = await deps.planner.plan(request)
    } catch (error) {
      return {
        outcome: examTrialVerdictOf({ kind: "error" }).outcome,
        costUsd: cost(null, error),
        latencyMs: now() - started,
        detail: `规划器抛了：${error instanceof Error ? error.message : String(error)}`
      }
    }

    const envelope = planOf(outcome)
    if (envelope.kind !== "plan") {
      const verdict = examTrialVerdictOf({ kind: envelope.kind === "clarification" ? "clarification" : "answer" })
      return {
        outcome: verdict.outcome,
        ...(verdict.failureLayer === undefined ? {} : { failureLayer: verdict.failureLayer }),
        costUsd: cost(outcome, null),
        latencyMs: now() - started,
        detail: `规划器给的不是计划（kind=${envelope.kind}）。`
      }
    }

    /**
     * **编译前换工作区**（与协调器 `prepareWorkspaceFor` 同一处判据 `planWorkspaceFor`）：
     * 产品在编译这条计划之前会真的切过去，切工作区就是换一份空文档 —— 这里按同一件事做，
     * 否则"计划要求另一个工作区"会被编译器的守卫拒掉，而产品那边它本来是能成的。
     */
    const target = planWorkspaceFor(envelope) ?? workspace
    const compileDocument = target === workspace ? document : createEmptyDocument(target)
    const compiled = compilePlan(envelope, {
      document: compileDocument,
      prompt: examCase.prompt,
      conversationId: runId,
      documentGeneration: compileDocument.revision,
      ...(deps.compileFlags ?? {})
    })

    const errors = errorDiagnostics(compiled.diagnostics)
    const verdict = examTrialVerdictOf({
      kind: "plan",
      // 端口这一层看不到协调器的修复回路 ⇒ 一律 `false`（报告里的 `repairPath` 会说清这件事）。
      repaired: false,
      compile: {
        accepted: compiled.ok,
        // **按编译顺序**给（`errorStages` 只看第一条，见 `examFailureLayerForStages`）。
        errorStages: errors.map((diagnostic) => diagnostic.stage),
        ...(compiled.diagramVerification === undefined ? {} : { verification: compiled.diagramVerification.status })
      }
    })
    return {
      outcome: verdict.outcome,
      ...(verdict.failureLayer === undefined ? {} : { failureLayer: verdict.failureLayer }),
      costUsd: cost(outcome, null),
      latencyMs: now() - started,
      detail: compiled.ok
        ? `编译通过；题设核验：${compiled.diagramVerification?.status ?? "（这一轮没有核验报告）"}。`
        : `编译未通过（${errors.slice(0, 3).map((diagnostic) => `${diagnostic.stage}/${diagnostic.code}: ${diagnostic.detail}`).join(" | ")}）。`
    }
  }
}
