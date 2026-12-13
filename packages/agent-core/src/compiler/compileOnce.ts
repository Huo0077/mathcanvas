import { type GeometryDocument, type Workspace } from "@draw/dsl"
import {
  commitTransaction,
  compileAction,
  createIdAllocator,
  type ActionContext,
  type DraftAction
} from "@draw/scene-graph"
import { type PlanDiagnostic, type PlanEnvelope } from "../contracts"
import { type AuditContext } from "../defaultPolicies"
import { auditPlan } from "../parameterAudit"
import { parseObligationWithLegacy } from "../obligationIR"
import { verifyDiagramObligations } from "../diagramVerification"
import { auditMaterializedIntent, compileConstructionDag, deriveRequiredDrawingIntent } from "../drawingIntent"
import { parseDiagramObligations } from "../diagramObligations"
import { readFoldTransformations } from "../figureIntent"
import { applyNormalisation, parseNormalisationReply } from "../promptNormalization"
import { normalizeGeometryPrompt } from "../latexNormalisation"
import { parsePlanEnvelope, repairRequestFor } from "../schemas"
import {
  planHasVerifiableFigure,
  solidDimensionGate,
  type PlanCompileContext,
  type PlanCompileResult,
  type CompileOnceOutcome,
  pathFor,
  planDiagnostic,
  describeError
} from "./planCompilerTypes"
import {
  toParseErrors,
  renderDegeneracyWarnings,
  approximationAssumptions,
  derivedCircumsphereAssumptions,
  failedSegmentProducers,
  resolveReferences,
  validateGeometry,
  verifyPlan,
  validateRelations,
  explicitConditionDiagnostics,
  verifyExplicitSolidRequest,
  verifyExplicitCubeRequest
} from "./planValidation"

export function compileOnce(input: unknown, context: PlanCompileContext): CompileOnceOutcome {
  // ---- 1. 传输解析 ------------------------------------------------------
  const parsed = parsePlanEnvelope(input)
  if (!parsed.ok) {
    const diagnostics = parsed.errors.map((error) => planDiagnostic("transport", error.code, error.path, error.detail))
    return {
      plan: null,
      obligations: null,
      result: {
        ok: false,
        actions: [],
        plan: null,
        assumptions: [],
        questions: [],
        completions: [],
        diagnostics,
        aliases: {},
        operations: [],
        draftDocument: null,
        verification: null,
        repair: repairRequestFor(parsed.errors, 1)
      }
    }
  }

  /**
   * **`goal` 缺失时用题面原话补**（2026-10-15 用户现场）。
   *
   * 传输层已经把"缺失"收成空串（`schemas.ts` 那一处写了理由：模型在唯一的修复轮里把整个
   * `goal` 丢了，整轮停在一个字符串上）。这里补上的是**用户自己写的那句话**（题面第一行），
   * 所以**系统仍然不替模型编一句话** —— 显示出来的目标句就是题面原文。
   * "这一行不是模型给的"这件事**要显形**：下面那条 `goal_inferred` 警告会进开发者视图。
   */
  const promptGoal = context.prompt?.split("\n").map((line) => line.trim()).find((line) => line.length > 0) ?? ""
  const goalWasMissing = parsed.value.goal.trim() === ""
  if (goalWasMissing && promptGoal !== "") parsed.value.goal = promptGoal

  if (parsed.value.kind !== "plan") {
    // 澄清 / 只读回答：没有动作可编译，但**不是**失败。
    return {
      plan: null,
      obligations: null,
      result: {
        ok: true,
        actions: [],
        plan: parsed.value,
        assumptions: [],
        questions: parsed.value.kind === "clarification" ? parsed.value.questions.map((text, index) => ({ id: `question-${index}`, text, reason: "规划器要求补充信息。" })) : [],
        completions: [],
        diagnostics: [],
        aliases: {},
        operations: [],
        draftDocument: null,
        verification: null
      }
    }
  }

  const plan = parsed.value
  const auditContext: AuditContext = {
    documentId: context.document.metadata.id,
    workspace: (context.workspace ?? context.document.workspace) as AuditContext["workspace"],
    prompt: context.prompt,
    facts: context.facts,
    parameters: Object.keys(context.document.parameters),
    existingIds: context.document.primitives.map((primitive) => primitive.id)
  }

  // ---- 2. 字段审计（+ 4. 参数补全：审计的回填就是补全，见 `parameterAudit.ts`） ----
  const audit = auditPlan(plan, auditContext)
  /**
   * **传输层的非致命提示**（2026-10-11）：解析器丢掉了它认不出的条目（今天只有一种 ——
   * `relations` 里出现内核不认识的 `kind`）。它必须以 `warning` 走到用户面前：
   * 静默丢掉一条模型写过的东西，正是本仓最忌的那种静默；而它**不该**把整份计划作废
   *（那个决定的读数与理由写在 `schemas.ts` 的 `readRelations`）。
   */
  const transportNotes = [
    ...(parsed.notes ?? []).map((note) => planDiagnostic("transport", note.code, note.path, note.detail, "warning")),
    /**
     * **`goal` 的出处也要显形**（2026-10-15 用户现场）：模型没给这一栏、系统用题面原话补的，
     * 就明说 —— 与"系统替你做的选择要写出来"是同一条纪律（只是这里替的是**一句话**，不是几何）。
     */
    ...(goalWasMissing && promptGoal !== ""
      ? [planDiagnostic("transport", "goal_inferred", "envelope.goal", `模型这一轮没有给 \`goal\`；目标句取自**题面原话**「${promptGoal}」，系统没有替它另编一句话。`, "warning")]
      : [])
  ]
  const diagnostics: PlanDiagnostic[] = [...transportNotes, ...audit.diagnostics]
  const assumptions = [...audit.assumptions, ...approximationAssumptions(audit.actions)]
  const questions = [...audit.questions]
  const aliases: Record<string, string> = {}

  if (audit.questions.length > 0 || audit.actions.length === 0) {
    return {
      plan: null,
      obligations: null,
      result: {
        ok: false,
        actions: [],
        plan: null,
        assumptions,
        questions,
        completions: audit.completions,
        diagnostics,
        aliases,
        operations: [],
        draftDocument: null,
        verification: null,
        // 用户能回答的问题不该变成"让模型重发一遍"（规格 §7：区分配置失败与用户取消）。
        ...(audit.questions.length > 0 ? {} : { repair: repairRequestFor(toParseErrors(audit.diagnostics), 1) })
      }
    }
  }

  /**
   * 补全之后的计划（假设**并进**信封，界面与协调器读同一份）。
   *
   * **合并而不是替换**（Fix round 1 / M6）：规划器自己声明过的那几条（"把直径 6 读作半径 3"）
   * 与审计补出来的那几条是**两批**，替换会让 `draftTools.compilePlan` 的 `payload.plan` 少掉前者
   *（UI 那边因为 `agentRuntime` 又合了一次而看不出来，所以这个缺陷一直没被用户看到）。
   */
  const mergedAssumptions = [...new Set([...(plan.assumptions ?? []), ...assumptions.map((assumption) => assumption.text)])]
  const completedPlan: PlanEnvelope = {
    ...plan,
    assumptions: mergedAssumptions.length === 0 ? undefined : mergedAssumptions,
    actions: audit.actions
  }

  const allocator = context.idAllocator ?? createIdAllocator(context.takenIds ?? context.document.primitives.map((primitive) => primitive.id))
  const workspace = (context.workspace ?? context.document.workspace) as Workspace
  let working: GeometryDocument = structuredClone(context.document)
  const operations: PlanCompileResult["operations"] = []
  const compiledActions: DraftAction[] = []

  // ---- 3/5/6. 逐笔：引用解析 → 几何校验 → 动作编译 → 推进工作文档 ----------
  for (const [index, action] of audit.actions.entries()) {
    if (action.actionId === "solid.create_segment") {
      const blockedBy = failedSegmentProducers(action.inputs.vertexNames, audit.actions.slice(0, index), compiledActions, working)
      if (blockedBy.length > 0) {
        diagnostics.push({
          ...planDiagnostic("reference_resolution", "action_blocked_by_dependency", pathFor(index), `连线依赖未建成的对象（${blockedBy.join("、")}）。先修复这些动作。`, "warning"),
          actionKey: action.actionKey,
          blockedBy
        })
        continue
      }
    }
    /**
     * 注：这里**没有**"补全之后必填字段还缺"的兜底检查 —— 那是死代码（Fix round 1 / I13）。
     * `auditPlan` 在任何错误/提问时返回 `actions: []`，而 `compilePlan` 在那时就提前返回了，
     * 所以循环里的动作必然是补全成功的。缺字段的拒绝**只发生在 `parameter_completion` 那一层**
     *（审计把 `ask_user` / `reject` / 补不出来的诊断标成那个 stage），不再有第二份判据。
     */
    const resolution = resolveReferences(action, index, working, aliases)
    diagnostics.push(...resolution.diagnostics)
    if (resolution.diagnostics.some((entry) => entry.severity === "error")) continue

    const geometry = validateGeometry(resolution.action, index, working)
    diagnostics.push(...geometry.diagnostics)
    if (geometry.diagnostics.some((entry) => entry.severity === "error")) continue

    const actionContext: ActionContext = {
      targetDocument: working,
      targetWorkspace: workspace,
      orderedSelection: [...(context.orderedSelection ?? [])],
      capabilityRevision: context.capabilityRevision ?? "plan-compiler",
      idAllocator: allocator
    }

    let compiled: ReturnType<typeof compileAction>
    try {
      compiled = compileAction(resolution.action, actionContext)
    } catch (error) {
      diagnostics.push(planDiagnostic("action_compile", "compiler_threw", pathFor(index), describeError(error)))
      continue
    }
    if (compiled.diagnostics.length > 0) {
      for (const entry of compiled.diagnostics) diagnostics.push(planDiagnostic("action_compile", entry.code, pathFor(index), entry.message))
      continue
    }

    const transaction = commitTransaction({ base: working, operations: compiled.operations })
    if (transaction.errors.length > 0) {
      diagnostics.push(planDiagnostic("action_compile", "commit_rejected", pathFor(index), transaction.errors.join("; ")))
      continue
    }
    working = transaction.document
    operations.push(...compiled.operations)
    compiledActions.push(resolution.action)
    Object.assign(aliases, compiled.aliasToId)
  }

  /**
   * **题面规范化**（2026-10-10 第二件；设计见 `promptNormalization.ts` 的模块头）。
   *
   * 计划里带着模型给的改写时，用它把"我们读不懂"的从句换成标准写法，然后**照旧走同一个解析器与
   * 核验器** —— 判据（指不回原文 / 编造点名 / 关系换弱 / 改写后仍读不出）全在 `promptNormalization`，
   * 这里只负责"换文本、接着往下走"。没有任何改写、或全被拒 ⇒ 用**原文**，行为与今天逐字相同。
   */
  const promptText = context.prompt
  const declaredNormalisations = plan.kind === "plan" ? plan.normalisations ?? [] : []
  const unreadClauses = promptText === undefined || declaredNormalisations.length === 0 ? [] : parseDiagramObligations(promptText).unverified
  const normalisation = promptText === undefined || unreadClauses.length === 0
    ? null
    : parseNormalisationReply({ clauses: declaredNormalisations }, promptText, unreadClauses)
  const effectivePrompt = normalisation === null || normalisation.accepted.length === 0 || promptText === undefined
    ? promptText
    : applyNormalisation(promptText, normalisation.accepted)
  /** 解析/核验只看归一化题面；模型改写与 span 仍走 `effectivePrompt`。 */
  const parserPrompt = effectivePrompt === undefined ? undefined : normalizeGeometryPrompt(effectivePrompt)

  diagnostics.push(...verifyExplicitCubeRequest(compiledActions, parserPrompt))
  diagnostics.push(...explicitConditionDiagnostics(parserPrompt))
  diagnostics.push(...verifyExplicitSolidRequest(working, context.document, parserPrompt))
  diagnostics.push(...validateRelations(plan, parserPrompt))
  /**
   * **原话清单的解析入口在这里收成一个**（Phase N1）：`parseObligationWithLegacy` 同时给出
   * 旧结构（核验器要吃它）与统一 IR（trace / UI / N2 要吃它），所以"解析一次、两种形状"
   * 不可能分叉。`obligations` 的判据（有 polyhedron 动作 + 有原话）一字未改。
   *
   * 这里读的是 `effectivePrompt`（原文，或规范化之后的题面）—— 两处都只有这一个来源。
   */
  const obligationParse = parserPrompt && (planHasVerifiableFigure(compiledActions) || solidDimensionGate(parserPrompt, compiledActions) || readFoldTransformations(parserPrompt).length > 0)
    ? parseObligationWithLegacy(parserPrompt, {
        spatialPointConditions: context.diagramWitnessSearch === true,
        selectedPart: context.selectedSubquestion,
        selectedScopeId: context.selectedScopeId
      })
    : null
  const obligations = obligationParse?.legacy ?? null
  const baseEntityIds = new Set(context.document?.primitives.map((primitive) => primitive.id) ?? [])
  const labelCounts = new Map<string, string[]>()
  for (const primitive of working.primitives) {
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
  let diagramVerification = obligations && (obligations.givens.length > 0 || obligations.unverified.length > 0 || readFoldTransformations(parserPrompt ?? "").length > 0)
    ? verifyDiagramObligations(obligations, plan, working, context.document, {
        obligationIR: context.diagramObligationIR === true,
        prompt: parserPrompt,
        ...(Object.keys(entityBindings).length > 0 ? { entityBindings } : {}),
        ...(context.selectedScopeId === undefined ? {} : { activeScopeId: context.selectedScopeId })
      })
    : undefined
  // Mirror draftStore's unique-premise scope inference when a multi-part exam prompt has
  // only one subquestion carrying extra geometric constraints AND the drawn figure satisfies it completely.
  if (
    diagramVerification?.status === "unverified" &&
    context.selectedScopeId === undefined &&
    context.selectedSubquestion === undefined &&
    obligations?.parts &&
    obligations.parts.length > 1 &&
    obligations.unverified.some((u) => u.sourceText === "各小问的条件")
  ) {
    const baseCount = obligations.givens.length
    const premiseParts = obligations.parts.filter(
      (part) => part.obligations.givens.length > baseCount || part.obligations.unverified.length > 0
    )
    if (premiseParts.length === 1) {
      const onlyPart = premiseParts[0]!
      const probeScopeId = `subquestion:${onlyPart.number}`
      const probeReport = verifyDiagramObligations(onlyPart.obligations, plan, working, context.document, {
        obligationIR: context.diagramObligationIR === true,
        prompt: parserPrompt,
        ...(Object.keys(entityBindings).length > 0 ? { entityBindings } : {}),
        activeScopeId: probeScopeId
      })
      if (probeReport.status === "passed") {
        diagramVerification = probeReport
      }
    }
  }
  for (const check of diagramVerification?.checks ?? []) {
    if (check.status === "failed") diagnostics.push(planDiagnostic("geometry_validation", check.code ?? "diagram_condition_failed", "envelope.actions", `${check.sourceText}：${check.reason}`))
    if (check.status === "unverified") diagnostics.push(planDiagnostic("geometry_validation", check.code ?? "diagram_condition_unverified", "envelope.actions", `${check.sourceText}：${check.reason}`, "warning"))
  }
  if (context.drawingIntentCheck === true && parserPrompt !== undefined && obligationParse !== null) {
    const derivedIntent = deriveRequiredDrawingIntent({
      prompt: parserPrompt,
      obligations: obligationParse.ir,
      selectedPart: context.selectedSubquestion
    })
    const compiledDag = compileConstructionDag(derivedIntent.nodes)
    if (!compiledDag.ok) {
      for (const diag of compiledDag.diagnostics) {
        diagnostics.push(planDiagnostic("geometry_validation", `drawing_intent_${diag.code}`, "envelope.actions", diag.reason))
      }
    } else {
      const intentAudit = auditMaterializedIntent(compiledDag.executionOrder, working, entityBindings)
      if (!intentAudit.ok) {
        for (const diag of intentAudit.diagnostics) {
          diagnostics.push(planDiagnostic("geometry_validation", `drawing_intent_${diag.code}`, "envelope.actions", diag.reason))
        }
      }
    }
  }
  diagnostics.push(...renderDegeneracyWarnings(working))
  const failed = diagnostics.some((entry) => entry.severity === "error")
  if (failed) {
    const errors = toParseErrors(diagnostics)
    return {
      plan,
      obligations: obligationParse,
      workingDocument: working,
      result: {
        ok: false,
        actions: [],
        plan: null,
        assumptions,
        questions,
        completions: audit.completions,
        diagnostics,
        aliases,
        operations: [],
        draftDocument: null,
        verification: null,
        ...(normalisation === null ? {} : { promptNormalisation: normalisation }),
        ...(diagramVerification === undefined ? {} : { diagramVerification }),
        repair: repairRequestFor(errors, 1)
      }
    }
  }

  const verification = verifyPlan(compiledActions, context.prompt)
  const derivedAssumptions = derivedCircumsphereAssumptions(compiledActions, working, aliases, [
    ...(plan.assumptions ?? []),
    ...assumptions.map((entry) => entry.text)
  ])
  const finalAssumptions = [...assumptions, ...derivedAssumptions]
  const finalMergedAssumptions = [
    ...new Set([...(completedPlan.assumptions ?? []), ...derivedAssumptions.map((entry) => entry.text)])
  ]
  const finalPlan: PlanEnvelope = {
    ...completedPlan,
    assumptions: finalMergedAssumptions.length === 0 ? undefined : finalMergedAssumptions
  }

  return {
    plan: finalPlan,
    obligations: obligationParse,
    workingDocument: working,
    result: {
      ok: true,
      actions: compiledActions,
      plan: finalPlan,
      assumptions: finalAssumptions,
      questions,
      completions: audit.completions,
      diagnostics,
      aliases,
      operations,
      draftDocument: working,
      verification,
      ...(normalisation === null ? {} : { promptNormalisation: normalisation }),
      ...(diagramVerification === undefined ? {} : { diagramVerification })
    }
  }
}
