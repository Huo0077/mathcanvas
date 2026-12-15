/**
 * 候选图顶点名映射提取器：按多面体顶点表、面片顶点表与显式点标签优先级建立“题面点名 → 空间坐标”可靠映射。
 */
import { type GeometryDocument, type PrimitiveSpec } from "@draw/dsl"
import { isPointName, type Vector3 } from "@draw/geometry-kernel"
import { foldVertexNames } from "@draw/scene-graph"
import { type PlanEnvelope } from "../contracts"
import { type CandidatePointMap, distanceTolerance, length, canonicalCandidatePointName } from "./verificationTypes"

/**
 * **折那一笔的名字换算**：把 `vertexNames` 里被带走的那个（`apex`）改成 `apexAs`。
 *
 * 入参来自传输层（`unknown`），所以这里只做**形状**判断：读不出来返回 `undefined`，
 * 由调用方照旧把整张表判为"映射不可靠"——**不猜**。
 * 真正的换算规则在 `foldVertexNames`（编译器用的也是它），这里只是把它接到松类型的入参上。
 */
function foldedNamesOf(input: Record<string, unknown>): unknown {
  const { vertexNames, apex, apexAs } = input
  if (!Array.isArray(vertexNames) || typeof apex !== "string" || typeof apexAs !== "string") return undefined
  if (!vertexNames.every((name) => typeof name === "string")) return undefined
  return foldVertexNames(vertexNames as string[], apex, apexAs)
}

/** 名字表对不上时，说清是哪个名字：现场读数只说了"给了 3 个名字、面有 3 个顶点" —— 个数相等，所以那句话指不出真凶。 */
function nameTableProblem(names: unknown, expected: number, kind: string): string {
  const given = Array.isArray(names) ? names.length : "非数组"
  const head = `给了 ${given} 个名字、${kind}有 ${expected} 个顶点`
  if (!Array.isArray(names)) return `${head}（\`vertexNames\` 不是数组）`
  const seen = new Set<string>()
  const invalid: string[] = []
  const duplicated: string[] = []
  for (const name of names) {
    if (typeof name !== "string" || !isPointName(name)) {
      invalid.push(typeof name === "string" ? name : String(name))
      continue
    }
    if (seen.has(name)) duplicated.push(name)
    seen.add(name)
  }
  return [
    head,
    ...(invalid.length === 0 ? [] : [`**不是合法点名**的是 ${invalid.map((name) => `\`${name}\``).join("、")}（点名 = 一个大写字母 + 至多两个撇/下标；撇的变体在入口处已归一）`]),
    ...(duplicated.length === 0 ? [] : [`**重复**的是 ${duplicated.map((name) => `\`${name}\``).join("、")}`])
  ].join("；")
}

export function candidatePoints(plan: PlanEnvelope, candidate: GeometryDocument, base?: GeometryDocument): CandidatePointMap {  if (plan.kind !== "plan") return { ok: false, reason: "计划信封不是一份计划（`kind` 不是 `plan`）" }
  const polyhedronActions = plan.actions.filter((action) => action.actionId === "solid.create_polyhedron")
  /** 单面的 `solid.create_polyhedron` 是平面多边形，不是闭合体。 */
  const faceCountOf = (action: (typeof polyhedronActions)[number]): number => {
    const inputs = action.inputs as unknown as Record<string, unknown> | null
    const faces = inputs?.faces
    return Array.isArray(faces) ? faces.length : 0
  }
  const closedActions = polyhedronActions.filter((action) => faceCountOf(action) !== 1)
  const priorIds = new Set(base?.primitives.map((primitive) => primitive.id) ?? [])
  const solids = candidate.primitives.filter((primitive): primitive is Extract<PrimitiveSpec, { type: "polyhedron3" }> => primitive.type === "polyhedron3" && !priorIds.has(primitive.id))
  const points = new Map<string, Vector3>()
  /**
   * **多面体这一支只在计划里真的有它时才跑**（V0b）：平面图形没有 `solid.create_polyhedron`，
   * 若照旧**无条件**要求"恰好一只新多面体"，平面图就永远拿不到点名表 ——
   * 而那正是"平面作图从不进入核验"的机制本身。
   *
   * **多面体在场时的守卫逐字未改**：数量不是恰好一个、或点名表建不出来，仍然返回 `null`。
   * `null` 的含义是"这份候选图没有可靠的点名映射"，与"点名表恰好是空的"是两件事，
   * 混起来会让失败的**理由**变味（前者是映射不可靠，后者是图上没这个点）。
   */
  if (closedActions.length > 0) {
    /** 多只闭合多面体按执行顺序配对：原先的守卫是"闭合动作恰好一个、新多面体恰好一只"，多一只就判"说不清题面说的是哪一只"。 */
    if (closedActions.length !== solids.length) {
      return { ok: false, reason: `计划里有 ${closedActions.length} 笔闭合 \`solid.create_polyhedron\`，候选图里有 ${solids.length} 只新多面体 —— 数量对不上，题面的点名因此对不上图上的顶点` }
    }
    for (const [solidIndex, action] of closedActions.entries()) {
      const solid = solids[solidIndex]!
      const input = action.inputs
      const which = closedActions.length === 1 ? "这一笔多面体" : `第 ${solidIndex + 1} 笔多面体`
      if (typeof input !== "object" || input === null || !("vertexNames" in input)) {
        return { ok: false, reason: `${which}**没有带点名**（\`vertexNames\`）：图上的顶点只有模板编号（\`P1\`…），题面里的点名对不上它` }
      }
      const names = input.vertexNames
      if (!Array.isArray(names) || names.length !== solid.vertexIds.length || !names.every((name) => typeof name === "string" && isPointName(name)) || new Set(names).size !== names.length) {
        return { ok: false, reason: `${which}的 \`vertexNames\` 与它的顶点对不上：${nameTableProblem(names, solid.vertexIds.length, "体")}` }
      }
      for (const [index, rawName] of names.entries()) {
        const name = canonicalCandidatePointName(rawName as string)
        const vertex = candidate.primitives.find((primitive) => primitive.id === solid.vertexIds[index])
        if (vertex?.type !== "point3") return { ok: false, reason: `多面体的第 ${index + 1} 个顶点（\`${solid.vertexIds[index]}\`）不是空间点` }
        const position = vertex.position
        if (![position.x, position.y, position.z].every(Number.isFinite)) return { ok: false, reason: `多面体的顶点 ${name} 坐标不是有限数` }
        const existing = points.get(name)
        if (existing !== undefined) {
          if (length(existing, position) > distanceTolerance(1)) {
            return { ok: false, reason: `${which}的点名 ${name} 与前面那只多面体重复 —— 同一个点名不能指两个顶点` }
          }
          continue
        }
        points.set(name, position)
      }
    }
  }

  /**
   * 平面多边形这一支：`solid.create_face` 物化出来的是一只 `face3`，点名表与多面体同一口径 ——
   * `vertexNames` 与 `pointIds` 按下标配对。
   */
  /** 产出面的动作：`solid.create_face` 与 `solid.fold`。 */
  const faceActions = plan.actions.flatMap((action) => {
    if (action.actionId === "solid.create_face" || action.actionId === "solid.fold") {
      const input = action.inputs as unknown as Record<string, unknown>
      return [{ input, names: action.actionId === "solid.fold" ? foldedNamesOf(input) : input.vertexNames }]
    }
    /** 单面的 `solid.create_polyhedron` 也是"建面"：它物化出 `face3`，与 `create_face` 同一口径。 */
    if (action.actionId === "solid.create_polyhedron" && faceCountOf(action) === 1) {
      const input = action.inputs as unknown as Record<string, unknown>
      const declared = input.vertexNames
      const ring = Array.isArray(input.faces) && Array.isArray(input.faces[0]) ? (input.faces[0] as unknown[]) : null
      const names = ring === null ? declared : ring.map((index) => (Array.isArray(declared) ? declared[index as number] : undefined))
      return [{ input, names }]
    }
    return []
  })
  if (faceActions.length > 0) {
    /** 多面体自己的那些面不算：一只 `polyhedron3` 的子对象里本来就带着它的面（`faceIds`，类型里是必填的）。 */
    const ownedFaceIds = new Set(solids.flatMap((solid) => solid.faceIds))
    const faces = candidate.primitives.filter((primitive): primitive is Extract<PrimitiveSpec, { type: "face3" }> => primitive.type === "face3" && !priorIds.has(primitive.id) && !ownedFaceIds.has(primitive.id))
    if (faces.length !== faceActions.length) {
      return { ok: false, reason: `计划里有 ${faceActions.length} 笔建面/折，候选图里有 ${faces.length} 只新面片 —— 说不清题面说的是哪一只，题面的点名因此对不上图上的顶点` }
    }
    for (const [faceIndex, entry] of faceActions.entries()) {
      const input = entry.input
      if (typeof input !== "object" || input === null || !("vertexNames" in input)) {
        return { ok: false, reason: "这一笔面片**没有带点名**（`vertexNames`）：图上的顶点只有模板编号，题面里的点名对不上它" }
      }
      /**
       * **折多一层"改名"**：被带走的那个点折后叫 `apexAs`（题面里的 `A` 折完就叫 `P`），
       * 所以表里该出现的是**折后**那个名字。换算用编译器**同一份**规则（`foldVertexNames`）——
       * 在这里另写一遍就是本仓最忌讳的"同一件事两个口径"。
       */
      const names = entry.names
      const face = faces[faceIndex]!
      if (!Array.isArray(names) || names.length !== face.pointIds.length || !names.every((name) => typeof name === "string" && isPointName(name)) || new Set(names).size !== names.length) {
        return { ok: false, reason: `这一笔面片的 \`vertexNames\` 与它的顶点对不上：${nameTableProblem(names, face.pointIds.length, "面")}` }
      }
      for (const [nameIndex, rawName] of names.entries()) {
        const name = canonicalCandidatePointName(rawName as string)
        const vertex = candidate.primitives.find((primitive) => primitive.id === face.pointIds[nameIndex])
        if (vertex?.type !== "point3") return { ok: false, reason: `面片的第 ${nameIndex + 1} 个顶点（\`${face.pointIds[nameIndex]}\`）不是空间点` }
        const position = vertex.position
        if (![position.x, position.y, position.z].every(Number.isFinite)) return { ok: false, reason: `面片的顶点 ${name} 坐标不是有限数` }
        points.set(name, position)
      }
    }
  }

  /** 再扫一遍带 `label` 的点（2026-10-05，用户报的现场）。 为什么必须有这一步 上面那张表只从 `solid.create_polyhedron` 的 `vertexNames` 建。 */
  const newLabelled = new Map<string, Vector3 | null>()
  const priorLabelled = new Map<string, Vector3 | null>()
  const recordLabelled = (bucket: Map<string, Vector3 | null>, label: string, position: Vector3): void => {
    if (![position.x, position.y, position.z].every(Number.isFinite)) {
      bucket.set(label, null)
      return
    }
    const prev = bucket.get(label)
    if (prev === undefined) {
      bucket.set(label, position)
    } else if (prev === null || length(prev, position) > distanceTolerance(1)) {
      bucket.set(label, null)
    }
  }
  for (const primitive of candidate.primitives) {
    /** 2D 与 3D 的点都要收（V0b）：`point3` 自带 `position`，平面 `point` 用 `x`/`y`。 */
    const planarPointsCount = candidate.workspace !== "geometry3d"
    const position: Vector3 | undefined = primitive.type === "point3"
      ? primitive.position
      : primitive.type === "point" && planarPointsCount
        ? { x: primitive.x, y: primitive.y, z: 0 }
        : undefined
    if (position === undefined) continue
    /** "顶点名优先"只在这一处判（收集时不跳过与顶点同名的标签，只在下面写入时挡）。 */
    const rawLabel = (primitive as { label?: unknown }).label
    if (typeof rawLabel !== "string" || !isPointName(rawLabel)) continue
    const label = canonicalCandidatePointName(rawLabel)
    recordLabelled(priorIds.has(primitive.id) ? priorLabelled : newLabelled, label, position)
  }
  for (const [label, position] of newLabelled) {
    if (position !== null && !points.has(label)) points.set(label, position)
  }
  for (const [label, position] of priorLabelled) {
    if (position !== null && !newLabelled.has(label) && !points.has(label)) points.set(label, position)
  }
  return { ok: true, points }
}
