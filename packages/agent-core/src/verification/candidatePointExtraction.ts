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

/**
 * **名字表对不上时，说清是哪个名字**（2026-10-15 用户现场）。
 *
 * 现场读数只说了"给了 3 个名字、面有 3 个顶点" —— 个数相等，所以那句话**指不出真凶**。
 * 复现出来的真因是**模型把撇写成弯撇** `C’`（U+2019），不在点名字母表里。
 * 所以这里把"非法"与"重复"分别点名出来（非法的那几个连字形一起给），
 * 下一个人一眼就能看出是字符问题还是重名问题。
 */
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
  /**
   * **单面的 `solid.create_polyhedron` 是平面多边形，不是闭合体**（2026-10-17 用户现场）。
   *
   * 兼容 1 个面之后，同一个动作名有两种物化结果：1 个面环 → `face3`，≥4 个面 → `polyhedron3`。
   * 判据必须按**面数**分流，不能按动作名 —— 否则单面计划会被要求“恰好一只新多面体”，
   * 而候选图里只有一只面，点名表当场判成不可靠，题设一条都核不了。
   */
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
    /**
     * **多只闭合多面体按执行顺序配对**（2026-10-20，联考 `joint-02`）。
     *
     * 原先的守卫是"闭合动作恰好一个、新多面体恰好一只"，多一只就判"说不清题面说的是哪一只"。
     * 现场读数是：两只多面体**都带点名、也都画出来了**（30 个图元），却因为"数量不是一"整题停在未核验。
     *
     * 为什么这里按序配对**不算**"按题面顺序猜坐标"：配的是**计划动作**与它自己物化出来的图元，
     * 而"同一份计划按顺序执行"是本仓一以贯之的规则（`solid.create_segment` 的"先把点建出来"
     * 就是同一条）。题面与图元之间**没有**任何按序猜测：点名仍然只从动作的 `vertexNames` 来。
     *
     * 数量必须相等：任何一笔没物化出来、或额外多出一只，配对就没有依据 —— 照样拒绝。
     * 两张表合并时，**同一个点名指两个顶点**也拒绝（那是题面/计划自己冲突，不能靠合并掩盖）。
     */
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
   * **平面多边形这一支**（2026-10-10 用户现场）：`solid.create_face` 物化出来的是一只 `face3`，
   * 点名表与多面体**同一口径** —— `vertexNames` 与 `pointIds` 按下标配对。
   *
   * 与多面体那一支同一条纪律：计划里真有几笔、候选图里就必须有几只**新增**的面；
   * 数量对不上、或点名不可靠，返回 `null`（"映射不可靠"与"图上没这个点"是两件事）。
   */
  /**
   * **产出面的动作**：`solid.create_face` **与** `solid.fold`（2026-10-11 用户现场）。
   *
   * 折也物化出**一只新的 `face3`**。原先这里只认 `create_face`，于是"计划里 1 笔建面 + 1 笔折"
   * 对应"候选图里 **2** 只新面"，下面的数量判据当场对不上 ⇒ 整张表判为不可靠 ⇒
   * 用户看到的是八条题设**全部**报「候选图缺少唯一、可靠的顶点名映射」，
   * 而题面明明每条都读懂了、图也画出来了。**那句话与真实原因无关**。
   */
  const faceActions = plan.actions.flatMap((action) => {
    if (action.actionId === "solid.create_face" || action.actionId === "solid.fold") {
      const input = action.inputs as unknown as Record<string, unknown>
      return [{ input, names: action.actionId === "solid.fold" ? foldedNamesOf(input) : input.vertexNames }]
    }
    /**
     * **单面的 `solid.create_polyhedron` 也是"建面"**（2026-10-17）：它物化出 `face3`，
     * 与 `create_face` 同一口径。但 `vertexNames` 是按**顶点数组**给的，而图上的 `pointIds`
     * 按**面环**排 —— 所以进点名表前必须先按环取下标，否则名字会整体错位（那比缺名字更糟：
     * 它会静默把 A 的坐标说成 B 的）。
     */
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
    /**
     * **多面体自己的那些面不算**（2026-10-15 用户现场，四棱柱/四棱锥那道题）。
     *
     * 一只 `polyhedron3` 的子对象里**本来就带着它的面**（`faceIds`，类型里是必填的）。
     * 原先这里只按"新出现的 `face3`"数，于是"一笔多面体 + 一笔 `solid.create_face`"
     *（模型为了让 `平面 PAD` 看得见，顺手补的那一笔）恒定撞上 `faces.length !== faceActions.length`
     * —— 判据把多面体的 5 只面也算成"新面片"，读数成了 **6 只新面片 vs 1 笔建面**，
     * 整张点名表于是建不出来，题设一条都核不了（**现场读数就是这样**）。
     * 按归属排除之后，"新面片"才真的等于"由建面/折那几笔产出的面"。
     */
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

  /**
   * **再扫一遍带 `label` 的点**（2026-10-05，用户报的现场）。
   *
   * ## 为什么必须有这一步
   *
   * 上面那张表**只**从 `solid.create_polyhedron` 的 `vertexNames` 建。于是**任何由别的动作
   * 创建的点**在核验里**根本不存在** —— 最典型的就是"O 是 BD 的中点"：
   * `dynamic.create_bound_point` 能把 O 精确放到中点（实测坐标就是 (0,0,0)），
   * 但那条题设仍然报"点名缺失…未核验"。**用户看到的错句，根源在这里，不在题面。**
   *
   * ## 三条语义（缺一条就会引入新的静默错误）
   *
   * 1. **顶点名优先**：`vertexNames` 已经定了的名字，标签不许覆盖它；
   * 2. **同名只许一个**：同一个标签出现两次 ⇒ 这个**名字缺失**（依赖它的题设如实未核验）。
   *    这里**不猜** —— 猜一个就等于把"图里有两个 O"这件事静默吞掉；
   * 3. **不是点名的标签不进表**：点名 = 一个大写字母 + 可选的撇或下标（内核 `pointNames` 的
   *    **同一份**定义，与解析层共用），别的标签（"中点"、"O1"、"A1"）不是题面点名。
   */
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
    /**
     * **2D 与 3D 的点都要收**（V0b）：`point3` 自带 `position`，平面 `point` 用 `x`/`y`。
     * 平面点补上 `z = 0` 之后交给**同一套**判据 —— 平面题的垂直/平行本来就在 z = 0 的平面上算，
     * 为"2D"再开一条数学分支等于把同一个判断写两遍。
     *
     * **但只在平面工作区收**（2026-10-10 用户现场）。三维文档里的一个平面点**画不出来**
     * （三维画布只画 `point3`，属性栏给它的也是「点坐标 + 创建动圆」那一套），把它按 `z = 0`
     * 收进点名表，就等于让"题设已核验"挂在一个用户**根本看不见的对象**上：现场就是
     * `O为 BD的中点` 被一个平面 `O` 满足了 ⇒ 兜底补建不触发 ⇒ 图上永远没有那个点，
     * 底部还提示"空间直线需要 2 个空间点，当前 0 个"。
     * 判据：三维工作区里平面点不进表 ⇒ 名字"缺失"，由 `missingNamedPoints` 如实报出、
     * 由编译器按题设补建一个**空间点**。
     */
    const planarPointsCount = candidate.workspace !== "geometry3d"
    const position: Vector3 | undefined = primitive.type === "point3"
      ? primitive.position
      : primitive.type === "point" && planarPointsCount
        ? { x: primitive.x, y: primitive.y, z: 0 }
        : undefined
    if (position === undefined) continue
    /**
     * **"顶点名优先"只在这一处判**（收集时**不**跳过与顶点同名的标签，只在下面写入时挡）。
     *
     * 同时把**本轮新建图元**与 **`base` 遗留图元**分桶（2026-11-22 线上真题实测根因）：
     * 同一份画布连续做两道题时，旧题留下的 `A/B/C` 不许把新题新建的 `A/B/C` 冲成 `null`；
     * 而若新计划自身建了两个坐标不同的同名点，仍判 `null`（fail-closed 守卫不变）。
     */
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
