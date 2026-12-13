import { type GeometryDocument, type PrimitiveSpec } from "@draw/dsl"
import {
  compileExpression,
  judgeUniversalClaim,
  lengthVector3,
  NUMERIC_POLICY_VERSION,
  ratioParameterFor,
  subtractVector3,
  type Vector3
} from "@draw/geometry-kernel"
import { type PlanEnvelope } from "./contracts"
import {
  parseDiagramObligations,
  type DiagramObligation,
  type DiagramObligationKind,
  type DiagramObligationSet
} from "./diagramObligations"
import { normalizeGeometryPrompt } from "./latexNormalisation"
import { subquestionScopeId } from "./numberedProblem"
import { buildObligationIR } from "./obligationIR"
import { readFoldTransformations } from "./figureIntent"
import {
  type DiagramCheck,
  type DiagramVerificationReport,
  type DiagramVerificationOptions,
  type FigureContext,
  type ObligationCalcResult,
  ANGLE_TOLERANCE_DEGREES,
  canonicalCandidatePointName
} from "./verification/verificationTypes"
import { candidatePoints } from "./verification/candidatePointExtraction"
import {
  candidateConics,
  selectConicForObligation,
  candidateTangents,
  candidateTangent,
  candidateCommonTangents,
  candidateCurves,
  selectStatedCurve,
  statedCurveNames,
  candidateCircle
} from "./verification/candidateCurveExtraction"
import { candidatePrismOrCube, candidateSolids, candidateSolid } from "./verification/candidateSolidExtraction"
import { evaluateFigureObligation } from "./verification/evaluateFigureObligations"
import { evaluatePointMetricObligation } from "./verification/evaluatePointMetrics"
import { evaluateTriangleAndLineObligation } from "./verification/evaluateTriangleAndLine"

export { NUMERIC_POLICY_VERSION as DIAGRAM_NUMERIC_POLICY_VERSION }
export {
  type DiagramCheckStatus,
  type DiagramCheck,
  type DiagramVerificationReport,
  type DiagramVerificationOptions
} from "./verification/verificationTypes"

/** Verify the motion from final geometry, including when the plan omitted it. */
function foldChecks(prompt: string, points: Map<string, Vector3> | null, plan?: PlanEnvelope): DiagramCheck[] {
  const foldActions = plan?.kind === "plan" ? plan.actions.filter((action) => action.actionId === "solid.fold") : []
  return readFoldTransformations(prompt).flatMap((fold): DiagramCheck[] => {
    const sourceText = fold.sourceText ?? `${fold.apex}→${fold.apexAs}`
    const failed = (code: string, reason: string): DiagramCheck[] => [{ kind: "fold", sourceText, status: "failed", code, reason }]
    const matchingAction = foldActions.find((action) => action.inputs.apex === fold.apex && action.inputs.apexAs === fold.apexAs)
      ?? foldActions.find((action) => action.inputs.apex === fold.apex)
    const stepPre = new Map<string, Vector3>()
    if (matchingAction?.inputs.vertices !== undefined && matchingAction.inputs.vertices.length === matchingAction.inputs.vertexNames.length) {
      for (const [index, name] of matchingAction.inputs.vertexNames.entries()) {
        const vertex = matchingAction.inputs.vertices[index]
        if (vertex !== undefined) stepPre.set(name, { x: vertex.x, y: vertex.y, z: vertex.z })
      }
    }
    const a = stepPre.get(fold.apex) ?? points?.get(fold.apex)
    const p = points?.get(fold.apexAs)
    const from = stepPre.get(fold.hinge.from) ?? points?.get(fold.hinge.from)
    const to = stepPre.get(fold.hinge.to) ?? points?.get(fold.hinge.to)
    const resolved: Record<string, Vector3 | undefined> = {
      [fold.apex]: a,
      [fold.apexAs]: p,
      [fold.hinge.from]: from,
      [fold.hinge.to]: to
    }
    const names = [fold.apex, fold.apexAs, fold.hinge.from, fold.hinge.to]
    const missing = names.filter(name => resolved[name] === undefined)
    if (missing.length > 0) return failed("fold_reference_missing", `折叠尚未完成：缺少点 ${missing.join("、")}，不能只凭底图条件宣布通过。`)
    const axis = subtractVector3(to!, from!)
    const axisSquared = axis.x ** 2 + axis.y ** 2 + axis.z ** 2
    if (!Number.isFinite(axisSquared) || axisSquared <= 1e-20) return failed("fold_degenerate", "折痕退化，不能验证翻折。")
    const before = [lengthVector3(subtractVector3(a!, from!)), lengthVector3(subtractVector3(a!, to!))]
    const after = [lengthVector3(subtractVector3(p!, from!)), lengthVector3(subtractVector3(p!, to!))]
    const tolerance = Math.max(1e-6, 1e-6 * Math.max(...before, ...after))
    if (![...before, ...after].every(Number.isFinite) || before.some((v, i) => Math.abs(v - after[i]!) > tolerance)) {
      return failed("fold_not_rigid", `翻折必须是刚体运动：${fold.apexAs} 到折痕两端的距离须与 ${fold.apex} 一致；这一只折后点不是折出来的，请使用 solid.fold 计算折后点。`)
    }
    const checks: DiagramCheck[] = [{ kind: "fold", sourceText, status: "passed", reason: "折前、折后对应点齐全，已从坐标验证刚性保持。" }]
    if (fold.angleDegrees === undefined) return checks
    const perpendicular = (point: Vector3): Vector3 => {
      const v = subtractVector3(point, from!)
      const projection = (v.x * axis.x + v.y * axis.y + v.z * axis.z) / axisSquared
      return { x: v.x - projection * axis.x, y: v.y - projection * axis.y, z: v.z - projection * axis.z }
    }
    const u = perpendicular(a!)
    const v = perpendicular(p!)
    const denominator = lengthVector3(u) * lengthVector3(v)
    if (!(denominator > 1e-20)) return failed("fold_degenerate", "被折点位于折痕上，无法确定折角。")
    const actual = Math.acos(Math.max(-1, Math.min(1, (u.x * v.x + u.y * v.y + u.z * v.z) / denominator))) * 180 / Math.PI
    const angle = fold.angleDegrees % 360
    const expected = Math.min(angle, 360 - angle)
    const valid = fold.angleDegrees > 0 && fold.angleDegrees < 360 && Math.abs(actual - expected) <= ANGLE_TOLERANCE_DEGREES
    checks.push({ kind: "fold", sourceText, expected, actual, status: valid ? "passed" : "failed",
      ...(valid ? {} : { code: "fold_angle_mismatch" }),
      reason: valid ? "已从折前、折后坐标核对题面给出的折角。" : `题面折角为 ${fold.angleDegrees}°，候选图实际转角为 ${actual.toFixed(6)}°。` })
    return checks
  })
}

function calculate(item: DiagramObligation, points: Map<string, Vector3>, figures: FigureContext): ObligationCalcResult | null {
  const figureResult = evaluateFigureObligation(item, points, figures)
  if (figureResult !== undefined) return figureResult
  const rawVertices = item.targets.map((name) => points.get(name))
  if (rawVertices.some((point) => point === undefined)) return null
  const vertices = rawVertices as Vector3[]
  const metricResult = evaluatePointMetricObligation(item, vertices, figures)
  if (metricResult !== undefined) return metricResult
  return evaluateTriangleAndLineObligation(item, vertices, points, figures)
}

/**
 * **圆锥曲线 / 切线 / 函数曲线都不带点名**：拿"点表建不出来"当理由会给出一个与它们无关的解释。
 * （切线的来源是**函数**，曲线的来源是**表达式**，都不是点名点集。）
 *
 * 抽成一个函数是因为它现在有**两处**消费者：核验本身，与"题设点到、图上却没有的点名"那条
 * 查询（`missingNamedPoints`）—— 两处各写一遍就是"同一个判断写了两遍"。
 */
function isPointBased(kind: DiagramObligationKind): boolean {
  return kind !== "conicAxes" && kind !== "conicChord" && kind !== "tangentAt" && kind !== "functionGraph" && kind !== "functionLineIntersections" && kind !== "lineEquation" && kind !== "solidDimension" && kind !== "solidCenter" && kind !== "solidPrismShape" && kind !== "parameterDomain" && kind !== "symbolicConic"
}

/** 题设点到、而候选图上**没有**的那个点名。 */
export interface MissingNamedPoint {
  kind: DiagramObligationKind
  /** 题设原文（面板与假设文案都要用它）。 */
  sourceText: string
  /** 这条题设点到的全部点名，按题面顺序。 */
  targets: readonly string[]
  /** 其中图上的点名表里确实没有的那些（去重、保持题面顺序）。 */
  missing: readonly string[]
  /** 题面写下的数值（`DE=2EA` 的 `2`）—— 比例分点的构造参数由它算出来。 */
  value?: number
}

/**
 * **题设点到、而候选图上没有的点名**（2026-10-10）。
 *
 * 现场（用户这台机器上 7 次、逐字相同的失败）：模型只交了一笔四面体，题面里的
 * `O为 BD的中点` 是**系统自己**从原话抽的题设，而 `O` 在图上不存在 ⇒ 那条题设永远无法核验
 * ⇒ 门禁判 `failed`、整轮不提交。这一条查询就是"缺哪些名字"的唯一来源：
 * 编译器拿它去**按题设补建**（只补题设唯一确定了构造的那些，见 `planCompiler`），
 * 核验器拿它把理由**说清缺谁**。
 *
 * **点名表建不出来时（`null`）返回空数组**：那时"缺谁"根本无从谈起，报告给的是另一句理由
 *（"候选图缺少唯一、可靠的顶点名映射"），两边不许混。
 */
export function missingNamedPoints(set: DiagramObligationSet, plan: PlanEnvelope, candidate: GeometryDocument, base?: GeometryDocument): MissingNamedPoint[] {
  const mapped = candidatePoints(plan, candidate, base)
  if (!mapped.ok) return []
  const points = mapped.points
  const out: MissingNamedPoint[] = []
  for (const item of set.givens) {
    if (!isPointBased(item.kind)) continue
    const missing = [...new Set(item.targets.filter((name) => !points.has(name)))]
    if (missing.length === 0) continue
    out.push({
      kind: item.kind,
      sourceText: item.sourceText,
      targets: item.targets,
      missing,
      ...(item.value === undefined ? {} : { value: item.value })
    })
  }
  return out
}

/**
 * **这一轮核验的证据范围**（Task 15）—— 报告的三个范围字段只有这一个来源。
 *
 * 为什么写成函数而不是在三处各写一遍字面量：`draftStore` 在"追加操作后旧证据失效"那条路上
 * **自己拼过一份报告**，测试夹具也各自拼过。三处各写一遍，就会出现"面板上写着图形实例、
 * 另一条路上的报告写着别的东西"—— 那时用户看到的范围取决于他从哪条路进来。
 *
 * 规则只有一条：**图上带参数取值就是 `parameter-instance`**（那只是"在这些取值上成立"），
 * 而无论哪种，`universalClaims` 今天都**只能是** `"not-proven"`。
 */
export function proofScopeOf(parameters: Readonly<Record<string, { value: number }>>): Pick<DiagramVerificationReport, "proofScope" | "universalClaims" | "proofScopeNote"> {
  const parameterNames = Object.keys(parameters)
  if (parameterNames.length === 0) {
    return {
      proofScope: "figure-instance",
      universalClaims: "not-proven",
      proofScopeNote: "这一轮核验的是**这一个图形实例**：数值回代在候选图上成立，不等于「全定义域 / 全参数都成立」的证明。"
    }
  }
  const instance = Object.fromEntries(parameterNames.map((name) => [name, parameters[name].value]))
  return {
    proofScope: "parameter-instance",
    universalClaims: "not-proven",
    proofScopeNote: judgeUniversalClaim({ scope: "at-parameters", parameterNames }, [instance]).reason
  }
}

/**
 * **`O` 约定为原点**（Task 14 的边界「面积核验要求图上真有那个点名」，2026-10-14）。
 *
 * 解析几何里 `O` **就是原点**（`△OAB` 的面积、`OA` 的长都以它为原点），而一道题里
 * 常常**不会**把 `O` 画出来（图上只有椭圆、直线与 A/B）—— 于是那条面积/长度条件
 * 永远停在"点名缺失：O，未核验"，用户与门禁都没法往前走。
 *
 * 这一档把它按**约定**补上：`O` 取 `(0, 0)`，并在**那条判据自己的理由里**写明这件事
 *（"系统替你做的选择要显形"——`diagramVerification` 的 checks 就是面板上那一列，
 * 所以披露写在 `reason` 里，不需要另开一条通道）。
 *
 * **不认约定的三种情形**（都不猜）：
 * - 图上**已经有** `O` 这个点名 —— 那时它就是图上那个点；
 * - 题面**用坐标定义过** `O`（`pointCoordinate`）—— 那时 O 在哪由题面说了算；
 * - 题面**用构造定义过** `O`（`O为 BD的中点` / 分点那一类）—— 那是"题面点名、系统补建"
 *   那条路的事（见 `planCompiler.namedPoints.test.ts`），拿约定去顶它会把它顶坏。
 */
export const ORIGIN_POINT_NAME = "O"

export function statedOriginNames(set: DiagramObligationSet, drawn: { has(name: string): boolean }): string[] {
  if (drawn.has(ORIGIN_POINT_NAME)) return []
  const usesOrigin = set.givens.some((item) => item.targets.includes(ORIGIN_POINT_NAME))
  if (!usesOrigin) return []
  const definedByPrompt = set.givens.some((item) => {
    if (item.kind === "pointCoordinate" || item.kind === "midpoint") return item.targets[0] === ORIGIN_POINT_NAME
    // 分点那一类：`O` 是不是"被算出来的那个点"由内核那一处判据说了算（不另写一套）。
    if (item.kind === "segmentRatio") return ratioParameterFor(item.targets, ORIGIN_POINT_NAME, item.value).ok
    /**
     * **纯几何里被"定义"出来的 `O` 不吃这个约定**（2026-10-20，内心那条判据暴露出来的）：
     * `O 是 △ABC 的内心` / `AD 平分 ∠BOC` 里的 `O` 是**题面自己定义的一个点**，
     * 不是解析几何里"坐标为原点的那个 O"。按约定把它补成原点会让"图上没有 O"变成
     * **一个看起来合理、其实是编出来的坐标** —— 那正好是这条约定最不该伸手的地方。
     * 这几族一律如实报"点名缺失"。
     */
    if (item.kind === "incenter" || item.kind === "angleBisector" || item.kind === "circumcenter" || item.kind === "centroid" || item.kind === "orthocenter" || item.kind === "excenter") return item.targets.includes(ORIGIN_POINT_NAME)
    return false
  })
  return definedByPrompt ? [] : [ORIGIN_POINT_NAME]
}

/**
 * **折前状态核验**（A3，2026-10-26）：翻折题里的题设分属两个状态。
 *
 * 折前条件（矩形的边、角、分点）说的是**折起来之前**那张平面图；折后条件（两平面垂直、
 * 折后距离）说的是最终文档。旧核验只有"最终文档 + 单一状态"，于是：
 * - 折前点被改名后（`B ⇒ B′`），`AB=4` 会报"点名缺失：B"；
 * - 即使名字还在，`AB⊥BC` 这类**角**条件在折后已不成立（刚体运动保持长度，不保持夹角）。
 *
 * 这一层从**真实动作**重建折前状态：只认**显式给了 `vertices`** 的 `solid.fold`
 *（折前坐标是计划自己声明的，内核按它算出折后位置）；没给坐标的折（按点名从文档找点）
 * 无法重建折前位置 —— 那时**不猜**，按原口径核验最终文档。
 *
 * 只覆盖**单次折**：多次折叠的中间状态需要逐段重建，今天没有证据，宁可不动。
 */
interface PreFoldState {
  points: Map<string, Vector3>
  apex: string
  apexAs: string
}

/** 这些条件属于**折前图形**：长度、等长、比例、中点、点在线上、角、垂直、平行。 */
const PRE_FOLD_KINDS: ReadonlySet<DiagramObligationKind> = new Set<DiagramObligationKind>([
  "fixedLength", "equalLength", "segmentRatio", "midpoint", "pointOnSegment", "planarAngle", "equalAngle", "perpendicular", "parallel", "rectangle"
])

function preFoldStateOf(plan: PlanEnvelope, drawn: Map<string, Vector3>): PreFoldState | null {
  if (plan.kind !== "plan") return null
  const folds = plan.actions.filter((action) => action.actionId === "solid.fold")
  /**
   * **连续折起时，折前状态由第一笔重建**（2026-10-27，§9 第 4 条后半）。
   *
   * 以前这里要求**恰好一笔**（`folds.length !== 1` 就返回 `null`），于是两笔折起的题面
   * 拿不到折前点表 ⇒ `矩形 ABCD` / `AB=4` / `BC=2` 这些**折前条件**全部找不到 `B`
   *（折后它叫 `B′`）⇒ 三条全落 `not_supported`（实测：链式计划编得出图，核验报 not_supported）。
   *
   * 为什么只用第一笔：第一笔的 `vertices` 就是**初始**坐标（第二笔的 `vertices` 已经是
   * 第一笔折后坐标），再并上最终文档里没被折走的点（固定片），正好还原初始矩形。
   */
  if (folds.length === 0) return null
  const fold = folds[0]!
  const vertices = fold.inputs.vertices
  if (vertices === undefined || vertices.length !== fold.inputs.vertexNames.length) return null
  const points = new Map(drawn)
  for (const [index, name] of fold.inputs.vertexNames.entries()) {
    const vertex = vertices[index]
    if (vertex === undefined) return null
    points.set(name, { x: vertex.x, y: vertex.y, z: vertex.z })
  }
  return { points, apex: fold.inputs.apex, apexAs: fold.inputs.apexAs }
}

export function verifyDiagramObligations(set: DiagramObligationSet, plan: PlanEnvelope, candidate: GeometryDocument, base?: GeometryDocument, options: DiagramVerificationOptions = {}): DiagramVerificationReport {
  const mapped = candidatePoints(plan, candidate, base)
  const points = mapped.ok ? mapped.points : null
  /** 建不出点名表时**那一句理由**（见 `CandidatePointMap`）：面板上那一列就是它，所以要说清是哪一种缺。 */
  const pointMapReason = mapped.ok ? null : mapped.reason
  /**
   * **`O` 按约定补成原点**（见 `statedOriginNames`）：补的是**这一份核验**用的点名表，
   * 不往文档里加任何东西 —— 图上没有 O 这件事仍然是真的，所以披露写在判据理由里。
   */
  const originNames = points === null ? [] : statedOriginNames(set, points)
  for (const name of originNames) points?.set(name, { x: 0, y: 0, z: 0 })
  /** 折前状态（只有"显式给了折前坐标的单次折"才建得出来；否则为 `null`，按原口径核验）。 */
  const preFold = points === null ? null : preFoldStateOf(plan, points)
  const rawPoints = points === null ? null : new Map(points)
  /**
   * **折后同名点的别名**：题面写 `平面 ABC ⊥ 平面 ACD` 时，折后的 `ABC` 指的就是
   * `A B′ C`（计划把动点改成了 `B′`）。没有这一层，折后条件会报"点名缺失：B"或在保留折前底面时误拿折前 `B` 来量。
   * 保留 `rawPoints` 供跨态条件（同时点到 `B` 与 `B′`，如 `BB′=...`）使用；
   * 仅针对折后条件构建 `postFoldPoints`，把 `preFold.apex` 指向 `preFold.apexAs`。
   */
  const postFoldPoints = points === null ? null : new Map(points)
  if (points !== null && preFold !== null) {
    const folded = points.get(preFold.apexAs)
    if (folded !== undefined) {
      if (!points.has(preFold.apex)) points.set(preFold.apex, folded)
      postFoldPoints!.set(preFold.apex, folded)
    }
  }
  const foldClauseMatch = options.prompt === undefined ? null : /(?:翻折|折叠|折起|翻起)/.exec(options.prompt)
  const curves = candidateCurves(plan, candidate, base)
  const tangents = candidateTangents(plan, candidate, base)
  const graphNames = [...new Set(set.givens.filter((given) => given.kind === "functionGraph").flatMap((given) => statedCurveNames(given.sourceText)))]
  const uniqueGraphName = graphNames.length === 1 ? graphNames[0] : undefined
  const allConics = candidateConics(plan, candidate, base, options)
  const ellipses = allConics.filter((entry) => entry.conic.kind === "ellipse")
  const figures: FigureContext = {
    conic: allConics.length === 1 ? allConics[0]!.conic : null,
    primaryEllipse: ellipses.length === 1 ? ellipses[0]!.conic : null,
    tangent: candidateTangent(plan, candidate, base),
    commonTangents: candidateCommonTangents(plan, candidate, base),
    curve: curves.length === 1 ? curves[0] : null,
    solid: candidateSolid(plan, candidate, base),
    solids: candidateSolids(plan, candidate, base),
    prism: candidatePrismOrCube(plan, candidate, base),
    circle: candidateCircle(plan, candidate, base),
    lines: (() => {
      const priorIds = new Set(base?.primitives.map((p) => p.id) ?? [])
      const extract = (onlyNew: boolean) => candidate.primitives.flatMap((primitive) => {
        if (onlyNew && priorIds.has(primitive.id)) return []
        if ((primitive.type === "line" || primitive.type === "segment")
          && Number.isFinite(primitive.a.x) && Number.isFinite(primitive.a.y)
          && Number.isFinite(primitive.b.x) && Number.isFinite(primitive.b.y)) {
          return [{ a: { x: primitive.a.x, y: primitive.a.y }, b: { x: primitive.b.x, y: primitive.b.y } }]
        }
        return []
      })
      const fresh = extract(true)
      return fresh.length > 0 ? fresh : extract(false)
    })(),
    planarPoints: candidate.primitives.flatMap((primitive) =>
      primitive.type === "point" && typeof primitive.label === "string" && Number.isFinite(primitive.x) && Number.isFinite(primitive.y)
        ? [{ name: canonicalCandidatePointName(primitive.label), x: primitive.x, y: primitive.y }]
        : []
    )
  }
  const checks: DiagramCheck[] = set.givens.map((item) => {
    const pointBased = isPointBased(item.kind)
    if (pointBased && points === null) {
      return {
        kind: item.kind,
        sourceText: item.sourceText,
        status: "unverified",
        reason: `候选图缺少可靠的点名映射：${pointMapReason ?? "原因不明"}；不能按题面顺序猜坐标。`
      }
    }
    /**
     * **这一条该在哪一个状态核**：折前图形条件（角、长度、中点…）且点到了会动的那个点，
     * 就用折前坐标；其余（含两平面垂直这类折后条件，或写在折起动作之后的 `使 BD=3` 等折后条件）用最终文档。
     */
    const postFoldSlice = foldClauseMatch !== null && options.prompt !== undefined && item.start > foldClauseMatch.index
      ? options.prompt.slice(foldClauseMatch.index, item.start)
      : ""
    const hasPostFoldCue = /(?:折后|翻折后|折叠后|使|使得|此时|至|落到|落在|得到|成为)/.test(postFoldSlice)
    const targetsFoldedApex = preFold !== null && item.targets.includes(preFold.apexAs)
    const isPostFoldClause = foldClauseMatch !== null && item.start > foldClauseMatch.index && (hasPostFoldCue || targetsFoldedApex)
    const usePre = !isPostFoldClause && preFold !== null && PRE_FOLD_KINDS.has(item.kind) && item.targets.includes(preFold.apex)
      && item.targets.every((name) => preFold.points.has(name))
    const isCrossFoldPair = preFold !== null && item.targets.includes(preFold.apex) && item.targets.includes(preFold.apexAs)
    const usePostAlias = !usePre && !isCrossFoldPair && preFold !== null && (isPostFoldClause || !PRE_FOLD_KINDS.has(item.kind)) && postFoldPoints !== null
    const statePoints = usePre ? preFold.points : usePostAlias ? postFoldPoints : (points ?? new Map())
    let itemFigures = figures
    if (
      item.kind === "conicAxes"
      || item.kind === "conicChord"
      || item.kind === "pointOnConic"
      || item.kind === "parameterDomain"
      || item.kind === "symbolicConic"
    ) {
      const selectedConic = selectConicForObligation(item, plan, allConics, options)
      if ("code" in selectedConic) {
        return {
          kind: item.kind,
          sourceText: item.sourceText,
          status: "unverified",
          ...(selectedConic.code !== "conic_missing" ? { code: selectedConic.code } : {}),
          reason: selectedConic.reason
        }
      }
      itemFigures = { ...figures, conic: selectedConic.conic }
    } else if (item.kind === "functionGraph") {
      try {
        compileExpression(item.expression ?? "")
      } catch {
        return { kind: item.kind, sourceText: item.sourceText, status: "unverified", code: "function_expression_unreadable", reason: "题面函数表达式无法解析。请检查公式的括号、运算符或分式范围。" }
      }
      const selected = selectStatedCurve(item, curves)
      if ("code" in selected) return { kind: item.kind, sourceText: item.sourceText, status: "unverified", ...selected }
      itemFigures = { ...figures, curve: selected.curve }
    } else if (item.kind === "functionLineIntersections") {
      const selected = selectStatedCurve(item, curves, uniqueGraphName)
      if ("code" in selected) return { kind: item.kind, sourceText: item.sourceText, status: "unverified", ...selected }
      itemFigures = { ...figures, curve: selected.curve }
    } else if (item.kind === "tangentAt") {
      const explicitNames = statedCurveNames(item.sourceText)
      if (curves.length > 0 && (curves.length > 1 || explicitNames.length > 0 || uniqueGraphName !== undefined)) {
        const selected = selectStatedCurve(item, curves, uniqueGraphName)
        if ("code" in selected) return { kind: item.kind, sourceText: item.sourceText, status: "unverified", ...selected }
        const boundTangents = tangents.filter((entry) => entry.source?.id === selected.curve.id)
        if (boundTangents.length > 1) {
          return { kind: item.kind, sourceText: item.sourceText, status: "unverified", code: "tangent_binding_ambiguous", reason: "目标函数曲线上存在多条候选切线，无法唯一绑定，未核验。" }
        }
        if (boundTangents.length === 0) {
          return {
            kind: item.kind,
            sourceText: item.sourceText,
            status: "unverified",
            code: tangents.length > 0 ? "function_binding_mismatch" : "tangent_missing",
            reason: tangents.length > 0
              ? `候选图中的切线未绑定到题面指定的 ${selected.curve.label ?? "目标函数"}，不能错用辅助曲线求导，未核验。`
              : "候选图里没有画在该函数曲线上的切线，未核验（请调用 construct_tangent({ id, functionId, expression, domain, x0 }) 生成函数切线，勿仅画普通直线）。"
          }
        }
        itemFigures = { ...figures, curve: selected.curve, tangent: boundTangents[0] }
      }
    }
    const result = calculate(item, statePoints, itemFigures)
    if (result === null) {
      /**
       * **先说清缺谁**（2026-10-10）：原先只有一句把三种成因混起来的
       * "点名缺失、图形退化或角度无法计算"，用户与模型都读不出下一步。
       * 点名表在手上时，"缺谁"是**算得出来的**，所以这一段把它写出来；
       * 退化 / 算不出角度仍然落回原句（那时缺的不是名字）。
       */
      const missing = pointBased && points !== null ? [...new Set(item.targets.filter((name) => !statePoints.has(name)))] : []
      const activeEllipseMissing =
        itemFigures.conic?.kind === "ellipse"
          ? itemFigures.conic
          : itemFigures.primaryEllipse?.kind === "ellipse"
            ? itemFigures.primaryEllipse
            : null
      if (
        item.kind === "perpendicular" &&
        missing.length > 0 &&
        activeEllipseMissing !== null &&
        item.targets.some((t) => /^F/i.test(t)) &&
        missing.every((m) => !/^F/i.test(m))
      ) {
        const major = Math.max(activeEllipseMissing.radiusX, activeEllipseMissing.radiusY)
        const minor = Math.min(activeEllipseMissing.radiusX, activeEllipseMissing.radiusY)
        const focal = Math.sqrt(Math.max(0, major * major - minor * minor))
        if (minor > focal + 1e-6) {
          return {
            kind: item.kind,
            sourceText: item.sourceText,
            status: "failed",
            reason: `${item.sourceText}：点 ${missing.join("、")} 不存在实解 —— 当前椭圆短半轴 b=${minor.toPrecision(5)} > 半焦距 c=${focal.toPrecision(5)}，不存在满足垂直条件 ${item.sourceText} 的椭圆上实点！请省略 ${missing.join("、")}、保留第(1)问曲线与焦点，并在 finish_candidate 中传 scopeId: "subquestion:1" 与 answer 说明无解。`
          }
        }
      }
      return {
        kind: item.kind,
        sourceText: item.sourceText,
        status: "unverified",
        reason: missing.length > 0
          ? `点名缺失：${missing.join("、")} —— 题面点到了它${missing.length > 1 ? "们" : ""}，图上没有这个对象，未核验。`
          : item.kind === "conicAxes"
            ? "候选图里没有唯一、可读的圆锥曲线（少了或多了一条），未核验。"
            : item.kind === "conicChord"
              ? "候选图里没有唯一、可读的圆锥曲线，或题面那条直线的写法没读出来，未核验。"
              : item.kind === "tangentAt"
              ? "候选图里没有唯一、可读的切线，或那条切线没有函数来源（求不了导），未核验。"
              : item.kind === "commonTangent"
                ? "候选图里没有足够且可读的公切线，或两条函数来源无法独立核验，未核验。"
              : item.kind === "pointOnConic"
                ? "候选图里没有唯一、可读的圆锥曲线（少了或多了一条），或那个点的坐标不是有限数，未核验。"
                : item.kind === "functionGraph"
                ? "在主函数的绘图区间内无法对两条表达式取样，未核验。"
              : item.kind === "chordCenterDistance"
                ? "候选图里没有唯一、可读的圆（少了或多了一条），或弦的两个端点在图上没有点名，未核验。"
                : item.kind === "arcLength"
                  ? "候选图里没有唯一、可读的圆（少了或多了一条），或弧的两个端点在图上没有点名，未核验。"
                  : item.kind === "solidDimension"
                /**
                 * **实体尺寸量不出来的四种来路**（说清是哪一种，用户才知道下一步该改什么）：
                 * 候选图里没有那条实体 / 形状对不上 / 底面是三角形（N = 3 分不出哪一张是底面）/
                 * 底面不是正多边形（"底边长"没有唯一的数）。
                 */
                ? "候选图里没有唯一、可量的这条实体（少了或多了一条），或这个形状量不出这个尺寸（例如正三棱锥的底面分不出是哪三张面、底面不是正多边形），未核验。"
                : item.kind === "solidCenter"
                  ? "候选图里没有唯一、可读的球（少了或多了一条），或球心坐标不是有限数，未核验。"
                : item.kind === "solidPrismShape"
                  ? "候选图里没有唯一、可读的棱柱，或底面 / 侧棱的几何退化，无法核验形状语义。"
                : "点名缺失、图形退化或角度无法计算，未核验。"
      }
    }
    const status = Math.abs(result.actual - result.expected) <= result.tolerance ? "passed" : "failed"
    /**
     * **披露**：这一条用到了"`O` 按原点"这个约定时，在它自己的理由里写出来 ——
     * 面板上那一列就是这份 `reason`，用户看得见系统替他定了什么（与"代表值"同一条纪律）。
     */
    const originNote = originNames.length > 0 && item.targets.includes(ORIGIN_POINT_NAME)
      ? `（\`O\` 按**原点** (0, 0) 取：图上没有这个点名，这是解析几何的常用约定，不是图上量出来的。）`
      : ""
    const stateNote = usePre && preFold !== null
      ? `（按**折前状态**核验：${preFold.apex} 取折片折前坐标，折后它叫 ${preFold.apexAs}。）`
      : ""
    const reciprocalNote =
      status !== "passed" &&
      result.expected > 0 &&
      result.actual > 0 &&
      Math.abs(result.expected - 1) > 1e-3 &&
      Math.abs(result.actual * result.expected - 1) < 1e-3
        ? "（实测值与题设恰好互为倒数——很可能是两条线段或交点的端点命名互换，请检查方向并调换 selection/端点命名！）"
        : ""
    const areaRadicalNote =
      status !== "passed" && item.kind === "area"
        ? "（若决定面积的直线斜率含根号，可用 construct_line({ equation: \"y=sqrt(...)*x+...\" }) 直接传精确根号方程并重算交点，避免近似斜率误差或反复试数。）"
        : ""
    const diff = Math.abs(result.actual - result.expected)
    const baseReason = result.detail !== undefined
      ? (status === "passed" ? result.detail : `${result.detail}偏差 ${diff.toPrecision(5)}，容差 ${result.tolerance.toPrecision(5)}。${reciprocalNote}`)
      : (status === "passed" ? "已按候选图坐标核验。" : `实测 ${result.actual.toPrecision(5)}，题设要求 ${result.expected}。${reciprocalNote}`)
    const reason = `${baseReason}${originNote}${stateNote}${areaRadicalNote}`
    return {
      kind: item.kind,
      sourceText: item.sourceText,
      status,
      reason,
      expected: result.expected,
      actual: result.actual,
      ...(result.evidence === undefined ? {} : { evidence: result.evidence })
    }
  })
  if (options.prompt !== undefined) checks.push(...foldChecks(options.prompt, rawPoints, plan))
  checks.push(...set.unverified.map((entry): DiagramCheck => ({ kind: "unparsed", sourceText: entry.sourceText, status: "unverified", reason: entry.reason })))
  const sampleValues: string[] = []
  for (const name of set.freeChoices) {
    const point = points?.get(name)
    if (!point) checks.push({ kind: "unparsed", sourceText: `自由点 ${name}`, status: "unverified", reason: "此自由点未能对应候选图中的点名。" })
    else sampleValues.push(`自由点 ${name} 采用示例坐标 (${point.x}, ${point.y}, ${point.z})`)
  }
  for (const primitive of candidate.primitives) {
    const raw = primitive as unknown as Record<string, unknown>
    const coords = [
      raw.x, raw.y, raw.z,
      raw.radius, raw.radiusX, raw.radiusY, raw.focalParameter,
      ...(typeof raw.position === "object" && raw.position !== null ? Object.values(raw.position as Record<string, unknown>) : []),
      ...(typeof raw.center === "object" && raw.center !== null ? Object.values(raw.center as Record<string, unknown>) : [])
    ]
    if (coords.some((value) => typeof value === "number" && !Number.isFinite(value))) {
      checks.push({
        kind: "unparsed",
        code: "non_finite_geometry",
        sourceText: primitive.label ?? primitive.id,
        status: "failed",
        reason: `图元 ${primitive.label ?? primitive.id} 含非有限坐标（NaN/Infinity），不能通过数学核验。`
      })
    }
  }
  if (checks.length === 0) checks.push({ kind: "unparsed", sourceText: "题设", status: "unverified", reason: "没有可靠识别到可核验的题设，不能用空报告宣布全部通过。" })
  const status = checks.some((entry) => entry.status === "failed") ? "failed" : checks.some((entry) => entry.status === "unverified") ? "unverified" : "passed"
  /**
   * **证据范围写在报告自己身上**（Task 15）。
   *
   * 为什么不是"让调用方自己判断"：`passed` 这个词太容易被下游读成"这道题对了"。
   * 几何作图给出的是**数值/图形证据**：图上带参数取值时更弱 —— 那只是"在这些取值上成立"。
   * 范围由 `proofScopeOf` 唯一地推出来（`draftStore` 拼旧证据那条路用的是同一个函数）。
   */
  return {
    status,
    checks,
    sampleValues,
    ...proofScopeOf(candidate.parameters),
    ...(options.obligationIR === true ? { obligationIR: buildObligationIR(set) } : {})
  }
}

/**
 * When a multi-part conic problem's final subquestion demands a focus-perpendicular
 * moving point (e.g. `PF₁⊥PF₂`) that is mathematically impossible on the candidate's
 * verified ellipse (`b > c`) and the candidate deliberately omitted that impossible
 * point while satisfying all obligations of the preceding subquestion (`subquestion:1`),
 * resolve `selectedScopeId` to that preceding subquestion scope rather than rejecting
 * the valid subquestion-1 diagram.
 */
export function resolveInfeasibleEllipseFallbackScope(input: {
  prompt: string
  document: GeometryDocument
  plan: PlanEnvelope
  baseDocument?: GeometryDocument
  requestedScopeId?: string
}): string | undefined {
  if (input.requestedScopeId !== undefined && input.requestedScopeId !== "shared") {
    return input.requestedScopeId
  }
  const ellipses = input.document.primitives.filter((p): p is Extract<PrimitiveSpec, { type: "ellipse" }> => p.type === "ellipse")
  if (ellipses.length !== 1) return input.requestedScopeId
  const el = ellipses[0]!
  const major = Math.max(el.radiusX, el.radiusY)
  const minor = Math.min(el.radiusX, el.radiusY)
  const focal = Math.sqrt(Math.max(0, major * major - minor * minor))
  if (!(minor > focal + 1e-6)) return input.requestedScopeId

  const parsed = parseDiagramObligations(normalizeGeometryPrompt(input.prompt))
  const parts = parsed.parts
  if (!parts || parts.length < 2) return input.requestedScopeId
  const lastPart = parts[parts.length - 1]!
  const prevPart = parts[parts.length - 2]!
  const infeasibleFocusPerps = lastPart.obligations.givens.filter(
    (g) => g.kind === "perpendicular" && g.targets.some((t) => /^F/i.test(t))
  )
  if (infeasibleFocusPerps.length === 0) return input.requestedScopeId

  const presentLabels = new Set<string>()
  for (const prim of input.document.primitives) {
    if (prim.type === "point" || prim.type === "point3") {
      if (typeof prim.label === "string" && prim.label.trim()) presentLabels.add(prim.label.trim())
    }
  }
  const omittedImpossiblePoint = infeasibleFocusPerps.some((g) =>
    g.targets.some((t) => !/^F/i.test(t) && !presentLabels.has(t))
  )
  if (!omittedImpossiblePoint) return input.requestedScopeId

  const prevScopeId = subquestionScopeId(prevPart.number)
  const prevReport = verifyDiagramObligations(prevPart.obligations, input.plan, input.document, input.baseDocument, {
    prompt: input.prompt,
    activeScopeId: prevScopeId
  })
  return prevReport.status === "passed" ? prevScopeId : input.requestedScopeId
}
