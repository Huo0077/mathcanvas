/**
 * 题面几何实体自动补全与宿主边/面匹配辅助：在候选图收尾阶段补齐题干提及但漏画的线段、面片与点名切分。
 */
import { type GeometryDocument, type Vector3 } from "@draw/dsl"
import { solveConstraint3d } from "@draw/agent-core"
import { distanceVector3, faceHost3 } from "@draw/geometry-kernel"
import { type DraftAction } from "@draw/scene-graph"

export function findHostPrimitiveInDoc(doc: GeometryDocument, act: DraftAction) {
  const inp = act.inputs as { alias?: unknown; label?: unknown } | undefined
  const targetLabel = typeof inp?.label === "string" && inp.label.trim().length > 0
    ? inp.label.trim()
    : typeof inp?.alias === "string" && inp.alias.trim().length > 0
      ? inp.alias.trim()
      : null
  if (!targetLabel) return undefined
  const expectedTypes = new Set<string>(
    act.actionId === "solid.create_segment" ? ["segment3"] :
    act.actionId === "solid.create_face" ? ["face3"] :
    act.actionId === "solid.create_polyhedron" || act.actionId === "solid.create_prism" || act.actionId === "solid.create_template" ? ["polyhedron3"] :
    act.actionId === "planar.create_line" ? ["line"] :
    act.actionId === "planar.create_segment" ? ["segment"] :
    act.actionId === "planar.create_ray" ? ["ray"] :
    act.actionId === "planar.create_circle" ? ["circle"] :
    act.actionId === "planar.create_conic" ? ["ellipse", "parabola", "hyperbola"] :
    act.actionId === "function.create_graph" ? ["function"] : []
  )
  return [...doc.primitives].reverse().find(
    (p) => (expectedTypes.size === 0 || expectedTypes.has(p.type)) && (p.label === targetLabel || p.id === targetLabel)
  )
}

export function findSolidEdgeHostSub(
  doc: GeometryDocument,
  solidAct: DraftAction,
  fromLabel: string,
  toLabel: string,
  posFrom?: Vector3,
  posTo?: Vector3
): { hostSub: number; reversed: boolean } | null {
  if (solidAct.actionId !== "solid.create_polyhedron" && solidAct.actionId !== "solid.create_prism" && solidAct.actionId !== "solid.create_face") {
    return null
  }
  const solidPrim = findHostPrimitiveInDoc(doc, solidAct)
  if (!solidPrim) return null
  const ptMap = new Map<string, Extract<GeometryDocument["primitives"][number], { type: "point3" }>>()
  for (const p of doc.primitives) {
    if (p.type === "point3") ptMap.set(p.id, p)
  }
  const edgeMatches = (byCoord: boolean): { hostSub: number; reversed: boolean } | null => {
    for (const cand of doc.primitives) {
      if (cand.type !== "edge3" || !cand.id.startsWith(`${solidPrim.id}:e`) || cand.pointIds.length !== 2) continue
      const p0 = ptMap.get(cand.pointIds[0]!)
      const p1 = ptMap.get(cand.pointIds[1]!)
      if (!p0 || !p1) continue
      let dir: "fwd" | "rev" | null = null
      if (!byCoord) {
        if (p0.label === fromLabel && p1.label === toLabel) dir = "fwd"
        else if (p0.label === toLabel && p1.label === fromLabel) dir = "rev"
      } else if (posFrom && posTo) {
        if (distanceVector3(p0.position, posFrom) <= 1e-4 && distanceVector3(p1.position, posTo) <= 1e-4) dir = "fwd"
        else if (distanceVector3(p0.position, posTo) <= 1e-4 && distanceVector3(p1.position, posFrom) <= 1e-4) dir = "rev"
      }
      if (!dir) continue
      const ePos = cand.id.lastIndexOf(":e")
      const hostSub = ePos >= 0 ? Number(cand.id.slice(ePos + 2)) : NaN
      if (Number.isInteger(hostSub) && hostSub >= 0) {
        return { hostSub, reversed: dir === "rev" }
      }
    }
    return null
  }
  return edgeMatches(false) ?? edgeMatches(true)
}

export interface MatchedDocFace {
  faceId: string
  faceAlias: string
  faceSub?: number
  faceVerts: Vector3[]
  hostFace: NonNullable<ReturnType<typeof faceHost3>>
}

export function findMatchingFaceInDoc(
  doc: GeometryDocument,
  actions: readonly DraftAction[],
  planePts: readonly Vector3[],
  explicitPos?: Vector3 | null
): MatchedDocFace | null {
  if (planePts.length < 3) return null
  const ptMap = new Map<string, Vector3>()
  for (const p of doc.primitives) {
    if (p.type === "point3") ptMap.set(p.id, p.position)
  }
  const ownerPolyByFaceId = new Map<string, { polyId: string; faceSub: number }>()
  for (const p of doc.primitives) {
    if (p.type !== "polyhedron3") continue
    p.faceIds.forEach((fid, idx) => {
      const fPos = fid.lastIndexOf(":f")
      const sub = fPos >= 0 ? Number(fid.slice(fPos + 2)) : idx
      ownerPolyByFaceId.set(fid, { polyId: p.id, faceSub: Number.isInteger(sub) && sub >= 0 ? sub : idx })
    })
  }
  let best: { match: MatchedDocFace; score: number } | null = null
  for (const face of doc.primitives) {
    if (face.type !== "face3" || face.pointIds.length < 3) continue
    const faceVerts = face.pointIds.map((id) => ptMap.get(id)).filter((v): v is Vector3 => Boolean(v))
    if (faceVerts.length !== face.pointIds.length) continue
    const fh = faceHost3(faceVerts)
    if (!fh) continue
    const planeAllInside = planePts.every((pt) => {
      const proj = fh.closestParameter(pt)
      return distanceVector3(fh.evaluate(proj), pt) <= 1e-2
    })
    if (!planeAllInside) continue
    if (explicitPos) {
      const proj = fh.closestParameter(explicitPos)
      if (distanceVector3(fh.evaluate(proj), explicitPos) > 1e-2) continue
    }
    const owner = ownerPolyByFaceId.get(face.id)
    let faceAlias: string | undefined
    let faceSub: number | undefined
    if (owner) {
      const ownerPrim = doc.primitives.find((p) => p.id === owner.polyId)
      const ownerLabel = ownerPrim?.label ?? ownerPrim?.id
      const polyAct = [...actions].reverse().find((a) => {
        if (a.actionId !== "solid.create_polyhedron" && a.actionId !== "solid.create_prism" && a.actionId !== "solid.create_template") return false
        const inp = a.inputs as { alias?: unknown; label?: unknown }
        return inp.alias === ownerLabel || inp.label === ownerLabel || inp.alias === owner.polyId
      })
      const alias = polyAct ? (polyAct.inputs as { alias?: unknown }).alias : undefined
      if (typeof alias === "string" && alias.length > 0) {
        faceAlias = alias
        faceSub = owner.faceSub
      }
    } else {
      const faceLabel = face.label ?? face.id
      const faceAct = [...actions].reverse().find((a) => {
        if (a.actionId !== "solid.create_face") return false
        const inp = a.inputs as { alias?: unknown; label?: unknown; vertices?: Vector3[] }
        if (inp.alias === faceLabel || inp.label === faceLabel || inp.alias === face.id) return true
        return Array.isArray(inp.vertices)
          && inp.vertices.length === faceVerts.length
          && inp.vertices.every((v, idx) => distanceVector3(v, faceVerts[idx]!) <= 1e-2)
      })
      const alias = faceAct ? (faceAct.inputs as { alias?: unknown }).alias : undefined
      if (typeof alias === "string" && alias.length > 0) {
        faceAlias = alias
      }
    }
    if (!faceAlias) continue
    const score = (owner ? 100 : 0) + faceVerts.length * 10 + (faceVerts.length === planePts.length ? 1 : 0)
    if (!best || score > best.score) {
      best = {
        match: { faceId: face.id, faceAlias, ...(faceSub !== undefined ? { faceSub } : {}), faceVerts, hostFace: fh },
        score
      }
    }
  }
  return best?.match ?? null
}

export function splitPointTokensInPrompt(
  raw: string,
  sortedPointNames: readonly string[],
  expectedCount?: number
): string[] | null {
  const cleaned = raw.replace(/[′'’ʼ]/g, "'").replace(/_{1}/g, "")
  const cleanedLower = cleaned.toLowerCase()
  const memo = new Map<number, string[] | null>()
  const dfs = (idx: number): string[] | null => {
    if (idx === cleaned.length) return []
    if (memo.has(idx)) return memo.get(idx)!
    for (const tok of sortedPointNames) {
      const normTok = tok.replace(/[′'’ʼ]/g, "'").replace(/_/g, "")
      if (cleanedLower.startsWith(normTok.toLowerCase(), idx)) {
        const rest = dfs(idx + normTok.length)
        if (rest !== null) {
          const res = [tok, ...rest]
          memo.set(idx, res)
          return res
        }
      }
    }
    memo.set(idx, null)
    return null
  }
  const parsed = dfs(0)
  if (!parsed) return null
  if (expectedCount !== undefined && parsed.length !== expectedCount) return null
  return parsed
}

function actionEndpointInsertIndex(actions: readonly DraftAction[], vertexNames: readonly string[]): number {
  let latestIdx = -1
  for (const vn of vertexNames) {
    const idx = actions.findIndex((act) => {
      const inp = act.inputs as { alias?: unknown; label?: unknown; vertexNames?: unknown }
      if (String(inp.alias ?? "") === vn || String(inp.label ?? "") === vn) return true
      return Array.isArray(inp.vertexNames) && inp.vertexNames.some((x) => String(x) === vn)
    })
    if (idx < 0) return -1
    if (idx > latestIdx) latestIdx = idx
  }
  return latestIdx
}

function materializePromptSegmentsInActions(
  actions: readonly DraftAction[],
  doc: GeometryDocument,
  problemText: string
): DraftAction[] | null {
  if (doc.workspace !== "geometry3d") return null
  const p3ById = new Map<string, { label: string; pos: Vector3 }>()
  const p3ByLabel = new Map<string, Vector3>()
  for (const p of doc.primitives) {
    if (p.type === "point3" && p.label) {
      p3ById.set(p.id, { label: p.label, pos: p.position })
      p3ByLabel.set(p.label, p.position)
    }
  }
  const pointNames = [...p3ByLabel.keys()].sort((a, b) => b.length - a.length)
  if (pointNames.length < 2) return null

  const existingPairs = new Set<string>()
  const pairKey = (a: string, b: string) => (a < b ? `${a}::${b}` : `${b}::${a}`)
  for (const p of doc.primitives) {
    if ((p.type === "segment3" || p.type === "edge3") && p.pointIds.length === 2) {
      const l0 = p3ById.get(p.pointIds[0]!)?.label
      const l1 = p3ById.get(p.pointIds[1]!)?.label
      if (l0 && l1 && l0 !== l1) existingPairs.add(pairKey(l0, l1))
    }
  }
  for (const act of actions) {
    if (act.actionId !== "solid.create_segment") continue
    const vns = (act.inputs as { vertexNames?: unknown }).vertexNames
    if (Array.isArray(vns) && vns.length === 2) {
      existingPairs.add(pairKey(String(vns[0]), String(vns[1])))
    }
  }

  // Strip polyhedron/plane names and dihedral triplets first so they are not misread as 2-letter segments.
  const scanText = problemText
    .replace(/−/g, "-")
    .replace(/二面角\s*[A-Za-z0-9'′]+\s*[-－—]\s*[A-Za-z0-9'′]+\s*[-－—]\s*[A-Za-z0-9'′]+/g, " ")
    .replace(/(?:平面|底面|侧面|截面|三角形|△|正方体|长方体|四棱锥|三棱锥|三棱柱|四面体|棱柱|棱锥|棱台)\s*[A-Za-z0-9'′_-]{3,}/g, " ")

  const desiredPairs: Array<[string, string]> = []
  const seenDesired = new Set<string>()
  const tryAddPair = (rawTok: string) => {
    const cleaned = rawTok.trim().replace(/^[-－—]+|[-－—]+$/g, "")
    if (!cleaned || cleaned.length < 2) return
    const pair = splitPointTokensInPrompt(cleaned, pointNames, 2)
    if (!pair || pair[0] === pair[1]) return
    const k = pairKey(pair[0]!, pair[1]!)
    if (existingPairs.has(k) || seenDesired.has(k)) return
    const posA = p3ByLabel.get(pair[0]!)
    const posB = p3ByLabel.get(pair[1]!)
    if (!posA || !posB || distanceVector3(posA, posB) <= 1e-6) return
    seenDesired.add(k)
    desiredPairs.push([pair[0]!, pair[1]!])
  }

  for (const m of scanText.matchAll(/(?:连接|连结|作(?:出)?(?:线段|直线|射线)?|线段|直线|异面直线|垂线|交线|斜线)\s*([A-Za-z0-9'′_、，,和与\s]{2,28})/g)) {
    for (const part of m[1]!.split(/[、，,和与\s]+/)) {
      tryAddPair(part)
    }
  }
  for (const m of scanText.matchAll(/([A-Za-z][A-Za-z0-9'′_]{1,5})\s*(?:⊥|∥|\/\/|垂直于?|平行于?|相交于?)\s*([A-Za-z][A-Za-z0-9'′_]{1,5})/g)) {
    tryAddPair(m[1]!)
    tryAddPair(m[2]!)
  }

  if (desiredPairs.length === 0) return null
  const working = [...actions]
  let added = false
  for (const [u, v] of desiredPairs) {
    const insertIdx = actionEndpointInsertIndex(working, [u, v])
    if (insertIdx < 0) continue
    working.splice(insertIdx + 1, 0, {
      actionId: "solid.create_segment",
      actionKey: `ds-ctx-seg-${u}${v}`,
      factIds: [],
      inputs: { alias: `${u}${v}`, label: `${u}${v}`, vertexNames: [u, v] }
    } as DraftAction)
    added = true
  }
  return added ? working : null
}

function materializePromptFacesInActions(
  actions: readonly DraftAction[],
  doc: GeometryDocument,
  problemText: string
): DraftAction[] | null {
  if (doc.workspace !== "geometry3d") return null
  const p3ByLabel = new Map<string, Vector3>()
  for (const p of doc.primitives) {
    if (p.type === "point3" && p.label) p3ByLabel.set(p.label, p.position)
  }
  const pointNames = [...p3ByLabel.keys()].sort((a, b) => b.length - a.length)
  if (pointNames.length < 3) return null

  const normalizedPrompt = problemText.replace(/−/g, "-")
  const explicitFaceGroups: Array<{ verts: string[]; label: string }> = []
  const seenFaceSets = new Set<string>()
  const tryAddFaceGroup = (verts: string[] | null) => {
    if (!verts || verts.length < 3 || verts.length > 4) return
    const uniq = [...new Set(verts)]
    if (uniq.length !== verts.length) return
    if (!uniq.every((v) => p3ByLabel.has(v))) return
    const sig = [...uniq].sort().join("|")
    if (seenFaceSets.has(sig)) return
    seenFaceSets.add(sig)
    explicitFaceGroups.push({ verts: uniq, label: `面 ${uniq.join("")}` })
  }

  // 1. 题干显式提到的平面 / 截面 / 三角形 / 二面角
  for (const m of normalizedPrompt.matchAll(/(?:平面|截面|三角形|△|面)\s*([A-Za-z][A-Za-z0-9'′_]{2,7})/g)) {
    tryAddFaceGroup(splitPointTokensInPrompt(m[1]!, pointNames))
  }
  for (const m of normalizedPrompt.matchAll(/(?:平面|截面|三角形|△|面)\s*([A-Za-z][A-Za-z0-9'′_]*(?:\s*[-－—,，、\s]\s*[A-Za-z][A-Za-z0-9'′_]*){2,3})/g)) {
    tryAddFaceGroup(splitPointTokensInPrompt(m[1]!.replace(/[-－—,，、\s]+/g, ""), pointNames))
  }
  for (const m of normalizedPrompt.matchAll(/(?:过|由)(?:点|三点|四点)?\s*([A-Za-z][A-Za-z0-9'′_]*(?:\s*[-－—,，、和与]\s*[A-Za-z][A-Za-z0-9'′_]*){2,3})\s*(?:确定|决定|所在|构成)?的?(?:平面|面)/g)) {
    tryAddFaceGroup(splitPointTokensInPrompt(m[1]!.replace(/[-－—,，、和与\s]+/g, ""), pointNames))
  }
  for (const m of normalizedPrompt.matchAll(/二面角\s*([A-Za-z0-9'′]+)\s*[-－—]\s*([A-Za-z0-9'′]+)\s*[-－—]\s*([A-Za-z0-9'′]+)/g)) {
    const pA = splitPointTokensInPrompt(m[1]!, pointNames)
    const edge = splitPointTokensInPrompt(m[2]!, pointNames, 2)
    const pB = splitPointTokensInPrompt(m[3]!, pointNames)
    if (pA && pA.length === 1 && edge && edge.length === 2) tryAddFaceGroup([pA[0]!, edge[0]!, edge[1]!])
    if (pB && pB.length === 1 && edge && edge.length === 2) tryAddFaceGroup([edge[0]!, edge[1]!, pB[0]!])
  }

  // 2. 直接用题目中画出的相交辅助线（solid.create_segment）推测截面/构造面（如 AE、CE 共享动点 E → 面 AEC）
  const dynamicOrAuxPoints = new Set<string>()
  for (const act of actions) {
    if (
      act.actionId === "dynamic.create_bound_point" ||
      act.actionId === "dynamic.create_face_point" ||
      act.actionId === "solid.create_point" ||
      act.actionId === "solid.create_projection" ||
      act.actionId === "solid.create_reflection"
    ) {
      const inp = act.inputs as { alias?: unknown; label?: unknown }
      if (typeof inp.label === "string" && inp.label) dynamicOrAuxPoints.add(inp.label)
      else if (typeof inp.alias === "string" && inp.alias) dynamicOrAuxPoints.add(inp.alias)
    }
  }
  const hasPolyhedron = doc.primitives.some((p) => p.type === "polyhedron3")
  const segAdj = new Map<string, Set<string>>()
  for (const act of actions) {
    if (act.actionId !== "solid.create_segment") continue
    const vns = (act.inputs as { vertexNames?: unknown }).vertexNames
    if (!Array.isArray(vns) || vns.length !== 2) continue
    const a = String(vns[0]), b = String(vns[1])
    if (!a || !b || a === b || !p3ByLabel.has(a) || !p3ByLabel.has(b)) continue
    if (!segAdj.has(a)) segAdj.set(a, new Set())
    if (!segAdj.has(b)) segAdj.set(b, new Set())
    segAdj.get(a)!.add(b)
    segAdj.get(b)!.add(a)
  }
  const coveredQuadTriples = new Set<string>()
  const segNodes = [...segAdj.keys()].sort()
  // 2a. Coplanar 4-cycles (e.g. cross-section quad EF-FG-GH-HE)
  for (let i = 0; i < segNodes.length; i += 1) {
    const a = segNodes[i]!
    for (const b of segAdj.get(a)!) {
      if (b <= a) continue
      for (const c of segAdj.get(b)!) {
        if (c === a || c <= a) continue
        for (const d of segAdj.get(c)!) {
          if (d === b || d <= a || !segAdj.get(d)?.has(a)) continue
          const quadVerts = [a, b, c, d].map((v) => p3ByLabel.get(v)!)
          if (!faceHost3(quadVerts)) continue
          if (solveConstraint3d({ kind: "coplanar", points: quadVerts }).constraintStatus !== "satisfied") continue
          tryAddFaceGroup([a, b, c, d])
          for (const drop of [a, b, c, d]) {
            const tri = [a, b, c, d].filter((x) => x !== drop).sort().join("|")
            coveredQuadTriples.add(tri)
          }
        }
      }
    }
  }
  // 2b. Triangles & open V-pairs (two intersecting segments sharing a vertex)
  for (const pivot of segNodes) {
    const nbrs = [...segAdj.get(pivot)!].sort()
    for (let i = 0; i < nbrs.length; i += 1) {
      for (let j = i + 1; j < nbrs.length; j += 1) {
        const u = nbrs[i]!
        const w = nbrs[j]!
        const isClosedTriangle = segAdj.get(u)?.has(w) ?? false
        const involvesDynamic = dynamicOrAuxPoints.has(pivot) || dynamicOrAuxPoints.has(u) || dynamicOrAuxPoints.has(w)
        if (!isClosedTriangle && hasPolyhedron && !involvesDynamic) continue
        const triSig = [u, pivot, w].sort().join("|")
        if (coveredQuadTriples.has(triSig)) continue
        tryAddFaceGroup([u, pivot, w])
      }
    }
  }

  if (explicitFaceGroups.length === 0) return null

  const working = [...actions]
  let ctxFaceIdx = 0
  let added = false
  for (const group of explicitFaceGroups) {
    const faceVerts = group.verts.map((v) => p3ByLabel.get(v)!)
    if (!faceHost3(faceVerts)) continue
    if (findMatchingFaceInDoc(doc, working, faceVerts)) continue
    const alreadyInActions = working.some((act) => {
      if (act.actionId !== "solid.create_face") return false
      const inp = act.inputs as { vertices?: Vector3[]; vertexNames?: string[] }
      if (Array.isArray(inp.vertexNames) && group.verts.every((v) => inp.vertexNames!.includes(v))) return true
      return Array.isArray(inp.vertices) && faceVerts.every((v) => inp.vertices!.some((av) => distanceVector3(av, v) <= 1e-2))
    })
    if (alreadyInActions) continue
    ctxFaceIdx += 1
    const faceAlias = `face_ctx_${group.verts.join("")}_${ctxFaceIdx}`
    const insertAfterIdx = actionEndpointInsertIndex(working, group.verts)
    if (insertAfterIdx < 0) continue
    working.splice(insertAfterIdx + 1, 0, {
      actionId: "solid.create_face",
      actionKey: `ds-ctx-face-${group.verts.join("")}`,
      factIds: [],
      inputs: { alias: faceAlias, label: group.label, vertices: faceVerts, vertexNames: group.verts }
    } as DraftAction)
    added = true
  }
  return added ? working : null
}

export function enrichPromptSegmentsAndFaces(
  actions: readonly DraftAction[],
  doc: GeometryDocument,
  problemText: string
): DraftAction[] | null {
  let working = [...actions]
  let changed = false
  const withSegs = materializePromptSegmentsInActions(working, doc, problemText)
  if (withSegs) {
    working = withSegs
    changed = true
  }
  const withFaces = materializePromptFacesInActions(working, doc, problemText)
  if (withFaces) {
    working = withFaces
    changed = true
  }
  return changed ? working : null
}
