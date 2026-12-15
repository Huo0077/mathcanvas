import { canonicalPointName } from "@draw/geometry-kernel"
import { parseLengthChains } from "./lengthEquality"
import { parseAngleChains } from "./relationChains"
import {
  SHARED_SCOPE_ID,
  parseSubquestionScopeId,
  splitNumberedProblem,
  subquestionScopeId,
  type ProblemPart
} from "./numberedProblem"
import {
  type DiagramObligation,
  type DiagramSourceSpan,
  type DiagramObligationSet,
  type Matcher,
  type DiagramParseOptions
} from "./obligations/obligationTypes"
import { POINT_NAME, POINT_COORDINATE_MATCHER, isGenericShapeDrawInstruction } from "./obligations/obligationParsingHelpers"
import { resolveSymbolicConics, resolveFocusEccentricity } from "./obligations/conicObligationResolvers"
import { resolveSolidDimensions, resolveExplicitSolidConditions } from "./obligations/solidObligationResolvers"
import { CONIC_AND_FUNCTION_MATCHERS } from "./obligations/conicAndFunctionMatchers"
import { GEOMETRY_RELATION_MATCHERS } from "./obligations/geometryRelationMatchers"
import {
  UNREAD_CONDITION,
  classifyUnverifiedResidual,
  unverifiedClauseReason,
  resolveStatedBasePlane,
  resolveStatedVertexAngle,
  resolveDirectedVectorRatios,
  resolvePlanarConstructions
} from "./obligations/planarConstructionResolvers"

export {
  type DiagramObligationKind,
  type DiagramStatedLine,
  type DiagramConicStated,
  type DiagramObligation,
  type DiagramSourceSpan,
  type DiagramSourceDiagnostic,
  type DiagramObligationSet,
  type DiagramParseOptions
} from "./obligations/obligationTypes"
export { isGenericShapeDrawInstruction } from "./obligations/obligationParsingHelpers"

export const DIAGRAM_OBLIGATION_MATCHERS: readonly Matcher[] = [
  ...CONIC_AND_FUNCTION_MATCHERS,
  ...GEOMETRY_RELATION_MATCHERS
]

export function parseDiagramObligations(prompt: string, options: DiagramParseOptions = {}): DiagramObligationSet {
  const problem = splitNumberedProblem(prompt)
  // Later hypothetical conditions cannot be checked on a diagram whose
  // subquestion has not been chosen. Keep the individual scopes available.
  if (problem && problem.parts.length > 1) {
    const shared = parseDiagramScope(problem.stem, options)
    const parts = problem.parts.map(part => {
      const scopedPrompt = problem.stem.padEnd(part.start) + part.text
      return { ...part, obligations: parseDiagramScope(scopedPrompt, options, part.start) }
    })
    const hasPartPremise = (part: ProblemPart & { obligations: DiagramObligationSet }): boolean => {
      const boundary = /(?:求证|试?证明|^\s*(?:试?求|判断|问|说明|写出|指出)|(?<=[，,。；;\n])\s*(?:试?求|判断|问))/.exec(part.text)
      const rawPremise = (boundary === null ? part.text : part.text.slice(0, boundary.index)).trim()
      const premiseText = rawPremise
        .replace(/^(?:在\s*[（(]?\s*[1-9ⅠⅡ一二]\s*[)）]?\s*的条件下|在此条件下|承上|接第\s*[（(]?\s*[1-9ⅠⅡ一二]\s*[)）]?\s*问)[，,：:\s]*/u, "")
        .trim()
      return premiseText.length > 0
        || part.obligations.givens.length > shared.givens.length
        || part.obligations.freeChoices.length > shared.freeChoices.length
        || part.obligations.unverified.length > shared.unverified.length
    }
    const needsScopedVerification = problem.parts.some((_, index) => hasPartPremise(parts[index]!))
    const requestedPart = options.selectedPart ?? parseSubquestionScopeId(options.selectedScopeId)

    if (options.selectedScopeId === SHARED_SCOPE_ID) {
      return {
        ...shared,
        parts,
        selectedScopeId: SHARED_SCOPE_ID,
        goals: parts.flatMap(part => part.obligations.goals),
        goalSources: parts.flatMap(part => part.obligations.goalSources ?? []),
        unverified: [
          ...shared.unverified,
          ...(needsScopedVerification
            ? [{
                sourceText: "各小问的条件",
                reason: "当前仅选择了公共题设（shared）作用域，各小问专用条件未核验，整题不能按完整通过处理。"
              }]
            : [])
        ]
      }
    }

    if (requestedPart !== null) {
      const selected = parts.find(part => part.number === requestedPart)
      if (!selected) {
        return {
          ...shared,
          parts,
          selectedScopeId: subquestionScopeId(requestedPart),
          unverified: [
            ...shared.unverified,
            {
              sourceText: "指定小问",
              reason: `找不到第 (${requestedPart}) 问，无法核验对应作用域的题设。`
            }
          ]
        }
      }
      return {
        ...selected.obligations,
        parts,
        selectedScopeId: subquestionScopeId(selected.number)
      }
    }

    if (!needsScopedVerification) return { ...parseDiagramScope(prompt, options), parts }
    return {
      ...shared,
      parts,
      goals: parts.flatMap(part => part.obligations.goals),
      goalSources: parts.flatMap(part => part.obligations.goalSources ?? []),
      unverified: [...shared.unverified, ...parts.flatMap(part => part.obligations.unverified), {
        sourceText: "各小问的条件",
        reason: "题目包含小问专用条件。请指定按哪一问的条件作图，再核验该问与公共题设。"
      }]
    }
  }
  return parseDiagramScope(prompt, options)
}

function parseDiagramScope(prompt: string, options: DiagramParseOptions, partStart?: number): DiagramObligationSet {
  const partPattern = /(?:求证|试?证明|^\s*(?:[（(]\s*[1-9\d一二三ⅠⅡⅢ]+\s*[)）]\s*)?(?:试?求|判断|问)|(?<=[，,。；;\n])\s*(?:试?求|判断|问)|切线方程为\s*(?:[（(]\s*[)）])?)/
  const boundaryMatch = partStart !== undefined
    ? partPattern.exec(prompt.slice(partStart))
    : /(?:求证|试?证明|(?<=[，,。；;\n])\s*(?:试?求(?!证)|判断|是否存在)|(?<=\n)\s*A\s*[.．、]|切线方程为\s*(?:[（(]\s*[)）])?|(?<=^|[，,。；;\n])\s*则[^，,。；\n]*?(?:[（(]\s*[）)]|为\s*[（(]?\s*[）)]?\s*A\.))/.exec(prompt)
  const boundaryIndex = boundaryMatch === null ? -1 : (partStart ?? 0) + boundaryMatch.index
  const givenText = boundaryMatch === null ? prompt : prompt.slice(0, boundaryIndex)
  const goalRawStart = boundaryMatch === null ? -1 : boundaryIndex + boundaryMatch[0].length
  const goalRaw = goalRawStart < 0 ? "" : prompt.slice(goalRawStart)
  const prefixLength = /^[：:，,\s]*/.exec(goalRaw)?.[0].length ?? 0
  const goalText = goalRaw.slice(prefixLength).trim()
  const goals = goalText ? [goalText] : []
  const goalSources: DiagramSourceSpan[] = goalText ? [{ sourceText: goalText, start: goalRawStart + prefixLength, end: goalRawStart + prefixLength + goalText.length }] : []
  const freeChoiceSources: (DiagramSourceSpan & { name: string })[] = []
  const namedChoices = new Set<string>()
  for (const match of givenText.matchAll(/(?<!(?:椭圆|双曲线|抛物线|圆)上)(?:任取|任意|自由)(?:一个|一|个)?\s*点\s*([A-Z])/g)) {
    const name = match[1]
    if (namedChoices.has(name)) continue
    namedChoices.add(name)
    freeChoiceSources.push({ name, sourceText: match[0], start: match.index, end: match.index + match[0].length })
  }
  const freeChoices = freeChoiceSources.map(({ name }) => name)
  const givens: DiagramObligation[] = []
  const unverified: DiagramObligationSet["unverified"] = []
  const used = new Set<number>()

  resolveDirectedVectorRatios(givens, givenText, used)

  /**
   * 长度连等整条解析：`AD=AB=2CD=2` 这类混合连等必须在句型循环之前
   * 整条消费，否则普通连等与倍数句型会各读一半（`AD=` 落进未核验、AB 拿到错误长度）。
   * 这里只处理"线段的 `=` 链"；单段长度与冒号比例仍走既有读取器。
   */
  for (const chain of parseLengthChains(givenText)) {
    if (Array.from({ length: chain.end - chain.start }, (_, offset) => chain.start + offset).some((at) => used.has(at))) continue
    for (let at = chain.start; at < chain.end; at += 1) used.add(at)
    if (chain.ok) {
      for (const draft of chain.drafts) givens.push({ ...draft, sourceText: chain.sourceText, start: chain.start, end: chain.end })
    } else {
      unverified.push({ sourceText: chain.sourceText, reason: chain.reason })
    }
  }

  /**
   * 角等式链整条解析：`∠ADB=∠ADC=60°`、`∠ADB=∠ADC` 与
   * 类型/单位混用（`∠ADB=AB`、`∠ADB=60`、`∠ADB=60°=1rad`）在句型循环前整条消费，
   * 确保不会只吃一端而残留 `∠ADB=`，也不会把非法单位或长度=角度放行。
   */
  for (const chain of parseAngleChains(givenText)) {
    if (Array.from({ length: chain.end - chain.start }, (_, offset) => chain.start + offset).some((at) => used.has(at))) continue
    for (let at = chain.start; at < chain.end; at += 1) used.add(at)
    if (chain.ok) {
      for (const draft of chain.drafts) givens.push({ ...draft, sourceText: chain.sourceText, start: chain.start, end: chain.end })
    } else {
      unverified.push({ sourceText: chain.sourceText, reason: chain.reason })
    }
  }

  /**
   * **球 / 棱柱的明确条件必须排在通用句型之前**：通用“球的半径”读取器只认一小段数字词法，
   * 遇到 `1e999` / `1/2` 会截成 `1`。先由共享读取器把整段消费掉，读不懂就直接落未核验。
   */
  resolveExplicitSolidConditions(givens, unverified, givenText, used)
  resolveSymbolicConics(givens, unverified, givenText, used)
  resolveFocusEccentricity(givens, unverified, givenText, used)
  resolvePlanarConstructions(givens, givenText, used)

  const matchers = options.spatialPointConditions === true ? [POINT_COORDINATE_MATCHER, ...DIAGRAM_OBLIGATION_MATCHERS] : DIAGRAM_OBLIGATION_MATCHERS
  for (const { pattern, read, allowAfterLabelColon, allowOverlap } of matchers) {
    for (const match of givenText.matchAll(pattern)) {
      const start = match.index
      const end = start + match[0].length
      // A suffix of ∠ABC=60° is not the segment condition BC=60; ratio colon `AE:AD=2:5` is not `AD=2`,
      // whereas intro label colons like `已知：AB=2` or `其中：PA⊥平面ABCD` are allowed.
      if (start > 0) {
        const prevCh = givenText[start - 1]!
        if (/[A-Z∠]/.test(prevCh)) continue
        if (/[：:]/.test(prevCh)) {
          const beforeColon = start >= 2 ? givenText[start - 2]! : ""
          const isRatioColon = /[A-Z0-9]/.test(beforeColon)
          if (isRatioColon && allowAfterLabelColon !== true) continue
        }
      }
      const next = /^\s*(\S)/.exec(givenText.slice(end))?.[1]
      if (next && /[A-Z°+*/√π^%]/.test(next)) continue
      if (!allowOverlap && Array.from({ length: end - start }, (_, offset) => start + offset).some((at) => used.has(at))) continue
      const result = read(match)
      // 一个句型可以蕴含多条判据（`底面ABCD是菱形` ⇒ 三条等长），所以读取器允许返回数组。
      const drafts = result === null ? [] : Array.isArray(result) ? result : [result]
      // 圆锥曲线、切线、函数定义与点坐标都**不带点名**：它们自己就是被核验的对象，不能拿"至少两个名字"去卡。
      // `pointOnConic`（施工单①）是**只有一个点名**的那一类：它问的是"这一个点在不在那条曲线上"，
      // 拿"至少两个名字"去卡会把它整条丢掉 —— 那正是它此前静默消失的机制之一。
      const accepted = drafts.filter((result) => result.kind === "pointCoordinate" || result.kind === "conicAxes" || result.kind === "conicChord" || result.kind === "tangentAt" || result.kind === "functionGraph" || result.kind === "commonTangent" || result.kind === "functionLineIntersections" || result.kind === "lineEquation" || result.kind === "pointOnConic" || result.kind === "solidDimension" || result.kind === "solidCenter" || result.kind === "solidPrismShape" || result.kind === "solidVolume" || result.kind === "collinear" || result.kind === "pointLineCoord" || new Set(result.targets).size >= 2)
      const labelPrefix = allowAfterLabelColon === true
        ? /(?:椭圆|双曲线|抛物线|圆)\s*([A-Z])\s*[：:]$/.exec(givenText.slice(Math.max(0, start - 16), start))
        : null
      const entityLabel = labelPrefix?.[1]
      for (const draft of accepted) {
        givens.push({
          ...draft,
          ...(entityLabel !== undefined && draft.entityLabel === undefined ? { entityLabel } : {}),
          sourceText: match[0],
          start,
          end
        })
      }
      if (accepted.length === 0) continue
      for (let at = start; at < end; at++) used.add(at)
    }
  }

  for (const item of givens) {
    if (item.kind !== "pointOnConic" || item.conicKind !== undefined) continue
    const byLabel = item.entityLabel
      ? givens.find((g) => g.entityLabel === item.entityLabel && (g.kind === "conicAxes" || g.kind === "symbolicConic"))
      : undefined
    const matchedKind = byLabel?.kind === "conicAxes"
      ? byLabel.conic?.kind
      : byLabel?.kind === "symbolicConic"
        ? byLabel.symbolicConic?.kind
        : undefined
    if (matchedKind) {
      item.conicKind = matchedKind
      continue
    }
    if (!item.entityLabel) {
      const nonCircleKinds = new Set(
        givens.flatMap((g) => g.kind === "conicAxes" && g.conic && g.conic.kind !== "circle"
          ? [g.conic.kind]
          : g.kind === "symbolicConic" && g.symbolicConic
            ? [g.symbolicConic.kind]
            : [])
      )
      if (nonCircleKinds.size === 1) {
        item.conicKind = [...nonCircleKinds][0]!
      }
    }
  }

  /**
   * **"底面"落成点名**：线面角那一条收的是占位，形状从句才知道底环是哪几个点。
   * 放在残留扫描**之前**：落不出底环时它要能如实变成一条"未核验"。
   */
  resolveStatedBasePlane(givens, unverified, givenText)
  /** 单字母角同理：顶点有了、两条边要从形状从句的环上取。 */
  resolveStatedVertexAngle(givens, unverified, givenText)
  resolveSolidDimensions(givens, givenText, used)

  for (const match of givenText.matchAll(UNREAD_CONDITION)) {
    if ([...match[0]].some((_, offset) => used.has(match.index + offset))) continue
    /** 引「整句」，不引「第一个词」（2026-10-05 修）。 原来是 `/^[^，,。；;\s]+/` —— 只取到第一个空白为止。 */
      const clause = [...givenText.matchAll(/[^，,。；;\n]+/g)]
        .find((entry) => (entry.index ?? 0) <= match.index && match.index < (entry.index ?? 0) + entry[0].length)
      const sourceText = clause?.[0].trim() ?? match[0]
      if (isGenericShapeDrawInstruction(sourceText)) continue
      unverified.push({ sourceText, reason: unverifiedClauseReason(sourceText) })
  }

  if (options.spatialPointConditions === true) {
    // A bare A(0,0,0) has no equals sign; clause scanning splits on commas,
    // so capture the whole tuple before it can silently disappear in three pieces.
    for (const match of givenText.matchAll(/[A-Z]\s*\(\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?\s*\)/g)) {
      if ([...match[0]].some((_, offset) => used.has(match.index + offset))) continue
      unverified.push({ sourceText: match[0], reason: "这个点的坐标写法尚未可靠解析，未核验。" })
    }
  }

  /** 「（即 …）」是重述，不是一条新条件：用户常把同一批条件再写一遍：`设 AD=2AB=2（即 AB=BC=1, AD=2）`。 */
  for (const match of givenText.matchAll(/[（(]\s*(?:即|也就是|亦即)[^）)]*[）)]/g)) {
    for (let offset = 0; offset < match[0].length; offset += 1) used.add((match.index ?? 0) + offset)
  }

  // Scan the portions no reliable matcher consumed. A new textbook notation must
  // become visible as unverified, not silently turn a non-empty problem into an empty pass.
  const recognizedEntities = givens
    .map((given) => {
      if (given.conic?.kind === "circle") return `圆${given.entityLabel ?? ""}(center:(${given.conic.centerX},${given.conic.centerY}), r:${given.conic.radius})`
      if (given.conic?.kind === "ellipse") return `椭圆${given.entityLabel ?? ""}`
      if (given.conic?.kind === "hyperbola") return `双曲线${given.entityLabel ?? ""}`
      if (given.conic?.kind === "parabola") return `抛物线${given.entityLabel ?? ""}`
      return given.entityLabel ?? null
    })
    .filter((entry): entry is string => entry !== null)

  for (const clause of givenText.matchAll(/[^，,。；;\n]+/g)) {
    if (unverified.some((entry) => clause[0].includes(entry.sourceText))) continue
    const maskedLeftover = [...clause[0]].map((character, offset) => used.has(clause.index + offset) ? " " : character).join("").trim()
    if (maskedLeftover.length === 0) continue

    const unrecognizedSpans: { text: string; start: number; end: number }[] = []
    let runStart: number | null = null
    for (let offset = 0; offset <= clause[0].length; offset += 1) {
      const absIndex = clause.index + offset
      const active = offset < clause[0].length && !used.has(absIndex)
      if (active && runStart === null) {
        runStart = offset
      } else if (!active && runStart !== null) {
        const rawSlice = clause[0].slice(runStart, offset)
        const leading = rawSlice.length - rawSlice.trimStart().length
        const trailing = rawSlice.length - rawSlice.trimEnd().length
        const spanText = rawSlice.trim()
        if (spanText.length > 0 && !/^[的与和且及()（）\s]+$/.test(spanText)) {
          unrecognizedSpans.push({
            text: spanText,
            start: clause.index + runStart + leading,
            end: clause.index + offset - trailing
          })
        }
        runStart = null
      }
    }
    if (unrecognizedSpans.length === 0) continue

    const unknownPointCondition = options.spatialPointConditions === true
      && (/[A-Z]\s*\(\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?\s*\)/.test(maskedLeftover)
        || /[A-Z]\s*(?:在|位于)[^，,。；;\n]{0,30}(?:上方|下方)/.test(maskedLeftover))
    const originalClause = clause[0].trim()
    const knownMidpointNames = new Set(
      givens
        .filter((g) => g.kind === "midpoint")
        .map((g) => g.targets[0])
        .filter((n): n is string => Boolean(n))
    )
    const residualCheckText = knownMidpointNames.size === 0
      ? maskedLeftover
      : maskedLeftover.replace(
          new RegExp(`(?:中线\\s*(?:(${POINT_NAME})(${POINT_NAME}))|中点\\s*(${POINT_NAME}))`, "g"),
          (full, m1: string | undefined, m2: string | undefined, m3: string | undefined) => {
            if (m3 && knownMidpointNames.has(canonicalPointName(m3))) return ""
            if (m1 && m2 && (knownMidpointNames.has(canonicalPointName(m1)) || knownMidpointNames.has(canonicalPointName(m2)))) return ""
            return full
          }
        )
    const goalQuestion = /^(?:则|求)[^，,。;；]*=\s*[.。]?$/.test(residualCheckText)
      || (!/['′’]/.test(residualCheckText) && /^(?:[（(]\s*[1-9\d一二三ⅠⅡⅢ]+\s*[)）]\s*)?求\s*二面角\s*[A-Z]-[A-Z]{2}-[A-Z]\s*的(?:余弦|正弦|正切)?值$/.test(residualCheckText))
    if (!goalQuestion && !isGenericShapeDrawInstruction(originalClause) && (/[=⊥∥]|二面角|等边|等长|长度相等|线段相等|边相等|相等|中点|垂直|平行|共面|之比|比值|比例|共线|菱形|圆周|(?<!椭)圆上|母线|底面圆|(?:椭圆|双曲线|抛物线|圆)外|上一点|上的点|上任意一点|(?:点?[A-Z]\s*在\s*平面)|角平分线|中位线|中线|内心|旁心|弦心距|弧长|弧.{0,3}的长|轴截面|展开图|仰角|俯角|坡度|坡角|棱数|(?:内切|外接)球的?(?:半径|表面积|面积)|球的(?:半径|表面积|面积)|渐近线|相切/.test(residualCheckText) || unknownPointCondition)) {
      const classified = classifyUnverifiedResidual(residualCheckText, recognizedEntities)
      unverified.push({
        sourceText: originalClause,
        reason: classified.reason,
        reasonCode: classified.reasonCode,
        unrecognizedSpans,
        ...(recognizedEntities.length > 0 ? { recognizedEntities: [...new Set(recognizedEntities)] } : {})
      })
    }
  }
  givens.sort((left, right) => left.start - right.start)
  return { givens, goals, ...(goalSources.length ? { goalSources } : {}), freeChoices, ...(freeChoiceSources.length ? { freeChoiceSources } : {}), unverified }
}
