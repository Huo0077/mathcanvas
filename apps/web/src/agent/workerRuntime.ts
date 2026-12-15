import { compilePlan, PLAN_SCHEMA_VERSION, type PlanDiagnostic } from "@draw/agent-core"
import { commitTransaction, validatePatch } from "@draw/scene-graph"

import { WORKER_SCHEMA_VERSION, type GeometryWorkerRequest, type GeometryWorkerResponse, type WorkerSuccess } from "./workerContracts"

/** 几何 worker 的处理逻辑（Task 0.8；产物信封见 Task 2.4 Step 4）。 */
export function handleGeometryRequest(request: GeometryWorkerRequest): GeometryWorkerResponse {
  const base = { kind: "geometry.error" as const, schemaVersion: WORKER_SCHEMA_VERSION, requestId: request.requestId, code: "unknown", detail: "" }

  /** 成功响应的**唯一**构造点：三个信封字段只有一处填法，免得哪天漏掉一个。 */
  const succeed = (operations: WorkerSuccess["operations"], result: ReturnType<typeof commitTransaction>, problems: string[], completionAssumptions: WorkerSuccess["completionAssumptions"] = [], materialisedActions?: WorkerSuccess["materialisedActions"]): WorkerSuccess => ({
    kind: "geometry.compile.result",
    schemaVersion: WORKER_SCHEMA_VERSION,
    requestId: request.requestId,
    operations,
    document: result.document,
    changed: result.changed,
    diff: result.diff,
    checked: true,
    problems,
    beforeHash: result.beforeHash,
    afterHash: result.afterHash,
    /**
     * **编译期补出来的假设必须过这条边界**（方案 3 接线时发现的缺口）。
     *
     * 少了它，`DraftStore.stage` 的 `completionAssumptions` 会在 Worker 路径上静默变空 ——
     * 而那一份正是确认面板上"系统替你定了什么"。用户会确认一件他没看过的事。
     */
    completionAssumptions,
    /**
     * **被物化的动作也要过这条边界**（N2 / R37②）：救回替换过坐标与点名，主线程的再核验
     * 必须对着替换之后的那一份（见 `WorkerSuccess.materialisedActions`）。
     * 没有替换时它不存在 —— "缺省"的含义就是"请求里那份就是被物化的那份"。
     */
    ...(materialisedActions === undefined ? {} : { materialisedActions }),
    artifact: { runId: request.runId, draftId: request.draftId, draftVersion: request.draftVersion, requestId: request.requestId }
  })

  if (request.kind === "geometry.compile") {
    try {
      const compiled = compilePlan(
        { schemaVersion: PLAN_SCHEMA_VERSION, kind: "plan", goal: "geometry worker compile", factIds: [], actions: request.actions },
        {
          document: request.base,
          workspace: request.base.workspace,
          capabilityRevision: "worker",
          conversationId: request.runId,
          documentGeneration: request.base.revision,
          // 用户原话：符号参数判定、从原话读尺寸、"采样不是证明"的披露都看它。
          ...(request.prompt === undefined ? {} : { prompt: request.prompt }),
          /**
           * **N1 的 IR 开关跟着请求过来**（R6）：Worker 读不到主线程的应用级 flag，
           * 所以它只能是请求上的一个布尔。`=== true` 才开 —— 缺省/畸形载荷一律当关，
           * 免得"Worker 那条路默认产出 IR"又变成另一种事实上的常开。
           */
          diagramObligationIR: request.obligationIR === true,
          /**
           * **N2 的见证搜索开关跟着请求过来**（R11）：同一条理由 —— Worker 读不到主线程的
           * 应用级 flag。`=== true` 才开，缺省/畸形载荷一律当关。
           */
          diagramWitnessSearch: request.witnessSearch === true,
          // 占用集来自**基准文档**：worker 的基准非空时，同类新建要接着已有的号往下发，
          // 否则第一个新对象就会撞上 `point-1`（与 `draftStore` 那次真实故障同源）。
          takenIds: request.base.primitives.map((primitive) => primitive.id)
        }
      )
      if (!compiled.ok) {
        /**
         * **失败路径也要把编译产物带回去**：修复请求、逐层诊断、失败前补出来的假设。
         *
         * 少了它们，搬进 Worker 的"编不过的计划"会**比现在更难修** —— 协调器手里没有
         * 可发回模型的修复请求（`draftStore.stage` 的失败分支正是靠它们走一次性修复）。
         * 那是一处回退，不是"还没做"。
         */
        return {
          ...base,
          code: "compile_failed",
          detail: formatDiagnostics(compiled.diagnostics),
          ...(compiled.repair === undefined ? {} : { repair: compiled.repair }),
          ...(compiled.diagnostics.length === 0 ? {} : { planDiagnostics: compiled.diagnostics }),
          ...(compiled.assumptions.length === 0 ? {} : { assumptions: compiled.assumptions }),
          /**
           * **澄清问题也要带回去**：`stage` 靠它把"本该问用户"与"真的编不过"分开。
           * 少了它，那些计划会被报成笼统的 `compile_failed`，用户看到的是"编译失败"
           * 而不是"请你确认底面在哪"。
           */
          ...(compiled.questions.length === 0 ? {} : { questions: compiled.questions })
        }
      }
      // 走 `commitTransaction` 而不是自己循环 `applyOperation`：校验、重算与语义比较只有这一条路径。
      const result = commitTransaction({ base: request.base, operations: compiled.operations })
      if (result.errors.length > 0) return { ...base, code: "commit_rejected", detail: result.errors.join("; ").slice(0, 512) }
      // 编译期补出来的假设原样回带（`succeed` 的注释里写了为什么不能丢）。
      return succeed(compiled.operations, result, [], compiled.assumptions, compiled.materialisedActions)
    } catch (error) {
      return { ...base, code: "worker_threw", detail: describe(error) }
    }
  }

  try {
    // 只校验不执行：调用方想先知道"这批操作能不能落在当前文档上"。
    // `validatePatch` 返回的是判别联合（`{valid:true}` | `{valid:false; errors}`），不是带 `errors` 的对象。
    const problems = request.operations.flatMap((operation) => {
      const validation = validatePatch(request.base, operation)
      return validation.valid ? [] : validation.errors
    })
    if (problems.length > 0) return { ...base, code: "patch_invalid", detail: problems.join("; ").slice(0, 512) }
    const result = commitTransaction({ base: request.base, operations: request.operations })
    if (result.errors.length > 0) return { ...base, code: "commit_rejected", detail: result.errors.join("; ").slice(0, 512) }
    /**
     * `check` 路径也回带 operations 与结果文档：调用方问的是"这批操作会得到什么"，
     * 只说"没问题"它还得再问一次。`problems` 在这里必然是空的（非空已经在上面返回错误了），
     * 但仍然逐字回带 —— 让"校验过了、而且一条问题都没有"成为**响应里的话**，
     * 而不是调用方从"没有报错"推断出来的结论。
     */
    return succeed(request.operations, result, problems)
  } catch (error) {
    return { ...base, code: "worker_threw", detail: describe(error) }
  }
}

function describe(error: unknown): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  return text.slice(0, 512)
}

/**
 * 诊断 → 一句话：层 + 原因码 + 路径 + 原因都要在：只给原因码会让用户看到 `degenerate_prism`；
 * 只给一句话又没法据此走修复。
 */
function formatDiagnostics(diagnostics: readonly PlanDiagnostic[]): string {
  return diagnostics
    .filter((entry) => entry.severity === "error")
    .map((entry) => `${entry.stage}/${entry.code}@${entry.path}: ${entry.detail}`)
    .join("; ")
    .slice(0, 512)
}
