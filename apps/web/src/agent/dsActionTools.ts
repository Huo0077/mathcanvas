import { createEmptyDocument, type Coordinate, type GeometryDocument, type Vector3 } from "@draw/dsl"
import {
  canonicalContentHash,
  isDsActionName,
  normalizeGeometryPrompt,
  type DsActionName
} from "@draw/agent-core"
import type { PlanarConic } from "@draw/geometry-kernel"
import type { DraftAction } from "@draw/scene-graph"
import { createSpeculativeCanvas } from "./speculativeCanvas"
import {
  CONSTRUCT_EQUAL_EDGE_TRIANGULAR_PRISM_PARAMETERS,
  DECLARE_ENTITY_PARAMETERS,
  parseDsActionToolCall,
  type DsActionExecutionResult,
  type DsActionRawResult,
  type DsActionReferenceDirectory,
  type DsActionSession,
  type DsActionStateSlice
} from "./dsAction/dsActionSchemas"
import { asPositiveNumber, asString } from "./dsAction/dsEquationParsers"
import type { DsActionSessionContext, DsActionSessionFlags } from "./dsAction/dsSessionContext"
import { handleQueryMeasurement } from "./dsAction/handleQueryMeasurement"
import { handleQueryAndRepair } from "./dsAction/handleQueryAndRepair"
import { handleConstructPoint } from "./dsAction/handleConstructPoint"
import { handleConstructLineAndIntersection } from "./dsAction/handleConstructLineAndIntersection"
import { handleConstructConic } from "./dsAction/handleConstructConic"
import { handleFinishCandidate } from "./dsAction/handleFinishCandidate"
import { handleConstructSolid } from "./dsAction/handleConstructSolid"
import { PLAN_SCHEMA_VERSION } from "@draw/agent-core"

export {
  DS_ACTION_TOOL_NAMES,
  IMPLEMENTED_DS_ACTION_TOOLS,
  NON_CONSTRUCTIVE_DS_ACTIONS,
  SOLID_KIND_FAMILIES,
  buildRouteSlicesAndPlan,
  buildDsActionToolSchemas,
  parseDsActionToolCall,
  type DsActionStatus,
  type DsActionToolCallParsed,
  type DsActionToolCallInvalid,
  type DsActionExecutionResult,
  type DsActionStateSlice,
  type DsActionReferenceDirectory,
  type DsActionSession
} from "./dsAction/dsActionSchemas"

export function createDsActionSession(options: {
  readonly workspace: GeometryDocument["workspace"]
  readonly baseDocument: GeometryDocument
  readonly runId?: string
  readonly problemText?: string
}): DsActionSession {
  const speculative = createSpeculativeCanvas(options.baseDocument, { runId: options.runId })
  const entities = new Map<string, { id: string; kind: string; scopeId: string; stateId: string }>()
  const explicitDeclarations = new Map<string, Set<string>>()
  const points2 = new Map<string, Coordinate>()
  const points3 = new Map<string, Vector3>()
  const pointLabelByKey = new Map<string, string>()
  const statedSubscriptPoints = new Map<string, string>()
  if (options.problemText) {
    const normalizedPromptForSubscripts = normalizeGeometryPrompt(options.problemText)
    const SUB_DIGITS = "₀₁₂₃₄₅₆₇₈₉"
    for (const m of normalizedPromptForSubscripts.matchAll(/([A-Z])([′']*)([₀-₉]+)/g)) {
      const unicodeToken = `${m[1]}${m[2]!.replace(/'/g, "′")}${m[3]}`
      const asciiDigits = [...m[3]!].map((ch) => String(SUB_DIGITS.indexOf(ch))).join("")
      const primeAscii = m[2]!.replace(/′/g, "'")
      statedSubscriptPoints.set(`${m[1]}${primeAscii}${asciiDigits}`, unicodeToken)
      statedSubscriptPoints.set(`${m[1]}${primeAscii}_${asciiDigits}`, unicodeToken)
      statedSubscriptPoints.set(`${m[1]}${primeAscii}_{${asciiDigits}}`, unicodeToken)
      statedSubscriptPoints.set(unicodeToken, unicodeToken)
    }
    for (const m of normalizedPromptForSubscripts.matchAll(/([A-Z])([′']+)/g)) {
      const unicodeToken = `${m[1]}${m[2]!.replace(/'/g, "′")}`
      const primeAscii = m[2]!.replace(/′/g, "'")
      statedSubscriptPoints.set(`${m[1]}${primeAscii}`, unicodeToken)
      statedSubscriptPoints.set(unicodeToken, unicodeToken)
    }
  }
  const canonicalizePointLabel = (raw: string): string => {
    const trimmed = raw.trim()
    const exact = statedSubscriptPoints.get(trimmed)
    if (exact) return exact
    const cleaned = trimmed.replaceAll("'", "′").replaceAll("’", "′")
    return statedSubscriptPoints.get(cleaned) ?? (/^[A-Z]′{1,2}$/.test(cleaned) ? cleaned : trimmed)
  }
  const resolvePointLabel = (key: string): string => pointLabelByKey.get(key) ?? pointLabelByKey.get(canonicalizePointLabel(key)) ?? canonicalizePointLabel(key)
  const flags: DsActionSessionFlags = {
    sawInfeasibleConicPerp: false,
    inSessionCertRejections: 0,
    lastPreCertRejectedHash: null,
    sawHigherMathQuery: false
  }
  const intersectionRecords: Array<{ branch: string; pairKey: string; id: string; label: string; pt: Coordinate }> = []
  const lines2 = new Map<string, { a: Coordinate; b: Coordinate }>()
  const conics2 = new Map<string, PlanarConic>()
  const branchPoints2 = new Map<string, Map<string, Coordinate>>()
  const branchPoints3 = new Map<string, Map<string, Vector3>>()
  const branchLines2 = new Map<string, Map<string, { a: Coordinate; b: Coordinate }>>()
  const branchConics2 = new Map<string, Map<string, PlanarConic>>()
  const sharedBranchlessActions: DraftAction[] = []
  const branchActionBuckets = new Map<string, { scopeId: string; stateId?: string; branchId: string; actions: DraftAction[] }>()
  const branchCanvases = new Map<string, ReturnType<typeof createSpeculativeCanvas>>()
  let monotonicActionSeq = 0
  const getTargetCanvas = (branchId?: string) => {
    if (!branchId) return speculative
    let canvas = branchCanvases.get(branchId)
    if (!canvas) {
      canvas = createSpeculativeCanvas(
        options.baseDocument ?? createEmptyDocument(options.workspace)
      )
      for (const act of sharedBranchlessActions) {
        canvas.applyAction(act)
      }
      branchCanvases.set(branchId, canvas)
    }
    return canvas
  }
  const symbolicDisplays = new Map<string, { symbol: "a"; displayScale: number }>()
  const pendingEdgeBoundPoints = new Map<string, {
    actionKey: string
    id: string
    label: string
    fromId: string
    toId: string
    ratio: number
    is3d: boolean
  }>()
  const relations: Array<{ kind: string; targets: string[] }> = []
  const recordedSlices: DsActionStateSlice[] = []
  const sliceHistory: Array<{
    slices: DsActionStateSlice[]
    sharedActions: DraftAction[]
    branchBuckets: Array<[string, { scopeId: string; stateId?: string; branchId: string; actions: DraftAction[] }]>
  }> = [{ slices: [], sharedActions: [], branchBuckets: [] }]
  const copyBranches = <T>(source: Map<string, Map<string, T>>) =>
    new Map([...source].map(([branch, values]) => [branch, new Map(values)]))
  const snapshotRefs = () => ({
    points2: new Map(points2), points3: new Map(points3),
    lines2: new Map(lines2), conics2: new Map(conics2),
    branchPoints2: copyBranches(branchPoints2), branchPoints3: copyBranches(branchPoints3),
    branchLines2: copyBranches(branchLines2), branchConics2: copyBranches(branchConics2)
  })
  const restoreRefs = (saved: ReturnType<typeof snapshotRefs>) => {
    const restore = <T>(target: Map<string, T>, values: Map<string, T>) => {
      target.clear()
      for (const [key, value] of values) target.set(key, value)
    }
    restore(points2, saved.points2)
    restore(points3, saved.points3)
    restore(lines2, saved.lines2)
    restore(conics2, saved.conics2)
    restore(branchPoints2, saved.branchPoints2)
    restore(branchPoints3, saved.branchPoints3)
    restore(branchLines2, saved.branchLines2)
    restore(branchConics2, saved.branchConics2)
  }
  const branchHistory = new Map<string, Array<{
    stepIndex: number
    refs: ReturnType<typeof snapshotRefs>
    slices: DsActionStateSlice[]
    buckets: Array<[string, { scopeId: string; stateId?: string; branchId: string; actions: DraftAction[] }]>
  }>>()
  const restoreBranchRefs = (saved: ReturnType<typeof snapshotRefs>, branchId: string) => {
    const restore = <T>(target: Map<string, Map<string, T>>, source: Map<string, Map<string, T>>) => {
      const values = source.get(branchId)
      if (values) target.set(branchId, new Map(values))
      else target.delete(branchId)
    }
    restore(branchPoints2, saved.branchPoints2)
    restore(branchPoints3, saved.branchPoints3)
    restore(branchLines2, saved.branchLines2)
    restore(branchConics2, saved.branchConics2)
  }
  const pointHistory: Array<ReturnType<typeof snapshotRefs>> = [snapshotRefs()]

  const branchMapGet = <T>(
    sharedMap: Map<string, T>,
    branchMaps: Map<string, Map<string, T>>,
    key: string,
    branchId?: string
  ): T | undefined => (branchId ? branchMaps.get(branchId)?.get(key) : undefined) ?? sharedMap.get(key)

  const branchMapSet = <T>(
    sharedMap: Map<string, T>,
    branchMaps: Map<string, Map<string, T>>,
    key: string,
    val: T,
    branchId?: string
  ) => {
    if (!branchId) {
      sharedMap.set(key, val)
      return
    }
    let m = branchMaps.get(branchId)
    if (!m) {
      m = new Map<string, T>()
      branchMaps.set(branchId, m)
    }
    m.set(key, val)
  }

  const readP2 = (key: string, branchId?: string) =>
    branchMapGet(points2, branchPoints2, key, branchId) ??
    branchMapGet(points2, branchPoints2, canonicalizePointLabel(key), branchId)
  const writeP2 = (key: string, val: Coordinate, branchId?: string) => {
    branchMapSet(points2, branchPoints2, key, val, branchId)
    const canon = canonicalizePointLabel(key)
    if (canon !== key) branchMapSet(points2, branchPoints2, canon, val, branchId)
  }
  const readP3 = (key: string, branchId?: string) =>
    branchMapGet(points3, branchPoints3, key, branchId) ??
    branchMapGet(points3, branchPoints3, canonicalizePointLabel(key), branchId)
  const writeP3 = (key: string, val: Vector3, branchId?: string) => {
    branchMapSet(points3, branchPoints3, key, val, branchId)
    const canon = canonicalizePointLabel(key)
    if (canon !== key) branchMapSet(points3, branchPoints3, canon, val, branchId)
  }
  const readL2 = (key: string, branchId?: string) => branchMapGet(lines2, branchLines2, key, branchId)
  const writeL2 = (key: string, val: { a: Coordinate; b: Coordinate }, branchId?: string) => branchMapSet(lines2, branchLines2, key, val, branchId)
  const readC2 = (key: string, branchId?: string) => branchMapGet(conics2, branchConics2, key, branchId)
  const writeC2 = (key: string, val: PlanarConic, branchId?: string) => branchMapSet(conics2, branchConics2, key, val, branchId)

  const upsertSlice = (slice: DsActionStateSlice) => {
    const key = `${slice.scopeId}::${slice.stateId ?? ""}::${slice.branchId ?? ""}`
    const idx = recordedSlices.findIndex(
      (s) => `${s.scopeId}::${s.stateId ?? ""}::${s.branchId ?? ""}` === key
    )
    if (idx >= 0) recordedSlices[idx] = slice
    else recordedSlices.push(slice)
  }

  const failRepairable = (action: DsActionName, blockerCode: string, repairHint: string): DsActionRawResult => {
    const snap = speculative.snapshot()
    return {
      ok: false,
      status: "repairable",
      action,
      stateChanged: false,
      candidateHash: snap.candidateHash,
      stepIndex: snap.stepIndex,
      primitiveCount: snap.primitiveCount,
      blockerCode,
      repairHint
    }
  }

  const failBlocked = (action: DsActionName, blockerCode: string, repairHint: string): DsActionRawResult => {
    const snap = speculative.snapshot()
    return {
      ok: false,
      status: "blocked",
      action,
      stateChanged: false,
      candidateHash: snap.candidateHash,
      stepIndex: snap.stepIndex,
      primitiveCount: snap.primitiveCount,
      blockerCode,
      repairHint
    }
  }

  const stageDraftAction = (
    actionName: DsActionName,
    draftAction: DraftAction,
    entityId?: string,
    position?: Coordinate,
    sliceTarget?: { readonly scopeId: string; readonly stateId?: string; readonly branchId?: string }
  ): DsActionRawResult => {
    if (!sliceTarget?.branchId && branchActionBuckets.size > 0) {
      return failBlocked(actionName, "active_branch_dependency", "finish or repair active branches before adding shared geometry")
    }
    const canvas = getTargetCanvas(sliceTarget?.branchId)
    const before = canvas.snapshot()
    const familyOfActionId = (actId: string): string =>
      actId === "planar.create_point" || actId === "solid.create_point" || actId === "dynamic.create_bound_point" || actId === "dynamic.create_face_point"
        ? "point"
        : actId === "planar.create_circle" || actId === "planar.create_conic"
          ? "conic"
          : actId === "planar.create_line" || actId === "planar.create_segment" || actId === "planar.create_ray"
            ? "line"
            : "solid"
    const draftFamily = familyOfActionId(draftAction.actionId)
    const guardedSet = new Set<DsActionName>([
      "construct_point",
      "construct_line",
      "construct_segment",
      "construct_circle",
      "construct_conic",
      "construct_perpendicular",
      "construct_parallel",
      "construct_solid"
    ])
    const sameFamilyDup = !sliceTarget?.stateId && entityId && guardedSet.has(actionName) &&
      before.actions.some((a) => {
        if (familyOfActionId(a.actionId) !== draftFamily) return false
        const inp = a.inputs as Record<string, unknown> | undefined
        return inp?.alias === entityId || inp?.label === entityId
      })
    if (sameFamilyDup) {
      if (!sliceTarget?.branchId) {
        const snapshotPts = pointHistory[Math.min(before.stepIndex, pointHistory.length - 1)]
        if (snapshotPts) restoreRefs(snapshotPts)
      }
      return failRepairable(
        actionName,
        "duplicate_entity_id",
        `Entity "${entityId}" is already materialized on the canvas. Do not recreate it; use a distinct id or call repair_entity({ target: "${entityId}" }) first to replace it.`
      )
    }
    let resolvedDraftAction = draftAction
    const draftAlias = (draftAction.inputs as Record<string, unknown> | undefined)?.alias
    if (typeof draftAlias === "string" && before.actions.some((a) => (a.inputs as Record<string, unknown> | undefined)?.alias === draftAlias)) {
      const prefix = draftFamily === "point" ? "pt" : draftFamily
      let uniqueAlias = `${prefix}_${draftAlias}`
      let suffix = 2
      while (before.actions.some((a) => (a.inputs as Record<string, unknown> | undefined)?.alias === uniqueAlias)) {
        uniqueAlias = `${prefix}_${draftAlias}_${suffix++}`
      }
      resolvedDraftAction = {
        ...draftAction,
        inputs: { ...(draftAction.inputs as Record<string, unknown>), alias: uniqueAlias }
      } as DraftAction
    }
    const step = canvas.applyAction(resolvedDraftAction)
    if (!step.ok) {
      return {
        ok: false,
        status: step.status,
        action: actionName,
        stateChanged: false,
        ...(entityId === undefined ? {} : { entity: entityId }),
        candidateHash: step.candidateHash,
        stepIndex: step.stepIndex,
        primitiveCount: step.primitiveCount,
        blockerCode: step.diagnostics[0]?.code ?? "compile_failed",
        repairHint: step.detail ?? "adjust parameters and retry"
      }
    }
    if (sliceTarget?.branchId) {
      const bKey = `${sliceTarget.scopeId}::${sliceTarget.stateId ?? ""}::${sliceTarget.branchId}`
      let bucket = branchActionBuckets.get(bKey)
      if (!bucket) {
        bucket = {
          scopeId: sliceTarget.scopeId,
          ...(sliceTarget.stateId === undefined ? {} : { stateId: sliceTarget.stateId }),
          branchId: sliceTarget.branchId,
          actions: [...sharedBranchlessActions]
        }
        branchActionBuckets.set(bKey, bucket)
      }
      bucket.actions.push(resolvedDraftAction)
      upsertSlice({
        scopeId: sliceTarget.scopeId,
        ...(sliceTarget.stateId === undefined ? {} : { stateId: sliceTarget.stateId }),
        branchId: sliceTarget.branchId,
        candidateHash: step.candidateHash,
        actions: [...bucket.actions]
      })
    } else {
      sharedBranchlessActions.push(resolvedDraftAction)
      if (sliceTarget !== undefined) {
        const curSnap = canvas.snapshot()
        upsertSlice({
          scopeId: sliceTarget.scopeId,
          ...(sliceTarget.stateId === undefined ? {} : { stateId: sliceTarget.stateId }),
          candidateHash: curSnap.candidateHash,
          actions: [...curSnap.actions]
        })
      }
    }
    if (!sliceTarget?.branchId) {
      pointHistory[step.stepIndex] = snapshotRefs()
      pointHistory.length = step.stepIndex + 1
      sliceHistory[step.stepIndex] = {
        slices: [...recordedSlices],
        sharedActions: [...sharedBranchlessActions],
        branchBuckets: [...branchActionBuckets.entries()].map(([k, v]) => [k, { ...v, actions: [...v.actions] }])
      }
      sliceHistory.length = step.stepIndex + 1
    }
    return {
      ok: true,
      status: "accepted",
      action: actionName,
      stateChanged: step.stepIndex > before.stepIndex || step.candidateHash !== before.candidateHash,
      ...(entityId === undefined ? {} : { entity: entityId }),
      ...(position === undefined ? {} : { position }),
      candidateHash: step.candidateHash,
      stepIndex: step.stepIndex,
      primitiveCount: step.primitiveCount
    }
  }

  const sessionCtx: DsActionSessionContext = {
    options,
    flags,
    speculative,
    entities,
    explicitDeclarations,
    points2,
    points3,
    pointLabelByKey,
    intersectionRecords,
    lines2,
    conics2,
    branchPoints2,
    branchPoints3,
    branchLines2,
    branchConics2,
    sharedBranchlessActions,
    branchActionBuckets,
    branchCanvases,
    symbolicDisplays,
    pendingEdgeBoundPoints,
    relations,
    recordedSlices,
    sliceHistory,
    branchHistory,
    pointHistory,
    canonicalizePointLabel,
    resolvePointLabel,
    getTargetCanvas,
    snapshotRefs,
    restoreRefs,
    restoreBranchRefs,
    readP2,
    writeP2,
    readP3,
    writeP3,
    readL2,
    writeL2,
    readC2,
    writeC2,
    upsertSlice,
    failRepairable,
    failBlocked,
    stageDraftAction
  }

  const executeRaw = (toolName: string, rawInput: unknown): DsActionRawResult => {
      const parsed = parseDsActionToolCall(toolName, rawInput)
      const branchHint =
        rawInput && typeof rawInput === "object"
          ? (asString((rawInput as Record<string, unknown>).branchId) ?? undefined)
          : undefined
      const snap = getTargetCanvas(branchHint).snapshot()
      if (!parsed.ok) {
        return {
          ok: false,
          status: parsed.status,
          action: isDsActionName(toolName) ? toolName : "declare_entity",
          stateChanged: false,
          candidateHash: snap.candidateHash,
          stepIndex: snap.stepIndex,
          primitiveCount: snap.primitiveCount,
          blockerCode: parsed.code,
          repairHint: parsed.detail
        }
      }
      const { name } = parsed
      if (name === "construct_equal_edge_triangular_prism") {
        const supplied = parsed.input
        if (Object.keys(supplied).some((key) => !(key in CONSTRUCT_EQUAL_EDGE_TRIANGULAR_PRISM_PARAMETERS.properties))) {
          return failBlocked(name, "invalid_schema", "symbolic prism accepts only its published fields")
        }
        if (!asString(supplied.id) || asPositiveNumber(supplied.displayScale) === null) {
          return failRepairable(name, "missing_required_parameter", "symbolic prism requires id and positive displayScale")
        }
      }
      const input = name === "construct_equal_edge_triangular_prism"
        ? { ...parsed.input, kind: "triangular_prism", symbol: "a" }
        : parsed.input
      const stepSeq = ++monotonicActionSeq

      if (name === "declare_entity") {
        if (Object.keys(input).some(key => !Object.hasOwn(DECLARE_ENTITY_PARAMETERS.properties, key)) ||
          ["kind", "scopeId", "stateId", "branchId"].some(key => input[key] !== undefined && !asString(input[key]))) {
          return failRepairable(name, "invalid_schema", "declare_entity only names an entity; use construct_point or another construction action to draw geometry")
        }
        const id = asString(input.id)
        if (!id) return failRepairable(name, "missing_required_parameter", "declare_entity requires non-empty id")
        entities.set(id, {
          id,
          kind: asString(input.kind) ?? "point",
          scopeId: asString(input.scopeId) ?? "shared",
          stateId: asString(input.stateId) ?? "shared"
        })
        const declarationBranch = asString(input.branchId) ?? ""
        let branchDeclarations = explicitDeclarations.get(declarationBranch)
        if (!branchDeclarations) {
          branchDeclarations = new Set<string>()
          explicitDeclarations.set(declarationBranch, branchDeclarations)
        }
        branchDeclarations.add(id)
        return { ok: true, status: "accepted", action: name, stateChanged: false, entity: id, candidateHash: snap.candidateHash, stepIndex: snap.stepIndex, primitiveCount: snap.primitiveCount }
      }

      if (name === "add_relation") {
        const kind = asString(input.kind)
        const targets = Array.isArray(input.targets) ? input.targets.filter((x): x is string => typeof x === "string") : []
        if (!kind || targets.length === 0) {
          return failRepairable(name, "missing_required_parameter", "add_relation requires kind and targets")
        }
        relations.push({ kind, targets })
        return { ok: true, status: "accepted", action: name, stateChanged: false, candidateHash: snap.candidateHash, stepIndex: snap.stepIndex, primitiveCount: snap.primitiveCount }
      }

      if (name === "choose_strategy") {
        return { ok: true, status: "accepted", action: name, stateChanged: false, candidateHash: snap.candidateHash, stepIndex: snap.stepIndex, primitiveCount: snap.primitiveCount }
      }

      if (name === "request_clarification") {
        const reason = asString(input.reason) ?? "需要进一步明确题目条件或补充信息"
        const rawQsText = Array.isArray(input.questions) ? input.questions.map((q) => String(q ?? "")).join(" ") : ""
        const combinedClarify = `${reason} ${rawQsText}`
        if (
          options.problemText &&
          !/如图|图上|图中的|附图|未给出图形|如图所示/.test(options.problemText) &&
          /是否|确认|请问|符合题意|纯文字|凸四边形|凸多边形|自行构造|翻折|验证器|核验|笔误|延长线|义务|无解|无法使|候选图|不在线段内|坐标有误|斜率/.test(combinedClarify)
        ) {
          return failRepairable(
            name,
            "clarification_unnecessary",
            "Pure-text self-contained problem: do NOT ask the user to confirm verifier messages, suspected typos, orientation, or segment-vs-line wording. Check your own construction (e.g. swap intersection selection min_y/max_y, adjust line slope, avoid duplicate circles/conics, or fix coordinates) and call finish_candidate directly."
          )
        }
        const rawQuestions = Array.isArray(input.questions)
          ? input.questions.map((q) => asString(q)).filter((q): q is string => q !== null)
          : []
        const questions = rawQuestions.length > 0 ? rawQuestions.slice(0, 4) : [reason]
        return {
          ok: true,
          status: "accepted",
          action: name,
          stateChanged: false,
          candidateHash: snap.candidateHash,
          stepIndex: snap.stepIndex,
          primitiveCount: snap.primitiveCount,
          terminated: {
            plan: {
              schemaVersion: PLAN_SCHEMA_VERSION,
              kind: "clarification",
              goal: reason.slice(0, 200),
              factIds: [],
              questions
            }
          }
        }
      }

      const dispatchArgs = { name, input, snap, stepSeq, branchHint }
      const handled =
        handleQueryMeasurement(sessionCtx, dispatchArgs) ??
        handleQueryAndRepair(sessionCtx, dispatchArgs) ??
        handleConstructPoint(sessionCtx, dispatchArgs) ??
        handleConstructLineAndIntersection(sessionCtx, dispatchArgs) ??
        handleConstructConic(sessionCtx, dispatchArgs) ??
        handleFinishCandidate(sessionCtx, dispatchArgs) ??
        handleConstructSolid(sessionCtx, dispatchArgs)
      if (handled) return handled

      return failBlocked(name, "unsupported_action", `${name} kernel execution is not implemented yet`)
  }

  const attachTelemetry = (res: DsActionRawResult, rawInput?: unknown): DsActionExecutionResult => {
    const obsKey = res.measurement
      ? `:${String(res.measurement.metric ?? res.measurement.kind ?? "")}:${JSON.stringify(res.measurement.sourceEntityIds ?? res.measurement.tangentPoint ?? "")}`
      : ""
    const failInputKey = !res.ok ? `:${canonicalContentHash(rawInput ?? null).slice(0, 12)}` : ""
    return {
      ...res,
      toolName: res.action,
      progressSignature: `${res.action}:${res.status}:${res.blockerCode ?? "none"}:${res.candidateHash}:${res.stepIndex}:${res.primitiveCount}${obsKey}${failInputKey}`
    }
  }

  const referenceDirectory = (branchId?: string): DsActionReferenceDirectory => {
    const actions = getTargetCanvas(branchId).snapshot().actions
    const points = new Set<string>()
    const lines = new Set<string>()
    const conics = new Set<string>()
    const VALID_DIR_ID = /^[\p{L}\p{N}_\u2080-\u2089\u2032'-]+$/u
    const add = (target: Set<string>, name: unknown, materialized: (key: string) => boolean) => {
      const id = asString(name)
      if (id && id.length <= 48 && VALID_DIR_ID.test(id) && materialized(id)) target.add(id)
    }
    for (const action of actions) {
      const inputs = action.inputs as Record<string, unknown>
      const names = [inputs.alias, inputs.label]
      if (
        action.actionId === "planar.create_point" ||
        action.actionId === "solid.create_point" ||
        action.actionId === "dynamic.create_bound_point" ||
        action.actionId === "dynamic.create_face_point"
      ) {
        for (const name of names) add(points, name, (key) => readP2(key, branchId) !== undefined || readP3(key, branchId) !== undefined)
      } else if (action.actionId === "planar.create_line" || action.actionId === "planar.create_segment") {
        for (const name of names) add(lines, name, (key) => readL2(key, branchId) !== undefined)
      } else if (action.actionId === "planar.create_conic" || action.actionId === "planar.create_circle" || action.actionId === "function.create_graph") {
        for (const name of names) add(conics, name, (key) => readC2(key, branchId) !== undefined || action.actionId === "function.create_graph")
      }
      if (action.actionId === "solid.create_face" || action.actionId === "solid.create_prism" || action.actionId === "solid.create_polyhedron") {
        for (const vertex of Array.isArray(inputs.vertexNames) ? inputs.vertexNames : []) {
          add(points, vertex, (key) => readP3(key, branchId) !== undefined)
        }
      }
    }
    const max = 24
    let remaining = 32
    const take = (values: string[]) => {
      const selected = values.slice(0, Math.min(max, remaining))
      remaining -= selected.length
      return selected
    }
    const sorted = (values: Set<string>) => [...values].sort()
    const materialized = new Set([...points, ...lines, ...conics])
    const visibleDeclarations = [...(explicitDeclarations.get("") ?? []), ...(branchId ? explicitDeclarations.get(branchId) ?? [] : [])]
    const declared = sorted(new Set(visibleDeclarations.filter((name) => !materialized.has(name) && name.length <= 48 && VALID_DIR_ID.test(name))))
    const pointIds = sorted(points), lineIds = sorted(lines), conicIds = sorted(conics)
    const materializedPoints = take(pointIds)
    const materializedLines = take(lineIds)
    const materializedConics = take(conicIds)
    const declaredOnly = take(declared)
    return { materializedPoints, materializedLines, materializedConics, declaredOnly,
      truncated: pointIds.length > materializedPoints.length || lineIds.length > materializedLines.length ||
        conicIds.length > materializedConics.length || declared.length > declaredOnly.length }
  }

  return {
    referenceDirectory,
    currentSnapshot: () => speculative.snapshot(),
    stateSlices: () => [...recordedSlices],
    execute(toolName, rawInput) {
      const before = snapshotRefs()
      const branchId = rawInput && typeof rawInput === "object" && !Array.isArray(rawInput)
        ? asString((rawInput as Record<string, unknown>).branchId) : null
      const targetCanvas = getTargetCanvas(branchId ?? undefined)
      const beforeCanvasStep = targetCanvas.snapshot().stepIndex
      const beforeBranchStep = branchId ? beforeCanvasStep : null
      const beforeBranchSlices = branchId ? recordedSlices.filter((slice) => slice.branchId === branchId).map((slice) => ({ ...slice, actions: [...slice.actions] })) : []
      const beforeBranchBuckets = branchId ? [...branchActionBuckets.entries()]
        .filter(([key]) => key.endsWith(`::${branchId}`))
        .map(([key, bucket]): [string, typeof bucket] => [key, { ...bucket, actions: [...bucket.actions] }]) : []
      const beforePointHistoryLen = pointHistory.length
      const beforeSliceHistoryLen = sliceHistory.length
      const beforeRecordedSlices = recordedSlices.map((slice) => ({ ...slice, actions: [...slice.actions] }))
      const beforeSharedActions = [...sharedBranchlessActions]
      const beforeSeq = monotonicActionSeq
      const result = executeRaw(toolName, rawInput)
      if (!result.ok || !result.stateChanged) {
        monotonicActionSeq = beforeSeq
      }
      if (!result.ok) {
        const afterCanvasStep = targetCanvas.snapshot().stepIndex
        if (afterCanvasStep > beforeCanvasStep) {
          targetCanvas.rollback(afterCanvasStep - beforeCanvasStep)
        }
        pointHistory.length = beforePointHistoryLen
        sliceHistory.length = beforeSliceHistoryLen
        recordedSlices.splice(0, recordedSlices.length, ...beforeRecordedSlices)
        sharedBranchlessActions.splice(0, sharedBranchlessActions.length, ...beforeSharedActions)
        restoreRefs(before)
      }
      else if (branchId && beforeBranchStep !== null && result.stateChanged && toolName !== "repair_entity" && toolName !== "repair_constraint") {
        let history = branchHistory.get(branchId)
        if (!history) { history = []; branchHistory.set(branchId, history) }
        history.push({ stepIndex: beforeBranchStep, refs: before, slices: beforeBranchSlices, buckets: beforeBranchBuckets })
      }
      return attachTelemetry(result, rawInput)
    }
  }
}
