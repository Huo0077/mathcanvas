/**
 * 符号圆锥曲线与焦点/离心率义务归约器：将题干中的含参曲线与点在曲线上的隐式条件合并为可核验义务。
 */
import {
  canonicalPointName,
  parseRelationConstraint,
  parseSymbolicConicEquation,
  POINT_NAME_SOURCE,
  solveSymbolicConicContract,
  type SymbolicConicMetricConstraint
} from "@draw/geometry-kernel"
import { type DiagramObligation, type DiagramObligationSet, type ObligationDraft } from "./obligationTypes"
import {
  ellipseAxes,
  hyperbolaAxes,
  parabolaAxis,
  circleFromGeneralEquation,
  signedRadicalOrFraction,
  positiveRadicalOrFraction,
  focusDistance
} from "./obligationParsingHelpers"

const CURVE_NAME_PATTERN = /(椭圆|双曲线|抛物线)/g
const ANY_CURVE_NAME = /椭圆|双曲线|抛物线/g
const FOCUS_COORDINATE = /(?:左|右|上|下)?焦点(?:的?坐标)?(?:为|是|=)\s*(?:[A-Z]\s*)?[（(]\s*(-?[0-9.√]+)\s*[,，]\s*(-?[0-9.√]+)\s*[）)]/
const ECCENTRICITY_VALUE = /离心率\s*e?\s*(?:为|是|=)\s*([0-9.√]+(?:\s*\/\s*[0-9.]+)?)/
const ORIGIN_CENTER = /(?:中心|顶点)[^。；;，,\n]{0,6}?原点/

/**
 * **符号圆锥曲线与参数定义域**（T04）：
 * - 先在常规正则之前扫描带字母参数的圆锥曲线（如 `x²/a²+y²/b²=1 (a>b>0)`、`y²-x²/m²=1(m>0)`），
 *   纯数字圆锥曲线一律留给既有 `DIAGRAM_OBLIGATION_MATCHERS`（零干扰）；
 * - 若同时满足足够几何/代数条件，求解出具体 `conicAxes` 并在 `symbolicConic` 中保留原符号参数、定义域与切点校验证据；
 * - 若欠定（如仅有 `e=√2/2`），保留 `symbolicConic`（`judgeability: "ambiguous"`）并如实落未核验，绝不猜测 `a=2`；
 * - 对非法定义域或矛盾参数，不入 `givens` 并如实落未核验。
 */
const SYMBOLIC_CONIC_PATTERN = /(?:(椭圆|双曲线)\s*(?:([A-Z])\s*[：:]\s*)?)?([xy]\s*(?:\^2|²)(?:\s*\/\s*[A-Za-z0-9_()^²]+)?\s*[+\-−–]\s*[xy]\s*(?:\^2|²)(?:\s*\/\s*[A-Za-z0-9_()^²]+)?\s*=\s*1)(?!\d)/g

export function resolveSymbolicConics(
  givens: DiagramObligation[],
  unverified: DiagramObligationSet["unverified"],
  givenText: string,
  used: Set<number>
): void {
  const consumedRanges: [number, number][] = []
  const markUsed = (from: number, to: number): void => {
    for (let at = Math.max(0, from); at < Math.min(givenText.length, to); at += 1) used.add(at)
  }

  for (const match of givenText.matchAll(SYMBOLIC_CONIC_PATTERN)) {
    const eqText = match[3]!
    const eqOffsetInMatch = match[0].lastIndexOf(eqText)
    const eqStart = match.index + eqOffsetInMatch
    const eqEnd = eqStart + eqText.length
    if (consumedRanges.some(([s, e]) => eqStart < e && eqEnd > s)) continue
    if (Array.from({ length: eqEnd - eqStart }, (_, i) => eqStart + i).some((at) => used.has(at))) continue

    // Fast pre-check via symbolic equation parser; leave purely numeric conics to existing matchers.
    const rawPrecheck = parseSymbolicConicEquation(eqText)
    if (rawPrecheck.ok && rawPrecheck.symbols.length === 0) continue

    const kindHint = match[1]
    const entityLabel = match[2]
    const restAfterEq = givenText.slice(eqEnd)
    const sentenceEndMatch = /[。；;\n]/.exec(restAfterEq)
    const firstSentence = restAfterEq.slice(0, Math.min(sentenceEndMatch?.index ?? 260, 260))
    const hasFirstSentenceClue = /(?:离心率|焦距|长轴|短轴|实轴|虚轴|焦点|渐近线|过点|经过|顶点|准线)/.test(firstSentence)
    let windowEnd = Math.min(givenText.length, eqEnd + firstSentence.length)
    if (!hasFirstSentenceClue && sentenceEndMatch !== null) {
      // Only spill into a second stem sentence when the first sentence gave zero conic parameters,
      // and never cross into numbered subquestions or goal clauses.
      const secondStart = sentenceEndMatch.index + 1
      const hardStopMatch = /(?:[。；;\n]|[（(]\s*[1-9ⅠⅡ]\s*[)）]|[①-⑳]|求证|试?证明|(?<=[，,。；;])\s*求)/.exec(restAfterEq.slice(secondStart))
      const secondEnd = secondStart + Math.min(hardStopMatch?.index ?? 140, 140)
      if (secondEnd <= 260) {
        windowEnd = Math.min(givenText.length, eqEnd + secondEnd)
      }
    }
    const windowText = givenText.slice(eqEnd, windowEnd)

    const domainStrings: string[] = []
    let domainSpan: { text: string; start: number; end: number; operators: string[]; variables: string[] } | null = null
    const domainParenMatch = /^\s*[（(]\s*([^）)]+)\s*[）)]/.exec(windowText)
    if (domainParenMatch !== null) {
      const innerRaw = domainParenMatch[1]!
      const trimmedInner = innerRaw.trim()
      try {
        const parsedRel = parseRelationConstraint(trimmedInner)
        const innerOffset = domainParenMatch[0].indexOf(trimmedInner)
        const dStart = eqEnd + domainParenMatch.index + innerOffset
        const dEnd = dStart + trimmedInner.length
        domainStrings.push(trimmedInner)
        domainSpan = {
          text: trimmedInner,
          start: dStart,
          end: dEnd,
          operators: parsedRel.operators,
          variables: parsedRel.variables
        }
      } catch {
        // Parenthetical was not a domain relation (e.g. prose clarification).
      }
    }

    const spec = parseSymbolicConicEquation(eqText, domainStrings)
    if (!spec.ok) {
      if (rawPrecheck.ok) {
        // Equation syntax was valid symbolic conic, but domain constraint was invalid (e.g. a<=0).
        markUsed(eqStart, domainSpan ? Math.max(eqEnd, domainSpan.end) : eqEnd)
        consumedRanges.push([eqStart, eqEnd])
        unverified.push({
          sourceText: givenText.slice(eqStart, domainSpan?.end ?? eqEnd),
          reason: spec.error,
          reasonCode: "invalid_symbolic_domain"
        })
      }
      continue
    }
    if (kindHint === "椭圆" && spec.kind !== "ellipse") {
      markUsed(match.index, eqEnd)
      unverified.push({ sourceText: eqText, reason: "题面说是椭圆，但方程平方项符号不一致，未核验。" })
      continue
    }
    if (kindHint === "双曲线" && spec.kind !== "hyperbola") {
      markUsed(match.index, eqEnd)
      unverified.push({ sourceText: eqText, reason: "题面说是双曲线，但方程平方项同号，未核验。" })
      continue
    }

    const metrics: SymbolicConicMetricConstraint[] = []
    const metricSpans: [number, number][] = []

    const eccMatch = /离心率\s*e?\s*(?:为|是|=|＝)?\s*([0-9.√]+(?:\s*\/\s*[0-9.]+)?)/.exec(windowText)
    if (eccMatch !== null) {
      const eccVal = positiveRadicalOrFraction(eccMatch[1]!)
      if (eccVal !== null) {
        metrics.push({ kind: "eccentricity", value: eccVal })
        metricSpans.push([eqEnd + eccMatch.index, eqEnd + eccMatch.index + eccMatch[0].length])
      }
    }

    const metricMatchers: { pattern: RegExp; kind: Extract<SymbolicConicMetricConstraint["kind"], "majorAxisLength" | "minorAxisLength" | "realAxisLength" | "imaginaryAxisLength" | "focalLength"> }[] = [
      { pattern: /长轴长?\s*(?:为|是|=|＝)?\s*([0-9.√]+(?:\s*\/\s*[0-9.]+)?)/, kind: "majorAxisLength" },
      { pattern: /短轴长?\s*(?:为|是|=|＝)?\s*([0-9.√]+(?:\s*\/\s*[0-9.]+)?)/, kind: "minorAxisLength" },
      { pattern: /实轴长?\s*(?:为|是|=|＝)?\s*([0-9.√]+(?:\s*\/\s*[0-9.]+)?)/, kind: "realAxisLength" },
      { pattern: /虚轴长?\s*(?:为|是|=|＝)?\s*([0-9.√]+(?:\s*\/\s*[0-9.]+)?)/, kind: "imaginaryAxisLength" },
      { pattern: /焦距\s*(?:为|是|=|＝)?\s*([0-9.√]+(?:\s*\/\s*[0-9.]+)?)/, kind: "focalLength" }
    ]
    for (const { pattern, kind } of metricMatchers) {
      const m = pattern.exec(windowText)
      if (m === null) continue
      const val = positiveRadicalOrFraction(m[1]!)
      if (val !== null) {
        metrics.push({ kind, value: val })
        metricSpans.push([eqEnd + m.index, eqEnd + m.index + m[0].length])
      }
    }
    const focalSegMatch = /\|\s*F[₁1]\s*F[₂2]\s*\|\s*=\s*([0-9.√]+(?:\s*\/\s*[0-9.]+)?)/.exec(windowText)
    if (focalSegMatch !== null) {
      const val = positiveRadicalOrFraction(focalSegMatch[1]!)
      if (val !== null) {
        metrics.push({ kind: "focalLength", value: val })
      }
    }
    // Extract passing points in window for symbolic ellipse/hyperbola (JT-P05, JT-P06)
    const extraSymbolicObls: { obligation: ObligationDraft; start: number; end: number }[] = []
    const namedOnConicRe = new RegExp(`(${POINT_NAME_SOURCE})\\s*\\(\\s*([^(),\\n]+?)\\s*,\\s*([^()\\n]+?)\\s*\\)\\s*(?:是|为|在)\\s*(?:(?:椭圆|双曲线|曲线)\\s*)?(?:${entityLabel ?? "[A-Z]"}\\s*)?上(?:一点|的点)?`, "g")
    for (const pm of windowText.matchAll(namedOnConicRe)) {
      const xVal = signedRadicalOrFraction(pm[2]!)
      const yVal = signedRadicalOrFraction(pm[3]!)
      if (xVal !== null && yVal !== null) {
        metrics.push({ kind: "pointOnCurve", x: xVal, y: yVal })
        const absStart = eqEnd + (pm.index ?? 0)
        const absEnd = absStart + pm[0].length
        metricSpans.push([absStart, absEnd])
        const ptLabel = canonicalPointName(pm[1]!)
        extraSymbolicObls.push({
          obligation: { kind: "pointOnConic", targets: [ptLabel], conicKind: spec.kind, ...(entityLabel ? { entityLabel } : {}) },
          start: absStart,
          end: absEnd
        })
        extraSymbolicObls.push({
          obligation: { kind: "pointCoordinate", targets: [ptLabel], coordinate: { x: xVal, y: yVal, z: 0 } },
          start: absStart,
          end: absEnd
        })
      }
    }
    const anonPassRe = /(?:过|经过)\s*(?:点\s*)?\(\s*([^(),\n]+?)\s*,\s*([^()\n]+?)\s*\)(?:\s*(?:和|与)\s*(?:点\s*)?\(\s*([^(),\n]+?)\s*,\s*([^()\n]+?)\s*\))?/g
    for (const pm of windowText.matchAll(anonPassRe)) {
      const x1 = signedRadicalOrFraction(pm[1]!)
      const y1 = signedRadicalOrFraction(pm[2]!)
      if (x1 !== null && y1 !== null) metrics.push({ kind: "pointOnCurve", x: x1, y: y1 })
      if (pm[3] !== undefined && pm[4] !== undefined) {
        const x2 = signedRadicalOrFraction(pm[3]!)
        const y2 = signedRadicalOrFraction(pm[4]!)
        if (x2 !== null && y2 !== null) metrics.push({ kind: "pointOnCurve", x: x2, y: y2 })
      }
      const absStart = eqEnd + (pm.index ?? 0)
      metricSpans.push([absStart, absStart + pm[0].length])
    }

    const tangentCircleMatch = /渐近线[^。；;\n]{0,40}?圆\s*(?:[A-Z]\s*[：:]\s*)?(x\s*(?:\^2|²)\s*\+\s*y\s*(?:\^2|²)([^=，。；;\n]*)=\s*(-?\d+(?:\.\d+)?))[^，。；;\n]{0,16}?相切/.exec(windowText)
    if (tangentCircleMatch !== null) {
      const circleObligation = circleFromGeneralEquation(tangentCircleMatch[2] ?? "", Number(tangentCircleMatch[3]))
      if (circleObligation?.conic?.kind === "circle") {
        metrics.push({
          kind: "asymptoteTangentCircle",
          circle: {
            centerX: circleObligation.conic.centerX,
            centerY: circleObligation.conic.centerY,
            radius: circleObligation.conic.radius
          }
        })
        const bridgeStart = eqEnd + tangentCircleMatch.index
        const circleEqOffset = tangentCircleMatch[0].indexOf(tangentCircleMatch[1]!)
        const circleEqStart = bridgeStart + circleEqOffset
        const circleEqEnd = circleEqStart + tangentCircleMatch[1]!.length
        const bridgeEnd = bridgeStart + tangentCircleMatch[0].length
        // Mark tangency wording used, leaving the circle equation itself for the circle conicAxes matcher.
        metricSpans.push([bridgeStart, circleEqStart], [circleEqEnd, bridgeEnd])
      }
    }

    const resolution = solveSymbolicConicContract(spec, metrics, domainStrings)
    markUsed(eqStart, eqEnd)
    if (domainSpan !== null) markUsed(domainSpan.start, domainSpan.end)
    for (const [mStart, mEnd] of metricSpans) markUsed(mStart, mEnd)
    consumedRanges.push([eqStart, eqEnd])

    if (resolution.status === "invalid") {
      unverified.push({
        sourceText: eqText,
        reason: resolution.reason,
        reasonCode: "symbolic_conic_invalid"
      })
      continue
    }

    if (domainSpan !== null) {
      givens.push({
        kind: "parameterDomain",
        sourceText: domainSpan.text,
        start: domainSpan.start,
        end: domainSpan.end,
        targets: [],
        domain: {
          expression: domainSpan.text,
          operators: domainSpan.operators,
          variables: domainSpan.variables,
          ...(entityLabel === undefined ? {} : { entityLabel }),
          conicKind: spec.kind
        }
      })
    }

    if (resolution.status === "solved") {
      givens.push({
        kind: "conicAxes",
        sourceText: eqText,
        start: eqStart,
        end: eqEnd,
        targets: [],
        conic: resolution.conic,
        symbolicConic: {
          kind: resolution.kind,
          ...(entityLabel === undefined ? {} : { entityLabel }),
          equation: eqText,
          axis: spec.resolvedAxis,
          status: "solved",
          domains: resolution.domains,
          parameters: resolution.parameterValues,
          ...(resolution.asymptotes.length > 0 ? { asymptotes: resolution.asymptotes } : {}),
          ...(resolution.independentCheck.tangencyPoints ? { tangencyPoints: resolution.independentCheck.tangencyPoints } : {})
        }
      })
      for (const extra of extraSymbolicObls) {
        givens.push({
          ...extra.obligation,
          sourceText: givenText.slice(extra.start, extra.end),
          start: extra.start,
          end: extra.end
        })
      }
    } else {
      givens.push({
        kind: "symbolicConic",
        sourceText: eqText,
        start: eqStart,
        end: eqEnd,
        targets: [],
        symbolicConic: {
          kind: resolution.kind,
          ...(entityLabel === undefined ? {} : { entityLabel }),
          equation: eqText,
          axis: resolution.axis,
          status: "underdetermined",
          domains: resolution.domains
        }
      })
      unverified.push({ sourceText: eqText, reason: resolution.reason })
    }
  }
}

export function resolveFocusEccentricity(
  givens: DiagramObligation[],
  unverified: DiagramObligationSet["unverified"],
  givenText: string,
  used: Set<number>
): void {
  /** 同一个从句里只处理第一次出现的曲线名（`椭圆与双曲线交于…` 这种今天不硬解）。 */
  const handledEnds: number[] = []
  for (const match of givenText.matchAll(CURVE_NAME_PATTERN)) {
    const start = match.index
    const name = match[1]!
    if (handledEnds.some((end) => start < end)) continue
    const tail = givenText.slice(start)
    const delimiter = /[。；;\n]/.exec(tail)
    const nextName = [...tail.slice(1).matchAll(ANY_CURVE_NAME)][0]
    const end = start + Math.min(delimiter?.index ?? tail.length, nextName === undefined ? tail.length : (nextName.index ?? tail.length) + 1, 120)
    handledEnds.push(end)
    const window = givenText.slice(start, end)
    /**
     * 已经有方程覆盖这条曲线时**不重复读**：`双曲线C：x²/4−y²/16=1，其右焦点为(2√5,0)…`
     * 那句里参数是方程的注脚，再从参数推一遍会得到**第二条**同义义务。
     */
    if (givens.some((entry) => (entry.kind === "conicAxes" || entry.kind === "symbolicConic") && (entry.start ?? -1) >= start && (entry.start ?? -1) < end)) continue
    if (/(?:[xy](?:\^2|²)[^。；\n=]{0,24}[xy](?:\^2|²)[^。；\n=]{0,16}=\s*[-+*/0-9√.]+|(?:y|x)(?:\^2|²)\s*=\s*[-+*/0-9√.]+\s*[xy])/.test(window)) continue
    const symmetricFociRe = new RegExp(`左[、,]?右焦点(?:分别)?(?:为|是)\\s*(${POINT_NAME_SOURCE})\\s*\\(\\s*([^(),\\n]+?)\\s*,\\s*([^()\\n]+?)\\s*\\)[，,、]?\\s*(${POINT_NAME_SOURCE})\\s*\\(\\s*([^(),\\n]+?)\\s*,\\s*([^()\\n]+?)\\s*\\)`)
    const symFoci = symmetricFociRe.exec(window)
    const eccentricity = ECCENTRICITY_VALUE.exec(window)
    if (symFoci !== null && eccentricity !== null) {
      const x1 = signedRadicalOrFraction(symFoci[2]!)
      const y1 = signedRadicalOrFraction(symFoci[3]!)
      const x2 = signedRadicalOrFraction(symFoci[5]!)
      const y2 = signedRadicalOrFraction(symFoci[6]!)
      const eccVal = positiveRadicalOrFraction(eccentricity[1]!)
      if (x1 !== null && y1 !== null && x2 !== null && y2 !== null && eccVal !== null
        && Math.abs(x1 + x2) < 1e-9 && Math.abs(y1 + y2) < 1e-9) {
        const dist = Math.hypot(x2 - x1, y2 - y1) / 2
        const axis: "x" | "y" = Math.abs(y1) < 1e-9 ? "x" : "y"
        const draft = (() => {
          if (name === "椭圆" && eccVal > 0 && eccVal < 1) {
            const a = dist / eccVal
            const b2 = a * a - dist * dist
            return b2 > 0 ? (axis === "x" ? ellipseAxes(a * a, b2) : ellipseAxes(b2, a * a)) : null
          }
          if (name === "双曲线" && eccVal > 1) {
            const a = dist / eccVal
            const b2 = dist * dist - a * a
            return b2 > 0 ? hyperbolaAxes(a * a, b2, axis) : null
          }
          return null
        })()
        if (draft !== null) {
          givens.push({ ...draft, sourceText: window.trim(), start, end })
          const f1Name = canonicalPointName(symFoci[1]!)
          const f2Name = canonicalPointName(symFoci[4]!)
          givens.push({ kind: "pointCoordinate", targets: [f1Name], coordinate: { x: x1, y: y1, z: 0 }, sourceText: symFoci[0], start: start + symFoci.index, end: start + symFoci.index + symFoci[0].length })
          givens.push({ kind: "pointCoordinate", targets: [f2Name], coordinate: { x: x2, y: y2, z: 0 }, sourceText: symFoci[0], start: start + symFoci.index, end: start + symFoci.index + symFoci[0].length })
          for (const span of [symFoci, eccentricity]) {
            for (let offset = span.index; offset < span.index + span[0].length; offset += 1) used.add(start + offset)
          }
          continue
        }
      }
    }
    const focus = FOCUS_COORDINATE.exec(window)
    if (focus === null && eccentricity === null) continue
    const report = (reason: string): void => {
      unverified.push({ sourceText: window.trim(), reason })
    }
    if (ORIGIN_CENTER.exec(window) === null) {
      report("题面给了焦点 / 离心率，但**没有说中心（顶点）在原点** —— 曲线摆在哪儿定不下来，不推方程，未核验。")
      continue
    }
    if (focus === null) {
      report("只给了离心率：离心率只管**形状**（两个半轴的比例），定不出大小 —— 还需要一个焦点坐标才解得出 `a`、`b`，未核验。")
      continue
    }
    const horizontal = focusDistance(focus[1]!)
    const vertical = focusDistance(focus[2]!)
    if ((horizontal === null && vertical === null) || (horizontal !== null && vertical !== null)) {
      report("这个焦点坐标读不出「到中心的距离」，未核验。")
      continue
    }
    const axis: "x" | "y" = horizontal === null ? "y" : "x"
    const distance = (horizontal ?? vertical)!
    if (distance <= 0) {
      report("焦点与中心重合（距离为 0），这不是一个能画出来的椭圆 / 双曲线 / 抛物线，未核验。")
      continue
    }
    const eccentricityNumber = eccentricity === null ? null : positiveRadicalOrFraction(eccentricity[1]!)
    if (eccentricity !== null && eccentricityNumber === null) {
      report("这个离心率的数值读不出来，未核验。")
      continue
    }
    const draft = ((): Pick<DiagramObligation, "kind" | "targets" | "conic"> | null => {
      if (name === "抛物线") {
        if (eccentricityNumber !== null && Math.abs(eccentricityNumber - 1) > 1e-9) return null
        // `parabolaAxis` 收的是 `2p`，而焦点到顶点是 `p/2` ⇒ 系数 = 4c（见 `parabolaAxis` 的注释）。
        return parabolaAxis(4 * distance, axis)
      }
      if (eccentricityNumber === null) return null
      if (name === "椭圆") {
        if (!(eccentricityNumber > 0 && eccentricityNumber < 1)) return null
        const semiMajor = distance / eccentricityNumber
        const semiMinorSquared = semiMajor * semiMajor - distance * distance
        if (!(semiMinorSquared > 0)) return null
        const semiMajorSquared = semiMajor * semiMajor
        return axis === "x" ? ellipseAxes(semiMajorSquared, semiMinorSquared) : ellipseAxes(semiMinorSquared, semiMajorSquared)
      }
      if (!(eccentricityNumber > 1)) return null
      const semiTransverse = distance / eccentricityNumber
      const semiConjugateSquared = distance * distance - semiTransverse * semiTransverse
      if (!(semiConjugateSquared > 0)) return null
      return hyperbolaAxes(semiTransverse * semiTransverse, semiConjugateSquared, axis)
    })()
    if (draft === null) {
      report(eccentricityNumber === null
        ? `只给了焦点坐标：${name}的半轴还差离心率才能定下来，未核验。`
        : `这组焦点与离心率解不出一个${name}（离心率与曲线种类矛盾，或半轴不成实轴），不猜，未核验。`)
      continue
    }
    givens.push({ ...draft, sourceText: window.trim(), start, end })
    /**
     * 把读过的两段标成"已用"：`离心率 e=√5` 里那个 `=` 否则会被残留扫描器当成
     * 一条没读出来的条件，同一句在报告里出现两次。
     */
    for (const span of [focus, eccentricity]) {
      if (span === null) continue
      for (let offset = span.index; offset < span.index + span[0].length; offset += 1) used.add(start + offset)
    }
  }
}
