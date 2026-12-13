import type { GeometryDocument } from "@draw/dsl"

import type { StagedCompileResult, StagedPlanEnvelope } from "./draftStore"
import type { GeometryWorkerClient } from "./geometryWorkerClient"

export interface WorkerCompileInput {
  plan: StagedPlanEnvelope
  document: GeometryDocument
}

export interface WorkerCompileEnvelope {
  runId: string
  draftId: string
  draftVersion: number
  prompt?: string
  signal?: AbortSignal
  obligationIR?: boolean
  witnessSearch?: boolean
}

/**
 * 走 Worker 编一次，产出与同步路径同形的 `StagedCompileResult`。
 * 独立成轻量模块，避免主线程仅调用 Worker 时静态引入 `draftStore` 中的重型就地编译管线。
 */
export async function compileInWorker(
  client: GeometryWorkerClient,
  input: WorkerCompileInput,
  envelope: WorkerCompileEnvelope
): Promise<StagedCompileResult> {
  const outcome = await client.compile(input.plan.actions, input.document, {
    runId: envelope.runId,
    draftId: envelope.draftId,
    draftVersion: envelope.draftVersion,
    ...(envelope.prompt === undefined ? {} : { prompt: envelope.prompt }),
    ...(envelope.signal === undefined ? {} : { signal: envelope.signal }),
    ...(envelope.obligationIR === undefined ? {} : { obligationIR: envelope.obligationIR }),
    ...(envelope.witnessSearch === undefined ? {} : { witnessSearch: envelope.witnessSearch })
  })
  if (!outcome.ok) {
    return {
      ok: false,
      draftDocument: null,
      operations: [],
      diagnostics: outcome.planDiagnostics !== undefined && outcome.planDiagnostics.length > 0
        ? [...outcome.planDiagnostics]
        : [{
            stage: "transport" as const,
            code: outcome.code,
            path: "worker",
            detail: outcome.detail,
            severity: "error" as const
          }],
      questions: [...(outcome.questions ?? [])],
      assumptions: [...(outcome.assumptions ?? [])],
      ...(outcome.repair === undefined ? {} : { repair: outcome.repair })
    }
  }
  const result = outcome.result
  return {
    ok: true,
    draftDocument: result.document,
    operations: [...result.operations],
    diagnostics: [],
    questions: [],
    assumptions: [...(result.completionAssumptions ?? [])],
    ...(result.materialisedActions === undefined ? {} : { materialisedActions: [...result.materialisedActions] })
  }
}
