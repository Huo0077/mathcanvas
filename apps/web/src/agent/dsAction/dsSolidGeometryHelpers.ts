/**
 * 三维实体构图几何辅助：负责多面体底面多边形推导、外接球与内切球半径求解及空间坐标读取。
 */
import { type Vector3 } from "@draw/dsl"
import { type ConstraintSolve3dRequest, type NamedVertex3 } from "@draw/agent-core"
import { planeFromPoints, type SolidBoundary } from "@draw/geometry-kernel"
import { type DraftAction } from "@draw/scene-graph"
import { asFiniteNumber, asPositiveNumber, asStringList } from "./dsEquationParsers"

export type SolidResolution =
  | { ok: true; mode: "constraint3d"; request: ConstraintSolve3dRequest; explicitNames?: string[] }
  | {
      ok: true
      mode: "polyhedron"
      pointRegistry: Record<string, Vector3>
      vertices: Vector3[]
      vertexNames: string[]
      faces: number[][]
    }
  | {
      ok: true
      mode: "template"
      actionId: "solid.create_template" | "solid.create_round_frustum" | "solid.create_sphere"
      inputs: Record<string, unknown>
    }
  | {
      ok: true
      mode: "insphere"
      solidId?: string
    }
  | { ok: false; status: "repairable" | "blocked"; blockerCode: string; repairHint: string }

export function resolveBasePolygonFromParams(
  kind: string,
  input: Record<string, unknown>,
  points3: ReadonlyMap<string, Vector3>,
  problemText?: string
):
  | { ok: true; baseVertices: NamedVertex3[]; defaultTopPrefix?: boolean }
  | { ok: false; status: "repairable" | "blocked"; blockerCode: string; repairHint: string } {
  const baseRefs = asStringList(input.baseVertexNames ?? input.baseLabels)
  const vList = asStringList(input.vertexNames)
  const wantTriangle =
    kind === "triangular_prism" ||
    kind === "tetrahedron" ||
    vList?.length === 6 ||
    baseRefs?.length === 3 ||
    (asPositiveNumber(input.ab) !== null && asPositiveNumber(input.ac) !== null && asPositiveNumber(input.bc) !== null)
  const side = asPositiveNumber(input.sideLength ?? input.baseSide ?? input.edgeLength)
  const sidesCount = asPositiveNumber(input.sides)
  if (baseRefs && Array.isArray(input.baseVertexNames)) {
    if (baseRefs.length < 3) {
      return { ok: false, status: "repairable", blockerCode: "missing_required_parameter", repairHint: "baseVertexNames requires at least 3 distinct point names" }
    }
    const baseVertices: NamedVertex3[] = []
    let missingName: string | null = null
    for (const name of baseRefs) {
      const pt = points3.get(name)
      if (!pt) {
        missingName = name
        break
      }
      baseVertices.push({ name, point: pt })
    }
    if (!missingName) {
      return { ok: true, baseVertices }
    }
    const hasDimensionFallback =
      (sidesCount !== null && Number.isInteger(sidesCount) && sidesCount >= 3 && (side !== null || asPositiveNumber(input.radius) !== null)) ||
      (side !== null && !wantTriangle && asPositiveNumber(input.width ?? input.ab) === null) ||
      (asPositiveNumber(input.width ?? input.ab) !== null && asPositiveNumber(input.depth ?? input.bc) !== null)
    if (!hasDimensionFallback) {
      return {
        ok: false,
        status: "repairable",
        blockerCode: "undeclared_entity_ref",
        repairHint: `base point "${missingName}" has no 3D coordinates yet; call construct_point(id="${missingName}", x, y, z) BEFORE construct_solid (declare_entity does not provide coordinates), or pass sideLength/sides`
      }
    }
  }
  if (sidesCount !== null && Number.isInteger(sidesCount) && sidesCount >= 3) {
    const r = asPositiveNumber(input.radius) ?? (side !== null ? side / (2 * Math.sin(Math.PI / sidesCount)) : null)
    if (r === null) {
      return { ok: false, status: "repairable", blockerCode: "missing_required_parameter", repairHint: "regular polygon base requires positive sideLength or radius" }
    }
    const defaultLetters = "ABCDEFGHJKLMNPQRSTUVWXYZ"
    const names = baseRefs && baseRefs.length === sidesCount
      ? baseRefs
      : Array.from({ length: sidesCount }, (_, i) => defaultLetters[i] ?? `V${i + 1}`)
    const baseVertices: NamedVertex3[] = names.map((name, i) => {
      const theta = (2 * Math.PI * i) / sidesCount
      return { name, point: { x: r * Math.cos(theta), y: r * Math.sin(theta), z: 0 } }
    })
    return { ok: true, baseVertices }
  }

  const upperBase = asPositiveNumber(input.upperBase ?? input.topBase)
  const lowerBase = asPositiveNumber(input.lowerBase ?? input.bottomBase)
  const baseHeight = asPositiveNumber(input.baseHeight)
  if (upperBase !== null && lowerBase !== null && (baseHeight !== null || side !== null)) {
    const names = baseRefs && baseRefs.length === 4 ? baseRefs : ["A", "B", "C", "D"]
    const h = baseHeight ?? side!
    const offset = input.isRightTrapezoid === false ? (lowerBase - upperBase) / 2 : 0
    return {
      ok: true,
      baseVertices: [
        { name: names[0]!, point: { x: 0, y: 0, z: 0 } },
        { name: names[1]!, point: { x: lowerBase, y: 0, z: 0 } },
        { name: names[2]!, point: { x: offset + upperBase, y: h, z: 0 } },
        { name: names[3]!, point: { x: offset, y: h, z: 0 } }
      ]
    }
  }

  const w = asPositiveNumber(input.width ?? input.ab)
  const d = asPositiveNumber(input.depth ?? input.bc)
  if (wantTriangle) {
    const ab = asPositiveNumber(input.ab ?? side)
    const bc = asPositiveNumber(input.bc ?? side)
    const ac = asPositiveNumber(input.ac ?? side)
    const names = baseRefs && baseRefs.length === 3 ? baseRefs : ["A", "B", "C"]
    if (ab !== null && ac !== null && bc !== null) {
      const xC = (ac * ac + ab * ab - bc * bc) / (2 * ab)
      const ySq = ac * ac - xC * xC
      if (!(ySq > 1e-12)) {
        return { ok: false, status: "blocked", blockerCode: "infeasible", repairHint: "base triangle side lengths violate triangle inequality" }
      }
      return {
        ok: true,
        baseVertices: [
          { name: names[0]!, point: { x: 0, y: 0, z: 0 } },
          { name: names[1]!, point: { x: ab, y: 0, z: 0 } },
          { name: names[2]!, point: { x: xC, y: Math.sqrt(ySq), z: 0 } }
        ]
      }
    }
    if (ab !== null && bc !== null) {
      const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      const n0 = escapeRegExp(names[0]!)
      const n1 = escapeRegExp(names[1]!)
      const n2 = escapeRegExp(names[2]!)
      const rightAtB =
        problemText !== undefined &&
        new RegExp(
          `${n0}${n1}\\s*(?:[⊥┴]|\\\\perp)\\s*${n1}${n2}|${n1}${n2}\\s*(?:[⊥┴]|\\\\perp)\\s*${n0}${n1}|(?:∠|\\\\angle)\\s*(?:${n0}${n1}${n2}|${n1})\\s*=\\s*90`,
          "i"
        ).test(problemText)
      return {
        ok: true,
        baseVertices: [
          { name: names[0]!, point: { x: 0, y: 0, z: 0 } },
          { name: names[1]!, point: { x: ab, y: 0, z: 0 } },
          { name: names[2]!, point: { x: rightAtB ? ab : 0, y: bc, z: 0 } }
        ]
      }
    }
    return { ok: false, status: "repairable", blockerCode: "missing_required_parameter", repairHint: "triangular base requires positive sideLength or edge lengths" }
  }

  const quadW = w ?? side
  const quadD = d ?? side ?? quadW
  if (quadW === null || quadD === null) {
    return { ok: false, status: "repairable", blockerCode: "missing_required_parameter", repairHint: "base requires positive sideLength or width and depth" }
  }
  const names = baseRefs && baseRefs.length === 4 ? baseRefs : ["A", "B", "C", "D"]
  return {
    ok: true,
    baseVertices: [
      { name: names[0]!, point: { x: 0, y: 0, z: 0 } },
      { name: names[1]!, point: { x: quadW, y: 0, z: 0 } },
      { name: names[2]!, point: { x: quadW, y: quadD, z: 0 } },
      { name: names[3]!, point: { x: 0, y: quadD, z: 0 } }
    ]
  }
}

/** A dimension symbol in the problem is not an actual numeric dimension. */
export function hasEqualEdgeSymbolA(text: string): boolean {
  return /\u6240\u6709\u68f1\u957f\u90fd\u4e3a\s*\$?a\b/i.test(text) ||
    /(?:edge(?:s)?\s+(?:have\s+)?length|all\s+edges).*\ba\b/i.test(text)
}

/** Constructing a right prism needs an affirmative rightness condition, not just equal edges. */
export function hasRightTriangularPrismSource(text: string): boolean {
  if (/\b(?:oblique|non[- ]right|not\s+(?:a\s+)?right)\b/i.test(text) ||
      /lateral\s+edges?\s+(?:are\s+)?not\s+perpendicular/i.test(text) ||
      /(?:\u659c\u4e09\u68f1\u67f1|\u4fa7\u68f1\u4e0d\u5782\u76f4|\u4fa7\u68f1\u4e0d\u22a5)/.test(text)) return false
  return /(?:\u4fa7\u68f1\s*\u5782\u76f4\u4e8e\s*\u5e95\u9762|\u76f4\u4e09\u68f1\u67f1|\u6b63\u4e09\u68f1\u67f1)/.test(text) ||
    /\bright\s+triangular\s+prism\b/i.test(text) ||
    /lateral\s+edges?\s+(?:are\s+)?perpendicular\s+to\s+(?:the\s+|its\s+)?base/i.test(text)
}

export function readOriginVector3(raw: unknown): Vector3 {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>
    return {
      x: asFiniteNumber(obj.x) ?? 0,
      y: asFiniteNumber(obj.y) ?? 0,
      z: asFiniteNumber(obj.z) ?? 0
    }
  }
  return { x: 0, y: 0, z: 0 }
}

/**
 * Computes the Chebyshev maximum inscribed ball of a convex polyhedron and refines
 * along any non-tight directions (maximizing non-tight face distances) so bounded prisms
 * whose height limits radius below the base inradius still center at the exact base incenter.
 */
export function solveMaxInscribedBall3(boundary: SolidBoundary): { center: Vector3; radius: number } | null {
  const vertices = boundary.vertices
  if (vertices.length < 4 || boundary.faces.length < 4) return null
  const centroid = vertices.reduce(
    (sum, v) => ({ x: sum.x + v.x / vertices.length, y: sum.y + v.y / vertices.length, z: sum.z + v.z / vertices.length }),
    { x: 0, y: 0, z: 0 }
  )
  let scale = 1
  for (const v of vertices) {
    scale = Math.max(scale, Math.hypot(v.x - centroid.x, v.y - centroid.y, v.z - centroid.z))
  }
  const planes: Array<{ normal: Vector3; constant: number }> = []
  for (const face of boundary.faces) {
    if (face.length < 3) continue
    const pts = face.map((idx) => vertices[idx]).filter((p): p is Vector3 => p !== undefined)
    if (pts.length < 3) continue
    let rawPlane: { normal: Vector3; constant: number } | null = null
    for (let i = 1; i + 1 < pts.length && !rawPlane; i += 1) {
      rawPlane = planeFromPoints(pts[0]!, pts[i]!, pts[i + 1]!)
    }
    if (!rawPlane) continue
    const faceCenter = pts.reduce(
      (sum, p) => ({ x: sum.x + p.x / pts.length, y: sum.y + p.y / pts.length, z: sum.z + p.z / pts.length }),
      { x: 0, y: 0, z: 0 }
    )
    const outwardDot =
      rawPlane.normal.x * (faceCenter.x - centroid.x) +
      rawPlane.normal.y * (faceCenter.y - centroid.y) +
      rawPlane.normal.z * (faceCenter.z - centroid.z)
    planes.push(
      outwardDot < 0
        ? { normal: { x: -rawPlane.normal.x, y: -rawPlane.normal.y, z: -rawPlane.normal.z }, constant: -rawPlane.constant }
        : rawPlane
    )
  }
  if (planes.length < 4) return null

  const distancesAt = (pt: Vector3) =>
    planes.map((pl) => -(pl.normal.x * pt.x + pl.normal.y * pt.y + pl.normal.z * pt.z + pl.constant))
  const minDistanceAt = (pt: Vector3) => Math.min(...distancesAt(pt))
  const baseDirections: Vector3[] = []
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        if (dx === 0 && dy === 0 && dz === 0) continue
        const len = Math.hypot(dx, dy, dz)
        baseDirections.push({ x: dx / len, y: dy / len, z: dz / len })
      }
    }
  }

  let current = { ...centroid }
  let best = minDistanceAt(current)
  if (!Number.isFinite(best)) return null
  const tol = scale * 1e-8
  let step = scale * 0.5
  while (step > tol) {
    let improved = false
    for (const dir of baseDirections) {
      const cand = { x: current.x + dir.x * step, y: current.y + dir.y * step, z: current.z + dir.z * step }
      const val = minDistanceAt(cand)
      if (Number.isFinite(val) && val > best + 1e-12 * scale) {
        current = cand
        best = val
        improved = true
        break
      }
    }
    if (!improved) step *= 0.5
  }
  if (!(best > scale * 1e-7)) return null

  const curDists = distancesAt(current)
  const rMax = Math.min(...curDists)
  const looseMask = curDists.map((d) => d > rMax + scale * 1e-4)
  if (looseMask.some(Boolean)) {
    const dirs2: Vector3[] = [...baseDirections]
    for (let i = 0; i < planes.length; i += 1) {
      if (looseMask[i]) continue
      const n = planes[i]!.normal
      for (const dir of baseDirections) {
        const dot = dir.x * n.x + dir.y * n.y + dir.z * n.z
        const px = dir.x - dot * n.x
        const py = dir.y - dot * n.y
        const pz = dir.z - dot * n.z
        const pLen = Math.hypot(px, py, pz)
        if (pLen > 1e-3) dirs2.push({ x: px / pLen, y: py / pLen, z: pz / pLen })
      }
    }
    const minLoose = (dists: number[]) => {
      let m = Infinity
      for (let i = 0; i < dists.length; i += 1) {
        if (looseMask[i] && dists[i]! < m) m = dists[i]!
      }
      return m
    }
    let bestLoose = minLoose(curDists)
    let step2 = scale * 0.5
    while (step2 > tol) {
      let improved = false
      for (const dir of dirs2) {
        const cand = { x: current.x + dir.x * step2, y: current.y + dir.y * step2, z: current.z + dir.z * step2 }
        const dists = distancesAt(cand)
        if (Math.min(...dists) + scale * 1e-7 < rMax) continue
        const looseVal = minLoose(dists)
        if (looseVal > bestLoose + 1e-11 * scale) {
          current = cand
          bestLoose = looseVal
          improved = true
          break
        }
      }
      if (!improved) step2 *= 0.5
    }
  }
  const finalRadius = minDistanceAt(current)
  return Number.isFinite(finalRadius) && finalRadius > scale * 1e-7 ? { center: current, radius: finalRadius } : null
}

export const computeCircumsphereFromVerts = (pts: readonly Vector3[]): { center: Vector3; radius: number } | null => {
  for (let i = 0; i < pts.length - 3; i += 1) {
    for (let j = i + 1; j < pts.length - 2; j += 1) {
      for (let k = j + 1; k < pts.length - 1; k += 1) {
        for (let l = k + 1; l < pts.length; l += 1) {
          const p0 = pts[i]!
          const u = { x: pts[j]!.x - p0.x, y: pts[j]!.y - p0.y, z: pts[j]!.z - p0.z }
          const v = { x: pts[k]!.x - p0.x, y: pts[k]!.y - p0.y, z: pts[k]!.z - p0.z }
          const w = { x: pts[l]!.x - p0.x, y: pts[l]!.y - p0.y, z: pts[l]!.z - p0.z }
          const vxw = { x: v.y * w.z - v.z * w.y, y: v.z * w.x - v.x * w.z, z: v.x * w.y - v.y * w.x }
          const denom = 2 * (u.x * vxw.x + u.y * vxw.y + u.z * vxw.z)
          if (Math.abs(denom) <= 1e-6) continue
          const wxu = { x: w.y * u.z - w.z * u.y, y: w.z * u.x - w.x * u.z, z: w.x * u.y - w.y * u.x }
          const uxv = { x: u.y * v.z - u.z * v.y, y: u.z * v.x - u.x * v.z, z: u.x * v.y - u.y * v.x }
          const u2 = u.x * u.x + u.y * u.y + u.z * u.z
          const v2 = v.x * v.x + v.y * v.y + v.z * v.z
          const w2 = w.x * w.x + w.y * w.y + w.z * w.z
          const off = {
            x: (u2 * vxw.x + v2 * wxu.x + w2 * uxv.x) / denom,
            y: (u2 * vxw.y + v2 * wxu.y + w2 * uxv.y) / denom,
            z: (u2 * vxw.z + v2 * wxu.z + w2 * uxv.z) / denom
          }
          const radius = Math.hypot(off.x, off.y, off.z)
          const center = { x: p0.x + off.x, y: p0.y + off.y, z: p0.z + off.z }
          if (Number.isFinite(radius) && radius > 1e-6) return { center, radius }
        }
      }
    }
  }
  return null
}

export const hostVerticesOfAction = (act: DraftAction | undefined): Vector3[] => {
  if (!act) return []
  const inp = act.inputs as Record<string, unknown> | undefined
  if (act.actionId === "solid.create_polyhedron" && Array.isArray(inp?.vertices)) {
    return (inp.vertices as unknown[]).filter(
      (v): v is Vector3 => Boolean(v && typeof v === "object" && typeof (v as Vector3).x === "number" && typeof (v as Vector3).y === "number" && typeof (v as Vector3).z === "number")
    )
  }
  if (act.actionId === "solid.create_prism" && Array.isArray(inp?.basePolygon)) {
    const base = (inp.basePolygon as unknown[]).filter(
      (v): v is Vector3 => Boolean(v && typeof v === "object" && typeof (v as Vector3).x === "number" && typeof (v as Vector3).y === "number" && typeof (v as Vector3).z === "number")
    )
    const vec = inp.vector as Vector3 | undefined
    if (vec && typeof vec.x === "number") {
      return [...base, ...base.map((b) => ({ x: b.x + vec.x, y: b.y + vec.y, z: b.z + vec.z }))]
    }
    return base
  }
  return []
}
