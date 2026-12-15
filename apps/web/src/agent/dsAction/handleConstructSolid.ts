/**
 * 三维实体、底面、面片、翻折态与外接/内切球动作处理器（含 2D 工作区防误用 construct_base 守卫）。
 */
import { createEmptyDocument, type Vector3 } from "@draw/dsl"
import {
  PLAN_SCHEMA_VERSION,
  compilePlan,
  foldPointAboutHinge,
  solveConstraint3d,
  type DsActionName
} from "@draw/agent-core"
import {
  canonicalPointName,
  distanceVector3,
  isPointName,
  planeFromPoints,
  solveInsphere3
} from "@draw/geometry-kernel"
import { solidTopology3, type DraftAction } from "@draw/scene-graph"
import { CONSTRUCT_CIRCUMSPHERE_PARAMETERS, type DsActionRawResult } from "./dsActionSchemas"
import { type DsActionDispatchArgs, type DsActionSessionContext } from "./dsSessionContext"
import { asString, asFiniteNumber, asPositiveNumber, asStringList } from "./dsEquationParsers"
import { findMatchingFaceInDoc } from "./dsPromptMaterialization"
import {
  computeCircumsphereFromVerts,
  hostVerticesOfAction,
  hasEqualEdgeSymbolA,
  hasRightTriangularPrismSource,
  readOriginVector3,
  resolveBasePolygonFromParams,
  solveMaxInscribedBall3
} from "./dsSolidGeometryHelpers"
import { resolveConstructSolidRequest } from "./dsSolidResolver"

function executeHostInsphere(
  ctx: DsActionSessionContext,
  actionName: DsActionName,
  requestedSolidId: string | undefined,
  id: string,
  label: string,
  actionKey: string,
  sliceTarget: { readonly scopeId: string; readonly stateId?: string; readonly branchId?: string }
): DsActionRawResult {
  const { speculative, getTargetCanvas, writeP3, upsertSlice, failRepairable, failBlocked, stageDraftAction } = ctx
  const canvas = getTargetCanvas(sliceTarget.branchId)
  const snapActions = canvas.snapshot().actions
  const solidActions = snapActions.filter((action) =>
    action.actionId === "solid.create_polyhedron" ||
    action.actionId === "solid.create_prism" ||
    action.actionId === "solid.create_template" ||
    action.actionId === "solid.create_round_frustum"
  )
  const hostAction = requestedSolidId
    ? solidActions.find((action) => action.inputs.alias === requestedSolidId || action.inputs.label === requestedSolidId)
    : solidActions.at(-1)
  if (!hostAction || typeof hostAction.inputs.alias !== "string") {
    return solidActions.length === 0 && !requestedSolidId
      ? failRepairable(actionName, "missing_required_parameter", "construct a solid before requesting its inscribed sphere")
      : failBlocked(actionName, "missing_host", `inscribed sphere host "${requestedSolidId ?? ""}" must be an existing staged solid`)
  }
  const resolvedAlias = hostAction.inputs.alias
  if (hostAction.actionId === "solid.create_template") {
    const template = asString(hostAction.inputs.template)
    const r = asPositiveNumber(hostAction.inputs.radius)
    const h = asPositiveNumber(hostAction.inputs.height)
    const origin = readOriginVector3(hostAction.inputs.origin)
    if (r === null || h === null) {
      return failBlocked(actionName, "missing_host", "solid template lacks valid radius and height")
    }
    if (template === "cylinder" || template === "cone") {
      const radius = template === "cylinder" ? Math.min(r, h * 0.5) : (r * h) / (r + Math.hypot(r, h))
      const center = { x: origin.x, y: origin.y, z: origin.z + (template === "cylinder" ? h * 0.5 : radius) }
      const staged = stageDraftAction(actionName, {
        actionId: "solid.create_sphere", actionKey, factIds: [],
        inputs: { alias: id, label, center, radius }
      } as unknown as DraftAction, id, undefined, sliceTarget)
      if (staged.ok) {
        writeP3(id, center, sliceTarget.branchId)
        writeP3(label, center, sliceTarget.branchId)
        if (!sliceTarget.branchId && !sliceTarget.stateId) {
          const curSnap = speculative.snapshot()
          upsertSlice({ scopeId: sliceTarget.scopeId, candidateHash: curSnap.candidateHash, actions: [...curSnap.actions] })
        }
      }
      return staged.ok ? { ...staged, measurement: { center, radius, exactInsphere: false } } : staged
    }
  }
  const compiled = compilePlan({
    schemaVersion: PLAN_SCHEMA_VERSION,
    kind: "plan",
    goal: "insphere host compilation",
    factIds: [],
    actions: [...snapActions]
  }, {
    document: createEmptyDocument("geometry3d"),
    conversationId: "ds-insphere-host",
    documentGeneration: 0,
    workspace: "geometry3d"
  })
  const doc = compiled.ok && compiled.draftDocument ? compiled.draftDocument : null
  const primMap = new Map((doc?.primitives ?? []).map((p) => [p.id, p]))
  const hostEntityId = compiled.aliases[resolvedAlias]
  const hostLabel = asString(hostAction.inputs.label) ?? resolvedAlias
  const hostPrim =
    (hostEntityId ? primMap.get(hostEntityId) : undefined)
    ?? doc?.primitives.find((p) => p.type === "polyhedron3" && (p.label === hostLabel || p.id === resolvedAlias))
    ?? doc?.primitives.find((p) => p.label === hostLabel || p.id === resolvedAlias)
  const topo = hostPrim ? solidTopology3(hostPrim, primMap) : null
  if (!topo) {
    return failBlocked(actionName, "missing_host", "cannot extract boundary of staged host solid for insphere")
  }
  const exact = solveInsphere3(topo)
  if (exact.status === "exact") {
    const staged = stageDraftAction(actionName, {
      actionId: "derived.create_insphere",
      actionKey,
      factIds: [],
      inputs: { alias: id, label, solidId: { scope: "draft", alias: resolvedAlias } }
    } as unknown as DraftAction, id, undefined, sliceTarget)
    if (staged.ok) {
      writeP3(id, exact.value.center, sliceTarget.branchId)
      writeP3(label, exact.value.center, sliceTarget.branchId)
      if (!sliceTarget.branchId && !sliceTarget.stateId) {
        const curSnap = speculative.snapshot()
        upsertSlice({ scopeId: sliceTarget.scopeId, candidateHash: curSnap.candidateHash, actions: [...curSnap.actions] })
      }
    }
    return staged.ok ? { ...staged, measurement: { center: exact.value.center, radius: exact.value.radius, exactInsphere: true } } : staged
  }
  const maxBall = solveMaxInscribedBall3(topo)
  if (!maxBall) {
    return failBlocked(actionName, "infeasible", "host solid cannot hold a non-degenerate inscribed sphere")
  }
  const staged = stageDraftAction(actionName, {
    actionId: "solid.create_sphere",
    actionKey,
    factIds: [],
    inputs: { alias: id, label, center: maxBall.center, radius: maxBall.radius }
  } as unknown as DraftAction, id, undefined, sliceTarget)
  if (staged.ok) {
    writeP3(id, maxBall.center, sliceTarget.branchId)
    writeP3(label, maxBall.center, sliceTarget.branchId)
    if (!sliceTarget.branchId && !sliceTarget.stateId) {
      const curSnap = speculative.snapshot()
      upsertSlice({ scopeId: sliceTarget.scopeId, candidateHash: curSnap.candidateHash, actions: [...curSnap.actions] })
    }
  }
  return staged.ok ? { ...staged, measurement: { center: maxBall.center, radius: maxBall.radius, exactInsphere: false } } : staged
}

export function handleConstructSolid(
  ctx: DsActionSessionContext,
  args: DsActionDispatchArgs
): DsActionRawResult | null {
  const {
    options,
    speculative,
    points2,
    points3,
    symbolicDisplays,
    pointHistory,
    canonicalizePointLabel,
    getTargetCanvas,
    readP2,
    writeP2,
    readP3,
    writeP3,
    upsertSlice,
    failRepairable,
    failBlocked,
    stageDraftAction
  } = ctx
  const { name, input, snap, stepSeq } = args

  if (name === "construct_solid" || name === "construct_equal_edge_triangular_prism") {
    const symbol = asString(input.symbol)
    const text = options.problemText ?? ""
    if (symbol === null && input.displayScale === undefined && asString(input.kind ?? input.shape) === "triangular_prism" && hasEqualEdgeSymbolA(text)) {
      return failBlocked(name, "symbol_source_required", "this prompt gives a symbolic edge length; provide symbol and displayScale instead of invented dimensions")
    }
    let normalizedInput: Record<string, unknown> = input
    if (symbol !== null || input.displayScale !== undefined) {
      const positiveSource = /\ba\s*>\s*0\b/i.test(text) || hasEqualEdgeSymbolA(text)
      const equalEdgeSource = hasEqualEdgeSymbolA(text)
      if (symbol !== "a" || !positiveSource || !equalEdgeSource) {
        return failBlocked(name, "symbol_source_missing", "symbolic display needs a confirmed source with positive edge parameter a")
      }
      if (!hasRightTriangularPrismSource(text)) {
        return failBlocked(name, "symbolic_prism_shape_mismatch", "a right triangular prism requires an affirmative rightness condition in the prompt")
      }
      const scale = asPositiveNumber(input.displayScale)
      if (scale === null || !Number.isFinite(scale) || scale > 1e6 || input.height !== undefined || input.sideLength !== undefined || input.ab !== undefined || input.ac !== undefined || input.bc !== undefined) {
        return failBlocked(name, "invalid_symbolic_scale", "provide a finite positive displayScale only; no contradictory numeric dimensions")
      }
      if (asString(input.kind ?? input.shape) !== "triangular_prism") {
        return failBlocked(name, "unsupported_symbolic_kind", "symbolic equal-edge display currently supports triangular_prism")
      }
      normalizedInput = { ...input, sideLength: scale, height: scale }
    }
    const solidInput = Array.isArray(normalizedInput.vertexNames)
      ? {
          ...normalizedInput,
          vertexNames: normalizedInput.vertexNames.map((v) => (typeof v === "string" ? canonicalizePointLabel(v) : v))
        }
      : normalizedInput
    const resolved = resolveConstructSolidRequest(solidInput, points3, options.problemText)
    if (!resolved.ok) {
      return resolved.status === "blocked"
        ? failBlocked(name, resolved.blockerCode, resolved.repairHint)
        : failRepairable(name, resolved.blockerCode, resolved.repairHint)
    }
    const id = asString(input.id ?? input.output) ?? `SOLID_${stepSeq}`
    const label = asString(input.label) ?? id
    const scopeId = asString(input.scopeId) ?? "shared"
    const explicitStateId = asString(input.stateId) ?? undefined
    const branchId = asString(input.branchId) ?? undefined
    const sliceTarget = {
      scopeId,
      ...(explicitStateId === undefined ? {} : { stateId: explicitStateId }),
      ...(branchId === undefined ? {} : { branchId })
    }
    if (resolved.mode === "insphere") {
      return executeHostInsphere(ctx, name, resolved.solidId, id, label, `ds-act-${stepSeq}`, sliceTarget)
    }
    if (resolved.mode === "template") {
      const stagedTemplate = stageDraftAction(
        name,
        {
          actionId: resolved.actionId,
          actionKey: `ds-act-${stepSeq}`,
          factIds: [],
          inputs: { alias: id, label, ...resolved.inputs }
        } as unknown as DraftAction,
        id,
        undefined,
        sliceTarget
      )
      if (stagedTemplate.ok && !branchId && !explicitStateId) {
        const curSnap = speculative.snapshot()
        upsertSlice({
          scopeId,
          candidateHash: curSnap.candidateHash,
          actions: [...curSnap.actions]
        })
      }
      return stagedTemplate
    }
    const summarizeSolidMetrics = (registry: Record<string, Vector3>): { edgeLengths: Record<string, number>; perpendicularPairs: string[] } | undefined => {
      const keys = Object.keys(registry)
      if (keys.length < 3 || keys.length > 5) return undefined
      const edgeLengths: Record<string, number> = {}
      for (let i = 0; i < keys.length; i += 1) {
        for (let j = i + 1; j < keys.length; j += 1) {
          const a = keys[i]!, b = keys[j]!
          edgeLengths[`${a}${b}`] = Number(distanceVector3(registry[a]!, registry[b]!).toFixed(6))
        }
      }
      const perpendicularPairs: string[] = []
      const pairs: Array<[string, string, Vector3]> = []
      for (let i = 0; i < keys.length; i += 1) {
        for (let j = i + 1; j < keys.length; j += 1) {
          const a = keys[i]!, b = keys[j]!
          const pA = registry[a]!, pB = registry[b]!
          pairs.push([a, b, { x: pB.x - pA.x, y: pB.y - pA.y, z: pB.z - pA.z }])
        }
      }
      for (let i = 0; i < pairs.length; i += 1) {
        for (let j = i + 1; j < pairs.length; j += 1) {
          const [a1, b1, u] = pairs[i]!
          const [a2, b2, v] = pairs[j]!
          const uLen = Math.hypot(u.x, u.y, u.z)
          const vLen = Math.hypot(v.x, v.y, v.z)
          if (uLen > 1e-9 && vLen > 1e-9 && Math.abs(u.x * v.x + u.y * v.y + u.z * v.z) / (uLen * vLen) <= 1e-4) {
            perpendicularPairs.push(`${a1}${b1}⊥${a2}${b2}`)
          }
        }
      }
      return { edgeLengths, perpendicularPairs }
    }
    if (resolved.mode === "polyhedron") {
      for (const [vn, pt] of Object.entries(resolved.pointRegistry)) {
        points3.set(vn, pt)
      }
      const stagedPoly = stageDraftAction(
        name,
        {
          actionId: "solid.create_polyhedron",
          actionKey: `ds-act-${stepSeq}`,
          factIds: [],
          inputs: {
            alias: id,
            label,
            vertices: resolved.vertices,
            vertexNames: resolved.vertexNames,
            faces: resolved.faces
          }
        } as DraftAction,
        id,
        undefined,
        sliceTarget
      )
      if (!stagedPoly.ok) {
        const rollbackSnap = pointHistory[Math.min(snap.stepIndex, pointHistory.length - 1)]!
        points3.clear()
        for (const [k, v] of rollbackSnap.points3) points3.set(k, v)
      } else if (!branchId && !explicitStateId) {
        const curSnap = speculative.snapshot()
        upsertSlice({
          scopeId,
          candidateHash: curSnap.candidateHash,
          actions: [...curSnap.actions]
        })
      }
      const metrics = summarizeSolidMetrics(resolved.pointRegistry)
      return stagedPoly.ok
        ? { ...stagedPoly, measurement: { vertices: resolved.pointRegistry, ...(metrics ?? {}) } }
        : stagedPoly
    }
    const solved = solveConstraint3d(resolved.request)
    if (solved.status !== "solved" || !solved.topologyValid || !solved.vertices || !solved.faceRings) {
      let detail = solved.reason ?? "solid parameters are infeasible or degenerate"
      if (resolved.request.kind === "tetrahedron" && resolved.request.names) {
        const [v0, v1, v2, v3] = resolved.request.names
        const { ab, ac, bc, pa, pb, pc } = resolved.request
        const triCheck = (e1: number, n1: string, e2: number, n2: string, e3: number, n3: string, fName: string) => {
          if (e1 + e2 <= e3 + 1e-9) {
            return `面 ${fName} (${n1}=${Number(e1.toFixed(4))}, ${n2}=${Number(e2.toFixed(4))}, ${n3}=${Number(e3.toFixed(4))}) 不满足三角形不等式：${n1}+${n2}<= ${n3}，需满足 |${n3}-${n2}|=${Number(Math.abs(e3 - e2).toFixed(4))} < ${n1} < ${Number((e3 + e2).toFixed(4))}`
          }
          if (e1 + e3 <= e2 + 1e-9) {
            return `面 ${fName} (${n1}=${Number(e1.toFixed(4))}, ${n2}=${Number(e2.toFixed(4))}, ${n3}=${Number(e3.toFixed(4))}) 不满足三角形不等式：${n1}+${n3}<= ${n2}，需满足 |${n2}-${n1}|=${Number(Math.abs(e2 - e1).toFixed(4))} < ${n3} < ${Number((e2 + e1).toFixed(4))}`
          }
          if (e2 + e3 <= e1 + 1e-9) {
            return `面 ${fName} (${n1}=${Number(e1.toFixed(4))}, ${n2}=${Number(e2.toFixed(4))}, ${n3}=${Number(e3.toFixed(4))}) 不满足三角形不等式：${n2}+${n3}<= ${n1}，需满足 |${n1}-${n2}|=${Number(Math.abs(e1 - e2).toFixed(4))} < ${n3} < ${Number((e1 + e2).toFixed(4))}`
          }
          return null
        }
        const faceFail =
          triCheck(ab, `${v1}${v2}`, ac, `${v1}${v3}`, bc, `${v2}${v3}`, `${v1}${v2}${v3}`) ??
          triCheck(pa, `${v0}${v1}`, pb, `${v0}${v2}`, ab, `${v1}${v2}`, `${v0}${v1}${v2}`) ??
          triCheck(pa, `${v0}${v1}`, pc, `${v0}${v3}`, ac, `${v1}${v3}`, `${v0}${v1}${v3}`) ??
          triCheck(pb, `${v0}${v2}`, pc, `${v0}${v3}`, bc, `${v2}${v3}`, `${v0}${v2}${v3}`)
        let intervalNote = ""
        if (faceFail) {
          intervalNote = `；${faceFail}`
        } else {
          // Exact 3D circle feasibility bounds for |v0-v2| (pb) given base (ab,ac,bc) and (pa,pc)
          const x3 = (ac * ac + ab * ab - bc * bc) / (2 * ab)
          const y3Sq = ac * ac - x3 * x3
          if (y3Sq > 1e-12) {
            const y3 = Math.sqrt(y3Sq)
            // Axis u along v1->v3, in-plane perpendicular w toward v2
            const uX = x3 / ac, uY = y3 / ac
            const wX = uY
            const projP = (pa * pa + ac * ac - pc * pc) / (2 * ac)
            const rSq = pa * pa - projP * projP
            if (rSq > 1e-12) {
              const r = Math.sqrt(rSq)
              const bProjU = ab * uX
              const bProjW = Math.abs(ab * wX)
              const du = projP - bProjU
              const pbMin = Math.sqrt(du * du + (bProjW - r) * (bProjW - r))
              const pbMax = Math.sqrt(du * du + (bProjW + r) * (bProjW + r))
              const pbPerp = Math.sqrt(du * du + bProjW * bProjW + r * r)
              intervalNote = `；固定其余 5 棱 (${v1}${v2}=${Number(ab.toFixed(4))}, ${v1}${v3}=${Number(ac.toFixed(4))}, ${v2}${v3}=${Number(bc.toFixed(4))}, ${v0}${v1}=${Number(pa.toFixed(4))}, ${v0}${v3}=${Number(pc.toFixed(4))}) 时，pb=|${v0}${v2}| 的可行开区间为 (${Number(pbMin.toFixed(4))}, ${Number(pbMax.toFixed(4))})（面 ${v0}${v1}${v3}⊥面 ${v1}${v2}${v3} 时 pb=${Number(pbPerp.toFixed(4))}），当前传入 pb=${Number(pb.toFixed(4))}`
            }
          }
        }
        detail += `${intervalNote} (vertexNames=[${v0},${v1},${v2},${v3}] maps to pa=|${v0}${v1}|, pb=|${v0}${v2}|, pc=|${v0}${v3}|, ab=|${v1}${v2}|, ac=|${v1}${v3}|, bc=|${v2}${v3}|; or construct 4 non-coplanar 3D points with construct_point and call construct_solid without edge lengths)`
      }
      return solved.status === "infeasible" || solved.status === "degenerate"
        ? failBlocked(name, solved.status, detail)
        : failRepairable(name, solved.status, detail)
    }
    const vertexNames = Object.keys(solved.pointRegistry)
    const vertices = vertexNames.map((vn) => solved.pointRegistry[vn]!)
    const nameToIdx = new Map(vertexNames.map((vn, idx) => [vn, idx]))
    const faces = solved.namedFaceRings
      ? solved.namedFaceRings.map((ring) => ring.map((vn) => nameToIdx.get(vn)!))
      : solved.faceRings
    for (const [vn, pt] of Object.entries(solved.pointRegistry)) {
      points3.set(vn, pt)
    }
    const staged = stageDraftAction(
      name,
      resolved.request.kind === "prism"
        ? {
            actionId: "solid.create_prism",
            actionKey: `ds-act-${stepSeq}`,
            factIds: [],
            inputs: {
              alias: id, label,
              basePolygon: resolved.request.baseVertices.map((v) => v.point),
              vector: {
                x: solved.pointRegistry[resolved.request.topLabels[0]!]!.x - resolved.request.baseVertices[0]!.point.x,
                y: solved.pointRegistry[resolved.request.topLabels[0]!]!.y - resolved.request.baseVertices[0]!.point.y,
                z: solved.pointRegistry[resolved.request.topLabels[0]!]!.z - resolved.request.baseVertices[0]!.point.z
              },
              vertexNames: [...resolved.request.baseVertices.map((v) => v.name), ...resolved.request.topLabels]
            }
          } as DraftAction
        : {
            actionId: "solid.create_polyhedron",
            actionKey: `ds-act-${stepSeq}`,
            factIds: [],
            inputs: { alias: id, label, vertices, vertexNames, faces }
          } as DraftAction,
      id,
      undefined,
      sliceTarget
    )
    if (staged.ok && symbol === "a") symbolicDisplays.set(`ds-act-${stepSeq}`, { symbol: "a", displayScale: Number(input.displayScale) })
    if (!staged.ok) {
      const rollbackSnap = pointHistory[Math.min(snap.stepIndex, pointHistory.length - 1)]!
      points3.clear()
      for (const [k, v] of rollbackSnap.points3) points3.set(k, v)
    } else if (!branchId && !explicitStateId) {
      const curSnap = speculative.snapshot()
      upsertSlice({
        scopeId,
        candidateHash: curSnap.candidateHash,
        actions: [...curSnap.actions]
      })
    }
    const metrics = summarizeSolidMetrics(solved.pointRegistry)
    return staged.ok ? { ...staged, measurement: { vertices: solved.pointRegistry, ...(metrics ?? {}) } } : staged
  }

  if (name === "construct_circumsphere") {
    const unknownField = Object.keys(input).find((field) => !(field in CONSTRUCT_CIRCUMSPHERE_PARAMETERS.properties))
    if (unknownField) return failBlocked(name, "invalid_schema", "circumsphere accepts only solidId, mode, id, output, label and slice identifiers")
    const scopeId = asString(input.scopeId) ?? "shared"
    const stateId = asString(input.stateId) ?? undefined
    const branchId = asString(input.branchId) ?? undefined
    const id = asString(input.id ?? input.output) ?? `SPHERE_${stepSeq}`
    const label = asString(input.label) ?? id
    const mode = asString(input.mode)?.toLowerCase() ?? "circumsphere"
    if (mode === "insphere") {
      return executeHostInsphere(ctx, name, asString(input.solidId) ?? undefined, id, label, `ds-act-${stepSeq}`, {
        scopeId,
        ...(stateId === undefined ? {} : { stateId }),
        ...(branchId === undefined ? {} : { branchId })
      })
    }
    const canvas = getTargetCanvas(branchId)
    const hostActions = canvas.snapshot().actions.filter((action) =>
      action.actionId === "solid.create_polyhedron" ||
      action.actionId === "solid.create_prism" ||
      action.actionId === "solid.create_template"
    )
    const requestedSolidId = asString(input.solidId)
    const hostAction = requestedSolidId
      ? hostActions.find((action) => action.inputs.alias === requestedSolidId || action.inputs.label === requestedSolidId)
      : hostActions.at(-1)
    const resolvedSolidId = hostAction && typeof hostAction.inputs.alias === "string"
      ? hostAction.inputs.alias
      : null
    if (!resolvedSolidId) {
      if (hostActions.length === 0 && !requestedSolidId && points3.size >= 4) {
        const circ = computeCircumsphereFromVerts([...points3.values()])
        if (circ) {
          const stagedSphere = stageDraftAction(name, {
            actionId: "solid.create_sphere",
            actionKey: `ds-act-${stepSeq}`,
            factIds: [],
            inputs: { alias: id, label, center: circ.center, radius: circ.radius }
          } as unknown as DraftAction, id, undefined, {
            scopeId,
            ...(stateId === undefined ? {} : { stateId }),
            ...(branchId === undefined ? {} : { branchId })
          })
          if (stagedSphere.ok) {
            writeP3(id, circ.center, branchId)
            writeP3(label, circ.center, branchId)
          }
          return stagedSphere.ok ? { ...stagedSphere, measurement: circ } : stagedSphere
        }
      }
      return hostActions.length === 0 && !requestedSolidId
        ? failRepairable(name, "missing_required_parameter", "construct a solid (polyhedron, prism, cone, cylinder) or 4 non-coplanar 3D points before construct_circumsphere")
        : failBlocked(name, "missing_host", "circumsphere host must be an existing staged solid")
    }
    if (hostAction?.actionId === "solid.create_template") {
      const template = asString(hostAction.inputs.template)
      const origin = readOriginVector3(hostAction.inputs.origin)
      let circ: { center: Vector3; radius: number } | null = null
      if (template === "cone" || template === "cylinder") {
        const r = asPositiveNumber(hostAction.inputs.radius)
        const h = asPositiveNumber(hostAction.inputs.height)
        if (r !== null && h !== null) {
          if (template === "cone") {
            const R = (h * h + r * r) / (2 * h)
            circ = { center: { x: origin.x, y: origin.y, z: origin.z + h - R }, radius: R }
          } else {
            const R = Math.hypot(r, h * 0.5)
            circ = { center: { x: origin.x, y: origin.y, z: origin.z + h * 0.5 }, radius: R }
          }
        }
      } else if (template === "cube" && hostAction.inputs.size && typeof hostAction.inputs.size === "object") {
        const sz = hostAction.inputs.size as { x?: unknown; y?: unknown; z?: unknown }
        const sx = asPositiveNumber(sz.x)
        const sy = asPositiveNumber(sz.y)
        const szz = asPositiveNumber(sz.z)
        if (sx !== null && sy !== null && szz !== null) {
          circ = { center: origin, radius: 0.5 * Math.hypot(sx, sy, szz) }
        }
      }
      if (!circ) {
        return failBlocked(name, "missing_host", `cannot compute circumsphere for solid template "${template ?? "unknown"}"`)
      }
      const stagedSphere = stageDraftAction(name, {
        actionId: "solid.create_sphere",
        actionKey: `ds-act-${stepSeq}`,
        factIds: [],
        inputs: { alias: id, label, center: circ.center, radius: circ.radius }
      } as unknown as DraftAction, id, undefined, {
        scopeId,
        ...(stateId === undefined ? {} : { stateId }),
        ...(branchId === undefined ? {} : { branchId })
      })
      if (stagedSphere.ok) {
        writeP3(id, circ.center, branchId)
        writeP3(label, circ.center, branchId)
        if (!branchId && !stateId) {
          const curSnap = speculative.snapshot()
          upsertSlice({ scopeId, candidateHash: curSnap.candidateHash, actions: [...curSnap.actions] })
        }
      }
      return stagedSphere.ok ? { ...stagedSphere, measurement: circ } : stagedSphere
    }
    const hostCirc = computeCircumsphereFromVerts(hostVerticesOfAction(hostAction))
    const stagedCircum = stageDraftAction(name, {
      actionId: "derived.create_circumsphere", actionKey: `ds-act-${stepSeq}`, factIds: [],
      inputs: { alias: id, label, solidId: { scope: "draft", alias: resolvedSolidId } }
    } as unknown as DraftAction, id, undefined, { scopeId,
      ...(stateId === undefined ? {} : { stateId }), ...(branchId === undefined ? {} : { branchId }) })
    if (stagedCircum.ok && hostCirc) {
      writeP3(id, hostCirc.center, branchId)
      writeP3(label, hostCirc.center, branchId)
    }
    return stagedCircum.ok && hostCirc ? { ...stagedCircum, measurement: hostCirc } : stagedCircum
  }

  if (name === "construct_base") {
    if (options.workspace === "conics") {
      return failRepairable(
        name,
        "workspace_mismatch",
        "This is a 2D planar scene (conics); construct_base creates a 3D face3 and is 3D-only. Use construct_point(id, x, y), construct_segment(from, to), and construct_circle(center, radius) in 2D instead."
      )
    }
    const shape = asString(input.shape ?? input.kind)?.toLowerCase() ?? "rectangle"
    const mappedKind = shape === "triangle" ? "triangular_prism" : shape
    const scopeId = asString(input.scopeId) ?? "shared"
    const problemHasFold = typeof options.problemText === "string" && /(?:翻折|折叠|折起|翻起)/.test(options.problemText)
    const stateId = asString(input.stateId) ?? (problemHasFold ? "before_fold" : undefined)
    const branchId = asString(input.branchId) ?? undefined
    const base = resolveBasePolygonFromParams(mappedKind, input, points3, options.problemText)
    if (!base.ok) {
      return base.status === "blocked"
        ? failBlocked(name, base.blockerCode, base.repairHint)
        : failRepairable(name, base.blockerCode, base.repairHint)
    }
    const rawNames = asStringList(input.vertexNames)
    const baseVertices = rawNames && rawNames.length === base.baseVertices.length
      ? base.baseVertices.map((bv, idx) => ({ name: rawNames[idx]!, point: bv.point }))
      : base.baseVertices
    const id = asString(input.id ?? input.output) ?? `BASE_${stepSeq}`
    const label = asString(input.label) ?? id
    for (const bv of baseVertices) {
      writeP3(bv.name, bv.point, branchId)
      writeP2(bv.name, { x: bv.point.x, y: bv.point.y }, branchId)
    }
    const staged = stageDraftAction(
      name,
      {
        actionId: "solid.create_face",
        actionKey: `ds-act-${stepSeq}`,
        factIds: [],
        inputs: {
          alias: id,
          label,
          vertices: baseVertices.map((bv) => bv.point),
          vertexNames: baseVertices.map((bv) => bv.name)
        }
      } as DraftAction,
      id,
      undefined,
      { scopeId, stateId, ...(branchId === undefined ? {} : { branchId }) }
    )
    if (!staged.ok) {
      const rollbackSnap = pointHistory[Math.min(snap.stepIndex, pointHistory.length - 1)]!
      points3.clear()
      for (const [k, v] of rollbackSnap.points3) points3.set(k, v)
      points2.clear()
      for (const [k, v] of rollbackSnap.points2) points2.set(k, v)
    }
    return staged
  }

  if (name === "construct_face") {
    const has3dGeometry = options.workspace === "geometry3d"
      || [...points3.values()].some((p) => Math.abs(p.z) > 1e-6)
    if (!has3dGeometry) {
      return failRepairable(
        name,
        "workspace_mismatch",
        "construct_face is for 3D planes/faces only; in 2D planar/conic diagrams draw polygon edges with construct_segment instead of construct_face (do not mix 3D faces into 2D drawings)"
      )
    }
    const vertexNames = asStringList(input.vertexNames ?? input.pointIds)
    if (!vertexNames || vertexNames.length < 3) {
      return failRepairable(name, "missing_required_parameter", "construct_face requires vertexNames with at least 3 distinct names")
    }
    if (new Set(vertexNames).size !== vertexNames.length) {
      return failRepairable(name, "duplicate_vertex_name", "construct_face vertexNames must be distinct")
    }
    const scopeId = asString(input.scopeId) ?? "shared"
    const explicitStateId = asString(input.stateId) ?? undefined
    const branchId = asString(input.branchId) ?? undefined
    const sliceTarget = explicitStateId || branchId ? { scopeId, ...(explicitStateId ? { stateId: explicitStateId } : {}), ...(branchId ? { branchId } : {}) } : undefined
    const verts: Vector3[] = []
    for (const vn of vertexNames) {
      const p2 = readP2(vn, branchId)
      const pt = readP3(vn, branchId) ?? (p2 ? { x: p2.x, y: p2.y, z: 0 } : undefined)
      if (!pt) return failRepairable(name, "undeclared_entity_ref", `3D vertex "${vn}" has no coordinates yet; call construct_point first`)
      verts.push(pt)
    }
    const basePlane = planeFromPoints(verts[0]!, verts[1]!, verts[2]!)
    if (!basePlane) {
      return failBlocked(name, "degenerate_face", "face vertices cannot be collinear")
    }
    if (verts.length >= 4) {
      const coplanar = solveConstraint3d({ kind: "coplanar", points: verts })
      if (coplanar.constraintStatus !== "satisfied") {
        return failBlocked(name, "non_coplanar_face", "face vertices must be coplanar")
      }
    }
    const invalidFaceVertex = vertexNames.find((vn) => !isPointName(canonicalPointName(vn)))
    if (invalidFaceVertex !== undefined) {
      const suggested = /^[A-Z]/.test(invalidFaceVertex) ? `${invalidFaceVertex[0]}′` : "P′"
      return failRepairable(
        name,
        "invalid_point_name",
        `Invalid face vertex name "${invalidFaceVertex}": every vertex name must be a single uppercase letter plus up to 2 primes/subscripts (e.g. "${suggested}", "B′", "A₁"), never multi-letter names like "${invalidFaceVertex}". For folding problems, use construct_fold_state({ vertexNames, hinge: { from, to }, apex, apexAs: "${suggested}", angle }) instead.`
      )
    }
    const id = asString(input.id ?? input.output) ?? `FACE_${stepSeq}`
    const label = asString(input.label) ?? `面 ${vertexNames.join("")}`
    const targetCanvas = getTargetCanvas(branchId ?? undefined)
    const canvasSnap = targetCanvas.snapshot()
    const existingSameFace = findMatchingFaceInDoc(targetCanvas.currentDocument(), canvasSnap.actions, verts)
    if (existingSameFace && existingSameFace.faceVerts.length === verts.length && verts.every((v) => existingSameFace.faceVerts.some((ev) => distanceVector3(ev, v) <= 1e-2))) {
      return {
        ok: true,
        status: "accepted",
        action: name,
        entity: existingSameFace.faceAlias,
        stateChanged: false,
        repairHint: `Face "${vertexNames.join("")}" is already materialized as "${existingSameFace.faceAlias}" on the canvas; reused existing face without duplicating.`,
        candidateHash: canvasSnap.candidateHash,
        stepIndex: canvasSnap.stepIndex,
        primitiveCount: canvasSnap.primitiveCount
      }
    }
    return stageDraftAction(
      name,
      {
        actionId: "solid.create_face",
        actionKey: `ds-act-${stepSeq}`,
        factIds: [],
        inputs: { alias: id, label, vertices: verts, vertexNames }
      } as DraftAction,
      id,
      undefined,
      sliceTarget
    )
  }

  if (name === "construct_fold_state") {
    const vertexNames = asStringList(input.vertexNames)
    const hingeRaw = input.hinge as { from?: unknown; to?: unknown } | undefined
    const hFrom = hingeRaw ? asString(hingeRaw.from) : null
    const hTo = hingeRaw ? asString(hingeRaw.to) : null
    const apex = asString(input.apex)
    const apexAs = asString(input.apexAs)
    const angle = asFiniteNumber(input.angle)
    if (!vertexNames || vertexNames.length < 3 || !hFrom || !hTo || !apex || !apexAs || angle === null) {
      return failRepairable(name, "missing_required_parameter", "construct_fold_state requires vertexNames (>=3), hinge {from, to}, apex, apexAs, and numeric angle")
    }
    if (Math.abs(angle % 360) <= 1e-6 || apex === apexAs) {
      return failBlocked(name, "degenerate_fold", "fold angle must be non-zero mod 360 and apexAs must differ from apex")
    }
    if (!isPointName(canonicalPointName(apexAs))) {
      return failRepairable(
        name,
        "invalid_point_name",
        `Invalid folded vertex name apexAs="${apexAs}": must be a single uppercase letter plus up to 2 primes/subscripts (e.g. "${apex}′").`
      )
    }
    const invalidFoldVertex = vertexNames.find((vn) => !isPointName(canonicalPointName(vn)))
    if (invalidFoldVertex !== undefined) {
      return failRepairable(
        name,
        "invalid_point_name",
        `Invalid vertex name "${invalidFoldVertex}" in construct_fold_state vertexNames: use single uppercase letters with optional primes/subscripts (e.g. A, B, C, B′).`
      )
    }
    const readFoldPt = (vn: string): Vector3 | undefined => {
      const p3 = points3.get(vn)
      if (p3) return p3
      const p2 = points2.get(vn)
      if (!p2) return undefined
      const promoted = { x: p2.x, y: p2.y, z: 0 }
      points3.set(vn, promoted)
      return promoted
    }
    const verts: Vector3[] = []
    for (const vn of vertexNames) {
      const pt = readFoldPt(vn)
      if (!pt) return failRepairable(name, "undeclared_entity_ref", `3D fold vertex "${vn}" has no coordinates yet; call construct_point first`)
      verts.push(pt)
    }
    const pFrom = readFoldPt(hFrom)
    const pTo = readFoldPt(hTo)
    const pApex = readFoldPt(apex)
    if (!pFrom || !pTo || !pApex || !planeFromPoints(pFrom, pTo, pApex)) {
      return failBlocked(name, "degenerate_fold", "hinge endpoints and apex must be materialized and non-collinear")
    }

    const preSnap = speculative.snapshot()
    const scopeId = asString(input.scopeId) ?? "shared"
    const preStateId = asString(input.preStateId) ?? "before_fold"
    if (preSnap.actions.length > 0) {
      upsertSlice({ scopeId, stateId: preStateId, candidateHash: preSnap.candidateHash, actions: preSnap.actions })
    }

    const rotated = foldPointAboutHinge(pApex, pFrom, pTo, angle)
    if (distanceVector3(rotated, pApex) <= 1e-6) {
      return failBlocked(name, "degenerate_fold", "fold produced zero displacement from pre-fold position")
    }
    points3.set(apexAs, rotated)

    const id = asString(input.id ?? input.output) ?? `FOLD_${stepSeq}`
    const staged = stageDraftAction(
      name,
      {
        actionId: "solid.fold",
        actionKey: `ds-act-${stepSeq}`,
        factIds: [],
        inputs: {
          alias: id,
          label: asString(input.label) ?? id,
          vertices: verts,
          vertexNames,
          hinge: { from: hFrom, to: hTo },
          apex,
          apexAs,
          angle
        }
      } as DraftAction,
      id
    )
    if (!staged.ok) {
      const rollbackSnap = pointHistory[Math.min(snap.stepIndex, pointHistory.length - 1)]!
      points3.clear()
      for (const [k, v] of rollbackSnap.points3) points3.set(k, v)
      return staged
    }
    if (staged.candidateHash === preSnap.candidateHash) {
      return failBlocked(name, "duplicate_lineage_hash", "post_fold candidateHash matched pre_fold candidateHash")
    }
    const postSnap = speculative.snapshot()
    const postStateId = asString(input.stateId) ?? "after_fold"
    const branchId = asString(input.branchId) ?? undefined
    upsertSlice({
      scopeId,
      stateId: postStateId,
      ...(branchId === undefined ? {} : { branchId }),
      candidateHash: postSnap.candidateHash,
      actions: postSnap.actions
    })
    return staged
  }

  return null
}
