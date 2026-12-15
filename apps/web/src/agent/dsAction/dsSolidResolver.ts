/**
 * 三维实体构图参数求解器：将 construct_solid 请求按棱柱、棱锥、正多面体、圆柱/圆锥/圆台等类型解析为标准场景动作。
 */
import { type Vector3 } from "@draw/dsl"
import { canonicalPointName, isPointName, planeFromPoints } from "@draw/geometry-kernel"
import { asString, asPositiveNumber, asStringList } from "./dsEquationParsers"
import { CONSTRUCT_SOLID_PARAMETERS, SOLID_KIND_FAMILIES } from "./dsActionSchemas"
import { type SolidResolution, resolveBasePolygonFromParams, readOriginVector3 } from "./dsSolidGeometryHelpers"

export function resolveConstructSolidRequest(
  input: Record<string, unknown>,
  points3: ReadonlyMap<string, Vector3>,
  problemText?: string
): SolidResolution {
  if (Array.isArray(input.vertices)) {
    return {
      ok: false,
      status: "blocked",
      blockerCode: "hand_computed_vertices_forbidden",
      repairHint: "never pass hand-computed vertices; pass parametric shape parameters"
    }
  }
  const unknownField = Object.keys(input).find((key) => !(key in CONSTRUCT_SOLID_PARAMETERS.properties))
  if (unknownField !== undefined) {
    return { ok: false, status: "repairable", blockerCode: "invalid_schema", repairHint: `construct_solid does not accept field "${unknownField}"` }
  }
  const preVertexNames = asStringList(input.vertexNames)
  const rawKind =
    asString(input.kind ?? input.shape) ??
    (preVertexNames && preVertexNames.length >= 4 && preVertexNames.every((vn) => points3.has(vn))
      ? preVertexNames.length === 4 ? "tetrahedron" : "pyramid"
      : null)
  if (!rawKind) {
    return {
      ok: false,
      status: "repairable",
      blockerCode: "missing_required_parameter",
      repairHint: "construct_solid requires kind (regular_pyramid | prism | perpendicular_pyramid | tetrahedron | cube | cylinder | cone | round_frustum | sphere)"
    }
  }
  const kind = rawKind.toLowerCase()
  for (const dimKey of ["sideLength", "edgeLength", "height", "radius", "r", "radiusBottom", "radiusTop", "bottomSide", "topSide", "width", "depth", "baseSide", "slantHeight", "lateralEdge"] as const) {
    if (input[dimKey] !== undefined && asPositiveNumber(input[dimKey]) === null) {
      return {
        ok: false,
        status: "repairable",
        blockerCode: "invalid_schema",
        repairHint: `${dimKey} must be a positive finite number`
      }
    }
  }
  const vNames = asStringList(input.vertexNames)
  if (input.vertexNames !== undefined && (!vNames || new Set(vNames).size !== vNames.length)) {
    return {
      ok: false,
      status: "repairable",
      blockerCode: "duplicate_vertex_name",
      repairHint: "vertexNames must contain distinct non-empty names"
    }
  }
  if (vNames) {
    const badVertex = vNames.find((vn) => !isPointName(canonicalPointName(vn)))
    if (badVertex !== undefined) {
      const suggested = /^[A-Z]/.test(badVertex) ? `${badVertex[0]}′` : "P"
      return {
        ok: false,
        status: "repairable",
        blockerCode: "invalid_point_name",
        repairHint: `Invalid vertex name "${badVertex}" in vertexNames: every vertex name must be a single uppercase letter plus up to 2 primes/subscripts (e.g. "${suggested}", "A₁", "B′"), never multi-letter identifiers.`
      }
    }
  }

  if ((SOLID_KIND_FAMILIES.cylinder as readonly string[]).includes(kind) || (SOLID_KIND_FAMILIES.cone as readonly string[]).includes(kind)) {
    const isCylinder = (SOLID_KIND_FAMILIES.cylinder as readonly string[]).includes(kind)
    const radius = asPositiveNumber(input.radius ?? input.r ?? input.sideLength)
    const directHeight = asPositiveNumber(input.height)
    const slant = !isCylinder ? asPositiveNumber(input.slantHeight ?? input.lateralEdge) : null
    if (!isCylinder && directHeight === null && radius !== null && slant !== null && slant <= radius) {
      return { ok: false, status: "repairable", blockerCode: "infeasible", repairHint: `${rawKind} slantHeight (${slant}) must be strictly greater than radius (${radius})` }
    }
    const height = directHeight ?? (!isCylinder && radius !== null && slant !== null ? Math.sqrt(slant * slant - radius * radius) : null)
    if (radius === null || height === null) {
      return { ok: false, status: "repairable", blockerCode: "missing_required_parameter", repairHint: `${rawKind} requires positive radius and height${isCylinder ? "" : " (or slantHeight > radius)"}` }
    }
    return {
      ok: true,
      mode: "template",
      actionId: "solid.create_template",
      inputs: {
        template: isCylinder ? "cylinder" : "cone",
        origin: readOriginVector3(input.origin),
        radius,
        height
      }
    }
  }

  if ((SOLID_KIND_FAMILIES.round_frustum as readonly string[]).includes(kind)) {
    const radiusBottom = asPositiveNumber(input.radiusBottom ?? input.radius)
    const radiusTop = asPositiveNumber(input.radiusTop)
    const slant = asPositiveNumber(input.slantHeight ?? input.lateralEdge)
    const directHeight = asPositiveNumber(input.height)
    const height = directHeight ?? (
      radiusBottom !== null && radiusTop !== null && slant !== null && slant > Math.abs(radiusBottom - radiusTop)
        ? Math.sqrt(slant * slant - (radiusBottom - radiusTop) ** 2)
        : null
    )
    if (radiusBottom === null || radiusTop === null || height === null) {
      return { ok: false, status: "repairable", blockerCode: "missing_required_parameter", repairHint: `${rawKind} requires positive radiusBottom, radiusTop, and height (or slantHeight > |radiusBottom - radiusTop|)` }
    }
    return {
      ok: true,
      mode: "template",
      actionId: "solid.create_round_frustum",
      inputs: { center: readOriginVector3(input.origin), radiusBottom, radiusTop, height }
    }
  }

  if ((SOLID_KIND_FAMILIES.sphere as readonly string[]).includes(kind)) {
    const inscribedHost = asString(input.inscribedIn ?? input.solidId)
    if (inscribedHost !== null) {
      return { ok: true, mode: "insphere", solidId: inscribedHost }
    }
    const radius = asPositiveNumber(input.radius ?? input.r ?? input.edgeLength ?? input.sideLength)
    if (radius === null) {
      return { ok: false, status: "repairable", blockerCode: "missing_required_parameter", repairHint: `${rawKind} requires positive radius or inscribedIn solidId` }
    }
    return {
      ok: true,
      mode: "template",
      actionId: "solid.create_sphere",
      inputs: { center: readOriginVector3(input.origin), radius }
    }
  }

  const buildPyramidFromPoints3 = (candidateNames: readonly string[], preferredApex?: string): SolidResolution | null => {
    if (candidateNames.length < 4 || new Set(candidateNames).size !== candidateNames.length) return null
    const pts = candidateNames.map((vn) => points3.get(vn))
    if (!pts.every((p): p is Vector3 => p !== undefined)) return null
    const apexCandidates = preferredApex && candidateNames.includes(preferredApex)
      ? [candidateNames.indexOf(preferredApex)]
      : [0, candidateNames.length - 1]
    for (const apexIdx of apexCandidates) {
      const baseIndices = candidateNames.map((_, idx) => idx).filter((idx) => idx !== apexIdx)
      if (baseIndices.length < 3) continue
      const bPlane = planeFromPoints(pts[baseIndices[0]!]!, pts[baseIndices[1]!]!, pts[baseIndices[2]!]!)
      if (!bPlane) continue
      const maxBaseDev = Math.max(...baseIndices.map((idx) => {
        const p = pts[idx]!
        return Math.abs(bPlane.normal.x * p.x + bPlane.normal.y * p.y + bPlane.normal.z * p.z + bPlane.constant)
      }))
      const apexPt = pts[apexIdx]!
      const apexDist = Math.abs(bPlane.normal.x * apexPt.x + bPlane.normal.y * apexPt.y + bPlane.normal.z * apexPt.z + bPlane.constant)
      if (maxBaseDev > 1e-3 || apexDist <= 1e-5) continue
      const nVec = bPlane.normal
      const centroid = baseIndices.reduce(
        (acc, idx) => ({
          x: acc.x + pts[idx]!.x / baseIndices.length,
          y: acc.y + pts[idx]!.y / baseIndices.length,
          z: acc.z + pts[idx]!.z / baseIndices.length
        }),
        { x: 0, y: 0, z: 0 }
      )
      const firstOff = { x: pts[baseIndices[0]!]!.x - centroid.x, y: pts[baseIndices[0]!]!.y - centroid.y, z: pts[baseIndices[0]!]!.z - centroid.z }
      const uLen = Math.hypot(firstOff.x, firstOff.y, firstOff.z)
      if (!(uLen > 1e-9)) continue
      const u = { x: firstOff.x / uLen, y: firstOff.y / uLen, z: firstOff.z / uLen }
      const v = {
        x: nVec.y * u.z - nVec.z * u.y,
        y: nVec.z * u.x - nVec.x * u.z,
        z: nVec.x * u.y - nVec.y * u.x
      }
      const orderedBase = [...baseIndices].sort((ia, ib) => {
        const da = { x: pts[ia]!.x - centroid.x, y: pts[ia]!.y - centroid.y, z: pts[ia]!.z - centroid.z }
        const db = { x: pts[ib]!.x - centroid.x, y: pts[ib]!.y - centroid.y, z: pts[ib]!.z - centroid.z }
        return Math.atan2(da.x * v.x + da.y * v.y + da.z * v.z, da.x * u.x + da.y * u.y + da.z * u.z) -
          Math.atan2(db.x * v.x + db.y * v.y + db.z * v.z, db.x * u.x + db.y * u.y + db.z * u.z)
      })
      const apexOffset = { x: apexPt.x - centroid.x, y: apexPt.y - centroid.y, z: apexPt.z - centroid.z }
      const dotApex = nVec.x * apexOffset.x + nVec.y * apexOffset.y + nVec.z * apexOffset.z
      const baseFace = dotApex > 0 ? [...orderedBase].reverse() : orderedBase
      const lateralFaces = baseFace.map((bi, idx) => [apexIdx, baseFace[(idx + baseFace.length - 1) % baseFace.length]!, bi])
      const pointRegistry: Record<string, Vector3> = {}
      candidateNames.forEach((vn, idx) => { pointRegistry[vn] = pts[idx]! })
      return {
        ok: true,
        mode: "polyhedron",
        pointRegistry,
        vertices: pts,
        vertexNames: [...candidateNames],
        faces: [baseFace, ...lateralFaces]
      }
    }
    return null
  }

  const isApexFirstVertexNames = (names: readonly string[], apexHint: string | null): boolean => {
    if (names.length < 4) return false
    const first = names[0]!
    const last = names[names.length - 1]!
    if (apexHint && first === apexHint && last !== apexHint) return true
    if (apexHint && last === apexHint && first !== apexHint) return false
    if (typeof problemText === "string") {
      const rest = names.slice(1).join("")
      const hyphenRe = new RegExp(`(?<![A-Za-z0-9])${first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*[-−–]\\s*${rest.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9])`)
      if (hyphenRe.test(problemText)) return true
    }
    return false
  }

  const wantsTrapezoidBase = input.upperBase !== undefined || input.lowerBase !== undefined || input.baseHeight !== undefined
  if ((SOLID_KIND_FAMILIES.regular_pyramid as readonly string[]).includes(kind) && !wantsTrapezoidBase) {
    const baseRefs = asStringList(input.baseVertexNames ?? input.baseLabels)
    const sides = asPositiveNumber(input.sides)
    const isTriangular = kind === "regular_triangular_pyramid" || sides === 3 || vNames?.length === 4 || baseRefs?.length === 3
    const r = asPositiveNumber(input.radius ?? input.r)
    const side = asPositiveNumber(input.sideLength ?? input.baseSide ?? input.ab)
      ?? (r !== null ? (isTriangular ? r * Math.sqrt(3) : r * Math.SQRT2) : null)
    if (side === null) {
      const explicitApex = asString(input.apexName) ?? undefined
      const matNames = vNames && vNames.length >= 4
        ? vNames
        : baseRefs && baseRefs.length >= 3
          ? [explicitApex ?? "P", ...baseRefs]
          : null
      const built = matNames ? buildPyramidFromPoints3(matNames, explicitApex) : null
      if (built) return built
      return { ok: false, status: "repairable", blockerCode: "missing_required_parameter", repairHint: `${rawKind} requires positive sideLength, baseSide, or base circumradius radius` }
    }
    const directLat = asPositiveNumber(input.lateralEdge)
    const height = asPositiveNumber(input.height)
    const circumR = isTriangular ? side / Math.sqrt(3) : (side * Math.SQRT2) / 2
    const lateral = directLat ?? (height !== null ? Math.hypot(height, circumR) : null)
    if (lateral === null) {
      return { ok: false, status: "repairable", blockerCode: "missing_required_parameter", repairHint: `${rawKind} requires positive height or lateralEdge` }
    }
    const apexFirst = vNames ? isApexFirstVertexNames(vNames, asString(input.apexName)) : false
    if (isTriangular) {
      if (vNames && vNames.length !== 4) {
        return { ok: false, status: "repairable", blockerCode: "invalid_schema", repairHint: `triangular ${rawKind} vertexNames must have length 4` }
      }
      const names: readonly [string, string, string, string] = vNames
        ? (apexFirst
            ? [vNames[0]!, vNames[1]!, vNames[2]!, vNames[3]!]
            : [vNames[3]!, vNames[0]!, vNames[1]!, vNames[2]!])
        : [asString(input.apexName) ?? "P", baseRefs?.[0] ?? "A", baseRefs?.[1] ?? "B", baseRefs?.[2] ?? "C"]
      return {
        ok: true,
        mode: "constraint3d",
        request: { kind: "tetrahedron", names, ab: side, ac: side, bc: side, pa: lateral, pb: lateral, pc: lateral },
        ...(vNames ? { explicitNames: vNames } : {})
      }
    }
    if (vNames && vNames.length !== 5) {
      return { ok: false, status: "repairable", blockerCode: "invalid_schema", repairHint: `${rawKind} vertexNames must have length 5` }
    }
    const baseLabels = vNames
      ? (apexFirst
          ? ([vNames[1]!, vNames[2]!, vNames[3]!, vNames[4]!] as const)
          : ([vNames[0]!, vNames[1]!, vNames[2]!, vNames[3]!] as const))
      : baseRefs && baseRefs.length === 4
        ? ([baseRefs[0]!, baseRefs[1]!, baseRefs[2]!, baseRefs[3]!] as const)
        : (["A", "B", "C", "D"] as const)
    const apexName = vNames ? (apexFirst ? vNames[0]! : vNames[4]!) : (asString(input.apexName) ?? "P")
    return {
      ok: true,
      mode: "constraint3d",
      request: { kind: "regular_pyramid", baseSide: side, lateralEdge: lateral, baseLabels, apexName },
      ...(vNames ? { explicitNames: vNames } : {})
    }
  }

  if ((SOLID_KIND_FAMILIES.tetrahedron as readonly string[]).includes(kind)) {
    const edge = asPositiveNumber(input.edgeLength ?? input.sideLength)
    const abIn = asPositiveNumber(input.ab) ?? edge
    const acIn = asPositiveNumber(input.ac) ?? edge
    const bcIn = asPositiveNumber(input.bc) ?? edge
    const adIn = asPositiveNumber(input.ad)
    const bdIn = asPositiveNumber(input.bd)
    const cdIn = asPositiveNumber(input.cd)
    const paIn = asPositiveNumber(input.pa) ?? edge
    const pbIn = asPositiveNumber(input.pb) ?? edge
    const pcIn = asPositiveNumber(input.pc) ?? edge
    const hasAbcdSix = edge === null && adIn !== null && bdIn !== null && cdIn !== null && abIn !== null && acIn !== null && bcIn !== null
    const ab = hasAbcdSix ? bcIn : abIn
    const ac = hasAbcdSix ? bdIn : acIn
    const bc = hasAbcdSix ? cdIn : bcIn
    const pa = hasAbcdSix ? abIn : paIn
    const pb = hasAbcdSix ? acIn : pbIn
    const pc = hasAbcdSix ? adIn : pcIn
    const baseRefs = asStringList(input.baseVertexNames ?? input.baseLabels)
    const candidateNames =
      vNames && vNames.length === 4
        ? vNames
        : baseRefs && baseRefs.length === 3
          ? [asString(input.apexName) ?? "A", baseRefs[0]!, baseRefs[1]!, baseRefs[2]!]
          : null
    if (vNames && vNames.length >= 5 && ab === null && ac === null && bc === null && pa === null && pb === null && pc === null) {
      const built = buildPyramidFromPoints3(vNames, asString(input.apexName) ?? undefined)
      if (built) return built
    }
    if (candidateNames && ab === null && ac === null && bc === null && pa === null && pb === null && pc === null) {
      const pts = candidateNames.map((vn) => points3.get(vn))
      if (pts.every((p): p is Vector3 => p !== undefined)) {
        const basePlane = planeFromPoints(pts[1]!, pts[2]!, pts[3]!)
        const apexDist = basePlane
          ? Math.abs(basePlane.normal.x * pts[0]!.x + basePlane.normal.y * pts[0]!.y + basePlane.normal.z * pts[0]!.z + basePlane.constant)
          : 0
        if (!basePlane || !(apexDist > 1e-6)) {
          return {
            ok: false,
            status: "blocked",
            blockerCode: "infeasible",
            repairHint: "tetrahedron vertices must be 4 non-coplanar 3D points (do NOT put a point on a base edge like E on BD as a vertex; include the out-of-plane apex z != 0, or repair and pass 6 positive edge lengths pa,pb,pc,ab,ac,bc or ab,ac,ad,bc,bd,cd)"
          }
        }
        const pointRegistry: Record<string, Vector3> = {}
        candidateNames.forEach((vn, idx) => { pointRegistry[vn] = pts[idx]! })
        return {
          ok: true,
          mode: "polyhedron",
          pointRegistry,
          vertices: pts,
          vertexNames: candidateNames,
          faces: [[1, 2, 3], [0, 1, 2], [0, 2, 3], [0, 3, 1]]
        }
      }
    }
    if (ab === null || ac === null || bc === null || pa === null || pb === null || pc === null) {
      return { ok: false, status: "repairable", blockerCode: "missing_required_parameter", repairHint: "tetrahedron requires edgeLength, 6 positive edge lengths (pa,pb,pc,ab,ac,bc for P-ABC OR ab,ac,ad,bc,bd,cd for A-BCD), or 4 materialized 3D vertexNames" }
    }
    if (vNames && vNames.length !== 4) {
      return { ok: false, status: "repairable", blockerCode: "invalid_schema", repairHint: "tetrahedron vertexNames must have length 4" }
    }
    // Align permutations of [P, A, B, C] when using pa/pb/pc/ab/ac/bc, and [A, B, C, D] when using ab/ac/ad/bc/bd/cd.
    const alignedNames = (() => {
      if (hasAbcdSix) return ["A", "B", "C", "D"] as const
      if (!vNames) return ["P", "A", "B", "C"] as const
      const hasExplicitSix = edge === null && new Set(vNames).size === 4
      if (hasExplicitSix && vNames.includes("P") && vNames.includes("A") && vNames.includes("B") && vNames.includes("C")) {
        return ["P", "A", "B", "C"] as const
      }
      return [vNames[0]!, vNames[1]!, vNames[2]!, vNames[3]!] as const
    })()
    return {
      ok: true,
      mode: "constraint3d",
      request: { kind: "tetrahedron", names: alignedNames, ab, ac, bc, pa, pb, pc },
      ...(vNames || hasAbcdSix ? { explicitNames: [...alignedNames] } : {})
    }
  }

  if ((SOLID_KIND_FAMILIES.prism as readonly string[]).includes(kind)) {
    const isCubeLike = kind === "cube" || kind === "cuboid" || kind === "box"
    const edge = asPositiveNumber(input.edgeLength ?? input.sideLength ?? input.baseSide)
    const height = asPositiveNumber(input.height) ?? (isCubeLike ? edge ?? asPositiveNumber(input.width ?? input.ab) : null)
    // Support materialized prism vertices (e.g. 6 points for triangular_prism or 8 points for cuboid/quadrilateral prism)
    // when all 2*n vertices have already been constructed via construct_point.
    if (height === null && vNames && vNames.length >= 6 && vNames.length % 2 === 0 && new Set(vNames).size === vNames.length) {
      const matPts = vNames.map((vn) => points3.get(vn))
      if (matPts.every((p): p is Vector3 => p !== undefined)) {
        const n = vNames.length / 2
        const bottomFace = Array.from({ length: n }, (_, i) => n - 1 - i)
        const topFace = Array.from({ length: n }, (_, i) => n + i)
        const sideFaces = Array.from({ length: n }, (_, i) => {
          const next = (i + 1) % n
          return [i, next, n + next, n + i]
        })
        const pointRegistry: Record<string, Vector3> = {}
        for (let i = 0; i < vNames.length; i += 1) {
          pointRegistry[vNames[i]!] = matPts[i]!
        }
        return {
          ok: true,
          mode: "polyhedron",
          pointRegistry,
          vertices: matPts,
          vertexNames: [...vNames],
          faces: [bottomFace, topFace, ...sideFaces]
        }
      }
    }
    if (height === null) {
      return { ok: false, status: "repairable", blockerCode: "missing_required_parameter", repairHint: `${rawKind} requires positive height (or edgeLength/sideLength for cube)` }
    }
    const base = resolveBasePolygonFromParams(kind, input, points3, problemText)
    if (!base.ok) return base
    const n = base.baseVertices.length
    if (vNames && vNames.length !== 2 * n) {
      return { ok: false, status: "repairable", blockerCode: "invalid_schema", repairHint: `prism vertexNames must have length ${2 * n}` }
    }
    const baseVertices = vNames
      ? base.baseVertices.map((bv, i) => ({ name: vNames[i]!, point: bv.point }))
      : base.baseVertices
    const explicitTop = asStringList(input.topLabels)
    const topLabels = vNames
      ? vNames.slice(n)
      : explicitTop && explicitTop.length === n
        ? explicitTop
        : baseVertices.map((bv) => `${bv.name}1`)
    return {
      ok: true,
      mode: "constraint3d",
      request: { kind: "prism", baseVertices, topLabels, height }
    }
  }

  if ((SOLID_KIND_FAMILIES.perpendicular_pyramid as readonly string[]).includes(kind) || wantsTrapezoidBase) {
    const baseRefs = asStringList(input.baseVertexNames ?? input.baseLabels)
    const explicitApex = asString(input.apexName) ?? undefined
    const hasExplicitBaseDims =
      input.upperBase !== undefined ||
      input.lowerBase !== undefined ||
      input.baseHeight !== undefined ||
      input.sideLength !== undefined ||
      input.baseSide !== undefined ||
      input.ab !== undefined ||
      input.bc !== undefined ||
      input.radius !== undefined ||
      input.r !== undefined
    const matNames = vNames && vNames.length >= 4
      ? vNames
      : baseRefs && baseRefs.length >= 3
        ? [explicitApex ?? "P", ...baseRefs]
        : null
    if (!hasExplicitBaseDims && matNames) {
      const built = buildPyramidFromPoints3(matNames, explicitApex)
      if (built) return built
    }
    const height = asPositiveNumber(input.height ?? input.pa)
    if (height === null) {
      const built = matNames ? buildPyramidFromPoints3(matNames, explicitApex) : null
      if (built) return built
      return { ok: false, status: "repairable", blockerCode: "missing_required_parameter", repairHint: "perpendicular_pyramid requires positive height or materialized vertexNames" }
    }
    const base = resolveBasePolygonFromParams(kind, input, points3, problemText)
    if (!base.ok) return base
    const n = base.baseVertices.length
    if (vNames && vNames.length !== n + 1) {
      return { ok: false, status: "repairable", blockerCode: "invalid_schema", repairHint: `perpendicular_pyramid vertexNames must have length ${n + 1} (${n} base vertices followed by 1 apex; currently base has ${n} vertices — pass sides=4 or 4 baseVertexNames for a square/quadrilateral base)` }
    }
    const perpApexFirst = vNames ? isApexFirstVertexNames(vNames, asString(input.apexName)) : false
    const baseVertices = vNames
      ? base.baseVertices.map((bv, i) => ({ name: vNames[perpApexFirst ? i + 1 : i]!, point: bv.point }))
      : base.baseVertices
    const apexName = vNames ? (perpApexFirst ? vNames[0]! : vNames[n]!) : (asString(input.apexName) ?? "S")
    const footName = asString(input.footName) ?? baseVertices[0]!.name
    return {
      ok: true,
      mode: "constraint3d",
      request: { kind: "perpendicular_pyramid", apexName, baseVertices, footName, height }
    }
  }

  if ((SOLID_KIND_FAMILIES.pyramidal_frustum as readonly string[]).includes(kind)) {
    const sidesVal = asPositiveNumber(input.sides) ?? (kind === "triangular_frustum" ? 3 : 4)
    if (!Number.isInteger(sidesVal) || sidesVal < 3) {
      return { ok: false, status: "repairable", blockerCode: "invalid_schema", repairHint: `${rawKind} sides must be an integer >= 3` }
    }
    const bottomSide = asPositiveNumber(input.bottomSide ?? input.lowerSide ?? input.lowerBase ?? input.ab ?? input.sideLength ?? input.baseSide)
    const topSide = asPositiveNumber(input.topSide ?? input.upperSide ?? input.upperBase ?? input.a1b1)
    if (bottomSide === null || topSide === null) {
      return { ok: false, status: "repairable", blockerCode: "missing_required_parameter", repairHint: `${rawKind} requires positive bottomSide (ab) and topSide (a1b1)` }
    }
    const rBot = bottomSide / (2 * Math.sin(Math.PI / sidesVal))
    const rTop = topSide / (2 * Math.sin(Math.PI / sidesVal))
    const dR = Math.abs(rBot - rTop)
    const directHeight = asPositiveNumber(input.height)
    const lateral = asPositiveNumber(input.lateralEdge ?? input.aa1)
    let h = directHeight
    if (h === null) {
      if (lateral === null) {
        return { ok: false, status: "repairable", blockerCode: "missing_required_parameter", repairHint: `${rawKind} requires positive height or lateralEdge (aa1)` }
      }
      const hSq = lateral * lateral - dR * dR
      if (!(hSq > 1e-9)) {
        return { ok: false, status: "blocked", blockerCode: "infeasible", repairHint: `${rawKind} lateralEdge ${lateral} is too short for the bottom/top circumradius difference` }
      }
      h = Math.sqrt(hSq)
    }
    const defaultLetters = "ABCDEFGHJKLMNPQRSTUVWXYZ"
    const baseLabelsRaw = asStringList(input.baseVertexNames ?? input.baseLabels)
    const topLabelsRaw = asStringList(input.topLabels)
    if (vNames && vNames.length !== 2 * sidesVal) {
      return { ok: false, status: "repairable", blockerCode: "invalid_schema", repairHint: `${rawKind} vertexNames must have length ${2 * sidesVal}` }
    }
    const baseLabels = vNames
      ? vNames.slice(0, sidesVal)
      : baseLabelsRaw && baseLabelsRaw.length === sidesVal
        ? baseLabelsRaw
        : Array.from({ length: sidesVal }, (_, i) => defaultLetters[i] ?? `B${i + 1}`)
    const topLabels = vNames
      ? vNames.slice(sidesVal)
      : topLabelsRaw && topLabelsRaw.length === sidesVal
        ? topLabelsRaw
        : baseLabels.map((lbl) => `${lbl}1`)
    const angleOffset = sidesVal === 4 ? -Math.PI * 0.75 : 0
    const originVec = readOriginVector3(input.origin)
    const pointRegistry: Record<string, Vector3> = {}
    const vertices: Vector3[] = []
    const vertexNames: string[] = [...baseLabels, ...topLabels]
    for (let i = 0; i < sidesVal; i++) {
      const th = angleOffset + (2 * Math.PI * i) / sidesVal
      const pt: Vector3 = {
        x: originVec.x + rBot * Math.cos(th),
        y: originVec.y + rBot * Math.sin(th),
        z: originVec.z
      }
      vertices.push(pt)
      pointRegistry[baseLabels[i]!] = pt
    }
    for (let i = 0; i < sidesVal; i++) {
      const th = angleOffset + (2 * Math.PI * i) / sidesVal
      const pt: Vector3 = {
        x: originVec.x + rTop * Math.cos(th),
        y: originVec.y + rTop * Math.sin(th),
        z: originVec.z + h
      }
      vertices.push(pt)
      pointRegistry[topLabels[i]!] = pt
    }
    const bottomFace = Array.from({ length: sidesVal }, (_, i) => sidesVal - 1 - i)
    const topFace = Array.from({ length: sidesVal }, (_, i) => sidesVal + i)
    const sideFaces = Array.from({ length: sidesVal }, (_, i) => {
      const next = (i + 1) % sidesVal
      return [i, next, sidesVal + next, sidesVal + i]
    })
    return {
      ok: true,
      mode: "polyhedron",
      pointRegistry,
      vertices,
      vertexNames,
      faces: [bottomFace, topFace, ...sideFaces]
    }
  }

  return {
    ok: false,
    status: "blocked",
    blockerCode: "unsupported_action",
    repairHint: `solid kind "${rawKind}" is unsupported`
  }
}
