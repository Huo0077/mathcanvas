import { type GeometryDocument } from "@draw/dsl"
import { solidTopology3, type DraftAction } from "@draw/scene-graph"
import { sectionSolid3, validatePrismInput, DEFAULT_SOLID_SEGMENTS } from "@draw/geometry-kernel"
import {
  MAX_PLAN_ANSWER_LENGTH,
  MAX_REPAIR_ATTEMPTS,
  type PlanDiagnostic,
  type PlanEnvelope,
  type PlanVerification,
  type RepairRequest,
  type StructuredAssumption
} from "../contracts"
import { roundFrustumChordError } from "../localPlanDefaults"
import { DRAFT_ID_PREFIX } from "../schemaReaders"
import { extractRelations } from "../relationExtraction"
import { directlyRequestsPrism, directlyRequestsSphere, readExplicitSolidConditions } from "../explicitSolidConditions"
import { verifyRelations, type RelationLookup } from "../relations"
import { isInvariantRequest } from "../invariantRequest"
import { cubeCenterFrom, cubeEdgeLengthFrom, explicitlyRequestsCube } from "../geometryIntent"
import {
  type ReferenceField,
  referenceFieldsFor,
  isRecord,
  pathFor,
  planDiagnostic
} from "./planCompilerTypes"

/**
 * **渲染级退化提示**（2026-10-19，P4-4）：标记点近重合、标签碰撞风险、全部共线。
 * 只发警告，不阻止出图；相机参数不在编译期，暂不判断。
 */
export function renderDegeneracyWarnings(document: GeometryDocument): PlanDiagnostic[] {
  const points = document.primitives
    .filter((primitive): primitive is Extract<typeof primitive, { type: "point3" }> => primitive.type === "point3")
    .map((primitive) => ({ label: (primitive as { label?: unknown }).label, position: (primitive as unknown as { position: { x: number; y: number; z: number } }).position }))
    .filter((point): point is { label: string; position: { x: number; y: number; z: number } } => typeof point.label === "string" && point.position !== undefined)
  const warnings: PlanDiagnostic[] = []
  const tolerance = 1e-6
  let extent = 0
  for (let first = 0; first < points.length; first += 1) {
    for (let second = first + 1; second < points.length; second += 1) {
      const a = points[first]!
      const b = points[second]!
      extent = Math.max(extent, Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y, a.position.z - b.position.z))
    }
  }
  const labelThreshold = extent * 0.02
  for (let first = 0; first < points.length; first += 1) {
    for (let second = first + 1; second < points.length; second += 1) {
      const a = points[first]!
      const b = points[second]!
      const distance = Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y, a.position.z - b.position.z)
      if (distance <= tolerance) {
        warnings.push(planDiagnostic("geometry_validation", "render_near_coincident_points", "envelope.actions", `${a.label} 与 ${b.label} 的距离 ${distance.toExponential(2)} 近重合，渲染时可能无法分辨。`, "warning"))
      } else if (extent > tolerance && distance <= labelThreshold) {
        warnings.push(planDiagnostic("geometry_validation", "render_label_collision_risk", "envelope.actions", `${a.label} 与 ${b.label} 仅相距 ${distance.toPrecision(3)}（图幅跨度 ${extent.toPrecision(3)}），标签可能重叠。`, "warning"))
      }
    }
  }
  if (points.length >= 3) {
    const origin = points[0]!.position
    const direction = points[1]!.position
    const axis = { x: direction.x - origin.x, y: direction.y - origin.y, z: direction.z - origin.z }
    const axisLength = Math.hypot(axis.x, axis.y, axis.z)
    if (axisLength > tolerance) {
      const collinear = points.slice(2).every((point) => {
        const vector = { x: point.position.x - origin.x, y: point.position.y - origin.y, z: point.position.z - origin.z }
        const cross = {
          x: axis.y * vector.z - axis.z * vector.y,
          y: axis.z * vector.x - axis.x * vector.z,
          z: axis.x * vector.y - axis.y * vector.x
        }
        return Math.hypot(cross.x, cross.y, cross.z) / axisLength <= tolerance
      })
      if (collinear) warnings.push(planDiagnostic("geometry_validation", "render_collinear_points", "envelope.actions", "所有标记点共线，渲染视角会退化成一条线。", "warning"))
    }
  }
  return warnings
}

export function approximationAssumptions(actions: readonly DraftAction[]): StructuredAssumption[] {
  const out: StructuredAssumption[] = []
  for (const action of actions) {
    if (action.actionId !== "solid.create_round_frustum") continue
    const inputs = (action.inputs ?? {}) as { radiusBottom?: unknown; radiusTop?: unknown; segments?: unknown }
    const bottom = typeof inputs.radiusBottom === "number" && Number.isFinite(inputs.radiusBottom) ? inputs.radiusBottom : null
    const top = typeof inputs.radiusTop === "number" && Number.isFinite(inputs.radiusTop) ? inputs.radiusTop : null
    // 两个半径缺一个就没什么可说的（那一笔本来就编不过，诊断在别处报）。
    if (bottom === null || top === null) continue
    const segments = typeof inputs.segments === "number" && Number.isInteger(inputs.segments) && inputs.segments >= 3
      ? inputs.segments : DEFAULT_SOLID_SEGMENTS
    const radius = Math.max(bottom, top)
    // 指名用的是哪一环：只说"弦高误差"而不说按哪个半径算，用户没法对照自己的题面。
    const where = radius === bottom ? "下底" : "上底"
    const chordError = roundFrustumChordError(radius, segments)
    out.push({
      id: `${action.actionKey}.round-frustum-approximation`,
      /**
       * 它既不是"缺省字段的默认值"，也不是"搜出来的一组坐标"：它说的是**这份几何本身是近似的**。
       * 所以新开一个 `kind`，而不是借 `witness` / `symbolic` 的名字。
       */
      kind: "approximation",
      value: { segments, radius, chordError },
      /**
       * 段数是一个**用户可以开口改**的旋钮（"用 96 段"），所以可覆盖 ——
       * 与"题目要求恒定"那类不可覆盖的取舍不同。
       */
      overridable: true,
      text: `圆台用正 ${segments} 边形近似（与圆柱 / 圆锥同一套分段口径）：两个底面是内接于圆的 ${segments} 边形，侧面是 ${segments} 个等腰梯形；${where}处弦高误差 ${chordError.toPrecision(3)} —— 多边形的边到理想圆弧的最大距离。它是近似，不是那个真的圆台。`
    })
  }
  return out
}

export function derivedCircumsphereAssumptions(
  actions: readonly DraftAction[],
  document: GeometryDocument,
  aliases: Readonly<Record<string, string>>,
  existingTexts: readonly string[]
): StructuredAssumption[] {
  if (existingTexts.some((text) => text.includes("外接球由内核"))) return []
  const primitivesById = new Map(document.primitives.map((primitive) => [primitive.id, primitive]))
  const out: StructuredAssumption[] = []
  for (const [index, action] of actions.entries()) {
    if (action.actionId !== "derived.create_circumsphere") continue
    const sphereId = aliases[action.inputs.alias]
    const sphere = sphereId ? primitivesById.get(sphereId) : undefined
    if (sphere?.type !== "sphere" || sphere.derivedFrom?.kind !== "circumsphere") continue
    const host = primitivesById.get(sphere.derivedFrom.solidId)
    const topology = host ? solidTopology3(host, primitivesById) : null
    const vertexCount = topology?.vertices.length ?? null
    const hostLabel = host?.label ?? sphere.derivedFrom.solidId
    const vertexClause = vertexCount === null ? "" : `的 ${vertexCount} 个顶点`
    out.push({
      id: `${action.actionKey}.derived-circumsphere`,
      kind: "symbolic",
      value: {
        sphereId: sphere.id,
        solidId: sphere.derivedFrom.solidId,
        center: sphere.center,
        radius: sphere.radius,
        vertexCount
      },
      overridable: false,
      path: `actions.${index}.inputs.solidId`,
      text: `外接球由内核从「${hostLabel}」${vertexClause}精确解出来（球心到各顶点等距，半径 r=${Number(sphere.radius.toFixed(4))}），不是系统挑的近似球；仅随宿主几何变更重算。`
    })
  }
  return out
}

/** 只保留 `envelope.` 前缀的诊断路径，用于构造修复请求（修复只认字段路径）。 */
export function toParseErrors(diagnostics: readonly PlanDiagnostic[]): { code: string; path: string; detail: string }[] {
  return diagnostics.filter((entry) => entry.severity === "error").map((entry) => ({ code: entry.code, path: entry.path, detail: entry.detail }))
}

export function failedSegmentProducers(
  names: readonly string[],
  previous: readonly DraftAction[],
  compiled: readonly DraftAction[],
  document: GeometryDocument
): string[] {
  const missing = names.filter(name => !document.primitives.some(primitive => primitive.type === "point3" && primitive.label === name))
  const blockers = new Set<string>()
  for (const name of missing) {
    const producers = previous.filter(action => {
      if (action.actionId === "solid.fold") return action.inputs.apexAs === name
      if (action.actionId === "solid.create_polyhedron" || action.actionId === "solid.create_face" || action.actionId === "solid.create_prism") {
        return action.inputs.vertexNames?.includes(name) === true
      }
      return false
    })
    if (producers.length === 1 && !compiled.some(action => action.actionKey === producers[0].actionKey)) blockers.add(producers[0].actionKey)
  }
  return [...blockers]
}

/**
 * **引用解析**：把 `{scope:"draft",alias}` 与 `draft:<alias>` 换成真 id，
 * 并检查场景引用是不是指向**本文档**里真实存在的对象。
 *
 * 三条判据都必须在这里执行，因为下游（动作编译器）拿到的是一个扁平引用，
 * 它**无法区分**"这个 id 是别名没解析"与"这个对象真的不存在" ——
 * 而这两种失败对用户的含义完全不同（一个是我们漏了，一个是模型编了）。
 */
export function resolveReferences(action: DraftAction, index: number, document: GeometryDocument, aliases: Record<string, string>): { action: DraftAction; diagnostics: PlanDiagnostic[] } {
  const references = referenceFieldsFor(action.actionId)
  if (references.length === 0) return { action, diagnostics: [] }
  const inputs = isRecord(action.inputs) ? { ...(action.inputs as Record<string, unknown>) } : {}
  const diagnostics: PlanDiagnostic[] = []

  /** 字段按**每一个**登记项传入（见下面的循环）：一个动作登记了几个引用就解析几个。 */
  const resolveOne = (entry: unknown, list: boolean, reference: ReferenceField): unknown => {
    // 参数引用（`parameter.set` 的 `id`）：查的是**文档参数**，不是图元。
    if (reference.kind === "parameter") {
      if (typeof entry !== "string" || !(entry in document.parameters)) {
        diagnostics.push(planDiagnostic("reference_resolution", "parameter_not_found", pathFor(index, reference.field), `no parameter '${String(entry)}' in ${document.metadata.id}`))
      }
      return entry
    }
    // 作用域引用（`{scope:"draft"}` 或摊平后的 `{documentId,entityId}`）。
    if (isRecord(entry) && ("scope" in entry || "documentId" in entry)) {
      const scope = entry.scope
      if (scope === "draft") {
        const alias = typeof entry.alias === "string" ? entry.alias : ""
        const id = aliases[alias]
        if (!id) {
          diagnostics.push(planDiagnostic("reference_resolution", "unresolved_alias", pathFor(index, reference.field), `no object has been created under the alias '${alias}' before this action`))
          return entry
        }
        return { documentId: document.metadata.id, entityId: id }
      }
      const documentId = typeof entry.documentId === "string" ? entry.documentId : ""
      const entityId = typeof entry.entityId === "string" ? entry.entityId : ""
      if (documentId !== document.metadata.id) {
        diagnostics.push(planDiagnostic("reference_resolution", "cross_document_reference", pathFor(index, reference.field), `'${entityId}' lives in ${documentId}, not ${document.metadata.id}`))
        return entry
      }
      if (!document.primitives.some((primitive) => primitive.id === entityId)) {
        /**
         * **宽容一处**：计划把"同一份计划里刚建出来的对象"写成了**场景引用**（`{documentId, entityId:"cube"}`）
         * 而不是草稿别名（`{scope:"draft", alias:"cube"}`）。实测现场：用户要"把正方体沿对角面剖开，标出截面"，
         * 计划是建立方体 → 建截面 → 标截面，后两条把 `cube` / `diagSection` 写成了场景引用，
         * 整轮因此死在 `target_not_found: no object cube`。
         *
         * 为什么可以在这里兜：`aliases` 只装**这一份计划里、这一步之前**已经建出来的对象，
         * 命中别名表就是无歧义的"它就是刚建的那个"；没命中仍然照旧拒绝（模型编的 id 一条都不放过）。
         */
        const draftId = aliases[entityId]
        if (draftId) return { documentId: document.metadata.id, entityId: draftId }
        diagnostics.push(planDiagnostic("reference_resolution", "target_not_found", pathFor(index, reference.field), `no object ${entityId} in ${document.metadata.id}`))
      }
      return { documentId, entityId }
    }
    if (typeof entry === "string") {
      if (entry.startsWith(DRAFT_ID_PREFIX)) {
        const alias = entry.slice(DRAFT_ID_PREFIX.length)
        const id = aliases[alias]
        if (!id) {
          diagnostics.push(planDiagnostic("reference_resolution", "unresolved_alias", pathFor(index, reference.field), `no object has been created under the alias '${alias}' before this action`))
          return entry
        }
        return id
      }
      if (!document.primitives.some((primitive) => primitive.id === entry)) {
        /** 同上面那条：裸名字命中"本计划里刚建出来的别名"时按别名解析（现场见上）。 */
        const draftId = aliases[entry]
        if (draftId) return draftId
        diagnostics.push(planDiagnostic("reference_resolution", "target_not_found", pathFor(index, reference.field), `no object ${entry} in ${document.metadata.id}`))
      }
      return entry
    }
    if (!list) diagnostics.push(planDiagnostic("reference_resolution", "invalid_reference", pathFor(index, reference.field), "a reference must be a scoped reference or an id"))
    return entry
  }

  /**
   * **一个动作登记了几个引用，就解析几个**（外部审查 A2）。
   *
   * 原先这里只取 `referenceFieldsFor(action.actionId)[0]` —— **只解析第一个字段**。
   * 于是第二个引用永远指不到同一份计划里的别名：
   * - `dynamic.bind_curve` 的 `pathId`（`kind: "id"`）压根没人解析，`draft:c` 原样传下去，
   *   动作层报 `path_not_found: no path draft:c`；
   * - `dynamic.bind_point` 的 `host`（`kind: "scoped"`）同样没人解析，那个未解析的
   *   `{ scope: "draft", alias }` 到了下游因为"没有匹配的 documentId"被判成
   *   `cross_document_reference` —— 两句话都在说"引用错了"，而真正错的是**我们漏解析了一个字段**。
   *
   * 更糟的是那唯一一次修复机会：`RepairRequest` 带的是出错的 `path`，而它只会指到**第一个**字段上，
   * 于是"改一处就能救回来"的那一次被花在了错的地方。
   */
  for (const reference of references) {
    const value = inputs[reference.field]
    if (reference.list) {
      if (!Array.isArray(value)) {
        diagnostics.push(planDiagnostic("reference_resolution", "invalid_reference", pathFor(index, reference.field), "expected a list of ids"))
        continue
      }
      inputs[reference.field] = value.map((entry) => resolveOne(entry, true, reference))
    } else {
      inputs[reference.field] = resolveOne(value, false, reference)
    }

    /**
     * **嵌套引用**（`anchor.pointId`）：与平铺引用走同一条解析路径，只是取值在对象里面。
     * 条件（`anchor.kind === "point"`）不成立时不解析 —— 按曲线参数定位的切线里
     * 那个字段没有意义，硬解析会把"按参数定位"变成一条看不懂的错误。
     */
    if (reference.nested) {
      const outer = inputs[reference.nested.outer]
      if (isRecord(outer) && outer[reference.nested.when.field] === reference.nested.when.equals) {
        const resolved = resolveOne(outer[reference.nested.inner], false, reference)
        inputs[reference.nested.outer] = { ...outer, [reference.nested.inner]: resolved }
      }
    }
  }

  return { action: { ...action, inputs } as DraftAction, diagnostics }
}

/**
 * **几何语义校验**（第 5 层）：判据**来自内核**，不在这一层重写。
 *
 * 这一层此时还看不到"这批动作生成的对象"（那要等编译），所以它只判**与文档无关的那些**：
 * 棱柱的底面/向量（`validatePrismInput`）、圆锥曲线的半轴、棱上参数的取值范围。
 * 与文档相关的语义（跨文档、悬空引用、工作区）由第 3 层与动作编译器负责。
 */
export function validateGeometry(action: DraftAction, index: number, document: GeometryDocument): { diagnostics: PlanDiagnostic[] } {
  const inputs = isRecord(action.inputs) ? (action.inputs as Record<string, unknown>) : {}
  const diagnostics: PlanDiagnostic[] = []

  if (action.actionId === "solid.create_prism") {
    const basePolygon = Array.isArray(inputs.basePolygon) ? (inputs.basePolygon as { x: number; y: number; z: number }[]) : []
    const vector = isRecord(inputs.vector) ? (inputs.vector as { x: number; y: number; z: number }) : undefined
    /**
     * `vector` 缺失在这里**不再可能**（Fix round 1 / I13）：它登记了安全默认，审计会回填；
     * 回填不了时 `auditPlan` 会清空动作并走 `parameter_completion`。原来的兜底分支是死代码。
     * 直接调用 `compilePlan` 之外的人（例如手工构造 `DraftAction`）由动作编译器拒绝。
     */
    if (vector) {
      const validation = validatePrismInput(basePolygon, vector)
      if (!validation.ok) {
        for (const entry of validation.diagnostics) diagnostics.push(planDiagnostic("geometry_validation", "degenerate_prism", pathFor(index, "basePolygon"), entry.message))
      }
    }
  }

  if (action.actionId === "planar.create_conic") {
    if (inputs.kind === "ellipse" || inputs.kind === "hyperbola") {
      const radiusX = inputs.radiusX
      const radiusY = inputs.radiusY
      if (typeof radiusX !== "number" || typeof radiusY !== "number" || radiusX <= 0 || radiusY <= 0) {
        diagnostics.push(planDiagnostic("geometry_validation", "degenerate_conic", pathFor(index, "radiusX"), `${String(inputs.kind)} needs positive semi-axes`))
      }
    }
    if (inputs.kind === "parabola" && (typeof inputs.focalParameter !== "number" || inputs.focalParameter === 0)) {
      diagnostics.push(planDiagnostic("geometry_validation", "degenerate_conic", pathFor(index, "focalParameter"), "a parabola needs a non-zero focal parameter"))
    }
  }

  /**
   * 注：棱上参数的 `[0, 1]` 判据**只在审计那一层**（`parameterAudit` 的 `parameter_out_of_domain`）。
   * 这里曾经又判一遍，是同一事实的两份实现，而且因为审计先跑并清空动作，这一份永远跑不到
   *（Fix round 1 / I13）。判据收敛到一处之后，"越界参数"只有一个错误码、一句文案。
   */

  // 未使用的文档参数：`document` 这一层留着是为了将来判"截面是否真的切到实体"，
  // 那需要拓扑物化之后才成立（见 `sectionSolid3` 的用法）。此处不假装已经判过。
  void document
  return { diagnostics }
}

/**
 * **这份计划是怎么被验证的**（规格 §8.2/§10）。
 *
 * 出现"不变量表达式"（`parameter.set_expression`）时**必须**说清是数值采样：
 * 表达式由参数求值器算出来，我们能给的是**采样验证**，不是形式证明。
 * 把它说成"已验证/已证明"就是把采样当成证明 —— 规格 §10 明令不许。
 *
 * 判据复用 `isInvariantRequest`（Fix round 1 / M3）：以前这里另写了一份只认中文的关键词表，
 * 于是英文题面（"for all"/"arbitrary"）会被判成"需要精确证明"，给出一句假的 formal。
 */
export function verifyPlan(actions: readonly DraftAction[], prompt: string | undefined): PlanVerification {
  const hasInvariantExpression = actions.some((action) => action.actionId === "parameter.set_expression")
  if (hasInvariantExpression) {
    return {
      kind: "numeric_sampling",
      detail: "不变量表达式由参数求值器在采样点上验证（这些点满足等式），**不是形式证明**：符号证明不在本阶段范围内。"
    }
  }
  if (isInvariantRequest(prompt)) {
    return { kind: "numeric_sampling", detail: "题目要求任意/恒定性，而本计划只做了有限采样的数值核对，不是形式证明。" }
  }
  return { kind: "formal", detail: "每一步都是确定性内核构造（exact）；这份计划不包含需要证明的不变量断言。" }
}

/** 供调用方核对"截面到底切到了什么"（预览与诊断用）；不参与编译判定。 */
export function describeSectionDraft(document: GeometryDocument, sectionId: string): string | null {
  const section = document.primitives.find((primitive) => primitive.id === sectionId)
  if (section?.type !== "section") return null
  const source = document.primitives.find((primitive) => primitive.id === section.sourceId)
  if (!source) return "截面的来源实体已不在文档里。"
  const topology = solidTopology3(source, new Map(document.primitives.map((primitive) => [primitive.id, primitive])))
  if (!topology) return "来源实体的拓扑还不完整。"
  const result = sectionSolid3({ vertices: topology.vertices, faces: topology.faces }, section.plane)
  if (result.status === "exact") return `截面分类 ${result.value.classification}（${result.value.points.length} 个顶点）。`
  if (result.status === "approximate") return `截面（数值近似，残差 ${result.residual.toPrecision(3)}）：${result.value.classification}。`
  return result.reason
}

/** 修复上限：与 `contracts.MAX_REPAIR_ATTEMPTS` 同一份声明（这里只是让调用方少 import 一次）。 */
export const PLAN_REPAIR_LIMIT = MAX_REPAIR_ATTEMPTS

/**
 * **编译阶段失败时给模型的修复提示**（Agent DSL 切片 Task 4 的接线）。
 *
 * 传输解析失败的提示由 `outputParser.describeRepairPrompt` 生成（它按**通道**给格式建议）。
 * 编译阶段的失败不是格式问题：计划已经是一个合法的 JSON 信封，错的是字段里说的东西
 *（悬空别名、退化几何、越界参数）。所以这一份提示换了个说法，并且必须回答**卡在哪一层** ——
 * 规格 §6.2 把六层各自的名字当成排障的第一个问题，而"计划不成立"是没用的。
 *
 * 层名来自诊断本身（`PlanDiagnostic.stage`），不在这里重算：诊断说 `geometry_validation`，
 * 提示就写 `geometry_validation`。`allowedChanges` 原样来自 `RepairRequest` ——
 * "这次只允许改这几处"是编译器的判断，不是提示文案自己推的。
 *
 * 与 `describeRepairPrompt` 一样，**绝不回显模型的原话**（那会把散文再送回去，
 * 形成自我强化的循环）。
 */
export function describeCompileRepairPrompt(repair: RepairRequest, diagnostics: readonly PlanDiagnostic[] = []): string {
  const failed = diagnostics.filter((entry) => entry.severity === "error")
  const lines = failed.length > 0
    ? failed.map((entry) => `${entry.stage}/${entry.code}@${entry.path}: ${entry.detail}`)
    : repair.errors.map((error) => `${error.code}@${error.path}: ${error.detail}`)
  const layers = [...new Set(failed.map((entry) => entry.stage))]
  /**
   * **按错误路径补一句"下一步怎么改"**（2026-10-04，来自真实运行）。
   *
   * 只按签名给针对性提醒，不做通用泛谈。三条签名都来自真实运行里出现过的失败：
   * ① 平面动作带了 `z`（模型建完立体后想用 `planar.*` 补几条边）；
   * ② `kind` 为 plan 却塞了 `answer`/`toolResultRefs`；
   * ③ 信封层失败时重申顶层合同。
   */
  const targeted = targetedRepairAdvice(failed.length > 0 ? failed : repair.errors)
  return [
    layers.length > 0 ? `上一份计划没有通过编译管线，卡在：${layers.join(" / ")}。` : "上一份计划没有通过编译管线。",
    "原因如下（层 + 字段路径 + 原因）：",
    lines.join("; "),
    repair.allowedChanges.length > 0 ? `这次只允许改这几处：${repair.allowedChanges.join(", ")}` : "这次只允许改上面点名的字段。",
    ...targeted,
    "请重新返回一份完整的计划信封，不要附加任何解释文字。"
  ].join("\n")
}

/**
 * 按**错误签名**给针对性提醒。签名来自真实运行，不是想象出来的：
 *
 * - `points` 上出现 `unexpected field 'z'` ⇒ 模型把**三维坐标**给了**平面动作**。
 *   它建完 `solid.create_polyhedron` 之后，会想用 `planar.create_segment` 去补 OA / CD 这类边，
 *   而平面动作只收 `x`/`y` —— 于是**整份计划被传输层拒掉**。
 * - `plan` 带了 `toolResultRefs` 或 `questions` ⇒ 混入了别的分支的字段。
 * - 其余 `envelope.*` 失败 ⇒ 重申顶层合同（**只列仍然必填的字段**；`schemaVersion`/`factIds`/`kind`
 *   已改为可推断，再要求模型补它们等于制造又一轮无谓失败）。
 */
export function targetedRepairAdvice(errors: readonly { code: string; path: string; detail: string }[]): string[] {
  const advice: string[] = []
  const planarZ = errors.some((error) => error.path.includes(".inputs.points") && error.detail.includes("'z'"))
  if (planarZ) {
    advice.push("提醒：`planar.*` 动作在**平面上**作图，坐标只能有 `x`、`y`，**不接受 `z`** —— 带上 `z` 会被直接拒。立体图元（顶点/棱/面）请由 `solid.*` 动作一次建出；**要连两点之间的线**用 `solid.create_segment`（**只给两个点名**，两端必须是图上已经有的点），不要再用 `planar.*` 去补立体的边。")
  }
  const wrongBranchField = errors.some((error) => error.code === "unknown_field" && (error.path === "envelope.toolResultRefs" || error.path === "envelope.questions"))
  const answerTooLong = errors.some((error) => error.code === "string_too_long" && error.path === "envelope.answer")
  const wrappedEnvelope = errors.some((error) => error.code === "unknown_field" && error.path === "envelope.arguments")
  if (wrongBranchField) {
    advice.push("提醒：作图计划可在 `answer` 附上解答。`toolResultRefs` / `questions` 属于别的分支，**不要混进来**。")
  }
  if (answerTooLong) {
    advice.push(`请把 \`answer\` 精简到 ${MAX_PLAN_ANSWER_LENGTH} 字符以内，保留关键推导和结论。`)
  }
  if (wrappedEnvelope) {
    advice.push("请直接把 `kind`、`goal` 及对应分支的字段放在工具参数的顶层，移除多余的 `arguments` 包装。")
  }
  /**
   * **引用没写作用域**（2026-10-17 评测现场）：模型把 `dynamic.create_bound_point.host`
   * 写成了裸别名 `"quad"`，传输层回 `a reference must declare scope`。修复必须给出
   * **完整形状**，否则模型下一轮还会写字符串。
   */
  const unscoped = errors.some((error) => error.code === "unscoped_reference")
  if (unscoped) {
    advice.push('提醒：`host` / `target` 这类引用必须是**作用域对象**，不能写裸别名：同一份计划里刚建的用 `{"scope":"draft","alias":"quad"}`，场景里已有的用 `{"scope":"scene","ref":{"documentId":"…","entityId":"…"}}`。')
  }
  /**
   * **宿主引用指向不存在的实体**（2026-10-19 联考 `joint-06`）。
   *
   * 现场读数：计划后两笔引用了 `solid-1:e0` —— 一个**不存在的别名**，编译期报 `host_not_found`，
   * 整题 0 图元。这是**计划侧**错误（模型凭空拼了一个 id），不是几何能力不足；只把读数的
   * `no host …` 回给它，下一轮它大概率还会拼一个新的 id。所以修复提示要说清**别名从哪来**：
   * 必须是**前面某一笔真的给出的**名字；找不到就补"建出那个宿主"的那一笔，或换成已有点名。
   */
  const hostNotFound = errors.some((error) => error.code === "host_not_found")
  if (hostNotFound) {
    advice.push('提醒：`host` / `hostId` 指向的实体必须**真的存在**：同一份计划里刚建的用 `{"scope":"draft","alias":"…"}`，那个别名必须是**前面某一笔真的给出的**名字（不要自己拼 `solid-1:e0` 这种）；场景里已有的用 `{"scope":"scene","ref":{"documentId":"…","entityId":"…"}}`。找不到宿主时，补**建出那个宿主**的那一笔，或换成图上已有的点名走 `solid.create_segment` / `solid.create_point`。')
  }
  const envelopeFailure = errors.some((error) => error.path.startsWith("envelope")) && !wrongBranchField && !answerTooLong && !wrappedEnvelope
  if (envelopeFailure) {
    advice.push("提醒：`kind` 为 `plan` 时顶层必须有 `goal` 与 `actions`（数组，至少一项）。")
  }
  /**
   * **信封被包成字符串**（2026-10-15 用户现场，翻折那道题）：读数
   * `expected the plan envelope object, got a string — the envelope must be a JSON object,
   * not text that contains one`。引擎那侧的强制转换（`coerceEnvelopeArgument`）**只在
   * "解出来确实是对象"时才用**，所以这一句出现意味着**解析失败**（写坏/被截断）或**解出来不是对象**；
   * 两种情形下模型该做的是同一件事：**把字段直接写进对象里**，而不是先把整份计划拼成一段文字。
   */
  const envelopeWasText = errors.some((error) => error.path === "envelope" && /not text that contains one/.test(error.detail))
  if (envelopeWasText) {
    advice.push("提醒：`plan_set_plan` 的那个参数必须是**对象本身**，不是**装着 JSON 的字符串** —— 请把 `goal` 与 `actions` 作为对象的字段**直接给出**，不要先把整份计划拼成一段文字再传（拼出来的那段还容易被写坏或被截断）。")
  }
  /**
   * **线段引用的点还没建出来**（2026-10-15 用户现场，同一道翻折题第二次读数）。
   *
   * 现场：模型**已经在用** `solid.create_segment`，但它把连线段放在了**建出 `E`、`F` 之前** ——
   * 同一份计划**按顺序**执行，于是两端都找不到。拒绝是对的，可**修复提示必须把"调换顺序"
   * 说成一个动作**：只说"必须是已经建出来的点"，模型两轮都在改名字（它没读成"移到后面"）。
   */
  const segmentReferenceMissing = errors.some((error) => error.code === "segment_reference_missing")
  if (segmentReferenceMissing) {
    advice.push("提醒：`solid.create_segment` 的两端必须**在这份文档里已经存在** —— 同一份计划**按顺序**执行，所以**建出这些点的笔要排在前面**（带 `vertexNames` 的实体 / 面片、`dynamic.create_bound_point`、`solid.fold` 都会建点）。修法是**把连线段的那几笔移到它们之后**（这是顺序问题，不是名字问题）；如果那个点确实没有任何一笔建它，就先补一笔。")
  }
  /**
   * **线段的 `vertexNames` 写空了 / 写错了个数**（2026-10-15 用户现场，第三次读数）。
   *
   * 那一轮模型在"改结构"（同时被多面体那两条错带着跑），交上来的修复稿里
   * `solid.create_segment` 的 `vertexNames` 是**空数组**。传输层已说清"要两个、给了 0 个"，
   * 但修复提示里再给一个**具体的例子**更省事 —— 这一栏是它最容易漏的。
   */
  const segmentNamesWrong = errors.some((error) => /\.inputs\.vertexNames$/.test(error.path) && /segment connects exactly two named points|two point names this segment connects/.test(error.detail))
  if (segmentNamesWrong) {
    advice.push('提醒：`solid.create_segment` 的 `vertexNames` 必须是**恰好两个点名**、写成数组，例如 `["E","F"]`（就是你要连的那两个点）—— 不能留空、也不收坐标。这两个点由**前面几笔**建出来（同一份计划按顺序执行）。')
  }
  /**
   * **开放曲面被强行“封口”成闭合体**（2026-10-17 用户现场）。
   *
   * 用户加了一句「画立体图形」，模型就把「平面四边形 + 翻折片」拿
   * `solid.create_polyhedron` 去封成体，内核逐条回：顶点共面 / 每条棱不在恰好两个面里 /
   * 体积为零。它需要知道的是**题面本身是开放曲面**，不是再补一个面。
   *
   * 判据只认内核这三句真几何诊断（`degenerate_polyhedron`）—— 别的拒因不往这条上引。
   */
  const unsupportedFaceCount = errors.some((error) => error.code === "unsupported_face_count")
  if (unsupportedFaceCount) {
    advice.push("提醒：内核只收**1 个面**（平面片）或**至少 4 个面**（闭合多面体）。2–3 个面是**开放壳** —— 请拆成多笔 `solid.create_face` **逐面建**（每笔给 vertices 与 vertexNames），不要再用 `solid.create_polyhedron` 的闭合形态去套，也不要为了凑 4 面硬加一个不存在的面。")
  }
  const flatOpenFigure = errors.some((error) => error.code === "degenerate_polyhedron"
    && /must not be coplanar|exactly two face rings|non-zero volume/.test(error.detail))
  if (flatOpenFigure) {
    advice.push("提醒：这是**平面四边形 + 翻折片**的**开放曲面**，不是闭合多面体 —— 不要用 `solid.create_polyhedron` 把平面片强行封成体（内核会因共面 / 棱不成对 / 体积为零拒绝）。正确结构是：`solid.create_face` 建平面四边形（给 `vertices` 与 `vertexNames`）、`dynamic.create_bound_point` 建 E / F、`solid.fold` 沿 EF 折出 P，`solid.create_segment` 只给两个点名连线段。「画立体图形」指在三维工作区显示这个折后形状，**不要求闭合体**；如果上一版已经是这个结构，只改坐标，不要再换形状。")
  }
  /**
   * **面片点数不够**（2026-10-15 用户现场，四棱锥那道题）：模型想给「线段 EF」建一笔面片，
   * 只给两个点 ⇒ `a planar face needs at least three vertices`。它需要的不是"再试一次"，
   * 而是知道**它真正想做的事没有对应的动作**：立体几何里没有"画线段"的动作，
   * 实体的棱已经画出来了。这句话写进提醒里，才不至于下一轮再拿面片去凑。
   */
  const shortFace = errors.some((error) => error.path.includes(".inputs.vertices") && error.detail.includes("at least three vertices"))
  if (shortFace) {
    advice.push("提醒：`solid.create_face` 至少要**三个**互异、不共线的共面点。**一条线段不要用面片去凑** —— 立体几何里**没有**「画线段」的动作，实体的棱已经由 `solid.*` 建好并画出来了；要说明 `EF` 请在文字里说，不要为它建面片。")
  }
  /** **重名**（同日现场，修复那一轮）：`vertexNames` 按下标与 `vertices` 一一对应，重名没有意义。 */
  const duplicateName = errors.some((error) => error.code === "duplicate_name")
  if (duplicateName) {
    advice.push("提醒：`vertexNames` 里**每个名字只能用一次**（它按下标与 `vertices` 一一对应）。想让同一个点在一笔动作里出现两次是做不到的 —— 去掉重复的那一个，或拆成两笔动作。")
  }
  /**
   * **面塌了**（2026-10-11 用户现场，第三堵墙）：`face ring [0,1,5] has zero area …
   * these vertices are collinear`。那句话很准，但**没告诉模型为什么塌** —— 现场是模型一直在拿
   * `solid.create_polyhedron` 去拼一只**开放**的图形（平面四边形 + 翻折片），而拼闭合体时
   * 最容易造出来的就是三点共线的面。所以这里与"多面体面数 / 顶点数不够"那一条说**同一件事**。
   */
  /**
   * **折片被画成共线三角面**（2026-10-19 稳定性复跑）。模型有时把 AEF 又平放成一张
   * 面片，三点共线；如果只让它“改坐标”，修复轮会继续微调。这里直接说结构：
   * 删掉面片，用 bound point E/F 建在宿主边上，再用 fold 折起来。
   */
  const degenerateFoldFace = errors.some((error) => error.code === "degenerate_face" && /共线|collinear/i.test(error.detail))
  if (degenerateFoldFace) {
    advice.push("提醒：这张三角面片的三个点共线。如果它就是折片 AEF，**删掉这张平放的面片**，改用 `dynamic.create_bound_point` 在宿主边 A–D / A–B 上建 E/F，再用 `solid.fold` 沿 EF 折出 P。不要继续微调这张面片的坐标。")
  }
  const duplicateFaceVertex = errors.some((error) => error.code === "degenerate_face" && /互异|distinct/i.test(error.detail))
  if (duplicateFaceVertex) {
    advice.push("提醒：这张面片的**顶点重复了**（同一个点出现两次，或两个顶点坐标重合）。`vertexNames` 与 `vertices` 必须**按下标一一对应且互不相同**；如果这是四边形 ABCD，就给四个不同顶点，不要用重复点凑数，也不要只改坐标继续试。")
  }
  const collapsedFace = errors.some((error) => /face ring/i.test(error.detail) && /zero area|collinear/i.test(error.detail))
  if (collapsedFace) {
    advice.push("提醒：有一只**面塌了**（三个点共线、面积为零）。要画**开放的**平面图形（四边形、三角形片、翻折片）就**不要**把它们拼成一只闭合多面体 —— 用 `solid.create_face` **一张一张**建（每张给 `vertices` 与 `vertexNames`，它不收 `faces`）。硬拼闭合体时，最容易造出来的就是三点共线的面。")
  }
  /**
   * **面环不共面**（2026-10-19 联考 `joint-13`）：`face ring [0,1,4,3] is not coplanar: deviation 1.73`。
   *
   * 内核拒得对 —— 四个顶点根本不在同一个平面上。但只回这一句，模型下一轮还会按同样的坐标再拼一次
   * （它只有一次修复机会）。所以这支提示不说读数，只说**改哪里**：每个面环必须是**同一平面**上的
   * 那几个顶点；拼组合体时不要把两只立体的点混进同一圈。
   */
  const nonPlanarFaceRing = errors.some((error) => error.code === "degenerate_polyhedron" && /is not coplanar/i.test(error.detail))
  if (nonPlanarFaceRing) {
    advice.push("提醒：有一张面环的顶点**不在同一个平面**里（内核给了最大偏差）。一只多面体的**每一圈面环都必须共面** —— 拼组合体时不要把两只不同立体的顶点混进同一圈；每一圈只写**同一个平面上的那几个顶点**，并按绕行顺序排。如果这一笔本来就是**平面片**，用 `solid.create_face`（它按平面片物化），不要用 `solid.create_polyhedron` 的闭合形态去套。改坐标时只动**这一圈**用到的顶点，别为了凑共面去移动已经建好的实体。")
  }
  /**
   * **面环自交**（2026-10-19 联考 `joint-11`）：`face ring [0,1,5,4] self-intersects`。
   *
   * 这是**顺序**问题，不是坐标问题：四个点可能都在同一平面上，但这一圈的下标顺序交叉了。
   * 修复提示必须把"沿边界顺序绕一圈"说成一个动作，否则模型会去挪坐标（越挪越坏）。
   */
  const selfIntersectingFaceRing = errors.some((error) => error.code === "degenerate_polyhedron" && /self-intersects/i.test(error.detail))
  if (selfIntersectingFaceRing) {
    advice.push("提醒：有一张面环的**绕行顺序交叉了**（自交）。这是**顺序**问题，不是坐标问题 —— 把这一圈的下标改成沿边界**顺序绕一圈**：相邻两个下标在图上必须是相邻顶点；两个面共用一条棱时，那条棱的两个端点在同一圈里也必须是相邻的。不要靠挪坐标去「解开」交叉。")
  }
  /**
   * **关系 / 题设核验没过**（2026-10-15 用户第三现场，四棱锥那道题）。
   *
   * 这一次**合同全过了**（信封、字段、名字都对），死在几何上：模型把顶点放在了**底面中心上方**，
   * 于是 `PD` 成了一条体对角线 —— 垂直残差 `0.81650 = √(2/3)`、`PD` 量出 `3.4641 = 2√3`
   *（`D=(0,0,0)`、`P=(2,2,2)` 给出的正是这两个数）。它**看得到**实测值（修复请求里带着），
   * 但"该怎么摆"没人告诉它，两次几何修复都没改对。
   *
   * 所以这条提醒不复述读数，而是说清**那句话的几何含义**：`棱 ⊥ 平面` 是"这条棱沿平面的法向"，
   * 长度条件由**坐标差**决定，两者一起才把点钉死。这是定义层面的澄清，不是替它算答案。
   */
  const relationFailed = errors.some((error) => error.code === "relation_not_satisfied" || error.code === "diagram_condition_failed")
  if (relationFailed) {
    advice.push("提醒：你给的坐标**不满足题面写下的关系**。`某条棱 ⊥ 平面` 的意思是那条棱**沿着平面的法向**：先把底面摆好（例如四个底面点都取同一个 `z`），再让那个顶点落在**垂足正上方** —— 顶点坐标 = 垂足 + 法向 × 棱长。**不要把顶点放在底面中心或别的顶点的正上方**（那会让这条棱变成斜线，残差与长度都不对）。`PD = 2` 这样的长度由两点的**坐标差**决定，与垂直关系**一起**才把这个点钉死；只满足其中一条，另一条就会实测出别的数。")
  }
  /**
   * **折的引用不在片上**（2026-10-15 用户现场，翻折那道题）—— 这一类错误此前**一条提示都没有**，
   * 而它恰恰是**约定**错误（不是几何算错）：现场读数「这片上有 `P、E、F`」说明模型把**折后**的
   * 名字写进了 `vertexNames`，而契约要的是**折前**的名字加 `apex`/`apexAs`。
   *
   * 提示分两半：① 这一笔的**约定**（折前名字、`apex` 是折前那个点、`apexAs` 是它折后叫什么、
   * 折痕两端也必须是这片上的点名）；② 这类题的**正确形状**（一张 `solid.create_face` 建折前的
   * 平面片 + 一笔 `solid.fold` 折它）—— 因为现场那两条错是**一起**出现的：模型在拼一只
   * "折后的闭合体"，于是既塌了面、又把折后的名字当成了片上的点名。
   */
  const foldReferenceMissing = errors.some((error) => error.code === "fold_reference_missing")
  if (foldReferenceMissing) {
    advice.push("提醒：`solid.fold` 的 `vertexNames` 要写**折前**的名字（平面上那个名字，例如 `A、E、F`），`apex` 是**折前**被带走的那个点（`A`）、`apexAs` 是它折后叫什么（`P`）；`hinge` 的两端也必须是这片上的点名。**不要把折后的名字（`P`）写进 `vertexNames`** —— 折后名字由 `apexAs` 一个字段交代，两者同时写会被当场拒。这类题的形状是：先用 `solid.create_face` 一张一张把**折前的平面片**建出来（带折前点名），再用 `solid.fold` 折它；**不要**去拼一只「折后的闭合体」。")
  }
  return advice
}

/** Code gate for unambiguous dimensions in the user's original cube request. */
/**
 * **关系核验**（设计 2026-10-03 §5.3/§5.5）。
 *
 * 与 `validateGeometry` 是同一类东西 —— 都是"这批动作产出的几何对不对"，所以 stage 同样用
 * `geometry_validation`，失败也走同一条一次性修复回路。
 *
 * **这一层才是真正解掉用户报障的地方**：题面只给关系、不给数值时（"在四棱锥 P-ABCD 中，
 * PA ⊥ 平面 ABCD，BC ∥ AD，AB ⊥ AD"），模型得自己算出一组坐标；而"它算的到底对不对"
 * 过去**没有任何检查**，只有内核那套退化判据（共面 / 自交 / 零体积 / 绕向）。
 *
 * 两件事，顺序不能反：
 * ① **覆盖度** —— 原话点名了 ⊥/∥/共面 而计划一条都没声明 → `relation_not_declared`。
 *    没有这一条，模型只要"不声明"就能绕过全部核验，而系统照样宣布关系成立。
 * ② **残差** —— 声明了的每条，用 `relations.ts` 的判据逐条算（那里是唯一真源）。
 *
 * **顶点名用下标约定** `v0`、`v1`…（执行前的裁定 2）：`solid.create_polyhedron` 的
 * `inputs` 今天没有顶点名字段，所以判据侧只能按下标认。取名不对会走"取不到顶点"这条
 * 失败路径（`relation_not_satisfied`），**不是静默通过**。
 */
/**
 * **关系核验**（设计 2026-10-03 §5.3/§5.5，2026-10-03 追加方案 C）。
 *
 * 与 `validateGeometry` 是同一类东西 —— 都是"这批动作产出的几何对不对"，所以 stage 同样用
 * `geometry_validation`，失败也走同一条一次性修复回路。
 *
 * ## 为什么关系由**系统从原话里抽**，而不是要模型声明
 *
 * 第一版让模型在计划里声明一张 `relations` 表，系统只做覆盖度校对 + 残差核验，想法是
 * "判据精确、模型也没法糊弄过去"。**真实应用推翻了它**（2026-10-03 用户现场）：
 * 发「在四棱锥 P-ABCD 中，PA垂直 平面 ABCD，BC平行 AD，AB垂直AD，画出P-ABCD」，
 * 模型两次都没给出 `relations` —— 即使系统明确告诉它「这次只允许改这几处：envelope.relations」、
 * 并把缺的那两条（perpendicular / parallel）逐条列出来，它仍然只是把同一份计划又发了一遍。
 *
 * 于是那条门禁变成了**模型满足不了的关卡**：一份几何完全正确的计划，会因为"没有自证"被判失败。
 * **质量门禁不能依赖被测方主动配合** —— 所以关系改由系统自己从原话里读（方案 C）。
 *
 * ## 点位怎么对上
 *
 * 抽取器的 targets 是**下标名** `v0`、`v1`…，而下标按**原话里点名的出现顺序**定：
 * 「在四棱锥 P-ABCD 中…」里的 `P`、`A`、`B`、`C`、`D` 依次是 `v0`…`v4`。
 * 这与 `solid.create_polyhedron` 的 `vertices` 顺序是同一个约定（模型的顶点数组也按题面点名的
 * 顺序给）。**名字对不上就不抽**（抽取器自己处理），抽不出来的那条不进核验、也不会被当成"通过"。
 *
 * ## 忠实于能验的部分
 *
 * 只核验**抽得出来**的关系；抽不出来的（写法不认识、点名不在计划里）不会让计划失败，
 * 但也**不会被说成"已核验"**。已知局限：这些"未核验"目前只写进编译期日志，还没有一路
 * 显示到用户面前 —— 那需要新增一条面向用户的通道，不在本次范围内。
 */
export function validateRelations(plan: PlanEnvelope, prompt: string | undefined): PlanDiagnostic[] {
  const diagnostics: PlanDiagnostic[] = []
  const actions = plan.kind === "plan" ? plan.actions : []

  // ① **从原话抽关系**（方案 C 的核心）。
  //
  //    点位怎么对上：优先用模型**显式给出的点名**（`create_polyhedron` 的可选 `vertexNames`；
  //    只有模型知道 P 是哪个顶点）。没有那个字段时才退回"按原话点名的出现顺序"这条**假设** ——
  //    它会在模型打乱顶点顺序时静默指错顶点，所以一旦有声明就用声明。
  const declaredNames = vertexNamesOf(plan)
  // Without vertexNames, the prompt order is not a mapping. A guessed mapping
  // can turn a correct diagram into a false geometry failure.
  const extracted = declaredNames === null ? { relations: [] } : extractRelations(prompt ?? "", (name) => declaredNames.indexOf(name))
  const fromPrompt = extracted.relations.map((entry) => entry.relation)

  // ② 模型**自愿声明**的关系一并核验（契约里保留 `relations`：它不再被要求，但给了就认）。
  const declared = plan.kind === "plan" ? plan.relations ?? [] : []

  // 两边合起来去重：同一条关系（kind + targets 一模一样）只验一次。
  const seen = new Set<string>()
  const relations = [...fromPrompt, ...declared].filter((relation) => {
    const key = `${relation.kind}:${relation.targets.map((target) => target.vertex).join(",")}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })

  /**
   * ③ 抽到了关系、但**这份计划不产出任何自由坐标**时，没得验。
   *    这不是"关系成立"，如实标成 warning，不当成通过。
   *
   * **2026-10-10 扩到平面面片**：`solid.create_face` 同样产出带点名的自由坐标
   *（"平面四边形 + 翻折片"这类开放曲面的唯一表达方式），把它排除在外等于
   * "用面片画的图一律不核验"—— 那正是这条判据要防的事。
   */
  const hasVerifiableVertices = actions.some((action) => action.actionId === "solid.create_polyhedron" || action.actionId === "solid.create_face")
  if (!hasVerifiableVertices && (relations.length > 0 || /⊥|∥|垂直|平行/.test(prompt ?? ""))) {
    return [planDiagnostic("geometry_validation", "relation_not_checkable", "envelope.actions", `题目里读到了 ${relations.length} 条几何关系，但这份计划没有产出可核验的顶点（缺少 solid.create_polyhedron / solid.create_face），关系未被核验。`, "warning")]
  }
  if (relations.length === 0) return diagnostics

  // ④ 残差：顶点从计划里读出来（此刻只有 inputs，还没有图元 id）。
  const lookup: RelationLookup = (target) => vertexByName(plan, target.vertex)
  for (const failure of verifyRelations(relations, lookup).failures) {
    diagnostics.push(planDiagnostic("geometry_validation", "relation_not_satisfied", "envelope.relations", `关系 ${failure.id}（${failure.kind}）不成立：${failure.detail}`))
  }
  return diagnostics
}

/**
 * 计划里**显式声明的**顶点名（`create_polyhedron` 的可选 `vertexNames`），没有就返回 `null`。
 *
 * 为什么它比"按原话出现顺序猜"可靠：只有模型知道自己把哪个坐标放在 `vertices` 的第几位。
 * 有它时，关系里的点名能**精确**映到下标；没有时必须报未核验，不再推断题面出现顺序。
 */
export function vertexNamesOf(plan: PlanEnvelope): string[] | null {
  if (plan.kind !== "plan") return null
  for (const action of plan.actions) {
    if (action.actionId !== "solid.create_polyhedron") continue
    const inputs = action.inputs
    if (!isRecord(inputs)) continue
    const names = inputs.vertexNames
    if (Array.isArray(names) && names.every((name) => typeof name === "string")) return names as string[]
  }
  return null
}

/** 顶点名（`v0`、`v1`…）→ 坐标。名字不合约定时返回 `null`（**不许拿默认值顶上**）。 */
export function vertexByName(plan: PlanEnvelope, name: string): { x: number; y: number; z: number } | null {
  if (plan.kind !== "plan") return null
  const match = /^v(\d+)$/.exec(name)
  if (!match) return null
  const ordinal = Number(match[1])
  for (const action of plan.actions) {
    if (action.actionId !== "solid.create_polyhedron") continue
    // 分两句写而不是 `||` 合并：合并时 TS 不会把 `inputs` 缩窄到 `Record<string, unknown>`，
    // 于是 `inputs.vertices` 报 TS2339（实测）。分开写才缩得住。
    const inputs = action.inputs
    if (!isRecord(inputs)) continue
    const rawVertices = inputs.vertices
    if (!Array.isArray(rawVertices)) continue
    const vertex = rawVertices[ordinal]
    if (isRecord(vertex) && typeof vertex.x === "number" && typeof vertex.y === "number" && typeof vertex.z === "number") {
      return { x: vertex.x, y: vertex.y, z: vertex.z }
    }
    // 只有一份多面体计划：下标越界就当取不到。
    return null
  }
  return null
}

const EXPLICIT_FIELD_LABEL: Record<string, string> = {
  "sphere.center": "球心",
  "sphere.radius": "球的半径",
  "prism.baseEdge": "棱柱底面边长",
  "prism.height": "棱柱的高",
  "prism.shape": "棱柱形状"
}

/** 明确条件读不懂 / 矛盾时给 error；默认值不得接手。 */
export function explicitConditionDiagnostics(prompt: string | undefined): PlanDiagnostic[] {
  if (prompt === undefined) return []
  return readExplicitSolidConditions(prompt).issues.map((issue) =>
    planDiagnostic("geometry_validation", "explicit_condition_invalid", "envelope.actions", `用户明确给出的${EXPLICIT_FIELD_LABEL[issue.field] ?? issue.field}无法采用：${issue.reason}`)
  )
}

/**
 * **目标实体本身也是题设**（2026-11-01）：用户要一只球 / 一只棱柱时，
 * “计划缺少目标实体 / 生成错误类型 / 一只都没画 / 画了多只”都不算完成。
 *
 * 这里看**最终候选图**，不看动作自报：动作可能被补全、被救援替换，最终物化出来的
 * 才是用户会看到的那张图。
 */
/**
 * **用户是不是在直接要一只球 / 一只特定棱柱**。
 *
 * 判据在 `explicitSolidConditions` 里只写一份：编译器、草稿层与解析层读的是同一个
 * “直接请求”的定义，避免一边认、一边不认。
 */
export function verifyExplicitSolidRequest(
  candidate: GeometryDocument,
  base: GeometryDocument,
  prompt: string | undefined
): PlanDiagnostic[] {
  if (prompt === undefined) return []
  const wantSphere = directlyRequestsSphere(prompt)
  const wantPrism = directlyRequestsPrism(prompt)
  if (!wantSphere && !wantPrism) return []
  const priorIds = new Set(base.primitives.map((primitive) => primitive.id))
  const newSphereCount = candidate.primitives.filter((primitive) => primitive.type === "sphere" && !priorIds.has(primitive.id)).length
  const newPrismCount = candidate.primitives.filter((primitive) =>
    primitive.type === "polyhedron3"
    && primitive.construction?.kind === "prism"
    && !priorIds.has(primitive.id)
  ).length
  /**
   * **对象归属不清**（2026-11-01 泛化验收）：用户直接要一只球 / 一只棱柱时，
   * 最终图里出现第二只实体（例如“正确的球 + 多余的立方体”）不是“顺手多画一个”，
   * 而是无法判断哪一只才是用户要的。这里按**最终实体图元**数，不按动作数。
   */
  const newSolidCount = candidate.primitives.filter((primitive) =>
    (primitive.type === "cube" || primitive.type === "pyramid" || primitive.type === "cylinder"
      || primitive.type === "cone" || primitive.type === "sphere" || primitive.type === "polyhedron3")
    && !priorIds.has(primitive.id)
  ).length
  const diagnostics: PlanDiagnostic[] = []
  if (newSolidCount > 1) {
    diagnostics.push(planDiagnostic("geometry_validation", "user_constraint_mismatch", "envelope.actions", `用户只要求一个实体，但最终图里生成了 ${newSolidCount} 个实体（对象归属不清）。`))
  }
  const checkOne = (requested: boolean, count: number, name: string): void => {
    if (!requested) return
    if (count === 0) {
      diagnostics.push(planDiagnostic("geometry_validation", "user_constraint_mismatch", "envelope.actions", `用户要求画${name}，但最终图里没有${name}（实体缺失或类型错误）。`))
      return
    }
    if (count > 1) {
      diagnostics.push(planDiagnostic("geometry_validation", "user_constraint_mismatch", "envelope.actions", `用户只要求一个${name}，但最终图里生成了 ${count} 个。`))
    }
  }
  checkOne(wantSphere, newSphereCount, "球体（sphere）")
  checkOne(wantPrism, newPrismCount, "棱柱（prism）")
  return diagnostics
}

export function verifyExplicitCubeRequest(actions: readonly DraftAction[], prompt: string | undefined): PlanDiagnostic[] {
  if (!prompt || !explicitlyRequestsCube(prompt)) return []
  const cubeActions = actions.map((action, index) => ({ action, index })).filter(({ action }) => action.actionId === "solid.create_template" && isRecord(action.inputs) && action.inputs.template === "cube")
  if (cubeActions.length > 1 && /(?:一个|one|single)/i.test(prompt)) {
    return [planDiagnostic("geometry_validation", "user_constraint_mismatch", "envelope.actions", "the user requested one cube, but the plan creates more than one")]
  }
  if (cubeActions.length !== 1) return []
  const { action, index } = cubeActions[0]
  const inputs: unknown = action.inputs
  if (!isRecord(inputs) || !isRecord(inputs.origin) || !isRecord(inputs.size)) return []
  const origin = inputs.origin
  const size = inputs.size
  const edge = cubeEdgeLengthFrom(prompt)
  const center = cubeCenterFrom(prompt)
  const diagnostics: PlanDiagnostic[] = []
  const near = (actual: unknown, expected: number): boolean => typeof actual === "number" && Math.abs(actual - expected) < 1e-7
  if (edge !== null && ![size.x, size.y, size.z].every((value) => near(value, edge))) {
    diagnostics.push(planDiagnostic("geometry_validation", "user_constraint_mismatch", pathFor(index, "size"), `the user requested cube edge length ${edge}; planned size differs on at least one axis`))
  }
  if (center && !["x", "y", "z"].every((axis) => near((origin[axis] as number) + (size[axis] as number) / 2, center[axis as keyof typeof center]))) {
    diagnostics.push(planDiagnostic("geometry_validation", "user_constraint_mismatch", pathFor(index, "origin"), "cube origin is a corner; origin + size / 2 must equal the center explicitly requested by the user"))
  }
  return diagnostics
}
