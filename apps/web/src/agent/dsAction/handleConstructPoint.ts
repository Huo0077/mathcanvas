/**
 * 二维/三维定点、分点与宿主绑定点构造动作处理器（construct_point），自动维护分支坐标表与边绑定待定记录。
 */
import { type Coordinate, type Vector3 } from "@draw/dsl"
import { solveConstraint2d, solveConstraint3d } from "@draw/agent-core"
import { distanceVector3, faceHost3, host3FromPrimitive, planeFromPoints } from "@draw/geometry-kernel"
import { projectOntoPath, type DraftAction } from "@draw/scene-graph"
import { type DsActionRawResult } from "./dsActionSchemas"
import { type DsActionDispatchArgs, type DsActionSessionContext } from "./dsSessionContext"
import { asString, asFiniteNumber, asStringList } from "./dsEquationParsers"
import { findHostPrimitiveInDoc, findSolidEdgeHostSub, findMatchingFaceInDoc } from "./dsPromptMaterialization"

export function handleConstructPoint(
  ctx: DsActionSessionContext,
  args: DsActionDispatchArgs
): DsActionRawResult | null {
  const {
    options,
    entities,
    pointLabelByKey,
    pendingEdgeBoundPoints,
    canonicalizePointLabel,
    resolvePointLabel,
    getTargetCanvas,
    readP2,
    writeP2,
    readP3,
    writeP3,
    failRepairable,
    failBlocked,
    stageDraftAction
  } = ctx
  const { name, input, stepSeq } = args

  if (name === "construct_point") {
    const id = asString(input.id ?? input.output) ?? `P${stepSeq}`
    const label = canonicalizePointLabel(asString(input.label) ?? id)
    pointLabelByKey.set(id, label)
    pointLabelByKey.set(label, label)
    const scopeId = asString(input.scopeId) ?? "shared"
    const explicitStateId = asString(input.stateId) ?? undefined
    const stateId = explicitStateId ?? "shared"
    const branchId = asString(input.branchId) ?? undefined
    const sliceTarget = explicitStateId || branchId ? { scopeId, ...(explicitStateId ? { stateId: explicitStateId } : {}), ...(branchId ? { branchId } : {}) } : undefined
    const canvas = getTargetCanvas(branchId)
    const doc = canvas.currentDocument()
    const stagedActions = canvas.snapshot().actions
    const fromRaw = asString(input.from)
    const toRaw = asString(input.to)
    const fromId = fromRaw ? resolvePointLabel(fromRaw) : null
    const toId = toRaw ? resolvePointLabel(toRaw) : null
    const hostId = asString(input.hostId)
    const planePoints = asStringList(input.planePoints)
    const posObj = input.position && typeof input.position === "object" && !Array.isArray(input.position)
      ? (input.position as Record<string, unknown>)
      : null
    const x = asFiniteNumber(input.x ?? posObj?.x)
    const y = asFiniteNumber(input.y ?? posObj?.y)
    const z = asFiniteNumber(input.z ?? posObj?.z)
    const explicitParam = asFiniteNumber(input.parameter ?? input.u ?? input.ratio)
    const explicitV = asFiniteNumber(input.v)

    const findActionByAlias = (key: string) =>
      stagedActions.find((act) => {
        if (act.actionId === "planar.create_point" || act.actionId === "solid.create_point") return false
        const inp = act.inputs as { alias?: unknown; label?: unknown } | undefined
        return inp?.alias === key || inp?.label === key
      }) ?? stagedActions.find((act) => {
        const inp = act.inputs as { alias?: unknown; label?: unknown } | undefined
        return inp?.alias === key || inp?.label === key
      })

    const findHostPrimitive = (act: DraftAction) => findHostPrimitiveInDoc(doc, act)

    const resolveSolidEdgeHost = (fId: string, tId: string, ratioVal: number) => {
      for (const act of [...stagedActions].reverse()) {
        const inp = act.inputs as { alias?: unknown; label?: unknown; vertexNames?: unknown; points?: unknown } | undefined
        const alias = asString(inp?.alias)
        if (!alias) continue
        if (act.actionId === "solid.create_segment" && Array.isArray(inp?.vertexNames) && inp.vertexNames.length === 2) {
          if (inp.vertexNames[0] === fId && inp.vertexNames[1] === tId) return { mode: "host" as const, alias, parameter: ratioVal }
          if (inp.vertexNames[0] === tId && inp.vertexNames[1] === fId) return { mode: "host" as const, alias, parameter: 1 - ratioVal }
        }
        if ((act.actionId === "planar.create_segment" || act.actionId === "planar.create_line") && Array.isArray(inp?.points) && inp.points.length === 2) {
          const p2A = readP2(fId, branchId)
          const p2B = readP2(tId, branchId)
          const [ea, eb] = inp.points as Coordinate[]
          if (p2A && p2B && ea && eb) {
            if (Math.hypot(ea.x - p2A.x, ea.y - p2A.y) <= 1e-6 && Math.hypot(eb.x - p2B.x, eb.y - p2B.y) <= 1e-6) {
              return { mode: "host" as const, alias, parameter: ratioVal }
            }
            if (Math.hypot(ea.x - p2B.x, ea.y - p2B.y) <= 1e-6 && Math.hypot(eb.x - p2A.x, eb.y - p2A.y) <= 1e-6) {
              return { mode: "host" as const, alias, parameter: 1 - ratioVal }
            }
          }
        }
        const edgeMatch = findSolidEdgeHostSub(doc, act, fId, tId, readP3(fId, branchId), readP3(tId, branchId))
        if (edgeMatch) {
          return { mode: "hostSub" as const, alias, hostSub: edgeMatch.hostSub, parameter: edgeMatch.reversed ? 1 - ratioVal : ratioVal }
        }
      }
      return null
    }

    const recordBoundPointCoords = (expect3d: boolean) => {
      const updatedDoc = canvas.currentDocument()
      const created = [...updatedDoc.primitives].reverse().find(
        (p) => p.type === (expect3d ? "point3" : "point") && (p.label === label || p.label === id)
      )
      if (created?.type === "point3") {
        writeP3(id, created.position, branchId)
        writeP3(label, created.position, branchId)
        return created.position
      }
      if (created?.type === "point") {
        const pt = { x: created.x, y: created.y }
        writeP2(id, pt, branchId)
        writeP2(label, pt, branchId)
        return pt
      }
      return undefined
    }

    // Case 1: Point bound in a 3D plane/face (via planePoints or hostId -> face3)
    const hostAction = hostId ? findActionByAlias(hostId) : undefined
    const isExplicitFaceHost = hostAction?.actionId === "solid.create_face"
    if ((planePoints && planePoints.length >= 3) || isExplicitFaceHost) {
      let faceAlias = isExplicitFaceHost ? asString((hostAction!.inputs as { alias?: unknown }).alias)! : ""
      let faceSub: number | undefined
      let faceVerts: Vector3[] = []
      if (isExplicitFaceHost && !planePoints) {
        const fPrim = findHostPrimitive(hostAction!)
        if (fPrim?.type === "face3") {
          faceVerts = fPrim.pointIds
            .map((pid) => doc.primitives.find((p) => p.id === pid))
            .flatMap((p) => (p?.type === "point3" ? [p.position] : []))
        }
      } else if (planePoints) {
        if (new Set(planePoints).size < 3) {
          return failRepairable(name, "missing_required_parameter", "planePoints requires at least 3 distinct point names")
        }
        const ptsForPlane: Vector3[] = []
        for (const vn of planePoints) {
          const p2 = readP2(vn, branchId)
          const p3 = readP3(vn, branchId) ?? (p2 ? { x: p2.x, y: p2.y, z: 0 } : undefined)
          if (!p3) return failRepairable(name, "undeclared_entity_ref", `construct plane vertex "${vn}" before placing point "${id}" on it`)
          ptsForPlane.push(p3)
        }
        const basePl = planeFromPoints(ptsForPlane[0]!, ptsForPlane[1]!, ptsForPlane[2]!)
        if (!basePl) return failBlocked(name, "degenerate_face", "planePoints cannot be collinear")
        const baseFaceHost = faceHost3(ptsForPlane)
        if (!baseFaceHost) return failBlocked(name, "non_coplanar_face", "planePoints must be coplanar")

        const explicitPos = x !== null && y !== null && z !== null ? { x, y, z } : null
        const matchedExisting = findMatchingFaceInDoc(doc, stagedActions, ptsForPlane, explicitPos)
        if (matchedExisting) {
          faceAlias = matchedExisting.faceAlias
          faceSub = matchedExisting.faceSub
          faceVerts = matchedExisting.faceVerts
        } else {
          const needsExtendedQuad = explicitPos !== null && (() => {
            const offset = { x: explicitPos.x - ptsForPlane[0]!.x, y: explicitPos.y - ptsForPlane[0]!.y, z: explicitPos.z - ptsForPlane[0]!.z }
            const distPlane = Math.abs(offset.x * basePl.normal.x + offset.y * basePl.normal.y + offset.z * basePl.normal.z)
            if (distPlane > 1e-2) return false
            const proj = baseFaceHost.closestParameter(explicitPos)
            return distanceVector3(baseFaceHost.evaluate(proj), explicitPos) > 1e-3
          })()
          faceAlias = `face_${planePoints.join("")}_${stepSeq}`
          if (needsExtendedQuad && explicitPos) {
            const origin = ptsForPlane[0]!
            const d01 = { x: ptsForPlane[1]!.x - origin.x, y: ptsForPlane[1]!.y - origin.y, z: ptsForPlane[1]!.z - origin.z }
            const nLen = Math.hypot(basePl.normal.x, basePl.normal.y, basePl.normal.z)
            const nrm = { x: basePl.normal.x / nLen, y: basePl.normal.y / nLen, z: basePl.normal.z / nLen }
            const uLen = Math.hypot(d01.x, d01.y, d01.z)
            const axU = { x: d01.x / uLen, y: d01.y / uLen, z: d01.z / uLen }
            const axV = { x: nrm.y * axU.z - nrm.z * axU.y, y: nrm.z * axU.x - nrm.x * axU.z, z: nrm.x * axU.y - nrm.y * axU.x }
            const allPts = [...ptsForPlane, explicitPos]
            const uvPairs = allPts.map((pt) => {
              const d = { x: pt.x - origin.x, y: pt.y - origin.y, z: pt.z - origin.z }
              return { u: d.x * axU.x + d.y * axU.y + d.z * axU.z, v: d.x * axV.x + d.y * axV.y + d.z * axV.z }
            })
            const pad = 0.5
            const minU = Math.min(...uvPairs.map((p) => p.u)) - pad
            const maxU = Math.max(...uvPairs.map((p) => p.u)) + pad
            const minV = Math.min(...uvPairs.map((p) => p.v)) - pad
            const maxV = Math.max(...uvPairs.map((p) => p.v)) + pad
            const toWorld = (uu: number, vv: number): Vector3 => ({
              x: origin.x + axU.x * uu + axV.x * vv,
              y: origin.y + axU.y * uu + axV.y * vv,
              z: origin.z + axU.z * uu + axV.z * vv
            })
            faceVerts = [toWorld(minU, minV), toWorld(maxU, minV), toWorld(maxU, maxV), toWorld(minU, maxV)]
            const stagedFace = stageDraftAction(
              name,
              { actionId: "solid.create_face", actionKey: `ds-act-${stepSeq}-face`, factIds: [], inputs: { alias: faceAlias, label: `平面 ${planePoints.join("")}`, vertices: faceVerts } } as DraftAction,
              faceAlias,
              undefined,
              sliceTarget
            )
            if (!stagedFace.ok) return stagedFace
          } else {
            faceVerts = ptsForPlane
            const stagedFace = stageDraftAction(
              name,
              { actionId: "solid.create_face", actionKey: `ds-act-${stepSeq}-face`, factIds: [], inputs: { alias: faceAlias, label: `面 ${planePoints.join("")}`, vertices: faceVerts, vertexNames: planePoints } } as DraftAction,
              faceAlias,
              undefined,
              sliceTarget
            )
            if (!stagedFace.ok) return stagedFace
          }
        }
      }

      const hostFace = faceHost3(faceVerts)
      if (!hostFace) return failBlocked(name, "degenerate_face", "host face cannot provide valid parameter domain")
      const explicitUvValid = explicitParam !== null && explicitV !== null && (() => {
        const evalP = hostFace.evaluate({ u: explicitParam, v: explicitV })
        const cl = hostFace.closestParameter(evalP)
        return Math.abs(cl.u - explicitParam) <= 1e-6 && cl.v !== undefined && Math.abs(cl.v - explicitV) <= 1e-6
      })()
      let uv: [number, number]
      if (explicitUvValid && explicitParam !== null && explicitV !== null) {
        uv = [explicitParam, explicitV]
      } else if (x !== null && y !== null && z !== null) {
        const p3 = { x, y, z }
        const proj = hostFace.closestParameter(p3)
        if (distanceVector3(hostFace.evaluate(proj), p3) > 1e-2) {
          return failRepairable(name, "not_on_face", `supplied coordinates (${x}, ${y}, ${z}) do not lie inside host face "${faceAlias}"`)
        }
        uv = [proj.u, proj.v ?? 0]
      } else if (explicitParam !== null && explicitV !== null) {
        uv = [explicitParam, explicitV]
      } else {
        const centroid: Vector3 = {
          x: faceVerts.reduce((s, p) => s + p.x, 0) / faceVerts.length,
          y: faceVerts.reduce((s, p) => s + p.y, 0) / faceVerts.length,
          z: faceVerts.reduce((s, p) => s + p.z, 0) / faceVerts.length
        }
        const proj = hostFace.closestParameter(centroid)
        uv = [proj.u, proj.v ?? 0]
      }
      entities.set(id, { id, kind: "point", scopeId, stateId })
      const stagedBound = stageDraftAction(
        name,
        {
          actionId: "dynamic.create_face_point",
          actionKey: `ds-act-${stepSeq}`,
          factIds: [],
          inputs: {
            alias: id,
            label,
            face: { scope: "draft", alias: faceAlias },
            ...(faceSub !== undefined ? { faceSub } : {}),
            uv
          }
        } as unknown as DraftAction,
        id,
        undefined,
        sliceTarget
      )
      if (stagedBound.ok) recordBoundPointCoords(true)
      return stagedBound
    }

    // Case 2: hostId targeting an already-staged 1D host or solid edge
    if (hostId) {
      if (!hostAction) {
        return failRepairable(name, "undeclared_entity_ref", `construct host entity "${hostId}" before binding point "${id}" to it`)
      }
      const hostAlias = asString((hostAction.inputs as { alias?: unknown }).alias) ?? hostId
      const isSolidHost = hostAction.actionId === "solid.create_polyhedron" || hostAction.actionId === "solid.create_prism" || hostAction.actionId === "solid.create_template"
      if (isSolidHost && fromId && toId) {
        const parameter = explicitParam ?? 0.5
        entities.set(id, { id, kind: "point", scopeId, stateId })
        const stagedBound = stageDraftAction(
          name,
          { actionId: "dynamic.create_bound_point", actionKey: `ds-act-${stepSeq}`, factIds: [], inputs: { alias: id, label, host: { scope: "draft", alias: hostAlias }, hostEdge: { from: fromId, to: toId }, parameter } } as unknown as DraftAction,
          id,
          undefined,
          sliceTarget
        )
        if (stagedBound.ok) recordBoundPointCoords(true)
        return stagedBound
      }

      const hostPrim = findHostPrimitive(hostAction)
      if (!hostPrim) {
        return failRepairable(name, "undeclared_entity_ref", `host "${hostId}" has no resolvable geometry primitive`)
      }
      const is3dHost = ["edge3", "line3", "segment3", "ray3", "circle3"].includes(hostPrim.type)
      let parameter = explicitParam
      if (parameter === null) {
        if (is3dHost && x !== null && y !== null && z !== null) {
          parameter = host3FromPrimitive(hostPrim, doc.primitives)?.closestParameter({ x, y, z }).u ?? null
        } else if (!is3dHost && x !== null && y !== null) {
          parameter = projectOntoPath(hostPrim, { x, y }, doc.parameters)
        }
      }
      if (parameter === null) {
        parameter = hostPrim.type === "circle" || hostPrim.type === "circle3" || hostPrim.type === "ellipse"
          ? Math.PI / 4
          : hostPrim.type === "parabola" || hostPrim.type === "hyperbola" || hostPrim.type === "function"
            ? 1
            : 0.5
      }
      entities.set(id, { id, kind: "point", scopeId, stateId })
      const stagedBound = stageDraftAction(
        name,
        { actionId: "dynamic.create_bound_point", actionKey: `ds-act-${stepSeq}`, factIds: [], inputs: { alias: id, label, host: { scope: "draft", alias: hostAlias }, parameter } } as unknown as DraftAction,
        id,
        undefined,
        sliceTarget
      )
      if (stagedBound.ok) {
        const pt = recordBoundPointCoords(is3dHost)
        if (!is3dHost && pt && "x" in pt && !("z" in pt)) return { ...stagedBound, position: pt }
      }
      return stagedBound
    }

    if (input.ratio !== undefined && asFiniteNumber(input.ratio) === null) {
      return failRepairable(name, "invalid_ratio", "ratio must be a finite number")
    }
    const ratio = fromId && toId ? (asFiniteNumber(input.ratio) ?? 0.5) : asFiniteNumber(input.ratio)

    if (fromId && toId && ratio !== null) {
      const p3A = readP3(fromId, branchId)
      const p3B = readP3(toId, branchId)
      if (p3A && p3B) {
        if (ratio < 0 || ratio > 1) {
          // Exact collinear affine extension point P = A + ratio*(B - A) (e.g. "延长 AB 至 D 使 BD = AB" -> ratio = 2)
          const pos3: Vector3 = {
            x: p3A.x + ratio * (p3B.x - p3A.x),
            y: p3A.y + ratio * (p3B.y - p3A.y),
            z: p3A.z + ratio * (p3B.z - p3A.z)
          }
          writeP3(id, pos3, branchId)
          writeP3(label, pos3, branchId)
          entities.set(id, { id, kind: "point", scopeId, stateId })
          return stageDraftAction(
            name,
            { actionId: "solid.create_point", actionKey: `ds-act-${stepSeq}`, factIds: [], inputs: { alias: id, label, position: pos3 } } as DraftAction,
            id,
            undefined,
            sliceTarget
          )
        }
        const solved = solveConstraint3d({ kind: "interior_ratio", targetKind: "edge", anchors: [p3A, p3B], ratio, resultName: id })
        const pos3 = solved.status === "solved" ? solved.pointRegistry[id] : undefined
        if (!pos3) return failRepairable(name, "invalid_ratio", solved.reason ?? "ratio must fall in [0, 1]")
        const resolvedHost = resolveSolidEdgeHost(fromId, toId, ratio)
        if (resolvedHost) {
          entities.set(id, { id, kind: "point", scopeId, stateId })
          const boundInputs = resolvedHost.mode === "hostSub"
            ? { alias: id, label, host: { scope: "draft", alias: resolvedHost.alias }, hostSub: resolvedHost.hostSub, parameter: resolvedHost.parameter }
            : { alias: id, label, host: { scope: "draft", alias: resolvedHost.alias }, parameter: resolvedHost.parameter }
          const stagedBound = stageDraftAction(
            name,
            { actionId: "dynamic.create_bound_point", actionKey: `ds-act-${stepSeq}`, factIds: [], inputs: boundInputs } as unknown as DraftAction,
            id,
            undefined,
            sliceTarget
          )
          if (stagedBound.ok) {
            writeP3(id, pos3, branchId)
            writeP3(label, pos3, branchId)
            return stagedBound
          }
        }
        writeP3(id, pos3, branchId)
        writeP3(label, pos3, branchId)
        entities.set(id, { id, kind: "point", scopeId, stateId })
        const actionKey = `ds-act-${stepSeq}`
        if (!branchId) {
          pendingEdgeBoundPoints.set(actionKey, { actionKey, id, label, fromId, toId, ratio, is3d: true })
        }
        return stageDraftAction(
          name,
          { actionId: "solid.create_point", actionKey, factIds: [], inputs: { alias: id, label, position: pos3 } } as DraftAction,
          id,
          undefined,
          sliceTarget
        )
      }
      const p2A = readP2(fromId, branchId)
      const p2B = readP2(toId, branchId)
      if (p2A && p2B) {
        if (ratio < 0 || ratio > 1) {
          const pos2 = {
            x: p2A.x + ratio * (p2B.x - p2A.x),
            y: p2A.y + ratio * (p2B.y - p2A.y)
          }
          writeP2(id, pos2, branchId)
          writeP2(label, pos2, branchId)
          entities.set(id, { id, kind: "point", scopeId, stateId })
          return stageDraftAction(
            name,
            { actionId: "planar.create_point", actionKey: `ds-act-${stepSeq}`, factIds: [], inputs: { alias: id, label, points: [pos2] } },
            id,
            pos2,
            sliceTarget
          )
        }
        const solved2 = solveConstraint2d({ kind: "segment_ratio", a: p2A, b: p2B, ratio, splitBetween: true })
        const pos2 = solved2.status === "solved" ? solved2.roots[0]?.point : undefined
        if (!pos2) return failRepairable(name, "invalid_ratio", solved2.reason ?? "ratio out of range")
        const resolvedHost = resolveSolidEdgeHost(fromId, toId, ratio)
        if (resolvedHost && resolvedHost.mode === "host") {
          entities.set(id, { id, kind: "point", scopeId, stateId })
          const stagedBound = stageDraftAction(
            name,
            { actionId: "dynamic.create_bound_point", actionKey: `ds-act-${stepSeq}`, factIds: [], inputs: { alias: id, label, host: { scope: "draft", alias: resolvedHost.alias }, parameter: resolvedHost.parameter } } as unknown as DraftAction,
            id,
            pos2,
            sliceTarget
          )
          if (stagedBound.ok) {
            writeP2(id, pos2, branchId)
            writeP2(label, pos2, branchId)
            return stagedBound
          }
        }
        writeP2(id, pos2, branchId)
        writeP2(label, pos2, branchId)
        entities.set(id, { id, kind: "point", scopeId, stateId })
        const actionKey = `ds-act-${stepSeq}`
        if (!branchId) {
          pendingEdgeBoundPoints.set(actionKey, { actionKey, id, label, fromId, toId, ratio, is3d: false })
        }
        return stageDraftAction(
          name,
          { actionId: "planar.create_point", actionKey, factIds: [], inputs: { alias: id, label, points: [pos2] } },
          id,
          pos2,
          sliceTarget
        )
      }
      return failRepairable(name, "undeclared_entity_ref", `missing endpoint(s) "${fromId}", "${toId}"`)
    }

    if (options.workspace === "geometry3d" || z !== null) {
      if (x === null || y === null || z === null) {
        return failRepairable(name, "missing_required_parameter", "3D construct_point requires finite x, y, z, hostId, planePoints, or edge ratio (from, to, ratio)")
      }
      const pos3: Vector3 = { x, y, z }
      writeP3(id, pos3, branchId)
      writeP3(label, pos3, branchId)
      entities.set(id, { id, kind: "point", scopeId, stateId })
      return stageDraftAction(
        name,
        { actionId: "solid.create_point", actionKey: `ds-act-${stepSeq}`, factIds: [], inputs: { alias: id, label, position: pos3 } } as DraftAction,
        id,
        undefined,
        sliceTarget
      )
    }
    if (x === null || y === null) {
      return failRepairable(name, "missing_required_parameter", "construct_point requires finite x, y, hostId, or (from, to, ratio)")
    }
    const pt = { x, y }
    writeP2(id, pt, branchId)
    writeP2(label, pt, branchId)
    entities.set(id, { id, kind: "point", scopeId, stateId })
    return stageDraftAction(
      name,
      { actionId: "planar.create_point", actionKey: `ds-act-${stepSeq}`, factIds: [], inputs: { alias: id, label, points: [pt] } },
      id,
      pt,
      sliceTarget
    )
  }

  return null
}
