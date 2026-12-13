import { type GeometryDocument } from "@draw/dsl"
import { crossVector3, subtractVector3, type Vector3 } from "@draw/geometry-kernel"
import { type PlanEnvelope } from "../contracts"
import { type DiagramObligation } from "../diagramObligations"
import { type FigureSolid } from "./verificationTypes"

/**
 * 候选图里那条新画的圆锥 / 圆柱（**只有一条**才算数）。
 *
 * 为什么不按别名找：别名是计划里的东西，而这条义务说的是"题面上那条圆锥"。与 `candidateConic`
 * 一样按"**新出现的图元**"认（对 `base` 求差），少了或多了一条都返回 `null` ——
 * 那时如实落未核验，比挑一条来量好。
 */
export function candidatePrismOrCube(plan: PlanEnvelope, candidate: GeometryDocument, base?: GeometryDocument): FigureSolid | null {
  if (plan.kind !== "plan") return null
  const isNeutral = plan.actions.length === 0
  if (isNeutral || plan.actions.some((action) => action.actionId === "solid.create_prism")) {
    const prism = candidatePrism(candidate, base)
    if (prism !== null) return prism
  }
  const priorIds = new Set(base?.primitives.map((primitive) => primitive.id) ?? [])
  if (isNeutral || plan.actions.some((action) => action.actionId === "solid.create_template")) {
    const cubes = candidate.primitives.filter((primitive) => primitive.type === "cube" && !priorIds.has(primitive.id))
    if (cubes.length === 1) {
      const [cube] = cubes
      if (cube.type === "cube" && [cube.size.x, cube.size.y, cube.size.z].every((value) => Number.isFinite(value) && value > 0)) {
        return { shape: "cuboid", sizeX: cube.size.x, sizeY: cube.size.y, sizeZ: cube.size.z }
      }
    }
  }
  return null
}

export function candidateSolids(plan: PlanEnvelope, candidate: GeometryDocument, base?: GeometryDocument): FigureSolid[] {
  if (plan.kind !== "plan") return []
  const isNeutral = plan.actions.length === 0
  const found: FigureSolid[] = []
  const priorIds = new Set(base?.primitives.map((primitive) => primitive.id) ?? [])
  if (isNeutral || plan.actions.some((action) => action.actionId === "solid.create_prism")) {
    const prism = candidatePrism(candidate, base)
    if (prism !== null) found.push(prism)
  }
  if (isNeutral || plan.actions.some((action) => action.actionId === "solid.create_regular_pyramid")) {
    const pyramid = candidatePyramid(candidate, base)
    if (pyramid !== null) found.push(pyramid)
  }
  if (isNeutral || plan.actions.some((action) => action.actionId === "solid.create_polyhedron")) {
    const general = candidatePolyhedron(candidate, base)
    if (general !== null) found.push(general)
  }
  if (
    isNeutral ||
    plan.actions.some((action) =>
      action.actionId === "solid.create_sphere" ||
      action.actionId === "derived.create_circumsphere" ||
      action.actionId === "derived.create_insphere"
    )
  ) {
    const spheres = candidate.primitives.filter((primitive) => primitive.type === "sphere" && !priorIds.has(primitive.id))
    if (spheres.length === 1) {
      const [sphere] = spheres
      if (sphere.type === "sphere" && Number.isFinite(sphere.radius) && sphere.radius > 0 && [sphere.center.x, sphere.center.y, sphere.center.z].every(Number.isFinite)) {
        found.push({ shape: "sphere", radius: sphere.radius, center: sphere.center })
      }
    }
  }
  if (isNeutral || plan.actions.some((action) => action.actionId === "solid.create_template")) {
    const cubes = candidate.primitives.filter((primitive) => primitive.type === "cube" && !priorIds.has(primitive.id))
    if (cubes.length === 1) {
      const [cube] = cubes
      if (cube.type === "cube" && [cube.size.x, cube.size.y, cube.size.z].every((value) => Number.isFinite(value) && value > 0)) {
        found.push({ shape: "cuboid", sizeX: cube.size.x, sizeY: cube.size.y, sizeZ: cube.size.z })
      }
    }
    const cones = candidate.primitives.filter((primitive) => primitive.type === "cone" && !priorIds.has(primitive.id))
    if (cones.length === 1 && cones[0]!.type === "cone") {
      found.push({ shape: "cone", radius: cones[0]!.radius, height: cones[0]!.height })
    }
    const cylinders = candidate.primitives.filter((primitive) => primitive.type === "cylinder" && !priorIds.has(primitive.id))
    if (cylinders.length === 1 && cylinders[0]!.type === "cylinder") {
      found.push({ shape: "cylinder", radius: cylinders[0]!.radius, height: cylinders[0]!.height })
    }
  }
  return found
}

export function candidateSolid(plan: PlanEnvelope, candidate: GeometryDocument, base?: GeometryDocument): FigureSolid | null {
  if (plan.kind !== "plan") return null
  const isNeutral = plan.actions.length === 0
  if (isNeutral || plan.actions.some((action) => action.actionId === "solid.create_prism")) {
    const prism = candidatePrism(candidate, base)
    if (prism !== null) return prism
  }
  if (isNeutral || plan.actions.some((action) => action.actionId === "solid.create_regular_pyramid")) {
    const pyramid = candidatePyramid(candidate, base)
    if (pyramid !== null) return pyramid
  }
  if (isNeutral || plan.actions.some((action) => action.actionId === "solid.create_polyhedron")) {
    const general = candidatePolyhedron(candidate, base)
    if (general !== null) return general
  }
  if (isNeutral || plan.actions.some((action) => action.actionId === "solid.create_sphere")) {
    /**
     * **球**（2026-10-20）：图元只有 `radius`，三个常用度量（半径 / 表面积 / 体积）都是它的函数。
     * 与别处同一条纪律：候选图里**恰好一条**新画的球才算数。
     *
     * 2026-11-01：把 `center` 一并交出去 —— 题面明写球心时，半径对、位置错了仍然是另一只球。
     */
    const priorSphereIds = new Set(base?.primitives.map((primitive) => primitive.id) ?? [])
    const spheres = candidate.primitives.filter((primitive) => primitive.type === "sphere" && !priorSphereIds.has(primitive.id))
    if (spheres.length === 1) {
      const [sphere] = spheres
      if (sphere.type === "sphere" && Number.isFinite(sphere.radius) && sphere.radius > 0 && [sphere.center.x, sphere.center.y, sphere.center.z].every(Number.isFinite)) {
        return { shape: "sphere", radius: sphere.radius, center: sphere.center }
      }
    }
    if (!isNeutral) return null
  }
  if (!isNeutral && !plan.actions.some((action) => action.actionId === "solid.create_template")) return null
  const priorIds = new Set(base?.primitives.map((primitive) => primitive.id) ?? [])
  /**
   * **长方体先认**（2026-10-20）：`cube` 图元带 `size`（三条棱），而外接球 / 内切球半径就是
   * 它的函数。与圆锥 / 圆柱同一个"恰好一条新画的"纪律。
   */
  const cubes = candidate.primitives.filter((primitive) => primitive.type === "cube" && !priorIds.has(primitive.id))
  if (cubes.length === 1) {
    const [cube] = cubes
    if (cube.type === "cube" && [cube.size.x, cube.size.y, cube.size.z].every((value) => Number.isFinite(value) && value > 0)) {
      return { shape: "cuboid", sizeX: cube.size.x, sizeY: cube.size.y, sizeZ: cube.size.z }
    }
    return null
  }
  const solids = candidate.primitives.filter(
    (primitive) => (primitive.type === "cone" || primitive.type === "cylinder") && !priorIds.has(primitive.id)
  )
  if (solids.length !== 1) return null
  const [solid] = solids
  // `filter` 不做类型守卫，这里逐种显式分支（与 `candidateConic` 同一个理由）。
  if (solid.type === "cone") return { shape: "cone", radius: solid.radius, height: solid.height }
  if (solid.type === "cylinder") return { shape: "cylinder", radius: solid.radius, height: solid.height }
  return null
}

/** 圆锥 / 圆柱量出来的那个度量（`null` = 这个形状没有这个度量）。 */
export function measureSolid(solid: FigureSolid, metric: NonNullable<DiagramObligation["solid"]>["metric"]): number | null {
  if (solid.shape === "polyhedron") {
    /**
     * **一般多面体**：`3V/S`（内切球存在时 `V = ⅓·r·S`）与外接球半径。外接球那条的"顶点是否
     * 真的共球"由 `calculate` 那支一起判（这里只给半径）。
     */
    switch (metric) {
      case "inradius": return solid.insphere === null ? null : solid.insphere.radius
      case "circumradius": return solid.circumsphere === null ? null : solid.circumsphere.radius
      default: return null
    }
  }
  if (solid.shape === "cuboid") {
    /**
     * **外接球 = 体对角线的一半**（`√(a²+b²+c²)/2`，三个顶点都在球面上）。
     * **内切球 = 最短棱的一半**（`min(a,b,c)/2`）—— 只有正方体才与三条棱都相切；
     * 长方体上球在另外两条方向会"悬空"，这条公式量的是内切球半径的严格定义（到最近的面）。
     */
    switch (metric) {
      case "circumradius": return Math.hypot(solid.sizeX, solid.sizeY, solid.sizeZ) / 2
      case "inradius": return Math.min(solid.sizeX, solid.sizeY, solid.sizeZ) / 2
      default: return null
    }
  }
  if (solid.shape === "prism") {
    switch (metric) {
      case "baseEdge": return solid.baseEdge
      case "basePerimeter": return solid.basePerimeter
      case "height": return solid.height
      case "lateralEdge": return solid.lateralEdge
      // 棱柱没有半径 / 母线 / 表面积这类标量义务（底面积要底环形状，今天不在这里猜）。
      default: return null
    }
  }
  if (solid.shape === "sphere") {
    /**
     * **球只有三个常用度量，全是半径的函数**：表面积 `4πr²`、体积 `4/3·πr³`。
     * 别的度量（母线、底面积……）在球上没有定义 ⇒ 返回 `null`（落未核验，而不是给一个假数）。
     */
    switch (metric) {
      case "radius": return solid.radius
      case "surfaceArea": return 4 * Math.PI * solid.radius * solid.radius
      case "volume": return (4 / 3) * Math.PI * solid.radius ** 3
      default: return null
    }
  }
  if (solid.shape === "pyramid") {
    /**
     * **正 N 棱锥的两个派生球**（2026-10-20）—— 都是底环 + 锥顶的函数：
     * - **外接球**：球心在轴上 ⇒ `R = (h² + R_base²) / (2h)`，`R_base = a / (2·sin(π/n))`；
     * - **内切球**：`3V / S`，`V = ⅓·S_base·h`、`S = S_base + n·(½·a·斜高)`。
     *   `3V/S` 是"存在内切球"时的**必要条件**（`V = ⅓·r·S`）—— 球心是否真的到每个面等距，
     *   今天不验（那是下一步）。
     */
    const baseCircumradius = solid.baseEdge / (2 * Math.sin(Math.PI / solid.sides))
    if (metric === "circumradius") {
      return solid.height > 0 ? (solid.height * solid.height + baseCircumradius * baseCircumradius) / (2 * solid.height) : null
    }
    if (metric === "inradius") {
      const apothem = solid.baseEdge / (2 * Math.tan(Math.PI / solid.sides))
      const faceSlant = Math.hypot(solid.height, apothem)
      const lateralArea = (solid.sides * solid.baseEdge * faceSlant) / 2
      const volume = (solid.baseArea * solid.height) / 3
      const total = solid.baseArea + lateralArea
      return total > 0 ? (3 * volume) / total : null
    }
    switch (metric) {
      case "baseEdge": return solid.baseEdge
      case "lateralEdge": return solid.lateralEdge
      case "basePerimeter": return solid.basePerimeter
      case "baseArea": return solid.baseArea
      case "height": return solid.height
      // 母线 / 半径 / 侧面积不是棱锥的度量（侧面积还要斜高面，今天不算）。
      default: return null
    }
  }
  /**
   * **母线在两种实体上是两件事**：圆锥的母线是斜的（`√(r²+h²)`），圆柱的母线与高**是同一条**。
   * 这个差别正是"圆锥的侧面展开图为什么是扇形"，写错就会把圆锥的母线量成高。
   */
  const slant = solid.shape === "cone" ? Math.hypot(solid.radius, solid.height) : solid.height
  if (!Number.isFinite(slant)) return null
  switch (metric) {
    case "radius": return solid.radius
    case "height": return solid.height
    case "slantHeight": return slant
    case "baseArea": return Math.PI * solid.radius * solid.radius
    case "lateralArea": return solid.shape === "cone" ? Math.PI * solid.radius * slant : 2 * Math.PI * solid.radius * solid.height
    default: return null
  }
}

/**
 * **正 N 棱锥：从坐标把底环认出来，再量。**
 *
 * `solid.create_regular_pyramid` 物化成一整组点 / 棱 / 面 + 一个 `polyhedron3`，
 * 图元里**没有** `radius` / `height`（那两个数只在动作里）—— 所以这里不读动作参数，**量坐标**。
 *
 * 认底面的办法只用一条几何事实：**非底面的侧面全是三角形**，底面是 N 边形（N ≥ 4），
 * 于是 `face3` 里**点最多的那张**就是底环。剩下那个顶点是锥顶。
 *
 * **N = 3 时这张表不成立**（四张面全是三角形）⇒ 返回 `null`，报告里落"未核验"。
 * 按题面顺序挑一张当底面就是"替题面猜图形"，这条判据不做。
 *
 * 底面**不是正多边形**时也返回 `null`：那时"底边长 / 侧棱长"没有唯一的数。
 */
function candidatePyramid(candidate: GeometryDocument, base?: GeometryDocument): FigureSolid | null {
  const priorIds = new Set(base?.primitives.map((primitive) => primitive.id) ?? [])
  const solids = candidate.primitives.filter((primitive) => primitive.type === "polyhedron3" && !priorIds.has(primitive.id))
  if (solids.length !== 1) return null
  const [polyhedron] = solids
  const solid = polyhedron as unknown as { vertexIds?: string[]; faceIds?: string[] }
  if (!Array.isArray(solid.vertexIds) || !Array.isArray(solid.faceIds)) return null
  const byId = new Map(candidate.primitives.map((primitive) => [primitive.id, primitive]))
  const positionOf = (id: string): Vector3 | null => {
    const primitive = byId.get(id)
    if (primitive === undefined || primitive.type !== "point3") return null
    return primitive.position
  }
  const faces = solid.faceIds
    .map((id) => byId.get(id))
    .filter((primitive): primitive is Extract<typeof candidate.primitives[number], { type: "face3" }> => primitive?.type === "face3")
  if (faces.length === 0) return null
  const counts = faces.map((face) => face.pointIds.length)
  const widest = Math.max(...counts)
  // 三角形底（N = 3）分不出哪一张是底面；两张一样宽的也说不清。
  if (widest <= 3) return null
  if (counts.filter((count) => count === widest).length !== 1) return null
  const ringIds = faces[counts.indexOf(widest)]!.pointIds
  const ring = ringIds.map(positionOf)
  if (ring.some((position) => position === null)) return null
  const ringPoints = ring as Vector3[]
  const apexId = solid.vertexIds.find((id) => !ringIds.includes(id))
  const apex = apexId === undefined ? null : positionOf(apexId)
  if (apex === null) return null
  const sides = ringPoints.length
  const edges = ringPoints.map((point, index) => euclid(point, ringPoints[(index + 1) % sides]!))
  const meanEdge = edges.reduce((sum, value) => sum + value, 0) / sides
  if (!(meanEdge > 0) || edges.some((edge) => Math.abs(edge - meanEdge) > 1e-6 * Math.max(1, meanEdge))) return null
  const laterals = ringPoints.map((point) => euclid(apex, point))
  const meanLateral = laterals.reduce((sum, value) => sum + value, 0) / sides
  if (laterals.some((value) => Math.abs(value - meanLateral) > 1e-6 * Math.max(1, meanLateral))) return null
  const area = polygonArea3(ringPoints)
  if (area === null) return null
  const centroid = ringPoints.reduce((sum, point) => ({ x: sum.x + point.x / sides, y: sum.y + point.y / sides, z: sum.z + point.z / sides }), { x: 0, y: 0, z: 0 })
  const height = polygonNormal(ringPoints) === null ? null : Math.abs(dot(subtract(apex, centroid), polygonNormal(ringPoints)!))
  if (height === null || !Number.isFinite(height) || height <= 0) return null
  return { shape: "pyramid", sides, baseEdge: meanEdge, basePerimeter: edges.reduce((sum, value) => sum + value, 0), baseArea: area, lateralEdge: meanLateral, height }
}

const euclid = (a: Vector3, b: Vector3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)

/**
 * **棱柱：从最终 `polyhedron3` 的构造描述量底面边长与垂直高**（2026-11-01）。
 *
 * 为什么要看构造描述而不是动作参数：`DraftStore.stage` 与编译器都以最终候选图为准，
 * 而候选图里的 `polyhedron3.construction` 是物化后的真源。底面边长取底环相邻边的长度；
 * 高度取 `vector` 在**底面单位法向**上的投影 —— 侧棱 `|vector|` 是另一件事。
 *
 * 底面不是正多边形时 `baseEdge = null`（“底面边长”没有唯一数），但高度仍然量得出来。
 */
function candidatePrism(candidate: GeometryDocument, base?: GeometryDocument): FigureSolid | null {
  const priorIds = new Set(base?.primitives.map((primitive) => primitive.id) ?? [])
  const solids = candidate.primitives.filter((primitive) => primitive.type === "polyhedron3" && !priorIds.has(primitive.id))
  if (solids.length !== 1) return null
  const [polyhedron] = solids
  if (polyhedron.type !== "polyhedron3") return null
  const construction = polyhedron.construction
  if (construction === undefined || construction.kind !== "prism") return null
  const polygon = construction.base.polygon
  const vector = construction.vector
  if (polygon.length < 3) return null
  const normal = polygonNormal(polygon)
  if (normal === null) return null
  const edges = polygon.map((point, index) => euclid(point, polygon[(index + 1) % polygon.length]!))
  const perimeter = edges.reduce((sum, value) => sum + value, 0)
  if (!(perimeter > 0)) return null
  const meanEdge = perimeter / polygon.length
  const equalEdges = edges.every((edge) => Math.abs(edge - meanEdge) <= 1e-6 * Math.max(1, meanEdge))
  const centroid = polygon.reduce((sum, point) => ({
    x: sum.x + point.x / polygon.length,
    y: sum.y + point.y / polygon.length,
    z: sum.z + point.z / polygon.length
  }), { x: 0, y: 0, z: 0 })
  const radii = polygon.map((point) => euclid(point, centroid))
  const maxRadius = Math.max(...radii)
  const minRadius = Math.min(...radii)
  /**
   * **正多边形不能只看各边相等**：60°/120° 的菱形四边也相等，但它不共圆、不是正多边形。
   * 这里同时要求“各边相等”与“所有顶点到形心等距”；两者合起来才足以排除菱形。
   */
  const concyclic = maxRadius > 0 && maxRadius - minRadius <= 1e-6 * Math.max(1, maxRadius)
  const height = Math.abs(dot(vector, normal))
  if (!Number.isFinite(height) || !(height > 0)) return null
  const lateral = Math.hypot(vector.x, vector.y, vector.z)
  const upright = Math.abs(Math.abs(dot(vector, normal)) - lateral) <= 1e-6 * Math.max(1, lateral)
  return {
    shape: "prism",
    sides: polygon.length,
    baseEdge: equalEdges ? meanEdge : null,
    basePerimeter: perimeter,
    height,
    lateralEdge: lateral,
    regular: equalEdges && concyclic,
    upright
  }
}
const subtract = (a: Vector3, b: Vector3): Vector3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })
const dot = (a: Vector3, b: Vector3): number => a.x * b.x + a.y * b.y + a.z * b.z

/** 平面多边形的单位法向（Newell）；退化（面积 0）返回 `null`。 */
export function polygonNormal(points: readonly Vector3[]): Vector3 | null {
  let x = 0
  let y = 0
  let z = 0
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index]!
    const next = points[(index + 1) % points.length]!
    x += (current.y - next.y) * (current.z + next.z)
    y += (current.z - next.z) * (current.x + next.x)
    z += (current.x - next.x) * (current.y + next.y)
  }
  const length = Math.hypot(x, y, z)
  return length > 1e-12 ? { x: x / length, y: y / length, z: z / length } : null
}

/** 平面多边形的面积（Newell 法向的一半模长）；退化返回 `null`。 */
export function polygonArea3(points: readonly Vector3[]): number | null {
  let x = 0
  let y = 0
  let z = 0
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index]!
    const next = points[(index + 1) % points.length]!
    x += (current.y - next.y) * (current.z + next.z)
    y += (current.z - next.z) * (current.x + next.x)
    z += (current.x - next.x) * (current.y + next.y)
  }
  const double = Math.hypot(x, y, z) / 2
  return double > 1e-12 ? double : null
}

/** 点到**高线**的距离（高线 = 在三角形平面内过 `vertex` 且垂直于 `sideA→sideB`）。支持 2D 与 3D 倾斜面。 */
export function distanceToAltitudeLine(point: Vector3, vertex: Vector3, sideA: Vector3, sideB: Vector3): number | null {
  const alongX = sideB.x - sideA.x
  const alongY = sideB.y - sideA.y
  const alongZ = sideB.z - sideA.z
  const length = Math.hypot(alongX, alongY, alongZ)
  if (!(length > 1e-12)) return null
  const rel = { x: point.x - vertex.x, y: point.y - vertex.y, z: point.z - vertex.z }
  const inPlanePerp = Math.abs(rel.x * alongX + rel.y * alongY + rel.z * alongZ) / length
  const n = crossVector3(subtractVector3(sideA, vertex), subtractVector3(sideB, vertex))
  const nLen = Math.hypot(n.x, n.y, n.z)
  if (!(nLen > 1e-12)) return inPlanePerp
  const outOfPlane = Math.abs(rel.x * n.x + rel.y * n.y + rel.z * n.z) / nLen
  return Math.hypot(inPlanePerp, outOfPlane)
}

/**
 * **一般多面体：从网格算体积、表面积、外接球**（2026-10-20，"派生球"的通用路径）。
 *
 * 三条都只依赖**顶点 + 面环**（`polyhedron3` 的 `vertexIds` / `faceIds`），所以它对**任意**
 * 闭合多面体都成立，不要求形状正规：
 *
 * - **体积**：散度定理 `V = |Σ a·(b × c)| / 6`（对每个三角面片，原点任取）；
 * - **表面积**：`Σ` 三角面片面积（叉积模长的一半）；
 * - **外接球**：解"到所有顶点等距"的最小二乘（4 个未知量 `c` 与 `k = R² − |c|²`），
 *   并**把残差一起交出来** —— 顶点根本不在一个球面上时，最小二乘照样能凑出一个 `R`。
 */
function candidatePolyhedron(candidate: GeometryDocument, base?: GeometryDocument): FigureSolid | null {
  const priorIds = new Set(base?.primitives.map((primitive) => primitive.id) ?? [])
  const solids = candidate.primitives.filter((primitive) => primitive.type === "polyhedron3" && !priorIds.has(primitive.id))
  if (solids.length !== 1) return null
  const [polyhedron] = solids
  const solid = polyhedron as unknown as { vertexIds?: string[]; faceIds?: string[] }
  if (!Array.isArray(solid.vertexIds) || !Array.isArray(solid.faceIds) || solid.vertexIds.length < 4) return null
  const byId = new Map(candidate.primitives.map((primitive) => [primitive.id, primitive]))
  const positionOf = (id: string): Vector3 | null => {
    const primitive = byId.get(id)
    return primitive !== undefined && primitive.type === "point3" ? primitive.position : null
  }
  const vertices = solid.vertexIds.map(positionOf)
  if (vertices.some((vertex) => vertex === null)) return null
  const points = vertices as Vector3[]
  const rings = solid.faceIds
    .map((id) => byId.get(id))
    .filter((primitive): primitive is Extract<typeof candidate.primitives[number], { type: "face3" }> => primitive?.type === "face3")
    .map((face) => face.pointIds.map(positionOf))
    .filter((ring): ring is Vector3[] => ring.length >= 3 && ring.every((point) => point !== null))
  if (rings.length === 0) return null
  let volumeAccumulator = { x: 0, y: 0, z: 0 }
  let surfaceArea = 0
  for (const ring of rings) {
    for (let index = 1; index + 1 < ring.length; index += 1) {
      const a = ring[0]!
      const b = ring[index]!
      const c = ring[index + 1]!
      const cross = {
        x: b.y * c.z - b.z * c.y,
        y: b.z * c.x - b.x * c.z,
        z: b.x * c.y - b.y * c.x
      }
      volumeAccumulator = { x: volumeAccumulator.x + cross.x * a.x, y: volumeAccumulator.y + cross.y * a.y, z: volumeAccumulator.z + cross.z * a.z }
      surfaceArea += Math.hypot(cross.x, cross.y, cross.z) / 2
    }
  }
  const volume = Math.abs(volumeAccumulator.x + volumeAccumulator.y + volumeAccumulator.z) / 6
  if (!(volume > 1e-12) || !(surfaceArea > 1e-12)) return null
  return { shape: "polyhedron", vertices: points, volume, surfaceArea, circumsphere: fitCircumsphere(points), insphere: fitInsphere(points, rings) }
}

/**
 * **内切球：解"到每个面都相切"的球心**（2026-10-20）。
 *
 * 每个面写成单位法向 `nᵢ` 与偏移 `dᵢ`（`nᵢ·x = dᵢ`）。球心 `c`、半径 `r` 满足
 * `nᵢ·c + r = dᵢ` —— **四个未知量的线性方程组**，最小二乘即可。**残差**
 * `max |nᵢ·c + r − dᵢ|` 就是"这些面是不是都与这个球相切"，`0` 才叫真的内切球。
 *
 * **法向朝外怎么定**：用多面体自己的**质心**当内点（凸多面体成立）—— 质心在某面的
 * "正侧"就把那条法向翻过来。不定这一步，全反的法向会让 `r` 变成负数。
 */
function fitInsphere(points: readonly Vector3[], rings: readonly Vector3[][]): { radius: number; residual: number } | null {
  if (rings.length < 4) return null
  const centroid = points.reduce((sum, point) => ({ x: sum.x + point.x / points.length, y: sum.y + point.y / points.length, z: sum.z + point.z / points.length }), { x: 0, y: 0, z: 0 })
  const planes: { normal: Vector3; offset: number }[] = []
  for (const ring of rings) {
    const normal = polygonNormal(ring)
    if (normal === null) return null
    const offset = dot(normal, ring[0]!)
    // 质心必须在内侧（`n·x − d < 0`）；不在就把这条法向翻过来。
    planes.push(dot(normal, centroid) - offset > 0 ? { normal: { x: -normal.x, y: -normal.y, z: -normal.z }, offset: -offset } : { normal, offset })
  }
  const normal = Array.from({ length: 4 }, () => [0, 0, 0, 0])
  const right = [0, 0, 0, 0]
  for (const plane of planes) {
    const row = [plane.normal.x, plane.normal.y, plane.normal.z, 1]
    for (let index = 0; index < 4; index += 1) {
      for (let column = 0; column < 4; column += 1) normal[index]![column]! += row[index]! * row[column]!
      right[index]! += row[index]! * plane.offset
    }
  }
  const solution = solveLinearSystem(normal as number[][], right)
  if (solution === null) return null
  const [x, y, z, radius] = solution
  if (!Number.isFinite(radius!) || radius! <= 0) return null
  const residual = Math.max(...planes.map((plane) => Math.abs(dot(plane.normal, { x: x!, y: y!, z: z! }) + radius! - plane.offset)))
  return { radius: radius!, residual }
}

/** 到所有顶点等距的球（最小二乘）：解 `2v·c + k = |v|²`，`R = √(|c|² + k)`，同时给残差。 */
function fitCircumsphere(points: readonly Vector3[]): { radius: number; residual: number } | null {
  if (points.length < 4) return null
  // 正规方程 AᵀA·x = Aᵀb（A 的每一行是 [2vx, 2vy, 2vz, 1]）。
  const normal = Array.from({ length: 4 }, () => [0, 0, 0, 0])
  const right = [0, 0, 0, 0]
  for (const point of points) {
    const row = [2 * point.x, 2 * point.y, 2 * point.z, 1]
    for (let rowIndex = 0; rowIndex < 4; rowIndex += 1) {
      for (let column = 0; column < 4; column += 1) normal[rowIndex]![column]! += row[rowIndex]! * row[column]!
      right[rowIndex]! += row[rowIndex]! * (point.x * point.x + point.y * point.y + point.z * point.z)
    }
  }
  const solution = solveLinearSystem(normal as number[][], right)
  if (solution === null) return null
  const [x, y, z, k] = solution
  const squared = x! * x! + y! * y! + z! * z! + k!
  if (!Number.isFinite(squared) || squared <= 0) return null
  const radius = Math.sqrt(squared)
  const residual = Math.max(...points.map((point) => Math.abs(Math.hypot(point.x - x!, point.y - y!, point.z - z!) - radius)))
  return { radius, residual }
}

/** 4×4 线性方程组（高斯消元 + 部分主元）。退化（主元近 0）返回 `null` —— 不猜一个解出来。 */
function solveLinearSystem(matrix: number[][], right: number[]): number[] | null {
  const size = right.length
  const rows = matrix.map((row, index) => [...row, right[index]!])
  for (let column = 0; column < size; column += 1) {
    let pivot = column
    for (let row = column + 1; row < size; row += 1) {
      if (Math.abs(rows[row]![column]!) > Math.abs(rows[pivot]![column]!)) pivot = row
    }
    if (Math.abs(rows[pivot]![column]!) < 1e-12) return null
    ;[rows[column], rows[pivot]] = [rows[pivot]!, rows[column]!]
    for (let row = 0; row < size; row += 1) {
      if (row === column) continue
      const factor = rows[row]![column]! / rows[column]![column]!
      if (factor === 0) continue
      for (let at = column; at <= size; at += 1) rows[row]![at]! -= factor * rows[column]![at]!
    }
  }
  return rows.map((row, index) => row[size]! / row[index]!)
}

/** 点到**线段**的距离（垂足在段外时取到最近端点的距离，支持 2D 与 3D）—— 内心那条判据就靠这个区别。 */
export function pointToSegment(point: Vector3, from: Vector3, to: Vector3): number {
  const alongX = to.x - from.x
  const alongY = to.y - from.y
  const alongZ = to.z - from.z
  const squared = alongX * alongX + alongY * alongY + alongZ * alongZ
  if (!(squared > 1e-18)) return Math.hypot(point.x - from.x, point.y - from.y, point.z - from.z)
  const t = ((point.x - from.x) * alongX + (point.y - from.y) * alongY + (point.z - from.z) * alongZ) / squared
  const clamped = Math.min(1, Math.max(0, t))
  return Math.hypot(point.x - (from.x + clamped * alongX), point.y - (from.y + clamped * alongY), point.z - (from.z + clamped * alongZ))
}
