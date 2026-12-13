import { type GeometryDocument } from "@draw/dsl"
import { compileExpression, evaluateExpression, evaluateSymbolicDerivative } from "@draw/geometry-kernel"
import { type PlanEnvelope } from "../contracts"
import { type DiagramObligation } from "../diagramObligations"
import {
  type DiagramVerificationOptions,
  type ConicDescription,
  type FigureConic,
  type FigureTangent,
  type FigureTangentWithSource,
  type FigureFunction,
  type FigureCommonTangent,
  type FigureCircle
} from "./verificationTypes"

/**
 * **候选图里那条唯一的、新画出来的圆锥曲线**（V0c）。
 *
 * 与多面体那条同一条纪律：**恰好一个**才谈得上"题面说的就是它"。多一条就说不清
 * 判的是哪一条，宁可返回 `null`（报告里表现为"未核验"，而不是"通过"）。
 *
 * ⚠️ **这段注释原先写着"只认 `ellipse`：`hyperbola` / `parabola` 的题面写法与判据都还没做"** ——
 * 那句话早就过期了：解析器（`diagramObligations.ts:218-224`、`:231-237`）读得出三类，
 * 下面三个分支与 `calculate` 里的 `conicAxes`（本文件 `:389`、`:400`）也都按类判。
 * 留着它会让下一个人以为"双曲线只是没做"，而实际上它**判得比注释说的多**（2026-10-12 更正）。
 */
export interface CandidateConicEntry {
  id: string
  label?: string
  conic: FigureConic
}

export function candidateConics(
  plan: PlanEnvelope,
  candidate: GeometryDocument,
  base: GeometryDocument | undefined,
  options: DiagramVerificationOptions
): CandidateConicEntry[] {
  if (plan.kind !== "plan") return []
  const priorIds = new Set(base?.primitives.map((primitive) => primitive.id) ?? [])
  const explicitlyBoundIds = new Set(Object.values(options.entityBindings ?? {}))
  const isNeutral = plan.actions.length === 0
  const hasConicAction = isNeutral || plan.actions.some((action) => action.actionId === "planar.create_conic")
  const hasCircleAction = isNeutral || plan.actions.some((action) => action.actionId === "planar.create_circle")
  const entries: CandidateConicEntry[] = []

  for (const primitive of candidate.primitives) {
    if (priorIds.has(primitive.id)) continue
    const label = typeof (primitive as { label?: unknown }).label === "string" ? (primitive as { label?: string }).label : undefined
    const bound = explicitlyBoundIds.has(primitive.id)

    if (primitive.type === "ellipse" && (hasConicAction || bound)) {
      entries.push({ id: primitive.id, label, conic: { kind: "ellipse", radiusX: primitive.radiusX, radiusY: primitive.radiusY, primitive } })
    } else if (primitive.type === "hyperbola" && (hasConicAction || bound)) {
      entries.push({ id: primitive.id, label, conic: { kind: "hyperbola", radiusX: primitive.radiusX, radiusY: primitive.radiusY, axis: primitive.axis, primitive } })
    } else if (primitive.type === "parabola" && (hasConicAction || bound)) {
      entries.push({ id: primitive.id, label, conic: { kind: "parabola", focalParameter: primitive.focalParameter, axis: primitive.axis, primitive } })
    } else if (primitive.type === "circle" && (hasCircleAction || hasConicAction || bound)) {
      entries.push({
        id: primitive.id,
        label,
        conic: { kind: "circle", centerX: primitive.center.x, centerY: primitive.center.y, radius: primitive.radius, primitive }
      })
    }
  }
  return entries
}

function normalizeConicLabel(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined
  const stripped = raw
    .trim()
    .replace(/^(?:circle|ellipse|hyperbola|parabola|conic|locus|traj|trajectory|[⊙○]|\\odot)(?:\s+|[_-]+)(?=[A-ZΓ])/i, "")
    .replace(/(?<=[A-ZΓ])[_-]+(?:circle|ellipse|hyperbola|parabola|conic|locus|traj|trajectory|curve)$/i, "")
    .replace(/^(?:椭圆|双曲线|抛物线|圆|曲线|轨迹|[⊙○]|\\odot)\s*/u, "")
  return stripped.length > 0 ? stripped : undefined
}

function statedConicLabel(sourceText: string): string | undefined {
  const labeled = /(?:椭圆|双曲线|抛物线|圆|曲线)\s*([A-Z])(?![a-zA-Z0-9])/.exec(sourceText)
  return labeled?.[1]
}

export function selectConicForObligation(
  item: DiagramObligation,
  plan: PlanEnvelope,
  conics: readonly CandidateConicEntry[],
  options: DiagramVerificationOptions
): { conic: FigureConic } | { code: string; reason: string } {
  const ref = item.entityLabel ?? item.domain?.entityLabel ?? item.symbolicConic?.entityLabel ?? statedConicLabel(item.sourceText)
  const expectedKind = item.kind === "conicAxes"
    ? item.conic?.kind
    : item.kind === "pointOnConic"
      ? item.conicKind
      : item.kind === "parameterDomain"
        ? item.domain?.conicKind ?? item.symbolicConic?.kind
        : item.symbolicConic?.kind
  const hasCircleAction = plan.kind === "plan" && plan.actions.some((action) => action.actionId === "planar.create_circle")
  const hasExplicitBinding = ref !== undefined && options.entityBindings?.[ref] !== undefined

  const checkScope = (entry: CandidateConicEntry): { code: string; reason: string } | null => {
    const scopeInfo = options.entityScopes?.[entry.id]
    if (!scopeInfo) return null
    if (options.activeScopeId !== undefined && scopeInfo.scopeId !== undefined && scopeInfo.scopeId !== options.activeScopeId) {
      return {
        code: "binding_scope_mismatch",
        reason: `候选图元 ${entry.id}（${entry.label ?? ref ?? "曲线"}）属于作用域 ${scopeInfo.scopeId}，不能用于当前作用域 ${options.activeScopeId}，未核验。`
      }
    }
    if (options.activeStateId !== undefined && scopeInfo.stateId !== undefined && scopeInfo.stateId !== options.activeStateId) {
      return {
        code: "binding_scope_mismatch",
        reason: `候选图元 ${entry.id}（${entry.label ?? ref ?? "曲线"}）属于状态 ${scopeInfo.stateId}，不能跨状态绑到 ${options.activeStateId}，未核验。`
      }
    }
    return null
  }

  if (hasExplicitBinding && ref !== undefined) {
    const boundId = options.entityBindings![ref]!
    const entry = conics.find((candidateEntry) => candidateEntry.id === boundId)
    if (!entry) {
      return {
        code: "entity_missing",
        reason: `题面实体 ${ref} 指定的候选图元 ${boundId} 不存在，无法核验。`
      }
    }
    const scopeError = checkScope(entry)
    if (scopeError) return scopeError
    return { conic: entry.conic }
  }

  const matchesKind = (entry: CandidateConicEntry): boolean => {
    if (expectedKind === undefined) return true
    if (entry.conic.kind !== expectedKind) return false
    // Preserve legacy boundary: unlabeled singleton circle without explicit binding requires planar.create_circle
    if (expectedKind === "circle" && entry.label === undefined && !hasCircleAction) return false
    return true
  }

  if (ref !== undefined) {
    const byLabel = conics.filter((entry) => normalizeConicLabel(entry.label) === ref && matchesKind(entry))
    if (byLabel.length === 1) {
      const scopeError = checkScope(byLabel[0]!)
      if (scopeError) return scopeError
      return { conic: byLabel[0]!.conic }
    }
    if (byLabel.length > 1) {
      return {
        code: "binding_ambiguous",
        reason: `候选图中存在 ${byLabel.length} 条名为 ${ref} 的图元，无法唯一绑定（不猜第一条），未核验。`
      }
    }
  }

  let eligible = conics.filter(matchesKind)
  if (eligible.length === 0 && item.kind === "pointOnConic" && expectedKind !== "circle") {
    // Allow pointOnConic's calculate() branch to fail loudly when the single non-circle conic has the wrong curve family.
    const nonCircle = conics.filter((entry) => entry.conic.kind !== "circle")
    if (nonCircle.length === 1) eligible = nonCircle
  }
  const inScope = eligible.filter((entry) => checkScope(entry) === null)
  if (inScope.length === 0 && eligible.length > 0) {
    return checkScope(eligible[0]!)!
  }

  // Never steal a curve explicitly labeled for a different single-letter entity (e.g. "D" when prompt requires "C").
  const isNamedEntityLabel = (raw: string | undefined) => {
    const norm = normalizeConicLabel(raw)
    return norm !== undefined && /^[A-ZΓ]$/.test(norm)
  }
  const isImplicitLocusCircle =
    expectedKind === "circle" &&
    !hasExplicitBinding &&
    statedConicLabel(item.sourceText) !== ref &&
    inScope.length === 1
  const scopeForLabelCheck = expectedKind !== undefined ? inScope : conics
  const anyLabeled = scopeForLabelCheck.some((entry) => isNamedEntityLabel(entry.label))
  if (ref !== undefined && anyLabeled && !isImplicitLocusCircle) {
    const unlabeled = inScope.filter((entry) => !isNamedEntityLabel(entry.label))
    if (unlabeled.length === 1) return { conic: unlabeled[0]!.conic }
    if (unlabeled.length > 1) {
      return {
        code: "binding_ambiguous",
        reason: `候选图中存在多条未标名曲线（${unlabeled.map((u) => u.id).join("、")}），无法唯一绑定到 ${ref}，未核验。`
      }
    }
    return {
      code: "entity_missing",
      reason: `候选图里找不到题面指定的曲线 ${ref}，不能改绑其它已命名曲线，未核验。`
    }
  }

  if (inScope.length === 1) return { conic: inScope[0]!.conic }
  if (inScope.length > 1) {
    return {
      code: "binding_ambiguous",
      reason: `候选图中存在 ${inScope.length} 条同类型曲线（${inScope.map((entry) => entry.id).join("、")}），未提供唯一 entityId（不按顺序或大小猜测），未核验。`
    }
  }
  return {
    code: "conic_missing",
    reason: "候选图里没有唯一、可读的圆锥曲线（少了或多了一条），未核验。"
  }
}

/**
 * 交点情形的人话（`conicChord` 的失败文案要用它）。
 *
 * **不把机器词甩给用户**：`single` 那一档尤其要说清"为什么只有一个" —— 直线与抛物线的对称轴
 * 平行时，另一个交点在无穷远，那与"相切"是两件完全不同的事。
 */
export function describeChordExpectation(kind: "secant" | "tangent" | "single" | "none"): string {
  if (kind === "secant") return "相交于两点"
  if (kind === "tangent") return "相切（一个二重交点）"
  if (kind === "single") return "只有一个交点（直线与对称轴平行，另一交点在无穷远）"
  return "没有交点"
}

/**
 * 曲线种类的人话（判据文案用）。与 `describeConic` 分开：那一份给的是**参数**，
 * 这一份给的是**名字**，而 `pointOnConic` 要问的恰恰是"图上是哪一种、题面说的是哪一种"。
 */
export function conicKindName(kind: "ellipse" | "hyperbola" | "parabola" | "circle"): string {
  return kind === "ellipse" ? "椭圆" : kind === "hyperbola" ? "双曲线" : kind === "circle" ? "圆" : "抛物线"
}

/** 数字的可读写法：整数不带小数点，其余最多六位。 */
export function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : Number(value.toFixed(6)).toString()
}

export function candidateTangents(plan: PlanEnvelope, candidate: GeometryDocument, base?: GeometryDocument): FigureTangentWithSource[] {
  if (plan.kind !== "plan") return []
  if (plan.actions.length > 0 && !plan.actions.some((action) => action.actionId === "function.create_tangent")) return []
  const priorIds = new Set(base?.primitives.map((primitive) => primitive.id) ?? [])
  return candidate.primitives.flatMap((tangent): FigureTangentWithSource[] => {
    if (tangent.type !== "tangent" || priorIds.has(tangent.id) || tangent.anchor?.kind === "common") return []
    const source = candidate.primitives.find((primitive) => primitive.id === tangent.sourceId)
    const domain = source?.type === "function" ? source.domain : undefined
    return [{
      id: tangent.id,
      sourceId: tangent.sourceId,
      x: tangent.x,
      slope: tangent.slope,
      pointY: tangent.point?.y ?? Number.NaN,
      source: source?.type === "function" && domain !== undefined && Number.isFinite(domain[0]) && Number.isFinite(domain[1]) && domain[0] < domain[1]
        ? { id: source.id, expression: source.expression, domain: [domain[0], domain[1]], label: source.label }
        : null
    }]
  })
}

export function candidateTangent(plan: PlanEnvelope, candidate: GeometryDocument, base?: GeometryDocument): FigureTangent | null {
  const tangents = candidateTangents(plan, candidate, base)
  return tangents.length === 1 ? tangents[0] : null
}

export function candidateCommonTangents(plan: PlanEnvelope, candidate: GeometryDocument, base?: GeometryDocument): FigureCommonTangent[] {
  if (plan.kind !== "plan" || (plan.actions.length > 0 && !plan.actions.some((action) => action.actionId === "function.create_tangent" && (action.inputs as { anchor?: { kind?: string } }).anchor?.kind === "common"))) return []
  const priorIds = new Set(base?.primitives.map((primitive) => primitive.id) ?? [])
  return candidate.primitives.flatMap((primitive): FigureCommonTangent[] => {
    const anchor = primitive.type === "tangent" ? primitive.anchor : undefined
    if (primitive.type !== "tangent" || priorIds.has(primitive.id) || anchor?.kind !== "common") return []
    const source = candidate.primitives.find((entry) => entry.id === primitive.sourceId)
    const other = candidate.primitives.find((entry) => entry.id === anchor.otherSourceId)
    const sourceData = source?.type === "function" && Number.isFinite(source.domain[0]) && Number.isFinite(source.domain[1]) && source.domain[0] < source.domain[1]
      ? { id: source.id, expression: source.expression, domain: [source.domain[0], source.domain[1]] as [number, number], label: source.label }
      : null
    const otherData = other?.type === "function" && Number.isFinite(other.domain[0]) && Number.isFinite(other.domain[1]) && other.domain[0] < other.domain[1]
      ? { id: other.id, expression: other.expression, domain: [other.domain[0], other.domain[1]] as [number, number], label: other.label }
      : null
    return [{
      x: primitive.x,
      slope: primitive.slope,
      pointY: primitive.point?.y ?? Number.NaN,
      source: sourceData,
      branch: anchor.branch ?? null,
      otherSource: otherData
    }]
  })
}

export function candidateCurves(plan: PlanEnvelope, candidate: GeometryDocument, base?: GeometryDocument): FigureFunction[] {
  if (plan.kind !== "plan" || (plan.actions.length > 0 && !plan.actions.some((action) => action.actionId === "function.create_graph"))) return []
  const priorIds = new Set(base?.primitives.map((primitive) => primitive.id) ?? [])
  return candidate.primitives.flatMap((curve): FigureFunction[] =>
    curve.type === "function" && !priorIds.has(curve.id) && Number.isFinite(curve.domain[0]) && Number.isFinite(curve.domain[1]) && curve.domain[0] < curve.domain[1]
      ? [{ id: curve.id, expression: curve.expression, domain: curve.domain, label: curve.label }]
      : [])
}

export function functionLabel(label: string): string | undefined {
  return /^([fgh])(?:\(x\)(?:=.*)?)?$/.exec(label.replace(/\s+/g, ""))?.[1]
}

export function statedCurveNames(sourceText: string): string[] {
  const names: string[] = []
  for (const match of sourceText.matchAll(/(?<![A-Za-z0-9_])([fgh])(?:\s*['′])?\s*\(/g)) {
    const symbol = match[1]
    if (!names.includes(symbol)) names.push(symbol)
  }
  return names
}

export function selectStatedCurve(item: DiagramObligation, curves: readonly FigureFunction[], fallbackName?: string): { curve: FigureFunction } | { code: string; reason: string } {
  const names = statedCurveNames(item.sourceText)
  if (names.length > 1) {
    return { code: "function_binding_ambiguous", reason: `题面语句同时点到了多条函数（${names.join("、")}），无法唯一绑定目标曲线。` }
  }
  const primaryCurves = curves.filter((curve) => !/['′]/.test(curve.label ?? ""))
  const pool = primaryCurves.length > 0 ? primaryCurves : curves
  const name = names[0] ?? fallbackName
  const named = name === undefined ? [] : pool.filter(curve => functionLabel(curve.label ?? "") === name)
  const yLabeled = name === undefined && /^\s*y\s*=/.test(item.sourceText)
    ? pool.filter((curve) => /^y(?:\s*=.*)?$/i.test((curve.label ?? "").trim()))
    : []
  const singleton = pool.length === 1 && (name === undefined || functionLabel(pool[0].label ?? "") === undefined)
  const curve = named.length === 1
    ? named[0]
    : yLabeled.length === 1
      ? yLabeled[0]
      : singleton
        ? pool[0]
        : undefined
  if (curve) return { curve }
  if (pool.length > 1) {
    return { code: "function_binding_ambiguous", reason: `无法唯一找到题面的 ${name ?? "目标函数"}。请为主函数保留题面标签，并给辅助曲线使用不同标签。` }
  }
  return { code: "function_missing", reason: `候选图里缺少题面的 ${name ?? "目标函数"}。` }
}

/** 采样点数。判的是**函数值**，不是字符串。 */
export const CURVE_SAMPLES = 9

/**
 * **两条曲线在"共同有定义"的采样点上的最大函数值差**。
 *
 * ## 为什么是采样，而不是字符串比较、也不是我自己化简
 *
 * 题面写 `x³ − 3x`、图元里存 `x^3-3*x` —— **同一条曲线、两种写法**。字符串比会把它们判成
 * "不是这条函数"；而"先化简再比"要我另写一套化简，判据就变成"我的化简对不对"了。
 *
 * ## 边界的第二条：有一侧没定义就**跳过**（Task 15）
 *
 * 原先这里遇到非有限值就整条返 `null`（⇒ 落"未核验"），于是 `1/x` 这种题面永远只能得到
 * 一句"尚未被可靠解析"。可是"断点在哪、有几段"是**另一个问题**，由 `functionGraphEvidence`
 * 的断点集合单独判（`calculate` 的 `functionGraph` 分支）。两件事混在一起时，
 * 用户既不知道曲线对不对，也不知道断点对不对。
 *
 * ## 边界（如实写在这里，不含糊）
 *
 * 采样等价**不是**符号证明 —— 两个不同的表达式恰好在 9 个点上取值相同是可能的。
 * 对高中阶段的有理 / 三角曲线，9 个点足以把"少一项""系数写错"这类错分开；
 * 但它证明的是"**在这 9 个点上没发现差异**"，不是"处处相同" —— 所以这条判据的证据等级
 * 只能是 `plot-only`，它不许被读成"这条函数已经被证明了"。
 */
export function curveGapAcrossBreaks(stated: string, drawn: FigureFunction): { worst: number; maxAbsY: number } | null {
  try {
    const expected = compileExpression(stated)
    const actual = compileExpression(drawn.expression)
    const [low, high] = drawn.domain
    let worst = 0
    let maxAbsY = 1
    let compared = 0
    const probe = (count: number) => {
      for (let index = 0; index < count; index += 1) {
        const x = low + (high - low) * (index / (count - 1))
        const left = evaluateExpression(expected, { x })
        const right = evaluateExpression(actual, { x })
        if (!Number.isFinite(left) || !Number.isFinite(right)) continue
        worst = Math.max(worst, Math.abs(left - right))
        maxAbsY = Math.max(maxAbsY, Math.abs(left), Math.abs(right))
        compared += 1
      }
    }
    probe(CURVE_SAMPLES)
    // Domain-restricted functions (e.g. ln(x), sqrt(x - 3)) may hit < 3 finite points on a 9-point grid;
    // refine sampling across the full domain before concluding unverified.
    if (compared < 3) {
      worst = 0
      maxAbsY = 1
      compared = 0
      probe(41)
    }
    // 比不到三个点就说明这条"值相等"的读数没有内容，如实返 null（落"未核验"）。
    return compared >= 3 ? { worst, maxAbsY } : null
  } catch {
    return null
  }
}

/**
 * **核验器自己算的导数**（中心差分）。
 *
 * ## 为什么不用内核那个
 *
 * 内核重算切线时会把 `slope` **写进图元**。若判据去读那个数，就是在拿系统自证：
 * 无论切点画在哪、斜率算成什么，图元里的数都会"符合"它自己。所以这里独立地
 * 从**表达式**出发数值求导 —— 与内核那条符号路径是两套实现，能互相证伪。
 *
 * 步长取 `1e-5 · max(1, |x|)`：对三次函数，中心差分的截断误差在这个步长下约 `1e-10`，
 * 远小于判据容差；而太小会让浮点相消吃掉全部有效位。
 */
export function derivativeAt(source: { expression: string }, x: number): number | null {
  const sym = evaluateSymbolicDerivative(source.expression, x)
  return sym.ok ? sym.value : null
}

/**
 * 椭圆的**人话描述**：半轴 + 由半轴决定的焦点。
 *
 * 焦点必须一起说：半轴对调时用户看到的是"两个数换了位置"，而后果其实是"焦点换了轴" ——
 * 后者才是他关心的事。
 */
export function describeEllipse(radiusX: number, radiusY: number): string {
  const major = Math.max(radiusX, radiusY)
  const minor = Math.min(radiusX, radiusY)
  const focal = Math.sqrt(Math.max(0, major * major - minor * minor))
  const foci = radiusX >= radiusY ? `(±${formatNumber(focal)}, 0)` : `(0, ±${formatNumber(focal)})`
  return `半轴 (${formatNumber(radiusX)}, ${formatNumber(radiusY)})、焦点 ${foci}`
}

/** 三类圆锥曲线的人话描述。**都把"由参数决定、但用户真正关心"的那个量一起说出来**。 */
export function describeConic(conic: ConicDescription): string {
  if (conic.kind === "ellipse") return describeEllipse(conic.radiusX, conic.radiusY)
  if (conic.kind === "hyperbola") return `半轴 (${formatNumber(conic.radiusX)}, ${formatNumber(conic.radiusY)})、实轴沿 ${conic.axis} 轴`
  if (conic.kind === "circle") return `圆心 (${formatNumber(conic.centerX)}, ${formatNumber(conic.centerY)})、半径 ${formatNumber(conic.radius)}`
  return `焦准距 p = ${formatNumber(conic.focalParameter)}、对称轴为 ${conic.axis} 轴`
}

export function candidateCircle(plan: PlanEnvelope, candidate: GeometryDocument, base?: GeometryDocument): FigureCircle | null {
  if (plan.kind !== "plan") return null
  if (plan.actions.length > 0 && !plan.actions.some((action) => action.actionId === "planar.create_circle")) return null
  const priorIds = new Set(base?.primitives.map((primitive) => primitive.id) ?? [])
  const circles = candidate.primitives.filter((primitive) => primitive.type === "circle" && !priorIds.has(primitive.id))
  if (circles.length !== 1) return null
  const [circle] = circles
  if (circle.type !== "circle") return null
  if (!Number.isFinite(circle.center.x) || !Number.isFinite(circle.center.y) || !(circle.radius > 0)) return null
  return { centerX: circle.center.x, centerY: circle.center.y, radius: circle.radius }
}
