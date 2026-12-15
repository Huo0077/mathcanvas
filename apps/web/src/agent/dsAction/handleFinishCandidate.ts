/**
 * 候选图收尾与同会话预认证处理器（finish_candidate）：执行边点绑定重写、实体归并、题面补全与数学证书自检。
 */
import { createEmptyDocument, type Coordinate, type GeometryDocument, type Vector3 } from "@draw/dsl"
import {
  PLAN_SCHEMA_VERSION,
  certifyDrawingAgainstContract,
  compilePlan,
  hasExplicitHigherMathIntent,
  resolveInfeasibleEllipseFallbackScope,
  type PlanEnvelope
} from "@draw/agent-core"
import { deriveAcceptance } from "../acceptance"
import { distanceVector3, faceHost3 } from "@draw/geometry-kernel"
import { pathConstraint, projectOntoPath, type DraftAction } from "@draw/scene-graph"
import { type DsActionRawResult, type DsActionStateSlice } from "./dsActionSchemas"
import { type DsActionDispatchArgs, type DsActionSessionContext } from "./dsSessionContext"
import { asString } from "./dsEquationParsers"
import {
  enrichPromptSegmentsAndFaces,
  findMatchingFaceInDoc,
  findSolidEdgeHostSub,
  splitPointTokensInPrompt
} from "./dsPromptMaterialization"
import {
  consolidateSolidScaffolding,
  promoteStandalonePolyhedronVertices
} from "./dsSolidScaffolding"

export function handleFinishCandidate(
  ctx: DsActionSessionContext,
  args: DsActionDispatchArgs
): DsActionRawResult | null {
  const {
    options,
    speculative,
    branchActionBuckets,
    symbolicDisplays,
    pendingEdgeBoundPoints,
    recordedSlices,
    readP2,
    readP3,
    failRepairable
  } = ctx
  const { name, input, snap } = args

  if (name === "finish_candidate") {
    let primaryActions = [...(snap.actions.length > 0 ? snap.actions : recordedSlices[0]?.actions ?? [])]
    if (primaryActions.length === 0) {
      const fallbackAnswer = asString(input.answer)?.trim()
      if (ctx.flags.sawHigherMathQuery && fallbackAnswer) {
        const safeGoalOnly = (asString(input.goal)?.trim() || "高等数学精确求解").slice(0, 200)
        const safeAns = fallbackAnswer.length > 2400 ? `${fallbackAnswer.slice(0, 2388)}...` : fallbackAnswer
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
              kind: "answer",
              goal: safeGoalOnly,
              factIds: [],
              toolResultRefs: [],
              answer: safeAns
            }
          }
        }
      }
      return failRepairable(name, "empty_candidate", "stage at least one geometric action before finish_candidate")
    }
    if (pendingEdgeBoundPoints.size > 0 && branchActionBuckets.size === 0) {
      let candidateActions = [...primaryActions]
      let modified = false
      const pendingDoc = speculative.currentDocument()
      for (const entry of pendingEdgeBoundPoints.values()) {
        const ptIdx = candidateActions.findIndex((a) => a.actionKey === entry.actionKey)
        if (ptIdx < 0) continue
        const segIdx = candidateActions.findIndex((a) => {
          if (!entry.is3d && (a.actionId === "planar.create_segment" || a.actionId === "planar.create_line")) {
            const inp = a.inputs as { points?: unknown } | undefined
            const p2A = readP2(entry.fromId)
            const p2B = readP2(entry.toId)
            if (!Array.isArray(inp?.points) || inp.points.length !== 2 || !p2A || !p2B) return false
            const [ea, eb] = inp.points as Coordinate[]
            return Boolean(ea && eb && (
              (Math.hypot(ea.x - p2A.x, ea.y - p2A.y) <= 1e-6 && Math.hypot(eb.x - p2B.x, eb.y - p2B.y) <= 1e-6) ||
              (Math.hypot(ea.x - p2B.x, ea.y - p2B.y) <= 1e-6 && Math.hypot(eb.x - p2A.x, eb.y - p2A.y) <= 1e-6)
            ))
          }
          if (entry.is3d && a.actionId === "solid.create_segment") {
            const vns = (a.inputs as { vertexNames?: unknown } | undefined)?.vertexNames
            return Array.isArray(vns) && vns.length === 2 && ((vns[0] === entry.fromId && vns[1] === entry.toId) || (vns[0] === entry.toId && vns[1] === entry.fromId))
          }
          return false
        })
        if (segIdx < 0 && entry.is3d) {
          let matchedPolyIdx = -1
          let matchedEdge: { hostSub: number; reversed: boolean } | null = null
          for (let idx = 0; idx < candidateActions.length; idx += 1) {
            const found = findSolidEdgeHostSub(pendingDoc, candidateActions[idx]!, entry.fromId, entry.toId, readP3(entry.fromId), readP3(entry.toId))
            if (found) {
              matchedPolyIdx = idx
              matchedEdge = found
              break
            }
          }
          if (matchedPolyIdx >= 0 && matchedEdge) {
            const polyAct = candidateActions[matchedPolyIdx]!
            const polyAlias = asString((polyAct.inputs as { alias?: unknown } | undefined)?.alias)
            if (polyAlias) {
              const boundOnPoly: DraftAction = {
                actionId: "dynamic.create_bound_point",
                actionKey: entry.actionKey,
                factIds: [],
                inputs: {
                  alias: entry.id,
                  label: entry.label,
                  host: { scope: "draft", alias: polyAlias },
                  hostSub: matchedEdge.hostSub,
                  parameter: matchedEdge.reversed ? 1 - entry.ratio : entry.ratio
                }
              } as unknown as DraftAction
              if (matchedPolyIdx < ptIdx) {
                candidateActions[ptIdx] = boundOnPoly
                modified = true
              } else {
                const betweenRefsPoint = candidateActions.slice(ptIdx + 1, matchedPolyIdx + 1).some((a) =>
                  JSON.stringify(a.inputs).includes(`"${entry.id}"`) || JSON.stringify(a.inputs).includes(`"${entry.label}"`)
                )
                if (!betweenRefsPoint) {
                  const reordered = [...candidateActions]
                  reordered.splice(ptIdx, 1)
                  reordered.splice(matchedPolyIdx, 0, boundOnPoly)
                  candidateActions = reordered
                  modified = true
                }
              }
            }
          }
          continue
        }
        if (segIdx < 0) continue
        const segAct = candidateActions[segIdx]!
        const segInp = segAct.inputs as { alias?: unknown; vertexNames?: unknown; points?: unknown }
        const segAlias = asString(segInp.alias)
        if (!segAlias) continue
        let param = entry.ratio
        if (entry.is3d && Array.isArray(segInp.vertexNames) && segInp.vertexNames[0] === entry.toId) {
          param = 1 - entry.ratio
        } else if (!entry.is3d && Array.isArray(segInp.points)) {
          const p2B = readP2(entry.toId)
          const first = (segInp.points as Coordinate[])[0]
          if (p2B && first && Math.hypot(first.x - p2B.x, first.y - p2B.y) <= 1e-6) param = 1 - entry.ratio
        }
        const boundAction: DraftAction = {
          actionId: "dynamic.create_bound_point",
          actionKey: entry.actionKey,
          factIds: [],
          inputs: { alias: entry.id, label: entry.label, host: { scope: "draft", alias: segAlias }, parameter: param }
        } as unknown as DraftAction
        if (segIdx > ptIdx) {
          // Move segment right before the bound point (`fromId`/`toId` are already materialized before `ptIdx`).
          const reordered = [...candidateActions]
          reordered.splice(segIdx, 1)
          reordered.splice(ptIdx, 0, segAct)
          reordered[ptIdx + 1] = boundAction
          candidateActions = reordered
        } else {
          candidateActions[ptIdx] = boundAction
        }
        modified = true
      }
      if (modified) {
        const ws: GeometryDocument["workspace"] = candidateActions.some((a) => a.actionId.startsWith("solid.") || a.actionId.startsWith("derived.") || a.actionId.startsWith("section."))
          ? "geometry3d"
          : options.workspace === "geometry3d"
            ? "conics"
            : options.workspace
        const testCompile = compilePlan(
          { schemaVersion: PLAN_SCHEMA_VERSION, kind: "plan", goal: "bound-point-check", factIds: [], actions: candidateActions },
          { document: createEmptyDocument(ws), workspace: ws, capabilityRevision: "draft", conversationId: "ds-bound-check" }
        )
        if (testCompile.ok && testCompile.draftDocument !== null) {
          primaryActions = candidateActions
        }
      }
    }
    if (options.problemText && branchActionBuckets.size === 0) {
      const ws: GeometryDocument["workspace"] = primaryActions.some((a) => a.actionId.startsWith("solid.") || a.actionId.startsWith("derived.") || a.actionId.startsWith("section."))
        ? "geometry3d"
        : options.workspace === "geometry3d"
          ? "conics"
          : options.workspace
      const baseCompile = compilePlan(
        { schemaVersion: PLAN_SCHEMA_VERSION, kind: "plan", goal: "stmt-bind-base", factIds: [], actions: primaryActions },
        { document: createEmptyDocument(ws), workspace: ws, capabilityRevision: "draft", conversationId: "ds-stmt-base" }
      )
      const docBefore = baseCompile.ok ? baseCompile.draftDocument : null
      if (docBefore) {
        const pointNames = [
          ...new Set(
            docBefore.primitives
              .filter((p) => (p.type === "point3" || p.type === "point") && typeof p.label === "string" && p.label.length > 0)
              .map((p) => p.label!)
          )
        ].sort((a, b) => b.length - a.length)

        const p3ByLabel = new Map<string, Vector3>()
        const p2ByLabel = new Map<string, Coordinate>()
        const canonicalLabelByLower = new Map<string, string>()
        for (const p of docBefore.primitives) {
          if (p.type === "point3" && p.label) {
            p3ByLabel.set(p.label, p.position)
            canonicalLabelByLower.set(p.label.toLowerCase(), p.label)
          }
          if (p.type === "point" && p.label) {
            p2ByLabel.set(p.label, { x: p.x, y: p.y })
            canonicalLabelByLower.set(p.label.toLowerCase(), p.label)
          }
        }
        const canonicalPointLabel = (raw: string): string =>
          p3ByLabel.has(raw) || p2ByLabel.has(raw) ? raw : canonicalLabelByLower.get(raw.toLowerCase()) ?? raw

        const splitTokens = (raw: string, expectedCount?: number): string[] | null =>
          splitPointTokensInPrompt(raw, pointNames, expectedCount)

        const normalizedPrompt = options.problemText.replace(/−/g, "-")
        const edgeTargets: Array<{ pt: string; from: string; to: string }> = []
        const faceTargets: Array<{ pt: string; verts: string[] }> = []
        const curveTargets: Array<{ pt: string; hostName: string }> = []

        const edgeRe = /(?:点\s*)?([A-Za-z][A-Za-z0-9_′']*)\s*(?:[在为是落]\s*(?:直线|线段|棱|边|射线)?|为\s*(?:直线|线段|棱|边)?|是\s*(?:直线|线段|棱|边)?)\s*([A-Za-z][A-Za-z0-9_′']*)\s*(?:上|的中点|上的动点|上的点|的三等分点|的动点)/g
        for (const m of normalizedPrompt.matchAll(edgeRe)) {
          const pt = canonicalPointLabel(m[1]!)
          const hostRaw = m[2]!
          const pair = splitTokens(hostRaw, 2)
          if (pair && !pair.includes(pt)) {
            edgeTargets.push({ pt, from: pair[0]!, to: pair[1]! })
          }
        }

        const faceRe = /(?:点\s*)?([A-Za-z][A-Za-z0-9_′']*)\s*(?:在|为|是|落在)\s*(?:底?面|侧?面|平面|截面)\s*([A-Za-z][A-Za-z0-9_′']{2,12})\s*(?:内|上|中)/g
        for (const m of normalizedPrompt.matchAll(faceRe)) {
          const pt = canonicalPointLabel(m[1]!)
          const verts = splitTokens(m[2]!)
          if (verts && verts.length >= 3 && new Set(verts).size >= 3 && !verts.includes(pt)) {
            faceTargets.push({ pt, verts })
          }
        }

        const curveRe = /(?:点\s*)?([A-Za-z][A-Za-z0-9_′']*)\s*(?:在|是|为|落在)\s*(?:直线|线段|圆|椭圆|抛物线|双曲线|曲线)\s*([A-Za-z0-9_′']*)\s*(?:上|的动点|上的点)/g
        for (const m of normalizedPrompt.matchAll(curveRe)) {
          const pt = canonicalPointLabel(m[1]!)
          const hostName = m[2]?.trim() ?? ""
          if (hostName && (!splitTokens(hostName, 2))) {
            curveTargets.push({ pt, hostName })
          }
        }

        let working = [...primaryActions]
        let upgraded = false
        const actionRefsToken = (act: DraftAction, token: string): boolean => {
          const raw = JSON.stringify(act.inputs)
          return raw.includes(`"${token}"`)
        }

        const placeBoundAfterHost = (ptIdx: number, hostIdx: number, boundAct: DraftAction): DraftAction[] | null => {
          const ptAct = working[ptIdx]!
          const ptAlias = asString((ptAct.inputs as { alias?: unknown }).alias) ?? ""
          const ptLabel = asString((ptAct.inputs as { label?: unknown }).label) ?? ptAlias
          if (hostIdx < ptIdx) {
            const next = [...working]
            next[ptIdx] = boundAct
            return next
          }
          // Try moving `ptAct` right after `hostIdx` if nothing in (ptIdx, hostIdx] uses `ptAlias`/`ptLabel`
          const blockedMovingPt = working.slice(ptIdx + 1, hostIdx + 1).some((a) =>
            (ptAlias && actionRefsToken(a, ptAlias)) || (ptLabel && actionRefsToken(a, ptLabel))
          )
          if (!blockedMovingPt) {
            const next = [...working]
            next.splice(ptIdx, 1)
            next.splice(hostIdx, 0, boundAct)
            return next
          }
          // Or try moving `hostAct` right before `ptIdx` if `hostAct`'s deps are already satisfied before `ptIdx`
          const hostAct = working[hostIdx]!
          const vns = (hostAct.inputs as { vertexNames?: unknown }).vertexNames
          if (Array.isArray(vns) && vns.every((vn) => typeof vn === "string")) {
            const createdEarlier = new Set(
              working.slice(0, ptIdx).flatMap((a) => {
                const inp = a.inputs as { alias?: unknown; label?: unknown; vertexNames?: unknown }
                return [
                  ...(typeof inp.alias === "string" ? [inp.alias] : []),
                  ...(typeof inp.label === "string" ? [inp.label] : []),
                  ...(Array.isArray(inp.vertexNames) ? inp.vertexNames.filter((x): x is string => typeof x === "string") : [])
                ]
              })
            )
            if (vns.every((vn) => createdEarlier.has(vn))) {
              const next = [...working]
              next.splice(hostIdx, 1)
              next.splice(ptIdx, 0, hostAct)
              next[ptIdx + 1] = boundAct
              return next
            }
          }
          return null
        }

        // 1. Edge / segment bindings
        for (const target of edgeTargets) {
          const seenKeys = new Set<string>()
          for (let iter = 0; iter <= working.length + 2; iter++) {
            const ptIdx = working.findIndex((a) =>
              !seenKeys.has(a.actionKey) &&
              (a.actionId === "solid.create_point" || a.actionId === "planar.create_point") &&
              ((a.inputs as { alias?: unknown }).alias === target.pt || (a.inputs as { label?: unknown }).label === target.pt)
            )
            if (ptIdx < 0) break
            const ptAct = working[ptIdx]!
            seenKeys.add(ptAct.actionKey)
            const ptAlias = asString((ptAct.inputs as { alias?: unknown }).alias) ?? target.pt
            const ptLabel = asString((ptAct.inputs as { label?: unknown }).label) ?? target.pt
            const is3dPt = ptAct.actionId === "solid.create_point"

            if (is3dPt) {
              const rawPos = (ptAct.inputs as { position?: unknown }).position as Partial<Vector3> | undefined
              const posE = rawPos && Number.isFinite(rawPos.x) && Number.isFinite(rawPos.y) && Number.isFinite(rawPos.z)
                ? { x: rawPos.x!, y: rawPos.y!, z: rawPos.z! }
                : p3ByLabel.get(target.pt)
              const posF = p3ByLabel.get(target.from)
              const posT = p3ByLabel.get(target.to)
              if (!posE || !posF || !posT) continue
              const d = { x: posT.x - posF.x, y: posT.y - posF.y, z: posT.z - posF.z }
              const len2 = d.x * d.x + d.y * d.y + d.z * d.z
              if (!(len2 > 1e-12)) continue
              const rawT = ((posE.x - posF.x) * d.x + (posE.y - posF.y) * d.y + (posE.z - posF.z) * d.z) / len2
              const proj = { x: posF.x + d.x * rawT, y: posF.y + d.y * rawT, z: posF.z + d.z * rawT }
              if (distanceVector3(posE, proj) > 1e-2) continue
              const tClamped = rawT >= -1e-3 && rawT <= 1 + 1e-3 ? Math.min(1, Math.max(0, rawT)) : rawT

              const segIdx = working.findIndex((a) => {
                if (a.actionId !== "solid.create_segment") return false
                const vns = (a.inputs as { vertexNames?: unknown }).vertexNames
                return Array.isArray(vns) && vns.length === 2 && ((vns[0] === target.from && vns[1] === target.to) || (vns[0] === target.to && vns[1] === target.from))
              })
              if (segIdx >= 0) {
                const segAct = working[segIdx]!
                const segAlias = asString((segAct.inputs as { alias?: unknown }).alias)
                const vns = (segAct.inputs as { vertexNames: string[] }).vertexNames
                if (segAlias) {
                  const param = vns[0] === target.to ? 1 - tClamped : tClamped
                  const boundAct = {
                    actionId: "dynamic.create_bound_point",
                    actionKey: ptAct.actionKey,
                    factIds: [],
                    inputs: { alias: ptAlias, label: ptLabel, host: { scope: "draft", alias: segAlias }, parameter: param }
                  } as unknown as DraftAction
                  const reordered = placeBoundAfterHost(ptIdx, segIdx, boundAct)
                  if (reordered) {
                    working = reordered
                    upgraded = true
                    continue
                  }
                }
              }
              let polyIdx = -1
              let matchedEdge: { hostSub: number; reversed: boolean } | null = null
              for (let idx = 0; idx < working.length; idx += 1) {
                const found = findSolidEdgeHostSub(docBefore, working[idx]!, target.from, target.to, posF, posT)
                if (found) {
                  polyIdx = idx
                  matchedEdge = found
                  break
                }
              }
              if (polyIdx >= 0 && matchedEdge && tClamped >= 0 && tClamped <= 1) {
                const polyAct = working[polyIdx]!
                const polyAlias = asString((polyAct.inputs as { alias?: unknown }).alias)
                if (polyAlias) {
                  const boundAct = {
                    actionId: "dynamic.create_bound_point",
                    actionKey: ptAct.actionKey,
                    factIds: [],
                    inputs: {
                      alias: ptAlias,
                      label: ptLabel,
                      host: { scope: "draft", alias: polyAlias },
                      hostSub: matchedEdge.hostSub,
                      parameter: matchedEdge.reversed ? 1 - tClamped : tClamped
                    }
                  } as unknown as DraftAction
                  const reordered = placeBoundAfterHost(ptIdx, polyIdx, boundAct)
                  if (reordered) {
                    working = reordered
                    upgraded = true
                  }
                }
              }
            } else {
              const rawX = (ptAct.inputs as { x?: unknown }).x
              const rawY = (ptAct.inputs as { y?: unknown }).y
              const posE = typeof rawX === "number" && Number.isFinite(rawX) && typeof rawY === "number" && Number.isFinite(rawY)
                ? { x: rawX, y: rawY }
                : p2ByLabel.get(target.pt)
              const posF = p2ByLabel.get(target.from)
              const posT = p2ByLabel.get(target.to)
              if (!posE || !posF || !posT) continue
              const dx = posT.x - posF.x, dy = posT.y - posF.y
              const len2 = dx * dx + dy * dy
              if (!(len2 > 1e-12)) continue
              const rawT = ((posE.x - posF.x) * dx + (posE.y - posF.y) * dy) / len2
              if (Math.hypot(posE.x - (posF.x + dx * rawT), posE.y - (posF.y + dy * rawT)) > 1e-2) continue
              const segIdx = working.findIndex((a) => {
                if (a.actionId !== "planar.create_segment" && a.actionId !== "planar.create_line") return false
                const pts = (a.inputs as { points?: Coordinate[] }).points
                if (!Array.isArray(pts) || pts.length !== 2) return false
                return (
                  (Math.hypot(pts[0]!.x - posF.x, pts[0]!.y - posF.y) <= 1e-6 && Math.hypot(pts[1]!.x - posT.x, pts[1]!.y - posT.y) <= 1e-6) ||
                  (Math.hypot(pts[0]!.x - posT.x, pts[0]!.y - posT.y) <= 1e-6 && Math.hypot(pts[1]!.x - posF.x, pts[1]!.y - posF.y) <= 1e-6)
                )
              })
              if (segIdx >= 0) {
                const segAct = working[segIdx]!
                const segAlias = asString((segAct.inputs as { alias?: unknown }).alias)
                const pts = (segAct.inputs as { points: Coordinate[] }).points
                if (segAlias) {
                  const reversed = Math.hypot(pts[0]!.x - posT.x, pts[0]!.y - posT.y) <= 1e-6
                  const param = reversed ? 1 - rawT : rawT
                  const boundAct = {
                    actionId: "dynamic.create_bound_point",
                    actionKey: ptAct.actionKey,
                    factIds: [],
                    inputs: { alias: ptAlias, label: ptLabel, host: { scope: "draft", alias: segAlias }, parameter: param }
                  } as unknown as DraftAction
                  const reordered = placeBoundAfterHost(ptIdx, segIdx, boundAct)
                  if (reordered) {
                    working = reordered
                    upgraded = true
                  }
                }
              }
            }
          }
        }

        // 2. Plane / face bindings (e.g. M 在平面 ABCD 内)
        for (const target of faceTargets) {
          const seenFaceKeys = new Set<string>()
          for (let iter = 0; iter <= working.length + 2; iter++) {
            const ptIdx = working.findIndex((a) =>
              !seenFaceKeys.has(a.actionKey) &&
              a.actionId === "solid.create_point" &&
              ((a.inputs as { alias?: unknown }).alias === target.pt || (a.inputs as { label?: unknown }).label === target.pt)
            )
            if (ptIdx < 0) break
            const ptAct = working[ptIdx]!
            seenFaceKeys.add(ptAct.actionKey)
            const ptAlias = asString((ptAct.inputs as { alias?: unknown }).alias) ?? target.pt
            const ptLabel = asString((ptAct.inputs as { label?: unknown }).label) ?? target.pt
            const rawPos = (ptAct.inputs as { position?: unknown }).position as Partial<Vector3> | undefined
            const posM = rawPos && Number.isFinite(rawPos.x) && Number.isFinite(rawPos.y) && Number.isFinite(rawPos.z)
              ? { x: rawPos.x!, y: rawPos.y!, z: rawPos.z! }
              : p3ByLabel.get(target.pt)
            const faceVerts = target.verts.map((v) => p3ByLabel.get(v)).filter((v): v is Vector3 => Boolean(v))
            if (!posM || faceVerts.length !== target.verts.length) continue
            const existingFace = findMatchingFaceInDoc(docBefore, working, faceVerts, posM)
            if (existingFace) {
              const hostIdx = working.findIndex((a) => (a.inputs as { alias?: unknown }).alias === existingFace.faceAlias)
              const projExisting = existingFace.hostFace.closestParameter(posM)
              const boundFacePt = {
                actionId: "dynamic.create_face_point",
                actionKey: ptAct.actionKey,
                factIds: [],
                inputs: {
                  alias: ptAlias,
                  label: ptLabel,
                  face: { scope: "draft", alias: existingFace.faceAlias },
                  ...(existingFace.faceSub !== undefined ? { faceSub: existingFace.faceSub } : {}),
                  uv: [projExisting.u, projExisting.v ?? 0]
                }
              } as unknown as DraftAction
              if (hostIdx >= 0) {
                const reordered = placeBoundAfterHost(ptIdx, hostIdx, boundFacePt)
                if (reordered) {
                  working = reordered
                  upgraded = true
                  continue
                }
              }
            }
            const fh = faceHost3(faceVerts)
            if (!fh) continue
            const proj = fh.closestParameter(posM)
            if (distanceVector3(fh.evaluate(proj), posM) > 1e-2) continue
            const faceAlias = `face_bind_${target.pt}_${target.verts.join("")}_${seenFaceKeys.size}`
            const faceAction = {
              actionId: "solid.create_face",
              actionKey: `${ptAct.actionKey}-face`,
              factIds: [],
              inputs: { alias: faceAlias, label: `面 ${target.verts.join("")}`, vertices: faceVerts, vertexNames: target.verts }
            } as DraftAction
            const boundFacePt = {
              actionId: "dynamic.create_face_point",
              actionKey: ptAct.actionKey,
              factIds: [],
              inputs: { alias: ptAlias, label: ptLabel, face: { scope: "draft", alias: faceAlias }, uv: [proj.u, proj.v ?? 0] }
            } as unknown as DraftAction
            const next = [...working]
            next.splice(ptIdx, 1, faceAction, boundFacePt)
            working = next
            upgraded = true
          }
        }

        // 3. 2D curve / line alias bindings (e.g. P 在椭圆 C 上)
        for (const target of curveTargets) {
          const ptIdx = working.findIndex((a) =>
            a.actionId === "planar.create_point" &&
            ((a.inputs as { alias?: unknown }).alias === target.pt || (a.inputs as { label?: unknown }).label === target.pt)
          )
          if (ptIdx < 0) continue
          const ptAct = working[ptIdx]!
          const ptAlias = asString((ptAct.inputs as { alias?: unknown }).alias) ?? target.pt
          const ptLabel = asString((ptAct.inputs as { label?: unknown }).label) ?? target.pt
          const pos2 = p2ByLabel.get(target.pt)
          if (!pos2) continue
          const hostIdx = working.findIndex((a) => {
            if (!a.actionId.startsWith("planar.create_") && a.actionId !== "function.create_graph") return false
            if (a.actionId === "planar.create_point") return false
            const inp = a.inputs as { alias?: unknown; label?: unknown }
            return inp.alias === target.hostName || inp.label === target.hostName
          })
          if (hostIdx < 0) continue
          const hostAct = working[hostIdx]!
          const hostAlias = asString((hostAct.inputs as { alias?: unknown }).alias)
          const hostLabel = asString((hostAct.inputs as { label?: unknown }).label) ?? hostAlias
          const hostPrim = docBefore.primitives.find((p) => (p.label ?? p.id) === hostLabel && p.type !== "point")
          if (!hostAlias || !hostPrim) continue
          const u = projectOntoPath(hostPrim, pos2, docBefore.parameters)
          const evalPt = u !== null ? pathConstraint(hostPrim, docBefore.parameters)?.evaluate(u) : null
          if (u === null || !evalPt || Math.hypot(evalPt.x - pos2.x, evalPt.y - pos2.y) > 1e-2) continue
          const boundAct = {
            actionId: "dynamic.create_bound_point",
            actionKey: ptAct.actionKey,
            factIds: [],
            inputs: { alias: ptAlias, label: ptLabel, host: { scope: "draft", alias: hostAlias }, parameter: u }
          } as unknown as DraftAction
          const reordered = placeBoundAfterHost(ptIdx, hostIdx, boundAct)
          if (reordered) {
            working = reordered
            upgraded = true
          }
        }

        // 4. 主动补全题干中与动点相关的线段，并由相交辅助线 / 题干平面与二面角自动物化 face3（复用已有动点/顶点）
        const enrichedWorking = enrichPromptSegmentsAndFaces(working, docBefore, options.problemText)
        if (enrichedWorking) {
          working = enrichedWorking
          upgraded = true
        }

        if (upgraded) {
          const testUpgrade = compilePlan(
            { schemaVersion: PLAN_SCHEMA_VERSION, kind: "plan", goal: "stmt-bound-verify", factIds: [], actions: working },
            { document: createEmptyDocument(ws), workspace: ws, capabilityRevision: "draft", conversationId: "ds-stmt-verify" }
          )
          if (testUpgrade.ok && testUpgrade.draftDocument !== null) {
            primaryActions = working
          }
        }
      }
    }
    if (branchActionBuckets.size === 0) {
      const ws: GeometryDocument["workspace"] = primaryActions.some((a) => a.actionId.startsWith("solid.") || a.actionId.startsWith("derived.") || a.actionId.startsWith("section."))
        ? "geometry3d"
        : options.workspace === "geometry3d"
          ? "conics"
          : options.workspace
      const promotedPoly = promoteStandalonePolyhedronVertices(primaryActions, ws, options.problemText)
      if (promotedPoly) {
        if (!options.problemText) {
          primaryActions = promotedPoly
        } else {
          const testBefore = compilePlan(
            { schemaVersion: PLAN_SCHEMA_VERSION, kind: "plan", goal: "promote-before", factIds: [], actions: primaryActions },
            { document: createEmptyDocument(ws), workspace: ws, capabilityRevision: "draft", conversationId: "ds-promote-before" }
          )
          const testAfter = compilePlan(
            { schemaVersion: PLAN_SCHEMA_VERSION, kind: "plan", goal: "promote-after", factIds: [], actions: promotedPoly },
            { document: createEmptyDocument(ws), workspace: ws, capabilityRevision: "draft", conversationId: "ds-promote-after" }
          )
          if (testBefore.ok && testBefore.draftDocument && testAfter.ok && testAfter.draftDocument) {
            const certBefore = certifyDrawingAgainstContract({
              prompt: options.problemText,
              document: testBefore.draftDocument,
              candidateHash: snap.candidateHash,
              sourceHash: snap.candidateHash,
              plan: { schemaVersion: PLAN_SCHEMA_VERSION, kind: "plan", goal: "before", factIds: [], actions: primaryActions }
            })
            const certAfter = certifyDrawingAgainstContract({
              prompt: options.problemText,
              document: testAfter.draftDocument,
              candidateHash: snap.candidateHash,
              sourceHash: snap.candidateHash,
              plan: { schemaVersion: PLAN_SCHEMA_VERSION, kind: "plan", goal: "after", factIds: [], actions: promotedPoly }
            })
            if ((certAfter.failedObligations?.length ?? 0) <= (certBefore.failedObligations?.length ?? 0)) {
              primaryActions = promotedPoly
            }
          }
        }
      }
      const consolidated = consolidateSolidScaffolding(primaryActions, ws)
      if (consolidated && consolidated.length > 0 && consolidated.length < primaryActions.length) {
        const testBase = compilePlan(
          { schemaVersion: PLAN_SCHEMA_VERSION, kind: "plan", goal: "consolidate-before", factIds: [], actions: primaryActions },
          { document: createEmptyDocument(ws), workspace: ws, capabilityRevision: "draft", conversationId: "ds-consolidate-before" }
        )
        const testAfter = compilePlan(
          { schemaVersion: PLAN_SCHEMA_VERSION, kind: "plan", goal: "consolidate-after", factIds: [], actions: consolidated },
          { document: createEmptyDocument(ws), workspace: ws, capabilityRevision: "draft", conversationId: "ds-consolidate-after" }
        )
        if (testBase.ok && testBase.draftDocument && testAfter.ok && testAfter.draftDocument) {
          if (!options.problemText) {
            primaryActions = consolidated
          } else {
            const certBefore = certifyDrawingAgainstContract({
              prompt: options.problemText,
              document: testBase.draftDocument,
              candidateHash: snap.candidateHash,
              sourceHash: snap.candidateHash,
              plan: { schemaVersion: PLAN_SCHEMA_VERSION, kind: "plan", goal: "before", factIds: [], actions: primaryActions }
            })
            const certAfter = certifyDrawingAgainstContract({
              prompt: options.problemText,
              document: testAfter.draftDocument,
              candidateHash: snap.candidateHash,
              sourceHash: snap.candidateHash,
              plan: { schemaVersion: PLAN_SCHEMA_VERSION, kind: "plan", goal: "after", factIds: [], actions: consolidated }
            })
            if ((certAfter.failedObligations?.length ?? 0) <= (certBefore.failedObligations?.length ?? 0)) {
              primaryActions = consolidated
            }
          }
        }
      }
    }
    const rawGoal = asString(input.goal)?.trim();
    const rawAnswer = asString(input.answer)?.trim();
    const rawNorms = Array.isArray(input.normalisations)
      ? input.normalisations.flatMap((entry) => {
          if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return []
          const obj = entry as Record<string, unknown>
          const original = asString(obj.original)
          const normalized = asString(obj.normalized)
          return original && normalized ? [{ original, normalized }] : []
        })
      : []
    const safeGoal = rawGoal ? (rawGoal.length > 200 ? `${rawGoal.slice(0, 197)}...` : rawGoal) : "DS 动作级构图候选";
    let plan: PlanEnvelope = {
      schemaVersion: PLAN_SCHEMA_VERSION,
      kind: "plan",
      goal: safeGoal,
      factIds: [],
      actions: [...primaryActions],
      ...(rawAnswer ? { answer: rawAnswer } : {}),
      ...(rawNorms.length > 0 ? { normalisations: rawNorms } : {}),
      ...(symbolicDisplays.size === 0 ? {} : {
        assumptions: primaryActions.flatMap((action) => {
          const display = symbolicDisplays.get(action.actionKey)
          return display === undefined ? [] : [
            `${display.symbol} > 0; display ${display.displayScale} is a drawing scale only, not a value inferred for ${display.symbol}`
          ]
        })
      })
    }
    const finalSlices: readonly DsActionStateSlice[] | undefined =
      recordedSlices.length > 0 ? [...recordedSlices] : undefined

    if (options.problemText && symbolicDisplays.size === 0 && plan.kind === "plan") {
      const ws: GeometryDocument["workspace"] =
        plan.actions.some((a) => a.actionId.startsWith("solid.") || a.actionId.startsWith("derived.") || a.actionId.startsWith("section."))
          ? "geometry3d"
          : options.workspace === "geometry3d"
            ? "conics"
            : options.workspace
      const compiled = compilePlan(plan, {
        document: createEmptyDocument(ws),
        conversationId: "ds-finish-check",
        documentGeneration: 0,
        workspace: ws
      })
      const doc = compiled.ok && compiled.draftDocument ? compiled.draftDocument : createEmptyDocument(ws)
      const enrichedActions = enrichPromptSegmentsAndFaces(plan.actions, doc, options.problemText)
      if (enrichedActions) {
        const enrichedPlan: PlanEnvelope = { ...plan, actions: enrichedActions }
        const enrichedCompiled = compilePlan(enrichedPlan, {
          document: createEmptyDocument(ws),
          conversationId: "ds-route-face-check",
          documentGeneration: 0,
          workspace: ws
        })
        if (enrichedCompiled.ok) {
          plan = enrichedPlan
        }
      }
    }
    const rawScope = asString(input.scopeId)?.trim()
    const normalizedScope = rawScope
      ? (/^(?:subquestion:(\d+)|[（(]?(\d+)[)）]?)$/.exec(rawScope)
          ? `subquestion:${/^(?:subquestion:(\d+)|[（(]?(\d+)[)）]?)$/.exec(rawScope)![1] ?? /^(?:subquestion:(\d+)|[（(]?(\d+)[)）]?)$/.exec(rawScope)![2]}`
          : rawScope === "shared" ? "shared" : undefined)
      : undefined
    const answerDeclaresPart2Infeasible = Boolean(
      (rawAnswer || rawGoal) &&
      /(?:第\s*[（(]?2[)）]?\s*问|subquestion[:\s]*2|PF₁⊥PF₂|b\s*[>≥]\s*c)[\s\S]{0,60}?(?:无解|不存在|不成立|矛盾|不可行|infeasible)/i.test(`${rawGoal ?? ""} ${rawAnswer ?? ""}`)
    )
    const omittedMovingP = !readP2("P") && !readP3("P")
    const resolvedScopeId = normalizedScope
      ?? (answerDeclaresPart2Infeasible || (ctx.flags.sawInfeasibleConicPerp && omittedMovingP) ? "subquestion:1" : undefined)
      ?? (finalSlices?.length === 1 && /^subquestion:\d+$/.test(finalSlices[0]!.scopeId) ? finalSlices[0]!.scopeId : undefined)
    let effectiveScopeId = resolvedScopeId
    if (options.problemText && symbolicDisplays.size === 0 && branchActionBuckets.size === 0 && plan.kind === "plan") {
      const certWs: GeometryDocument["workspace"] =
        plan.actions.some((a) => a.actionId.startsWith("solid.") || a.actionId.startsWith("derived.") || a.actionId.startsWith("section."))
          ? "geometry3d"
          : options.workspace === "geometry3d"
            ? "conics"
            : options.workspace
      const certCompiled = compilePlan(plan, {
        document: createEmptyDocument(certWs),
        conversationId: "ds-finish-precert",
        documentGeneration: 0,
        workspace: certWs
      })
      if (certCompiled.ok && certCompiled.draftDocument) {
        const finalDoc = certCompiled.draftDocument
        effectiveScopeId = resolveInfeasibleEllipseFallbackScope({
          prompt: options.problemText,
          document: finalDoc,
          plan,
          ...(resolvedScopeId === undefined ? {} : { requestedScopeId: resolvedScopeId })
        }) ?? resolvedScopeId
        if (
          !ctx.flags.sawHigherMathQuery &&
          !hasExplicitHigherMathIntent(options.problemText) &&
          ctx.flags.inSessionCertRejections < 2 &&
          snap.candidateHash !== ctx.flags.lastPreCertRejectedHash
        ) {
          const cert = certifyDrawingAgainstContract({
            prompt: options.problemText,
            document: finalDoc,
            candidateHash: snap.candidateHash,
            sourceHash: snap.candidateHash,
            plan,
            ...(effectiveScopeId === undefined ? {} : { selectedScopeId: effectiveScopeId })
          })
          const failedChecks = (cert.report?.checks ?? []).filter((c) => c.status === "failed")
          const acceptanceReqs = deriveAcceptance(options.problemText)
          const needsPolyhedron = acceptanceReqs.some(
            (c) => c.kind === "has_primitive" && c.type === "polyhedron3"
          ) && !finalDoc.primitives.some((p) => p.type === "polyhedron3")
          const needsSphere = acceptanceReqs.some(
            (c) => c.kind === "has_primitive" && c.type === "sphere"
          ) && !finalDoc.primitives.some((p) => p.type === "sphere")
          const needsCircle = /以[^，,。；;\n]{0,18}为圆心的圆/.test(options.problemText)
            && !finalDoc.primitives.some((p) => p.type === "circle")
          const missingPts = cert.gate.status === "blocked" && Array.isArray(cert.missingEntities)
            ? cert.missingEntities.filter((m) => /^[A-Z][₁₂₃0-9'′]?$/.test(m))
            : []
          const missingFunctionChecks = cert.gate.status === "blocked"
            ? (cert.report?.checks ?? []).filter((c) => c.status === "unverified" && c.kind === "functionGraph")
            : []
          const extraGateFailures = cert.gate.status === "blocked" && Array.isArray(cert.failedObligations)
            ? cert.failedObligations
                .filter((f) => f.id.startsWith("circle-extreme-chords:") || f.id === "unparsed:tangent")
                .map((f) => f.detail)
            : []
          const hasConicRatioFailure = failedChecks.some((c) => c.kind === "segmentRatio") &&
            finalDoc.primitives.some((p) => p.type === "ellipse" || p.type === "hyperbola" || p.type === "parabola" || p.type === "circle")
          if (failedChecks.length > 0 || missingFunctionChecks.length > 0 || extraGateFailures.length > 0 || needsPolyhedron || needsSphere || needsCircle || missingPts.length > 0) {
            ctx.flags.inSessionCertRejections += 1
            ctx.flags.lastPreCertRejectedHash = snap.candidateHash
            const reasons = [
              ...failedChecks.map((c) => `${c.sourceText}：${c.reason}`),
              ...missingFunctionChecks.map((c) => `${c.sourceText}：${c.reason}（请保留已画函数，直接用 construct_tangent({ id, functionId, expression, mode: "graph" }) 补画缺失函数后重新调用 finish_candidate）`),
              ...extraGateFailures,
              ...(hasConicRatioFailure ? ["内核快捷求解提示：对于过定点与圆锥曲线相交且满足向量比值的弦直线，可直接用 construct_line({ id, throughPointId, conicId, chordRatio }) 由几何内核精确解出直线并再求交点！"] : []),
              ...(needsPolyhedron ? ["缺少三维多面体图元（polyhedron3）：请调用 construct_solid（可传已构造顶点名 vertexNames）生成实体，不要仅留零散点/线段。"] : []),
              ...(needsSphere ? ["缺少球体图元（sphere）：请调用 construct_circumsphere(solidId=...) 或 construct_solid(kind='sphere', ...) 生成球体。"] : []),
              ...(needsCircle ? ["缺少圆图元（circle）：题面提到以某点为圆心的圆，请保留当前已构造的点与曲线，直接调用 construct_circle(centerId=..., radius=...) 补画该圆后再调用 finish_candidate。"] : []),
              ...(missingPts.length > 0 ? [`题面点名缺失（导致未核验）：${missingPts.join("、")} —— 请保留当前已通过验证的主体图形，直接用 construct_point 补充缺失点（例如翻折题需补折前点坐标）后再调用 finish_candidate。`] : [])
            ]
            const seenPtLabels = new Set<string>()
            const ptCoordsSummary: string[] = []
            for (const p of finalDoc.primitives) {
              if (ptCoordsSummary.length >= 12) break
              if (p.type === "point" && p.label && !seenPtLabels.has(p.label)) {
                seenPtLabels.add(p.label)
                ptCoordsSummary.push(`${p.label}=(${Number(p.x.toFixed(4))},${Number(p.y.toFixed(4))})`)
              } else if (p.type === "point3" && p.label && !seenPtLabels.has(p.label)) {
                seenPtLabels.add(p.label)
                ptCoordsSummary.push(`${p.label}=(${Number(p.position.x.toFixed(4))},${Number(p.position.y.toFixed(4))},${Number(p.position.z.toFixed(4))})`)
              }
            }
            const coordNote = ptCoordsSummary.length > 0 ? `\n当前已构造点坐标：${ptCoordsSummary.join(", ")}` : ""
            return failRepairable(
              name,
              "diagram_condition_failed",
              `候选图尚未通过几何核验（第 ${ctx.flags.inSessionCertRejections}/2 次同会话自检），请保留已通过验证的点/曲线，仅用 repair_entity 修正以下偏差后重新调用 finish_candidate（切勿调用 request_clarification 质疑题面）：\n- ${reasons.join("\n- ")}${coordNote}`
            )
          }
        }
      }
    }
    return {
      ok: true,
      status: "accepted",
      action: name,
      stateChanged: false,
      candidateHash: snap.candidateHash,
      stepIndex: snap.stepIndex,
      primitiveCount: snap.primitiveCount,
      terminated: {
        plan,
        ...(effectiveScopeId === undefined ? {} : { selectedScopeId: effectiveScopeId }),
        ...(finalSlices !== undefined && finalSlices.length > 0 ? { slices: finalSlices } : {})
      }
    }
  }

  return null
}
