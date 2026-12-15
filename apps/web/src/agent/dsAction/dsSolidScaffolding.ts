/**
 * 三维实体脚手架收敛工具：将分散的独立顶点与面片动作归并提升为规范的闭合多面体（polyhedron3）动作序列。
 */
import { createEmptyDocument, type GeometryDocument, type Vector3 } from "@draw/dsl"
import { PLAN_SCHEMA_VERSION, compilePlan } from "@draw/agent-core"
import { distanceVector3, faceHost3, planeFromPoints } from "@draw/geometry-kernel"
import { type DraftAction } from "@draw/scene-graph"
import { findHostPrimitiveInDoc, findSolidEdgeHostSub } from "./dsPromptMaterialization"

function buildCoplanarPyramidPolyAction(
  apexEntry: { idx: number; action: DraftAction; label: string; pos: Vector3 },
  baseEntries: Array<{ idx: number; action: DraftAction; label: string; pos: Vector3 }>
): { polyAction: DraftAction; dropSet: Set<number>; insertAt: number } | null {
  if (baseEntries.length < 3) return null
  const basePts = baseEntries.map((e) => e.pos)
  const bPlane = planeFromPoints(basePts[0]!, basePts[1]!, basePts[2]!)
  if (!bPlane) return null
  const maxBaseDev = Math.max(...basePts.map((p) =>
    Math.abs(bPlane.normal.x * p.x + bPlane.normal.y * p.y + bPlane.normal.z * p.z + bPlane.constant)
  ))
  const apexDist = Math.abs(
    bPlane.normal.x * apexEntry.pos.x + bPlane.normal.y * apexEntry.pos.y + bPlane.normal.z * apexEntry.pos.z + bPlane.constant
  )
  if (maxBaseDev > 1e-3 || !(apexDist > 1e-5)) return null

  const nVec = bPlane.normal
  const centroid = basePts.reduce(
    (acc, p) => ({ x: acc.x + p.x / basePts.length, y: acc.y + p.y / basePts.length, z: acc.z + p.z / basePts.length }),
    { x: 0, y: 0, z: 0 }
  )
  const firstOff = { x: basePts[0]!.x - centroid.x, y: basePts[0]!.y - centroid.y, z: basePts[0]!.z - centroid.z }
  const uLen = Math.hypot(firstOff.x, firstOff.y, firstOff.z)
  if (!(uLen > 1e-9)) return null
  const u = { x: firstOff.x / uLen, y: firstOff.y / uLen, z: firstOff.z / uLen }
  const v = {
    x: nVec.y * u.z - nVec.z * u.y,
    y: nVec.z * u.x - nVec.x * u.z,
    z: nVec.x * u.y - nVec.y * u.x
  }
  const allEntries = [apexEntry, ...baseEntries]
  const baseIndices = baseEntries.map((_, i) => i + 1)
  const orderedBase = [...baseIndices].sort((ia, ib) => {
    const da = { x: allEntries[ia]!.pos.x - centroid.x, y: allEntries[ia]!.pos.y - centroid.y, z: allEntries[ia]!.pos.z - centroid.z }
    const db = { x: allEntries[ib]!.pos.x - centroid.x, y: allEntries[ib]!.pos.y - centroid.y, z: allEntries[ib]!.pos.z - centroid.z }
    return Math.atan2(da.x * v.x + da.y * v.y + da.z * v.z, da.x * u.x + da.y * u.y + da.z * u.z) -
      Math.atan2(db.x * v.x + db.y * v.y + db.z * v.z, db.x * u.x + db.y * u.y + db.z * u.z)
  })
  const apexOff = { x: apexEntry.pos.x - centroid.x, y: apexEntry.pos.y - centroid.y, z: apexEntry.pos.z - centroid.z }
  const dotApex = nVec.x * apexOff.x + nVec.y * apexOff.y + nVec.z * apexOff.z
  const baseFace = dotApex > 0 ? [...orderedBase].reverse() : orderedBase
  const lateralFaces = baseFace.map((bi, idx) => [0, baseFace[(idx + baseFace.length - 1) % baseFace.length]!, bi])

  const dropSet = new Set(allEntries.map((s) => s.idx))
  const insertAt = Math.min(...dropSet)
  const polyAction: DraftAction = {
    actionId: "solid.create_polyhedron",
    actionKey: `${apexEntry.action.actionKey}-poly`,
    factIds: [],
    inputs: {
      alias: "pyr",
      label: "pyr",
      vertices: allEntries.map((s) => s.pos),
      vertexNames: allEntries.map((s) => s.label),
      faces: [baseFace, ...lateralFaces]
    }
  } as unknown as DraftAction
  return { polyAction, dropSet, insertAt }
}

export function promoteStandalonePolyhedronVertices(
  actions: DraftAction[],
  workspace: GeometryDocument["workspace"],
  problemText?: string
): DraftAction[] | null {
  if (workspace !== "geometry3d") return null
  const hasRealSolid = actions.some((a) =>
    (a.actionId === "solid.create_polyhedron" && Array.isArray((a.inputs as { faces?: unknown[] }).faces) && (a.inputs as { faces: unknown[] }).faces.length > 1) ||
    a.actionId === "solid.create_prism" ||
    a.actionId === "solid.create_template"
  )
  if (hasRealSolid) return null

  const ptEntries: Array<{ idx: number; action: DraftAction; label: string; pos: Vector3 }> = []
  for (let i = 0; i < actions.length; i += 1) {
    const act = actions[i]!
    if (act.actionId !== "solid.create_point") continue
    const inp = act.inputs as { label?: unknown; alias?: unknown; position?: unknown; points?: unknown } | undefined
    const lbl = typeof inp?.label === "string" && inp.label.trim() ? inp.label.trim() : typeof inp?.alias === "string" ? inp.alias.trim() : ""
    const rawPos = (Array.isArray(inp?.points) ? inp.points[0] : inp?.position) as Vector3 | undefined
    if (!lbl || !rawPos || typeof rawPos.x !== "number" || typeof rawPos.y !== "number" || typeof rawPos.z !== "number") continue
    ptEntries.push({ idx: i, action: act, label: lbl, pos: rawPos })
  }
  if (ptEntries.length < 4) return null

  const byLabel = new Map(ptEntries.map((entry) => [entry.label, entry]))
  const tryCommitPoly = (built: { polyAction: DraftAction; dropSet: Set<number>; insertAt: number } | null): DraftAction[] | null => {
    if (!built) return null
    const rebuilt: DraftAction[] = []
    for (let i = 0; i < actions.length; i += 1) {
      if (i === built.insertAt) rebuilt.push(built.polyAction)
      if (!built.dropSet.has(i)) rebuilt.push(actions[i]!)
    }
    const compiled = compilePlan(
      { schemaVersion: PLAN_SCHEMA_VERSION, kind: "plan", goal: "promote-polyhedron", factIds: [], actions: rebuilt },
      { document: createEmptyDocument(workspace), workspace, capabilityRevision: "draft", conversationId: "ds-promote-polyhedron" }
    )
    return compiled.ok && compiled.draftDocument ? rebuilt : null
  }

  // 1. Named pyramid in prompt: e.g. 三棱锥 P-ABC, 四棱锥 P-ABCD, 五棱锥 S-ABCDE, 四面体 P-ABC
  if (problemText) {
    const pyrMatch = /(?:三棱锥|四棱锥|五棱锥|六棱锥|棱锥|四面体)\s*([A-Z])\s*[-−–—]?\s*([A-Z]{3,6})/.exec(problemText)
    if (pyrMatch) {
      const apexName = pyrMatch[1]!
      const baseNames = [...pyrMatch[2]!]
      const allNames = [apexName, ...baseNames]
      if (new Set(allNames).size === allNames.length && allNames.every((n) => byLabel.has(n))) {
        const res = tryCommitPoly(buildCoplanarPyramidPolyAction(byLabel.get(apexName)!, baseNames.map((n) => byLabel.get(n)!)))
        if (res) return res
      }
    }
    // 2. Named prism / cuboid / cube in prompt: e.g. 三棱柱 ABC-A₁B₁C₁, 正方体 ABCD-A₁B₁C₁D₁
    const prismMatch = /(?:正三棱柱|直三棱柱|三棱柱|正四棱柱|直四棱柱|四棱柱|直棱柱|棱柱|长方体|正方体)\s*([A-Z]{3,4})\s*[-−–—]\s*((?:[A-Z](?:[₁1'′])?){3,4})/.exec(problemText)
    if (prismMatch) {
      const bottomNames = [...prismMatch[1]!]
      const topTokens = [...prismMatch[2]!.matchAll(/[A-Z](?:[₁1'′])?/g)].map((m) => m[0]!)
      const resolveVert = (tok: string) => byLabel.get(tok) ?? byLabel.get(tok.replace("1", "₁")) ?? byLabel.get(tok.replace("₁", "1")) ?? byLabel.get(tok.replace("'", "′"))
      if (bottomNames.length === topTokens.length && bottomNames.length >= 3) {
        const botEntries = bottomNames.map((n) => byLabel.get(n))
        const topEntries = topTokens.map(resolveVert)
        if (botEntries.every((e): e is typeof ptEntries[number] => e !== undefined) && topEntries.every((e): e is typeof ptEntries[number] => e !== undefined)) {
          const k = botEntries.length
          const allEntries = [...botEntries, ...topEntries]
          if (new Set(allEntries.map((e) => e.idx)).size === 2 * k) {
            const bPlane = planeFromPoints(botEntries[0]!.pos, botEntries[1]!.pos, botEntries[2]!.pos)
            const tPlane = planeFromPoints(topEntries[0]!.pos, topEntries[1]!.pos, topEntries[2]!.pos)
            if (bPlane && tPlane) {
              const sep = Math.abs(bPlane.normal.x * topEntries[0]!.pos.x + bPlane.normal.y * topEntries[0]!.pos.y + bPlane.normal.z * topEntries[0]!.pos.z + bPlane.constant)
              if (sep > 1e-5) {
                const bottomFace = Array.from({ length: k }, (_, i) => i)
                const topFace = Array.from({ length: k }, (_, i) => k + i)
                const lateralFaces = Array.from({ length: k }, (_, i) => [i, (i + 1) % k, k + ((i + 1) % k), k + i])
                const dropSet = new Set(allEntries.map((e) => e.idx))
                const insertAt = Math.min(...dropSet)
                const polyAction: DraftAction = {
                  actionId: "solid.create_polyhedron",
                  actionKey: `${botEntries[0]!.action.actionKey}-poly`,
                  factIds: [],
                  inputs: {
                    alias: "prism",
                    label: "prism",
                    vertices: allEntries.map((e) => e.pos),
                    vertexNames: allEntries.map((e) => e.label),
                    faces: [bottomFace, topFace, ...lateralFaces]
                  }
                } as unknown as DraftAction
                const res = tryCommitPoly({ polyAction, dropSet, insertAt })
                if (res) return res
              }
            }
          }
        }
      }
    }
  }

  // 3. Fallback: 3+ triangle faces referencing 4 unique vertices (tetrahedron)
  const triNames = new Set<string>()
  const faceActs = actions.filter((a) => a.actionId === "solid.create_face")
  if (faceActs.length >= 3) {
    for (const fa of faceActs) {
      const vns = (fa.inputs as { vertexNames?: unknown }).vertexNames
      if (Array.isArray(vns) && vns.length === 3 && vns.every((v): v is string => typeof v === "string")) {
        vns.forEach((v) => triNames.add(v))
      }
    }
    if (triNames.size === 4 && [...triNames].every((n) => byLabel.has(n))) {
      const sel = [...triNames].map((n) => byLabel.get(n)!)
      const res = tryCommitPoly(buildCoplanarPyramidPolyAction(sel[0]!, sel.slice(1)))
      if (res) return res
    }
  }

  // 4. Fallback: exact 4 or 5 standalone 3D points forming a pyramid (1 apex + 3 or 4 coplanar base points)
  if (ptEntries.length === 4 || ptEntries.length === 5) {
    for (let apexIdx = 0; apexIdx < ptEntries.length; apexIdx += 1) {
      const apex = ptEntries[apexIdx]!
      const base = ptEntries.filter((_, i) => i !== apexIdx)
      const res = tryCommitPoly(buildCoplanarPyramidPolyAction(apex, base))
      if (res) return res
    }
  }
  return null
}

export function consolidateSolidScaffolding(
  actions: DraftAction[],
  workspace: GeometryDocument["workspace"]
): DraftAction[] | null {
  const solidActs = actions.filter((a) =>
    (a.actionId === "solid.create_polyhedron" && !(Array.isArray((a.inputs as { faces?: unknown[] }).faces) && (a.inputs as { faces: unknown[] }).faces.length === 1)) ||
    a.actionId === "solid.create_prism" ||
    a.actionId === "solid.create_template"
  )
  if (solidActs.length === 0) return null

  const baseCompile = compilePlan(
    { schemaVersion: PLAN_SCHEMA_VERSION, kind: "plan", goal: "consolidate-base", factIds: [], actions },
    { document: createEmptyDocument(workspace), workspace, capabilityRevision: "draft", conversationId: "ds-consolidate-base" }
  )
  const doc = baseCompile.ok ? baseCompile.draftDocument : null
  if (!doc) return null

  const ptPosById = new Map<string, Vector3>()
  const ptLabelById = new Map<string, string>()
  for (const p of doc.primitives) {
    if (p.type === "point3") {
      ptPosById.set(p.id, p.position)
      if (p.label) ptLabelById.set(p.id, p.label)
    }
  }

  let working = [...actions]
  const removeKeys = new Set<string>()
  let earliestRemovedIdx = Number.POSITIVE_INFINITY
  let targetSolidIdx = -1

  for (const solidAct of solidActs) {
    const solidAlias = typeof (solidAct.inputs as { alias?: unknown }).alias === "string" ? (solidAct.inputs as { alias: string }).alias : null
    const solidPrim = findHostPrimitiveInDoc(doc, solidAct)
    if (!solidAlias || !solidPrim || solidPrim.type !== "polyhedron3") continue
    const solidVertices = solidPrim.vertexIds.map((id) => ({ id, label: ptLabelById.get(id), pos: ptPosById.get(id) })).filter((v): v is { id: string; label: string | undefined; pos: Vector3 } => Boolean(v.pos))
    const solidFaces = solidPrim.faceIds.map((fid, idx) => {
      const fPrim = doc.primitives.find((p) => p.id === fid)
      if (fPrim?.type !== "face3") return null
      const verts = fPrim.pointIds.map((pid) => ptPosById.get(pid)).filter((v): v is Vector3 => Boolean(v))
      const fh = faceHost3(verts)
      if (!fh) return null
      const fPos = fid.lastIndexOf(":f")
      const sub = fPos >= 0 ? Number(fid.slice(fPos + 2)) : idx
      return { faceId: fid, faceSub: Number.isInteger(sub) && sub >= 0 ? sub : idx, verts, fh }
    }).filter((x): x is NonNullable<typeof x> => Boolean(x))

    const currentSolidIdx = working.findIndex((a) => a.actionKey === solidAct.actionKey)
    if (currentSolidIdx < 0) continue

    // 1. Rebind bound points on redundant standalone segments matching a solid edge
    const segAliasesToDrop = new Map<string, { hostSub: number; segVerts: [Vector3, Vector3]; segActionKey: string; segIdx: number }>()
    for (let i = 0; i < working.length; i += 1) {
      const act = working[i]!
      if (act.actionId !== "solid.create_segment") continue
      const inp = act.inputs as { alias?: unknown; vertexNames?: unknown; dashed?: unknown }
      if (inp.dashed === true) continue
      const segAlias = typeof inp.alias === "string" ? inp.alias : null
      const vns = Array.isArray(inp.vertexNames) ? inp.vertexNames.filter((x): x is string => typeof x === "string") : []
      if (!segAlias || vns.length !== 2) continue
      const ptByLabel = (lbl: string) => {
        const found = doc.primitives.find((p): p is Extract<GeometryDocument["primitives"][number], { type: "point3" }> => p.type === "point3" && p.label === lbl)
        return found?.position
      }
      const pA = solidVertices.find((v) => v.label === vns[0])?.pos ?? ptByLabel(vns[0]!)
      const pB = solidVertices.find((v) => v.label === vns[1])?.pos ?? ptByLabel(vns[1]!)
      if (!pA || !pB) continue
      const edgeMatch = findSolidEdgeHostSub(doc, solidAct, vns[0]!, vns[1]!, pA, pB)
      if (edgeMatch) {
        segAliasesToDrop.set(segAlias, { hostSub: edgeMatch.hostSub, segVerts: [pA, pB], segActionKey: act.actionKey, segIdx: i })
      }
    }
    if (segAliasesToDrop.size > 0) {
      working = working.map((act) => {
        if (act.actionId !== "dynamic.create_bound_point") return act
        const inp = act.inputs as { host?: { scope?: string; alias?: string }; parameter?: number }
        const hAlias = inp.host?.scope === "draft" ? inp.host.alias : undefined
        const segInfo = hAlias ? segAliasesToDrop.get(hAlias) : undefined
        if (!segInfo) return act
        const edgePrim = doc.primitives.find((p) => p.type === "edge3" && p.id === `${solidPrim.id}:e${segInfo.hostSub}`)
        if (edgePrim?.type !== "edge3" || edgePrim.pointIds.length !== 2) return act
        const eP0 = ptPosById.get(edgePrim.pointIds[0]!)
        const eP1 = ptPosById.get(edgePrim.pointIds[1]!)
        if (!eP0 || !eP1) return act
        const reversed = distanceVector3(eP0, segInfo.segVerts[1]) <= 1e-4 && distanceVector3(eP1, segInfo.segVerts[0]) <= 1e-4
        const param = typeof inp.parameter === "number" ? (reversed ? 1 - inp.parameter : inp.parameter) : 0.5
        return {
          ...act,
          inputs: {
            ...act.inputs,
            host: { scope: "draft", alias: solidAlias },
            hostSub: segInfo.hostSub,
            parameter: param
          }
        } as unknown as DraftAction
      })
      for (const [segAlias, segInfo] of segAliasesToDrop) {
        const stillReferenced = working.some((act) => act.actionKey !== segInfo.segActionKey && JSON.stringify(act.inputs).includes(`"${segAlias}"`))
        if (!stillReferenced) {
          removeKeys.add(segInfo.segActionKey)
          earliestRemovedIdx = Math.min(earliestRemovedIdx, segInfo.segIdx)
        }
      }
    }

    // 2. Rebind face points on redundant standalone faces duplicating an exact polyhedron face
    // Only drop when both polygons share the exact same vertex set so valid sub-faces (e.g. △AEF ⊂ ABCD) are preserved.
    const isExactFaceMatch = (verts: readonly Vector3[], solidVerts: readonly Vector3[]): boolean =>
      verts.length === solidVerts.length &&
      verts.every((v) => solidVerts.some((sv) => distanceVector3(v, sv) <= 1e-2)) &&
      solidVerts.every((sv) => verts.some((v) => distanceVector3(sv, v) <= 1e-2))
    const faceAliasesToDrop = new Map<string, { targetFace: (typeof solidFaces)[number]; faceActionKey: string; faceIdx: number }>()
    for (let i = 0; i < working.length; i += 1) {
      const act = working[i]!
      if (act.actionId !== "solid.create_face") continue
      const inp = act.inputs as { alias?: unknown; vertices?: Vector3[] }
      const faceAlias = typeof inp.alias === "string" ? inp.alias : null
      const verts = Array.isArray(inp.vertices) ? inp.vertices : []
      if (!faceAlias || verts.length < 3) continue
      const hostFaceMatch = solidFaces.find((sf) => isExactFaceMatch(verts, sf.verts))
      if (hostFaceMatch) {
        faceAliasesToDrop.set(faceAlias, { targetFace: hostFaceMatch, faceActionKey: act.actionKey, faceIdx: i })
      }
    }
    if (faceAliasesToDrop.size > 0) {
      working = working.map((act) => {
        if (act.actionId !== "dynamic.create_face_point") return act
        const inp = act.inputs as { alias?: string; face?: { scope?: string; alias?: string }; uv?: [number, number] }
        const fAlias = inp.face?.scope === "draft" ? inp.face.alias : undefined
        const faceInfo = fAlias ? faceAliasesToDrop.get(fAlias) : undefined
        if (!faceInfo) return act
        const existingPt = doc.primitives.find((p) => p.type === "point3" && (p.label === (act.inputs as { label?: string }).label || p.id === inp.alias || p.label === inp.alias))
        const worldPos = existingPt?.type === "point3" ? existingPt.position : null
        if (!worldPos) return act
        const proj = faceInfo.targetFace.fh.closestParameter(worldPos)
        return {
          ...act,
          inputs: {
            ...act.inputs,
            face: { scope: "draft", alias: solidAlias },
            faceSub: faceInfo.targetFace.faceSub,
            uv: [proj.u, proj.v ?? 0]
          }
        } as unknown as DraftAction
      })
      for (const [faceAlias, faceInfo] of faceAliasesToDrop) {
        const stillReferenced = working.some((act) => act.actionKey !== faceInfo.faceActionKey && JSON.stringify(act.inputs).includes(`"${faceAlias}"`))
        if (!stillReferenced) {
          removeKeys.add(faceInfo.faceActionKey)
          earliestRemovedIdx = Math.min(earliestRemovedIdx, faceInfo.faceIdx)
        }
      }
    }

    // 3. Drop redundant standalone free points that duplicate the solid's own named vertices
    for (let i = 0; i < working.length; i += 1) {
      const act = working[i]!
      if (act.actionId !== "solid.create_point") continue
      const inp = act.inputs as { alias?: unknown; label?: unknown; position?: Vector3 }
      const ptAlias = typeof inp.alias === "string" ? inp.alias : null
      const ptLabel = typeof inp.label === "string" ? inp.label : ptAlias
      if (!ptAlias || !ptLabel || !inp.position) continue
      const matchesSolidVertex = solidVertices.some((sv) =>
        sv.label === ptLabel && distanceVector3(sv.pos, inp.position!) <= 1e-4
      )
      if (!matchesSolidVertex) continue
      // Keep only if another remaining action references a distinct internal alias different from label
      const aliasDiffReferenced = ptAlias !== ptLabel && working.some((other) =>
        other.actionKey !== act.actionKey && !removeKeys.has(other.actionKey) && JSON.stringify(other.inputs).includes(`"${ptAlias}"`)
      )
      if (!aliasDiffReferenced) {
        removeKeys.add(act.actionKey)
        earliestRemovedIdx = Math.min(earliestRemovedIdx, i)
      }
    }

    if (earliestRemovedIdx < currentSolidIdx) {
      targetSolidIdx = currentSolidIdx
    }
  }

  if (removeKeys.size === 0) return null
  if (targetSolidIdx >= 0 && earliestRemovedIdx < targetSolidIdx) {
    const solidAct = working[targetSolidIdx]!
    const withoutRemoved = working.filter((a) => !removeKeys.has(a.actionKey) && a.actionKey !== solidAct.actionKey)
    const insertAt = Math.min(
      withoutRemoved.length,
      working.slice(0, earliestRemovedIdx).filter((a) => !removeKeys.has(a.actionKey)).length
    )
    withoutRemoved.splice(insertAt, 0, solidAct)
    return withoutRemoved
  }
  return working.filter((a) => !removeKeys.has(a.actionKey))
}
