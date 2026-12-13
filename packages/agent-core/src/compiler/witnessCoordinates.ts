import { type GeometryDocument, type PrimitiveSpec } from "@draw/dsl"
import { type DraftAction } from "@draw/scene-graph"
import { ratioParameterFor } from "@draw/geometry-kernel"
import { type PlanEnvelope, type StructuredAssumption } from "../contracts"
import { type MissingNamedPoint } from "../diagramVerification"
import { searchWitness, specForPrompt } from "../solver/witnessSearch"
import { type PolyhedronWitness, type WitnessSearchResult, type WitnessShapeKind } from "../solver/solverContracts"
import { type PlanCompileContext, isRecord } from "./planCompilerTypes"
import { compileOnce } from "./compileOnce"

export const WITNESS_SEARCH_SEED = 0
export const WITNESS_SEARCH_MAX_CANDIDATES = 24
export const WITNESS_SEARCH_TIMEOUT_MS = 1500

/**
 * 题面点名的图形族 → 搜索器的 `shape`（计划 N2 的 `WitnessShapeKind`）。
 *
 * **首选入口语法**（S6）：`specForPrompt` 认得出形状从句、也推得出几何时，族与 spec 都由它给 ——
 * 一份解析，救援路径与离线入口共用。这里的两条正则只是**兜底**：形状从句缺失、或读不出时，
 * 才退回"题面里提到哪个词"这个更弱的判据。
 *
 * 判据只看**题面自己说要画什么**：判错的代价是**把棱柱题画成棱锥**，那比"这次不救"严重得多。
 *
 * 不认"四面体"：那种题面走的是 `solid.create_tetrahedron`，本来就不进这条路径
 * （救回只在 `solid.create_polyhedron` 上谈），所以不必在这里猜。
 */
export function witnessShapeFor(prompt: string): WitnessShapeKind {
  if (/棱锥|pyramid/i.test(prompt)) return "pyramid"
  if (/棱柱|prism/i.test(prompt)) return "prism"
  /**
   * 台体走兜底时也报 `frustum`（而不是"任意多面体"）：这样拒绝的理由是**台体自己的那句**
   * （"需要底环 / 顶环 / 相似比"），而不是"任意多面体的坐标要由调用方给" —— 后者对台体是假话，
   * 没人会手写台体坐标。
   */
  if (/棱台/i.test(prompt)) return "frustum"
  /**
   * **裸的平面图形**（2026-10-11，乙案 Task 1）：题面只给了环与度量条件，没有立体家族。
   *
   * 这一支**排在立体之后**：`在四棱锥P-ABCD中` 那类题面先由上面三条接住，不会被它抢走。
   * 走到这里说明既没有立体字样、又提到了多边形 —— 报 `planar-figure` 比报 `polyhedron` 诚实：
   * 后者会给出"任意多面体的坐标要由调用方给"那句**对平面题是假话**的理由（与台体那条同源）。
   */
  if (/四边形|三角形|五边形|六边形/.test(prompt)) return "planar-figure"
  return "polyhedron"
}

/**
 * **把搜索到的候选坐标替换进这份计划**（同一条 `solid.create_polyhedron` 动作，别名不动）。
 *
 * 四条纪律，每条都在挡一种具体的坏结果：
 *
 * 1. **只替换唯一那只多面体**：核验器的点名映射（`diagramVerification.candidatePoints`）
 *    要求"恰好一只多面体 + 一张点名表"，多了就不是同一道题，宁可放弃救回；
 * 2. **顶点个数必须一致**：这次替换是"把同一只多面体的坐标换成满足题设的那一组"，
 *    不是换一只形状。个数对不上说明模型的图和搜索出来的不是同一族，不替换；
 * 3. **顶点顺序必须保住"模型自己的那个下标空间"**：计划里的 `relations` 用
 *    `v0`、`v1`…引用顶点（`relations.ts` 的既有约定），而模型那串 `vertexNames`
 *    正是"下标 → 点名"的声明。若按候选自己的顺序写回去，`v0` 就会指到另一个顶点，
 *    于是一条本来成立的关系在**第二遍**核验里被报成不成立 —— 那是我们替换顺序造成的假失败。
 *    所以优先把候选的坐标**按模型声明的点名重排**（`vertexNames` 原样保留）；
 * 4. **模型没声明点名时，只有"没有任何下标关系可被误解"才允许按候选自己的顺序写**
 *    （并补上候选的点名）。`plan.relations` 非空就说明下标是有意义的，那时不猜、不替换。
 *
 * 替换不了就返回 `null`（调用方据此放弃救回，保持今天的行为）。
 */
export function withWitnessCoordinates(plan: Extract<PlanEnvelope, { kind: "plan" }>, candidate: PolyhedronWitness): Extract<PlanEnvelope, { kind: "plan" }> | null {
  /**
   * **宿主是"恰好一笔自己写坐标的动作"**（乙案 Task 5）：多面体那一支与平面片那一支**互斥** ——
   * 同一个图形不会被两笔动作声明，两种都在场就说明这份计划里不止一个候选宿主，那时不猜。
   *
   * 平面片这一支是 Task 5 补上的：用户那句题面画的就是**平面四边形 + 翻折片**，
   * 模型声明它的动作是 `solid.create_face`（多面体根本表达不了开放曲面）。
   * 只认多面体的话，这一族**永远接不进候选替换** —— 内核已经把坐标造出来了，却落不了盘。
   */
  const polyhedra = plan.actions.flatMap((action, index) => (action.actionId === "solid.create_polyhedron" ? [index] : []))
  const faceIndexes = plan.actions.flatMap((action, index) => (action.actionId === "solid.create_face" ? [index] : []))
  const host = polyhedra.length === 1 && faceIndexes.length === 0
    ? { index: polyhedra[0]!, planar: false }
    : faceIndexes.length === 1 && polyhedra.length === 0
      ? { index: faceIndexes[0]!, planar: true }
      : null
  if (host === null) return null
  const index = host.index
  const action = plan.actions[index]
  const inputs = isRecord(action.inputs) ? (action.inputs as Record<string, unknown>) : {}
  if (!Array.isArray(inputs.vertices) || inputs.vertices.length !== candidate.vertices.length) return null

  const declared = inputs.vertexNames
  const declaredNames = Array.isArray(declared) && declared.every((name) => typeof name === "string") ? (declared as string[]) : null
  /**
   * 模型声明的点名与候选的点名**是不是同一张表**（复核 R43 / M3）。
   *
   * 判据必须是**等长 + 双向集合相等 + 两边各自无重名**，四条缺一不可：
   * - `candidate.names` 里有重名 ⇒ `indexOf` 会把两个下标指到同一处；
   * - `declaredNames` 里有一个候选没有的名字 ⇒ `indexOf` 返回 `-1`，于是
   *   `vertices[-1]` 是 `undefined`、被对象展开摊成 `{}`，面环里还会出现 `-1`。
   * 那种图**不会**通过第二遍核验（`buildFromPoints` 会拒），所以它不可利用；
   * 但"先造一个坏计划再指望下游拒掉"不是这一层该有的写法 —— 这里直接判成"替换不了"。
   */
  const sameNameSet = declaredNames !== null
    && declaredNames.length === candidate.names.length
    && new Set(declaredNames).size === declaredNames.length
    && new Set(candidate.names).size === candidate.names.length
    && candidate.names.every((name) => declaredNames.includes(name))
  const declaredRelations = plan.relations ?? []

  let vertices: PolyhedronWitness["vertices"]
  let faces: PolyhedronWitness["faces"]
  let vertexNames: string[]
  /**
   * **平面片没有 `faces`**：环就是 `vertices` 的顺序。所以平面宿主只写回坐标与点名，
   * 不往 `inputs` 里塞一个它不认的字段（多面体那一支的 `faces` 是它自己的）。
   */
  if (sameNameSet) {
    // `permutation[model] = candidate`：按候选的**点名**重排，`v<i>` 因此仍然指向同一个顶点。
    const permutation = declaredNames!.map((name) => candidate.names.indexOf(name))
    vertices = permutation.map((position) => ({ ...candidate.vertices[position] }))
    faces = candidate.faces.map((ring) => ring.map((position) => permutation.indexOf(position)))
    vertexNames = [...declaredNames!]
  } else {
    if (declaredRelations.length > 0) return null
    vertices = candidate.vertices.map((point) => ({ ...point }))
    faces = candidate.faces.map((ring) => [...ring])
    vertexNames = [...candidate.names]
  }

  const actions = [...plan.actions]
  actions[index] = host.planar
    ? ({ ...action, inputs: { ...inputs, vertices, vertexNames } } as DraftAction)
    : ({ ...action, inputs: { ...inputs, vertices, faces, vertexNames } } as DraftAction)
  return { ...plan, actions }
}

/**
 * **折一个角时，把那个角从宿主面上剪掉**（2026-10-17 用户截图）。
 *
 * 现场：四边形 ABCD 是一整张面，`solid.fold` 只**追加**了折片 PEF，没有把 AEF 从底面上拿走。
 * 于是画面同时有“平放的 AEF”和“折起来的 PEF”——看起来像四边形旁边多挂了一个尖片，
 * 不是折角。核验只看点坐标，所以它一路通过。
 *
 * 这条变换做三件事（只在“折片三角形正好是宿主面的一个角”时触发）：
 * 1. 宿主面 `[A,B,C,D]` → 五边形 `[B,C,D,E,F]`（A 角剪掉）；
 * 2. E/F 由 `dynamic.create_bound_point` 固化成五边形的两个顶点（删掉那两笔 bound point）；
 * 3. A 单独保留成一个点（折前位置），供**折前题设**（AB / AD / ∠BAD / AE 比…）继续核验。
 *
 * 折片动作不动；它的 `vertices` 会被去掉，按点名从文档取 A/E/F（五边形顶点 + A 参考点）。
 */
export function cutFoldedCorner(plan: Extract<PlanEnvelope, { kind: "plan" }>): Extract<PlanEnvelope, { kind: "plan" }> {
  const fold = plan.actions.find((action) => action.actionId === "solid.fold")
  if (!fold) return plan
  const foldInputs = fold.inputs as { vertexNames?: unknown; apex?: unknown }
  const apex = foldInputs.apex
  const names = foldInputs.vertexNames
  if (typeof apex !== "string" || !Array.isArray(names)) return plan
  const hingeNames = names.filter((name): name is string => typeof name === "string" && name !== apex)
  if (hingeNames.length !== 2) return plan

  const hostIndex = plan.actions.findIndex((action) => action.actionId === "solid.create_face")
  if (hostIndex < 0) return plan
  const host = plan.actions[hostIndex]!
  const hostInputs = host.inputs as { vertexNames?: unknown; vertices?: unknown }
  if (!Array.isArray(hostInputs.vertexNames) || !Array.isArray(hostInputs.vertices)) return plan
  const ring = hostInputs.vertexNames.filter((name): name is string => typeof name === "string")
  const positions = hostInputs.vertices as { x: number; y: number; z: number }[]
  if (ring.length !== positions.length) return plan
  const apexIndex = ring.indexOf(apex)
  if (apexIndex < 0) return plan
  const count = ring.length
  const previous = ring[(apexIndex - 1 + count) % count]!
  const next = ring[(apexIndex + 1) % count]!

  /** E/F 目前由 `dynamic.create_bound_point` 建在宿主面的两条邻边上；取它们的坐标。 */
  const bound = (name: string): { from: string; to: string; position: { x: number; y: number; z: number } } | null => {
    const action = plan.actions.find((candidate) => {
      if (candidate.actionId !== "dynamic.create_bound_point") return false
      const inputs = candidate.inputs as { label?: unknown; alias?: unknown }
      return inputs.label === name || inputs.alias === name
    })
    if (!action) return null
    const inputs = action.inputs as { hostEdge?: { from?: unknown; to?: unknown }; parameter?: unknown }
    if (inputs.hostEdge === undefined || typeof inputs.hostEdge.from !== "string" || typeof inputs.hostEdge.to !== "string") return null
    if (typeof inputs.parameter !== "number" || !Number.isFinite(inputs.parameter)) return null
    const fromIndex = ring.indexOf(inputs.hostEdge.from)
    const toIndex = ring.indexOf(inputs.hostEdge.to)
    if (fromIndex < 0 || toIndex < 0) return null
    const from = positions[fromIndex]!
    const to = positions[toIndex]!
    const t = inputs.parameter
    return { from: inputs.hostEdge.from, to: inputs.hostEdge.to, position: { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, z: from.z + (to.z - from.z) * t } }
  }
  const edgesApex = (entry: { from: string; to: string }, other: string): boolean =>
    (entry.from === apex && entry.to === other) || (entry.from === other && entry.to === apex)
  const entries = hingeNames.map((name) => ({ name, entry: bound(name) }))
  if (entries.some((item) => item.entry === null)) return plan
  const previousEntry = entries.find((item) => edgesApex(item.entry!, previous))
  const nextEntry = entries.find((item) => item !== previousEntry && edgesApex(item.entry!, next))
  if (previousEntry === undefined || nextEntry === undefined) return plan

  const apexPosition = positions[apexIndex]!
  const rotated = [...ring.slice(apexIndex + 1), ...ring.slice(0, apexIndex)]
  const rotatedPositions = [
    ...positions.slice(apexIndex + 1),
    ...positions.slice(0, apexIndex)
  ]
  const pentagonNames = [...rotated, previousEntry.name, nextEntry.name]
  const pentagonPositions = [...rotatedPositions, previousEntry.entry!.position, nextEntry.entry!.position]

  const rewrittenHost = {
    ...host,
    inputs: { ...(host.inputs as Record<string, unknown>), vertices: pentagonPositions, vertexNames: pentagonNames }
  }
  const anchor = {
    actionId: "planar.create_point",
    actionKey: `cut-anchor-${apex}`,
    factIds: [],
    inputs: { alias: `${apex}-ref`, label: apex, points: [{ x: apexPosition.x, y: apexPosition.y }] }
  } as unknown as (typeof plan.actions)[number]
  const boundNames = new Set(hingeNames)
  const actions: (typeof plan.actions)[number][] = []
  for (const action of plan.actions) {
    if (action.actionId === "dynamic.create_bound_point") {
      const inputs = action.inputs as { label?: unknown; alias?: unknown }
      if (boundNames.has(String(inputs.label)) || boundNames.has(String(inputs.alias))) continue
    }
    if (action === fold) {
      actions.push(anchor)
      const inputs = action.inputs as Record<string, unknown>
      const { vertices: _stale, ...rest } = inputs
      actions.push({ ...action, inputs: rest } as typeof action)
      continue
    }
    actions.push(action === host ? rewrittenHost as typeof action : action)
  }
  return { ...plan, actions }
}

/**
 * **把引用折后点（P）的动作移到折之后**（2026-10-17 用户现场）。
 *
 * 计划里已经有 `solid.fold`，但线段（如 `PC`）排在它**前面** ⇒ 编译按顺序执行，
 * 找不到 `P`。折叠这一笔不能动（它的 A/E/F 依赖在前），所以只把**引用 P 的动作**后移。
 * 只动顺序、不改任何字段 —— 与"同一批按顺序执行"的语义一致。
 */
export function moveFoldedPointReferencesAfterFold(plan: Extract<PlanEnvelope, { kind: "plan" }>): Extract<PlanEnvelope, { kind: "plan" }> {
  const foldIndex = plan.actions.findIndex((action) => action.actionId === "solid.fold")
  if (foldIndex < 0) return plan
  const fold = plan.actions[foldIndex]!
  const apexAs = (fold.inputs as { apexAs?: unknown }).apexAs
  if (typeof apexAs !== "string") return plan
  const references = (action: (typeof plan.actions)[number]): boolean => {
    const inputs = action.inputs as { vertexNames?: unknown } | null | undefined
    return Array.isArray(inputs?.vertexNames) && inputs.vertexNames.includes(apexAs)
  }
  const actions = [...plan.actions]
  const moved: (typeof plan.actions)[number][] = []
  for (let index = 0; index < actions.length; index += 1) {
    if (index !== foldIndex && index < foldIndex && references(actions[index]!)) {
      moved.push(actions[index]!)
      actions.splice(index, 1)
      index -= 1
    }
  }
  if (moved.length === 0) return plan
  const shiftedFoldIndex = actions.indexOf(fold)
  actions.splice(shiftedFoldIndex + 1, 0, ...moved)
  return { ...plan, actions }
}

/**
 * **把见证搜索给的坐标接进折片动作**（2026-10-17 用户现场，最后一块拼图）。
 *
 * 见证救援只替换**宿主动作**（平面片 / 多面体）的 `vertices`，而 `solid.fold` 里
 * 模型往往还手写了一份 A/E/F 的坐标、以及一个自己猜的折角。两份坐标不一致时：
 * 四边形是新的、折片还是旧的 ⇒ 第二遍核验必然失败（PE≠AE、PC≠4√3），救援被丢弃。
 *
 * 两档处理：
 * 1. **所有点名都能从“折之前”的文档里取到**（A 来自平面片、E/F 来自 bound point）
 *    ⇒ 去掉 `vertices`，让 `compileSolidFoldAction` 按点名取最新坐标（Task 13 的既有路径）；
 * 2. 取不全时，至少把与四边形同名的那几个顶点换成求解器给的坐标（E/F 保持原样）。
 *
 * 折角不在这里猜：替换完坐标后交给 `rescueWithSolvedFoldAngle` 按题面距离反求。
 */
export function adoptWitnessCoordinatesInFold(
  plan: Extract<PlanEnvelope, { kind: "plan" }>,
  candidate: PolyhedronWitness,
  context: PlanCompileContext
): Extract<PlanEnvelope, { kind: "plan" }> {
  const folds = plan.actions.filter((action) => action.actionId === "solid.fold")
  if (folds.length === 0) return plan

  const apexNames = new Set(folds
    .map((entry) => (entry.inputs as { apexAs?: unknown }).apexAs)
    .filter((name): name is string => typeof name === "string"))
  const beforeFold: Extract<PlanEnvelope, { kind: "plan" }> = {
    ...plan,
    actions: plan.actions.filter((action) => {
      if (action.actionId === "solid.fold") return false
      /**
       * **引用折后点（P）的动作也要摘掉**：它们本来就会在“折之前”编不过，
       * 而这一遍只是拿来取 A/E/F 的坐标。留着它们会让文档变成 `null`，
       * 于是“全部点名可解析 ⇒ 去掉 vertices”这条最理想的路永远走不到。
       */
      const inputs = action.inputs as { vertexNames?: unknown } | null | undefined
      return !(Array.isArray(inputs?.vertexNames) && inputs.vertexNames.some((name) => apexNames.has(name)))
    }) as typeof plan.actions
  }
  const builtBefore = compileOnce(beforeFold, context)
  const before = builtBefore.workingDocument ?? builtBefore.result.draftDocument
  const labelled = new Set(
    (before?.primitives ?? [])
      .filter((primitive) => primitive.type === "point3")
      .map((primitive) => (primitive as { label?: unknown }).label)
      .filter((label): label is string => typeof label === "string")
  )
  const positions = new Map(candidate.names.map((name, index) => [name, candidate.vertices[index]!]))

  return {
    ...plan,
    actions: plan.actions.map((action) => {
      if (action.actionId !== "solid.fold") return action
      const inputs = action.inputs as Record<string, unknown>
      const names = Array.isArray(inputs.vertexNames) ? inputs.vertexNames.filter((name): name is string => typeof name === "string") : []
      if (names.length === 0) return action
      // 全部点名都能从折前文档里取到 ⇒ 去掉过期的 vertices，按点名取最新坐标。
      if (names.every((name) => labelled.has(name))) {
        const { vertices: _stale, ...rest } = inputs
        return { ...action, inputs: rest } as typeof action
      }
      if (!Array.isArray(inputs.vertices)) return action
      // 取不全时，至少把四边形那几个同名顶点换成求解器给的坐标。
      const rewritten = inputs.vertices.map((vertex, index) => {
        const name = names[index]
        const found = name === undefined ? undefined : positions.get(name)
        return found === undefined ? vertex : { ...found }
      })
      return { ...action, inputs: { ...inputs, vertices: rewritten } } as typeof action
    }) as typeof plan.actions
  }
}

/**
 * **救回路径的对外证据**（R35 条件 ③ + 设计 §1 验收判据 4：系统自选的值必须看得见）。
 *
 * 两句话分开写，因为它们是两件事：
 * - `witness.polyhedron`：**系统替用户定了什么**（2a 的自由值 / 2b 的自选网格值 / 搜索配置）。
 *   与 `underdetermined.ts` 的 polyhedron 见证同一个形状（`kind: "witness"`、可覆盖）。
 * - `witness.evidence`：**凭什么这么说**。`ClaimEvidence.degreesOfFreedom` 在本轮恒为 `null`
 *   （2b 如实留空，见 `solver/witnessSearch.ts` 的 `evidenceFor`），所以文案只能是
 *   **"未计算"** —— 把 `null` 说成"0 自由度"或"图形刚性"就是拿没算过的东西当结论（R35③）。
 */
export function witnessAssumptions(found: Extract<WitnessSearchResult, { status: "verified_instance" }>): StructuredAssumption[] {
  return [
    {
      id: "witness.polyhedron",
      /**
       * **必须说清"这组坐标是谁给的"**（设计 §6 的落点）：用户有权知道图上那组坐标
       * 是**系统按题面条件构造**出来的，不是模型手写的 —— 那正是这一案要换掉的东西。
       * 早先这句只写"搜出了这组坐标"，没说与模型的关系，"构造成功"与"模型给对了"就分不开。
       */
      text: `这份图上的坐标由**系统按题面条件构造**（不是模型给的；题面未给的量是系统自选的示例值，可在属性栏修改）：${found.assumptions.join("；")}`,
      kind: "witness",
      value: found.candidate,
      overridable: true,
      path: "witness.polyhedron"
    },
    {
      id: "witness.evidence",
      text: `这组坐标已按候选图逐条核验：证据状态 ${found.evidence.status}，solver=${found.evidence.solver}；自由度：未计算（null 表示没有算过）。`,
      kind: "witness",
      value: found.evidence,
      overridable: false,
      path: "witness.evidence"
    }
  ]
}

/**
 * **补建题面点名、而图上没有的点**（2026-10-10 设计；用户现场：7 次逐字相同的失败）。
 *
 * ## 它挡的是什么
 *
 * 题设是**系统自己**从原话抽的（`O为 BD的中点`），而**没有任何一处**要求"题面点到的点必须真的
 * 建出来"——提示词只说"让坐标满足关系、用 `vertexNames` 说出顶点名"。于是模型交一笔四面体
 * 就能让计划合法地编译通过，那条题设却**永远无法核验**，门禁把整轮判 `failed`。
 *
 * ## 判据（缺一不补）
 *
 * 1. 第一遍编译**物化出了候选**、核验**不是 `passed`**、题面与题设都在手上；
 * 2. 确实存在"题设点到、图上没有"的名字（`missingNamedPoints`）；
 * 3. 那条题设的种类**唯一确定**该点的构造 —— 只做两种：
 *    `midpoint`（在两只端点之间取参数 `0.5`）与 `segmentRatio`（比值 `r` ⇒ 参数 `r/(1+r)`，
 *    方向由题设点序定）。**构造不唯一的一律不补**（交点、点到面的关系…那些要几何求解，不是补一笔动作）；
 * 4. 宿主是**那一只** `solid.create_polyhedron`（与核验器建点名表用的是同一只、同一份 `vertexNames`），
 *    且两只端点名都在它的 `vertexNames` 里；
 * 5. **要么全补、要么不补**：有一处算不出来就整批不补（宁可失败，不半补）。
 *
 * ## 两条纪律（与见证搜索那条救援同源）
 *
 * - **生成物不豁免核验**：补完**再跑同一个 `compileOnce`**，第二遍必须真的 `passed`，
 *   否则丢弃、把第一遍的结果原样交回；
 * - **系统替用户做的选择要显形**：一句人话进 `assumptions`，真实动作回写 `materialisedActions`
 *   （草稿层的再核验对着它，见 R37②）。
 */
export interface MaterialisedPoint {
  name: string
  from: string
  to: string
  parameter: number
  kind: "midpoint" | "segmentRatio"
  sourceText: string
  /** 这笔动作在**补建后**的计划里的下标（假设文案要指出落在哪个字段）。 */
  index: number
}

/** 一条"题设点到、图上没有"的名字能不能补 —— 能就给出构造，不能就 `null`（整批因此不补）。 */
export function constructiblePoint(entry: MissingNamedPoint, vertexNames: readonly string[], index: number): MaterialisedPoint | null {
  if (entry.missing.length !== 1) return null
  const name = entry.missing[0]
  if (entry.kind === "midpoint" && entry.targets.length === 3) {
    // `midpoint`：targets = [中点, 端点1, 端点2]。
    const [middle, first, second] = entry.targets
    if (middle !== name || !vertexNames.includes(first) || !vertexNames.includes(second) || first === second) return null
    return { name, from: first, to: second, parameter: 0.5, kind: "midpoint", sourceText: entry.sourceText, index }
  }
  if (entry.kind === "segmentRatio") {
    /**
     * **判据只有一处**（Task 10，2026-10-12）：四种锚法（`AE:AD` / `AE:ED` / `EA:DA` …）里
     * 哪一种、方向朝哪、分母是谁，全部由内核的 `ratioParameterFor` 说了算。
     *
     * 原先这里自己写了一遍、而且**只认未知点落在第 1、2 位那一种**（`[D,E,E,A]`），
     * 于是最常见的 `AE:AD=2:5`（解析成 `[A,E,A,D]`）根本补不出来 —— 偏偏那就是用户那句题面里的写法。
     * 收成一处之后，"两条路必然分叉"这件事在这一格上不可能再发生。
     */
    const resolved = ratioParameterFor(entry.targets, name, entry.value)
    if (!resolved.ok) return null
    if (!vertexNames.includes(resolved.from) || !vertexNames.includes(resolved.to)) return null
    return { name, from: resolved.from, to: resolved.to, parameter: resolved.parameter, kind: "segmentRatio", sourceText: entry.sourceText, index }
  }
  return null
}

/** 把补出来的点写成动作。宿主那只多面体的 `alias` / `vertexNames` / **棱的方向**都由这里判（**唯一一处**）。 */
export function materialisedPointActions(
  entries: readonly MissingNamedPoint[],
  plan: Extract<PlanEnvelope, { kind: "plan" }>,
  document: GeometryDocument,
  aliases: Record<string, string>
): { actions: readonly Record<string, unknown>[]; points: MaterialisedPoint[] } | null {
  /**
   * **宿主可以是多面体，也可以是平面片**（Task 13，2026-10-12）。
   *
   * 原先这里只要 `solid.create_polyhedron` —— 而用户那道题的宿主是一只**平面四边形**
   *（`solid.create_face`），于是"点在边上且 `AE:AD=2:5`"这条**永远补不出来**
   *（实测：五条四边形条件 `passed`，两条定比分点停在 `unverified`）。
   *
   * 两种宿主本来就是**同一个形状**：都带 `vertexNames` + `vertices`，棱的 id 都是 `${宿主}:eN`
   *（`scene-graph` 的 `compileSolidFace` 与 `buildFromPoints` 用的是同一条命名约定），
   * 所以判据仍然是"**恰好一笔**能给出点名与棱的宿主"。
   */
  /**
   * **能补点的宿主：判据是"它有没有点名"，不是"它是哪一种形状"**（2026-10-14，用户现场）。
   *
   * 原先这里是 `actionId === "solid.create_polyhedron" || actionId === "solid.create_face"` ——
   * 于是**直三棱柱那道题补不了**（`E、F 分别为 AC 和 CC₁ 的中点`读出来也没用，宿主是
   * `solid.create_prism`），运行最后卡在"点名缺失：F"。用户当场把这件事说清了：
   * 按形状打补丁，下次是棱锥、再下次是圆锥 —— 永远在追现场。
   *
   * 这一层真正需要的只有两样：**顶点表**（用来验"两端都是点名"）与**按 `${宿主id}:eN`
   * 命名的棱**（下面按**候选文档**实测，找不到或不唯一就整批不补，见 `orientation`）。
   * 于是判据收成一句：**输入里带 ≥3 个点名的动作就是宿主** —— 棱柱、棱锥、棱台、多面体、
   * 平面片，以及以后新增的任何一种体，**自动都算**，不需要再改这一行。
   */
  const hosts = plan.actions.filter((action) => {
    const inputs = action.inputs as { vertexNames?: unknown } | null | undefined
    return typeof inputs === "object" && inputs !== null && Array.isArray(inputs.vertexNames)
      && inputs.vertexNames.length >= 3 && inputs.vertexNames.every((name) => typeof name === "string")
  })
  if (hosts.length !== 1) return null
  const inputs = hosts[0].inputs
  if (typeof inputs !== "object" || inputs === null) return null
  const alias = (inputs as { alias?: unknown }).alias
  const names = (inputs as { vertexNames?: unknown }).vertexNames
  if (typeof alias !== "string" || !Array.isArray(names) || !names.every((name) => typeof name === "string")) return null
  const vertexNames = names as string[]
  const hostId = aliases[alias]
  if (typeof hostId !== "string") return null

  /**
   * **棱的方向决定了参数往哪边量**（2026-10-10，实测踩到）。
   *
   * `hostEdge` 的解析是**顺序无关**的（`{from,to}` 与 `{to,from}` 是同一条棱），但 `parameter` 是
   * **沿那条棱自己的 `pointIds` 顺序**量的。于是 `DE=2EA` 若按 `D→A` 算参数 `2/3`，而内核那条棱
   * 的 `pointIds` 是 `A→D`，点就落到了 `1/3` 的位置 —— 第二遍核验于是 `failed`（不是 `passed`），
   * 救援如实放弃。中点（`0.5`）正好与方向无关，所以这个坑**只在比例分点上现形**。
   *
   * 判据写在**第一遍编译出来的候选文档**上（宿主是同一只、坐标没被改过），返回 `+1` 表示这条棱
   * 的方向就是 `from → to`，`-1` 表示反过来，`null` 表示**这条棱找不到或不唯一** ⇒ 不补。
   */
  /**
   * **找棱只看端点点名，不看 id 前缀**（2026-10-14 用户现场，与上面那条同一个教训）。
   *
   * 原先这里是 ``primitive.id.startsWith(`${hostId}:e`)`` —— 那是**某一种体自己的命名习惯**，
   * 棱柱就不是这么命名的，于是 `orientation` 一条棱都找不到 ⇒ 整批不补 ⇒ 又回到
   * "点名缺失：E / F"。而 `orientation` 下面真正需要的信息是**这条棱的两个端点是谁**，
   * 唯一性也由它自己强制（`matches.length !== 1` 就不补）。所以前缀这一问是多余且易错的。
   */
  const edges = document.primitives.filter((primitive): primitive is Extract<PrimitiveSpec, { type: "edge3" }> => primitive.type === "edge3" && primitive.pointIds.length === 2)
  const labelOf = (id: string): string | undefined => {
    const primitive = document.primitives.find((candidate) => candidate.id === id)
    return primitive?.type === "point3" ? (primitive as { label?: string }).label : undefined
  }
  const orientation = (from: string, to: string): 1 | -1 | null => {
    const matches = edges.filter((edge) => {
      const labels = edge.pointIds.map(labelOf)
      return labels.every((label) => label === from || label === to) && new Set(labels).size === 2
    })
    if (matches.length !== 1) return null
    return labelOf(matches[0]!.pointIds[0]!) === from ? 1 : -1
  }

  /**
   * **"要么全补、要么不补"只对"能补的那几类"成立**（2026-10-15 用户现场，直三棱柱那道题）。
   *
   * 现场：题面同时有 `E、F 分别为 AC 和 CC₁ 的中点` 与 `BF ⊥ A₁B₁`。后者也点名了 F，
   * 于是 `missingNamedPoints` 给出**三条**条目：两条 `midpoint`（能补）+ 一条 `perpendicular`
   *（**不是**能用一笔动作定的构造）。原先的循环遍历**全部**条目，遇到 `perpendicular`
   * 那条 `constructiblePoint` 返回 `null` ⇒ **整批放弃** ⇒ E、F 一个都没建出来，
   * 运行最后卡在"点名缺失：F"。
   *
   * 判据说清楚：不可构造的那些条目**不是"算不出来的那一条"**，而是**期待** ——
   * "BF 垂直于 A₁B₁"正是要靠补出来的 F 去满足的（第二遍核验照样会判它，判不过就整批不补）。
   * 所以这里先收成"能补的那几类"，再在那几类之间执行全补或不补；
   * 而**没有被任何可补条目覆盖到的缺点名**仍然会让第二遍核验失败 ⇒ 救援如实放弃，
   * 不会出现"补了一半就交差"。
   */
  const constructible = entries.filter((entry) => entry.kind === "midpoint" || entry.kind === "segmentRatio")
  if (constructible.length === 0) return null

  const points: MaterialisedPoint[] = []
  for (const entry of constructible) {    const built = constructiblePoint(entry, vertexNames, plan.actions.length + points.length)
    /**
     * **要么全补、要么不补**（设计 §3.2）：有一条算不出来就整批不补。
     *
     * 说清这一支**真正挡住的是什么**（免得被读成第二道保险）：这些条目都来自"某条题设
     * 因为缺点名而未核验"，所以只要有一条补不了，**第二遍核验就不可能 `passed`**
     * ——下面那道 `second.result.diagramVerification?.status !== "passed"` 已经把结果拦住了。
     * 这里的提前返回**不改结论**，只是不去白跑那第二遍编译。**它没有独立的可观测判据**
     *（变异试过：改成 `continue` 全绿），这一点如实写在这里。
     */
    if (built === null) return null
    const direction = orientation(built.from, built.to)
    if (direction === null) return null
    /**
     * **这里不再自己翻参数**（Task 13，2026-10-12）。
     *
     * 朝向归一已经收在**写绑定的那一处**（`compileCreateBoundPoint` 按 `hostEdge` 的 `{from,to}` 判；
     * 实测过：面片的 `A—D` 棱存成 `D→A`，所以那里必须翻）。两边各翻一次会**翻回去** ——
     * 这正是"同一个判断写两遍必然分叉"：补建里翻一次、动作里再翻一次，`E` 就落到了 `3/5` 处，
     * 第二遍核验 `failed`、救援如实放弃，`AE:AD` 停在 `unverified`（本轮实测到的症状）。
     *
     * `orientation` 那一问**保留**：它问的是"这条棱找不找得到、唯不唯一"，
     * 找不到就**不该补**（动作那一步同样会拒）—— 与"从哪头量"是两件事。
     */
    const resolved = built
    /**
     * **同一个名字只补一次**（Task 10，2026-10-12）。
     *
     * 两条题设可能给出**同一个位置**（`AE:AD=2:5` 与 `AE:ED=2:3` 都指向 AD 的 2/5 处）——
     * 那是重复，不是冲突。原先这里会 push 两次，于是造出**两个都叫 `E` 的点**：
     * 点名表指到两个不同的位置，而这类重复在图上是看不出来的。
     * **真正的不相容由 `conflictingMaterialisedPoints` 在动手之前拒掉**（见那一处）。
     */
    if (points.some((point) => point.name === resolved.name)) continue
    points.push(resolved)
  }
  if (points.length === 0) return null
  return {
    points,
    actions: points.map((point) => ({
      actionId: "dynamic.create_bound_point",
      actionKey: point.name,
      factIds: [],
      inputs: {
        alias: point.name,
        host: { scope: "draft", alias },
        hostEdge: { from: point.from, to: point.to },
        parameter: point.parameter,
        label: point.name
      }
    }))
  }
}

/**
 * **同一个名字被两条以上题设算到不同的位置 ⇒ 不相容，拒绝**（Task 10，2026-10-12）。
 *
 * 计划 Task 10 的 RED 最后一条。今天的行为**不是拒绝**：`AE:AD=2:5`（E 在 AD 的 2/5 处）
 * 与 `AE:ED=3:1`（E 在 AD 的 3/4 处）同时出现时，整轮照旧 `ok`（实测读数 `expected true to be false`），
 * 而 `E` 一个都没落到图上 —— 用户看到的是一段"没有报错、但题设未核验"的运行。
 *
 * 两种错误的处置都要挡住：
 * - **静默挑一个**（后者覆盖前者）＝ 替用户改了题；
 * - **造两个都叫 `E` 的点** ＝ 点名表指到两个不同的位置，而图上看不出来。
 *
 * 比较用**规范形**（`from`/`to` 排序 + 参数折到同侧），所以同一条棱的两种写法
 *（`A→D` 的 0.4 与 `D→A` 的 0.6）不会被误判成冲突 —— 它们是**同一个点**。
 */
export function conflictingMaterialisedPoints(
  entries: readonly MissingNamedPoint[],
  vertexNames: readonly string[],
  indexBase: number
): { name: string; detail: string } | null {
  const canonical = (point: MaterialisedPoint): string => {
    const swapped = point.from > point.to
    const from = swapped ? point.to : point.from
    const to = swapped ? point.from : point.to
    const parameter = swapped ? 1 - point.parameter : point.parameter
    return `${from}|${to}|${parameter.toFixed(12)}`
  }
  const seen = new Map<string, MaterialisedPoint>()
  for (const entry of entries) {
    if (entry.missing.length !== 1) continue
    const built = constructiblePoint(entry, vertexNames, indexBase)
    if (built === null) continue
    const previous = seen.get(built.name)
    if (previous === undefined) {
      seen.set(built.name, built)
      continue
    }
    if (canonical(previous) !== canonical(built)) {
      return {
        name: built.name,
        detail: `${previous.sourceText} 把它定在 ${previous.from}→${previous.to} 的 ${previous.parameter}，而 ${built.sourceText} 把它定在 ${built.from}→${built.to} 的 ${built.parameter}`
      }
    }
  }
  return null
}

/** 统一组装见证搜索入参（救援路径与离线入口共用同一口径）。 */
export function witnessSearchInput(
  ir: Parameters<typeof searchWitness>[0]["obligations"],
  prompt: string
): Parameters<typeof searchWitness>[0] {
  const shaped = specForPrompt(prompt, ir.obligations.filter((obligation) => obligation.role === "given"))
  return {
    obligations: ir,
    shape: shaped.status === "ok" ? shaped.recognised.family : witnessShapeFor(prompt),
    ...(shaped.status === "ok" ? { spec: shaped.spec } : {}),
    seed: WITNESS_SEARCH_SEED,
    maxCandidates: WITNESS_SEARCH_MAX_CANDIDATES,
    timeoutMs: WITNESS_SEARCH_TIMEOUT_MS
  }
}

/** 补建点假设说明：记录补建原因、位置与字段路径。 */
export function materialisedAssumptions(points: readonly MaterialisedPoint[]): StructuredAssumption[] {
  return points.map((point) => ({
    id: `materialised.${point.name}`,
    text: point.kind === "midpoint"
      ? `题面点到了 ${point.name}，图上原本没有这个点：系统按题设把它建在棱 ${point.from}${point.to} 的中点上。`
      : `题面点到了 ${point.name}（${point.sourceText}），图上原本没有这个点：系统按题设把它建在棱 ${point.from}${point.to} 上。`,
    kind: "witness",
    value: { name: point.name, from: point.from, to: point.to, parameter: point.parameter },
    overridable: true,
    path: `envelope.actions[${point.index}].inputs.parameter`
  }))
}
