/**
 * 几何与高等数学精确度量查询处理器（query_measurement）：向模型返回内核实测距离、角度、二面角、面积、体积与微积分/线代/概率精确结果。
 */
import { type Vector3 } from "@draw/dsl"
import {
  analyzeDefiniteIntegral1D,
  analyzeDoubleIntegral,
  analyzeDualCurve1D,
  analyzeExtrema1D,
  analyzeFourierSeries,
  analyzeLagrange2D,
  analyzeLimit1D,
  analyzeLinearTransform2D,
  analyzeParametricCurve2D,
  analyzePhasePlane2D,
  analyzePolarCurve2D,
  analyzeProbabilityDistribution,
  analyzeSurface3D,
  analyzeTangentAndDerivative1D,
  analyzeTaylorSeries,
  compileScalarField1D,
  compileScalarField2D,
  computeTangentPlane3D,
  dihedralAngleDetail3,
  distanceVector3,
  evaluateDivCurlProbe,
  findRoots1D,
  formatLimitValue,
  integrateDefinite1D,
  lineAngleDetail3,
  linePlaneAngleDetail3,
  planeFromPoints,
  solveOde1DIvp,
  type DistributionKind,
  type DoubleIntegralOrder,
  type FourierWaveformKind,
  type LimitTarget1D
} from "@draw/geometry-kernel"
import { type DsActionRawResult } from "./dsActionSchemas"
import { type DsActionDispatchArgs, type DsActionSessionContext } from "./dsSessionContext"
import { asString, asFiniteNumber, asStringList } from "./dsEquationParsers"
import { computeCircumsphereFromVerts, hostVerticesOfAction } from "./dsSolidGeometryHelpers"

export function handleQueryMeasurement(
  ctx: DsActionSessionContext,
  args: DsActionDispatchArgs
): DsActionRawResult | null {
  const {
    getTargetCanvas,
    readP2,
    readP3,
    readL2,
    readC2,
    failRepairable,
    failBlocked
  } = ctx
  const { name, input, snap, branchHint } = args

  if (name === "query_measurement") {
    const rawMetric = asString(input.metric)
    const metric = rawMetric === "positions" || rawMetric === "coords" ? "position" : rawMetric
    if (!metric) {
      return failRepairable(name, "missing_required_parameter", "query_measurement requires metric (distance | position)")
    }
    const resolveSphereCenter3 = (targetId: string, branchOpt?: string): Vector3 | undefined => {
      const curDoc = getTargetCanvas(branchOpt).currentDocument()
      for (const prim of curDoc.primitives) {
        if (prim.type === "sphere" && (prim.label === targetId || prim.id === targetId)) {
          return prim.center
        }
      }
      const actions = getTargetCanvas(branchOpt).snapshot().actions
      for (let i = actions.length - 1; i >= 0; i -= 1) {
        const act = actions[i]!
        const inp = act.inputs as Record<string, unknown> | undefined
        if (inp?.alias !== targetId && inp?.label !== targetId) continue
        if (act.actionId === "solid.create_sphere" && inp?.center && typeof (inp.center as Vector3).x === "number") {
          return inp.center as Vector3
        }
        if (act.actionId === "derived.create_circumsphere") {
          const hostRef = (inp?.solidId as { alias?: string } | undefined)?.alias
          const hostAct = hostRef ? actions.find((a) => (a.inputs as Record<string, unknown> | undefined)?.alias === hostRef) : undefined
          const circ = computeCircumsphereFromVerts(hostVerticesOfAction(hostAct))
          if (circ) return circ.center
        }
      }
      return undefined
    }
    if (metric === "distance") {
      const targets = asStringList(input.targets)
      if (!targets || targets.length !== 2) {
        return failRepairable(name, "missing_required_parameter", "distance query requires exactly two named targets")
      }
      const [tA, tB] = [targets[0]!, targets[1]!]
      const p3A = readP3(tA, branchHint) ?? resolveSphereCenter3(tA, branchHint)
      const p3B = readP3(tB, branchHint) ?? resolveSphereCenter3(tB, branchHint)
      if (p3A && p3B) {
        return {
          ok: true,
          status: "accepted",
          action: name,
          stateChanged: false,
          candidateHash: snap.candidateHash,
          stepIndex: snap.stepIndex,
          primitiveCount: snap.primitiveCount,
          measurement: {
            metric: "distance",
            value: distanceVector3(p3A, p3B),
            sourceEntityIds: [tA, tB]
          }
        }
      }
      const p2A = readP2(tA, branchHint) ?? (() => { const c = readC2(tA, branchHint); return c?.type === "circle" ? c.center : undefined })()
      const p2B = readP2(tB, branchHint) ?? (() => { const c = readC2(tB, branchHint); return c?.type === "circle" ? c.center : undefined })()
      if (p2A && p2B) {
        return {
          ok: true,
          status: "accepted",
          action: name,
          stateChanged: false,
          candidateHash: snap.candidateHash,
          stepIndex: snap.stepIndex,
          primitiveCount: snap.primitiveCount,
          measurement: {
            metric: "distance",
            value: Math.hypot(p2B.x - p2A.x, p2B.y - p2A.y),
            sourceEntityIds: [tA, tB]
          }
        }
      }
      const lineA = !p2A ? readL2(tA, branchHint) : undefined
      const lineB = !p2B ? readL2(tB, branchHint) : undefined
      const ptForLine = p2A ?? p2B
      const lineForDist = lineB ?? lineA
      if (ptForLine && lineForDist) {
        const dx = lineForDist.b.x - lineForDist.a.x
        const dy = lineForDist.b.y - lineForDist.a.y
        const len = Math.hypot(dx, dy)
        if (len > 1e-12) {
          const dist = Math.abs(dy * ptForLine.x - dx * ptForLine.y + lineForDist.b.x * lineForDist.a.y - lineForDist.b.y * lineForDist.a.x) / len
          return {
            ok: true,
            status: "accepted",
            action: name,
            stateChanged: false,
            candidateHash: snap.candidateHash,
            stepIndex: snap.stepIndex,
            primitiveCount: snap.primitiveCount,
            measurement: {
              metric: "distance",
              value: dist,
              sourceEntityIds: [tA, tB]
            }
          }
        }
      }
      return failRepairable(name, "undeclared_entity_ref", `point(s) not currently materialized: ${targets.join(", ")}`)
    }
    if (metric === "position" || metric === "coordinates") {
      const target = asString(input.target) ?? asStringList(input.targets)?.[0] ?? null
      if (!target) {
        return failRepairable(name, "missing_required_parameter", "position query requires target entity name")
      }
      const p3 = readP3(target, branchHint) ?? resolveSphereCenter3(target, branchHint)
      if (p3) {
        return {
          ok: true,
          status: "accepted",
          action: name,
          stateChanged: false,
          entity: target,
          candidateHash: snap.candidateHash,
          stepIndex: snap.stepIndex,
          primitiveCount: snap.primitiveCount,
          measurement: { metric: "position", value: p3, sourceEntityIds: [target] }
        }
      }
      const p2 = readP2(target, branchHint)
      if (p2) {
        return {
          ok: true,
          status: "accepted",
          action: name,
          stateChanged: false,
          entity: target,
          position: p2,
          candidateHash: snap.candidateHash,
          stepIndex: snap.stepIndex,
          primitiveCount: snap.primitiveCount,
          measurement: { metric: "position", value: p2, sourceEntityIds: [target] }
        }
      }
      return failRepairable(name, "undeclared_entity_ref", `point "${target}" is not currently materialized`)
    }
    if (metric === "area") {
      const targets = asStringList(input.targets)
      if (!targets || targets.length !== 3) {
        return failRepairable(name, "missing_required_parameter", "area query requires exactly three named triangle vertices")
      }
      const [tA, tB, tC] = [targets[0]!, targets[1]!, targets[2]!]
      const p3 = targets.map((t) => readP3(t, branchHint))
      if (p3[0] && p3[1] && p3[2]) {
        const ab = { x: p3[1].x - p3[0].x, y: p3[1].y - p3[0].y, z: p3[1].z - p3[0].z }
        const ac = { x: p3[2].x - p3[0].x, y: p3[2].y - p3[0].y, z: p3[2].z - p3[0].z }
        const cx = ab.y * ac.z - ab.z * ac.y
        const cy = ab.z * ac.x - ab.x * ac.z
        const cz = ab.x * ac.y - ab.y * ac.x
        return {
          ok: true,
          status: "accepted",
          action: name,
          stateChanged: false,
          candidateHash: snap.candidateHash,
          stepIndex: snap.stepIndex,
          primitiveCount: snap.primitiveCount,
          measurement: { metric: "area", value: 0.5 * Math.hypot(cx, cy, cz), sourceEntityIds: [tA, tB, tC] }
        }
      }
      const p2 = targets.map((t) => readP2(t, branchHint))
      if (p2[0] && p2[1] && p2[2]) {
        const area = 0.5 * Math.abs((p2[1].x - p2[0].x) * (p2[2].y - p2[0].y) - (p2[2].x - p2[0].x) * (p2[1].y - p2[0].y))
        return {
          ok: true,
          status: "accepted",
          action: name,
          stateChanged: false,
          candidateHash: snap.candidateHash,
          stepIndex: snap.stepIndex,
          primitiveCount: snap.primitiveCount,
          measurement: { metric: "area", value: area, sourceEntityIds: [tA, tB, tC] }
        }
      }
      return failRepairable(name, "undeclared_entity_ref", `point(s) not currently materialized: ${targets.join(", ")}`)
    }
    if (metric === "line_plane_angle") {
      const targets = asStringList(input.targets)
      if (!targets || targets.length !== 5) {
        return failRepairable(name, "missing_required_parameter", "line_plane_angle query requires exactly 5 point names [L1, L2, P1, P2, P3]")
      }
      const pts = targets.map((t) => readP3(t, branchHint) ?? resolveSphereCenter3(t, branchHint))
      if (!pts.every((p): p is Vector3 => p !== undefined)) {
        return failRepairable(name, "undeclared_entity_ref", `point(s) not currently materialized: ${targets.join(", ")}`)
      }
      const plane = planeFromPoints(pts[2]!, pts[3]!, pts[4]!)
      const detail = plane ? linePlaneAngleDetail3(pts[0]!, pts[1]!, plane) : null
      if (!detail) {
        return failBlocked(name, "degenerate_geometry", "line_plane_angle requires non-degenerate line endpoints and 3 non-collinear plane points")
      }
      return {
        ok: true,
        status: "accepted",
        action: name,
        stateChanged: false,
        candidateHash: snap.candidateHash,
        stepIndex: snap.stepIndex,
        primitiveCount: snap.primitiveCount,
        measurement: {
          metric: "line_plane_angle",
          value: detail.radians,
          radians: detail.radians,
          degrees: detail.degrees,
          sin: detail.sin,
          cos: detail.cos,
          relation: detail.relation,
          sourceEntityIds: targets
        }
      }
    }
    if (metric === "line_angle") {
      const targets = asStringList(input.targets)
      if (!targets || targets.length !== 4) {
        return failRepairable(name, "missing_required_parameter", "line_angle query requires exactly 4 point names [A, B, C, D] for lines AB and CD")
      }
      const pts = targets.map((t) => readP3(t, branchHint) ?? resolveSphereCenter3(t, branchHint))
      if (!pts.every((p): p is Vector3 => p !== undefined)) {
        return failRepairable(name, "undeclared_entity_ref", `point(s) not currently materialized: ${targets.join(", ")}`)
      }
      const detail = lineAngleDetail3(pts[0]!, pts[1]!, pts[2]!, pts[3]!)
      if (!detail) {
        return failBlocked(name, "degenerate_geometry", "line_angle requires two non-degenerate spatial lines")
      }
      return {
        ok: true,
        status: "accepted",
        action: name,
        stateChanged: false,
        candidateHash: snap.candidateHash,
        stepIndex: snap.stepIndex,
        primitiveCount: snap.primitiveCount,
        measurement: {
          metric: "line_angle",
          value: detail.radians,
          radians: detail.radians,
          degrees: detail.degrees,
          sin: detail.sin,
          cos: detail.cos,
          relation: detail.relation,
          skewDistance: detail.skewDistance,
          sourceEntityIds: targets
        }
      }
    }
    if (metric === "dihedral_angle") {
      const targets = asStringList(input.targets)
      if (!targets || targets.length !== 4) {
        return failRepairable(name, "missing_required_parameter", "dihedral_angle query requires exactly 4 point names [P, A, B, Q] for dihedral P-AB-Q")
      }
      const pts = targets.map((t) => readP3(t, branchHint) ?? resolveSphereCenter3(t, branchHint))
      if (!pts.every((p): p is Vector3 => p !== undefined)) {
        return failRepairable(name, "undeclared_entity_ref", `point(s) not currently materialized: ${targets.join(", ")}`)
      }
      const detail = dihedralAngleDetail3([pts[1]!, pts[2]!, pts[0]!], [pts[1]!, pts[2]!, pts[3]!], pts[1]!, pts[2]!)
      if (!detail) {
        return failBlocked(name, "degenerate_geometry", "dihedral_angle requires a non-degenerate hinge AB and two off-hinge points P, Q")
      }
      const radians = (detail.interiorDegrees * Math.PI) / 180
      return {
        ok: true,
        status: "accepted",
        action: name,
        stateChanged: false,
        candidateHash: snap.candidateHash,
        stepIndex: snap.stepIndex,
        primitiveCount: snap.primitiveCount,
        measurement: {
          metric: "dihedral_angle",
          value: radians,
          radians,
          degrees: detail.interiorDegrees,
          exteriorDegrees: detail.exteriorDegrees,
          sin: Math.sin(radians),
          cos: Math.cos(radians),
          sourceEntityIds: targets
        }
      }
    }
    const okMeasurement = (payload: Record<string, unknown>): DsActionRawResult => {
      ctx.flags.sawHigherMathQuery = true
      return {
        ok: true,
        status: "accepted",
        action: name,
        stateChanged: false,
        candidateHash: snap.candidateHash,
        stepIndex: snap.stepIndex,
        primitiveCount: snap.primitiveCount,
        measurement: payload
      }
    }
    const readPair = (raw: unknown, defA: number, defB: number): [number, number] => {
      if (Array.isArray(raw) && raw.length >= 2) {
        const a = asFiniteNumber(raw[0])
        const b = asFiniteNumber(raw[1])
        if (a !== null && b !== null && a !== b) return a < b ? [a, b] : [b, a]
      }
      return [defA, defB]
    }
    const readBox2D = (raw: unknown, defRange = 4) => {
      if (Array.isArray(raw) && raw.length >= 4) {
        const xMin = asFiniteNumber(raw[0])
        const xMax = asFiniteNumber(raw[1])
        const yMin = asFiniteNumber(raw[2])
        const yMax = asFiniteNumber(raw[3])
        if (xMin !== null && xMax !== null && yMin !== null && yMax !== null && xMin < xMax && yMin < yMax) {
          return { xMin, xMax, yMin, yMax }
        }
      }
      return { xMin: -defRange, xMax: defRange, yMin: -defRange, yMax: defRange }
    }
    if (metric === "calculus_1d") {
      const expr = asString(input.expression)
      if (!expr) return failRepairable(name, "missing_required_parameter", "calculus_1d requires expression (e.g. 'x^3 - 3*x')")
      try {
        const domain = readPair(input.domain, -4, 4)
        const analysis = analyzeExtrema1D(expr, domain)
        const f = compileScalarField1D(expr)
        const definiteIntegral = integrateDefinite1D(analysis.normalizedExpression, domain[0], domain[1])
        const integralDetail = analyzeDefiniteIntegral1D(f, domain)
        const roots = findRoots1D(f, domain)
        const x0 = asFiniteNumber(input.x0)
        const tanAnalysis = analyzeTangentAndDerivative1D(expr, f, x0 ?? 0)
        let atX0: Record<string, unknown> | undefined
        if (x0 !== null) {
          atX0 = {
            x0,
            y0: tanAnalysis.y0,
            derivative: tanAnalysis.slope,
            secondDerivative: tanAnalysis.secondDerivative,
            curvature: tanAnalysis.curvature,
            curvatureRadius: tanAnalysis.curvatureRadius,
            tangentIntercept: tanAnalysis.y0 - tanAnalysis.slope * x0,
            tangentEquation: tanAnalysis.tangentEquation,
            normalEquation: tanAnalysis.normalEquation
          }
        }
        const rawLimitAt = asString(input.limitAt)
        let limitResult: Record<string, unknown> | undefined
        if (rawLimitAt !== null) {
          const cleanedLim = rawLimitAt.trim().toLowerCase()
          const target: LimitTarget1D = cleanedLim === "+inf" || cleanedLim === "inf" || cleanedLim === "+∞" || cleanedLim === "∞"
            ? { kind: "pos_inf" }
            : cleanedLim === "-inf" || cleanedLim === "-∞" || cleanedLim === "−∞"
              ? { kind: "neg_inf" }
              : { kind: "point", x0: Number.isFinite(Number(cleanedLim)) ? Number(cleanedLim) : 0 }
          const lim = analyzeLimit1D(f, target)
          limitResult = {
            target: lim.target,
            overallLimit: formatLimitValue(lim.overallLimit),
            ...(lim.leftLimit ? { leftLimit: formatLimitValue(lim.leftLimit) } : {}),
            ...(lim.rightLimit ? { rightLimit: formatLimitValue(lim.rightLimit) } : {}),
            ...(lim.valueAtPoint !== undefined ? { valueAtPoint: lim.valueAtPoint } : {}),
            ...(lim.continuity ? { continuity: lim.continuity } : {}),
            summary: lim.summary
          }
        }
        const compareExpr = asString(input.compareExpression)
        let dualCurve: Record<string, unknown> | undefined
        if (compareExpr) {
          const dual = analyzeDualCurve1D(f, compareExpr, domain)
          dualCurve = {
            gExpression: dual.gExpression,
            intersections: dual.intersections,
            areaBetween: dual.areaBetween,
            signedDiffIntegral: dual.signedDiffIntegral
          }
        }
        return okMeasurement({
          metric: "calculus_1d",
          normalizedExpression: analysis.normalizedExpression,
          symbolicDerivative: tanAnalysis.symbolicDerivativePretty,
          domain,
          definiteIntegral,
          absoluteArea: integralDetail.absoluteArea,
          averageValue: integralDetail.averageValue,
          arcLength: integralDetail.arcLength,
          revolutionVolumeX: integralDetail.revolutionVolumeX,
          roots,
          globalMax: analysis.globalMax,
          globalMin: analysis.globalMin,
          extrema: analysis.extrema,
          inflections: analysis.inflections,
          asymptotes: analysis.asymptotes,
          ...(atX0 ? { atX0 } : {}),
          ...(limitResult ? { limit: limitResult } : {}),
          ...(dualCurve ? { dualCurve } : {})
        })
      } catch (err) {
        return failRepairable(name, "invalid_expression", err instanceof Error ? err.message : "invalid calculus_1d expression")
      }
    }
    if (metric === "parametric_polar") {
      const rExpr = asString(input.rExpr)
      const xExpr = asString(input.xExpr)
      const yExpr = asString(input.yExpr)
      const mode = asString(input.curveMode) ?? (rExpr ? "polar" : "parametric")
      try {
        if (mode === "polar") {
          const exprR = rExpr ?? asString(input.expression)
          if (!exprR) {
            return failRepairable(name, "missing_required_parameter", "parametric_polar(polar) requires rExpr (e.g. '1 + cos(theta)')")
          }
          const thetaRange = readPair(input.tRange ?? input.domain, 0, 2 * Math.PI)
          const t0 = asFiniteNumber(input.t0 ?? input.x0) ?? 0.5 * (thetaRange[0] + thetaRange[1])
          const res = analyzePolarCurve2D(exprR, thetaRange, t0)
          return okMeasurement({
            metric: "parametric_polar",
            curveMode: "polar",
            rExpr: res.rExpr,
            thetaRange: res.thetaRange,
            sectorArea: res.sectorArea,
            arcLength: res.arcLength,
            activeTheta: res.activeTheta,
            activeR: res.activeR,
            activeDR: res.activeDR,
            activePoint: res.activePoint,
            tangentVec: res.tangentVec
          })
        }
        if (!xExpr || !yExpr) {
          return failRepairable(name, "missing_required_parameter", "parametric_polar(parametric) requires xExpr and yExpr (e.g. xExpr='t - sin(t)', yExpr='1 - cos(t)')")
        }
        const tRange = readPair(input.tRange ?? input.domain, 0, 2 * Math.PI)
        const t0 = asFiniteNumber(input.t0 ?? input.x0) ?? 0.5 * (tRange[0] + tRange[1])
        const res = analyzeParametricCurve2D(xExpr, yExpr, tRange, t0)
        return okMeasurement({
          metric: "parametric_polar",
          curveMode: "parametric",
          xExpr: res.xExpr,
          yExpr: res.yExpr,
          tRange: res.tRange,
          arcLength: res.arcLength,
          activeT: res.activeT,
          activePoint: res.activePoint,
          velocity: res.velocity,
          speed: res.speed,
          dyDx: res.dyDx,
          d2yDx2: res.d2yDx2,
          curvature: res.curvature
        })
      } catch (err) {
        return failRepairable(name, "invalid_expression", err instanceof Error ? err.message : "invalid parametric_polar expression")
      }
    }
    if (metric === "taylor_series") {
      const expr = asString(input.expression)
      if (!expr) return failRepairable(name, "missing_required_parameter", "taylor_series requires expression")
      try {
        const center = asFiniteNumber(input.center) ?? 0
        const order = Math.max(1, Math.min(20, Math.round(asFiniteNumber(input.order) ?? 5)))
        const domain = readPair(input.domain, center - 4, center + 4)
        const taylor = analyzeTaylorSeries(expr, center, order, domain)
        const evalAt = asFiniteNumber(input.evalAt)
        let evaluation: Record<string, unknown> | undefined
        if (evalAt !== null) {
          const exact = compileScalarField1D(expr).eval(evalAt)
          let approx = 0
          let p = 1
          const dx = evalAt - center
          for (const c of taylor.coefficients) {
            approx += c * p
            p *= dx
          }
          evaluation = { evalAt, exact, approx, absError: Math.abs(exact - approx) }
        }
        return okMeasurement({
          metric: "taylor_series",
          normalizedExpression: taylor.expression,
          center,
          order,
          coefficients: taylor.coefficients,
          polynomialText: taylor.polynomialText,
          ...(evaluation ? { evaluation } : {})
        })
      } catch (err) {
        return failRepairable(name, "invalid_expression", err instanceof Error ? err.message : "invalid taylor_series expression")
      }
    }
    if (metric === "fourier_series") {
      try {
        const waveform = (asString(input.waveform) as FourierWaveformKind | null) ?? "square"
        const customExpr = asString(input.expression) ?? undefined
        const halfPeriod = Math.max(0.1, asFiniteNumber(input.halfPeriod) ?? Math.PI)
        const harmonics = Math.max(1, Math.min(35, Math.round(asFiniteNumber(input.harmonics ?? input.order) ?? 9)))
        const fourier = analyzeFourierSeries(
          customExpr ? "custom" : waveform,
          harmonics,
          halfPeriod,
          customExpr
        )
        return okMeasurement({
          metric: "fourier_series",
          halfPeriod: fourier.halfPeriod,
          harmonicsCount: fourier.harmonicsCount,
          a0: fourier.a0,
          harmonics: fourier.harmonics,
          peakOvershoot: fourier.peakOvershoot,
          rmsError: fourier.rmsError
        })
      } catch (err) {
        return failRepairable(name, "invalid_expression", err instanceof Error ? err.message : "invalid fourier_series parameters")
      }
    }
    if (metric === "lagrange_2d") {
      const objective = asString(input.objective ?? input.expression)
      const constraint = asString(input.constraint)
      if (!objective || !constraint) {
        return failRepairable(name, "missing_required_parameter", "lagrange_2d requires objective (e.g. 'x + 2*y') and constraint (e.g. 'x^2 + y^2 = 4')")
      }
      try {
        const bounds = readBox2D(input.bounds, 5)
        const res = analyzeLagrange2D(objective, constraint, bounds)
        return okMeasurement({
          metric: "lagrange_2d",
          objective,
          constraint,
          stationaryPoints: res.stationaryPoints,
          globalMaxPoint: res.stationaryPoints.find((p) => p.isGlobalMax) ?? res.stationaryPoints[0] ?? null,
          globalMinPoint: res.stationaryPoints.find((p) => p.isGlobalMin) ?? res.stationaryPoints[res.stationaryPoints.length - 1] ?? null
        })
      } catch (err) {
        return failRepairable(name, "invalid_expression", err instanceof Error ? err.message : "invalid lagrange_2d expressions")
      }
    }
    if (metric === "surface_3d") {
      const expr = asString(input.expression)
      if (!expr) return failRepairable(name, "missing_required_parameter", "surface_3d requires expression z = f(x, y)")
      try {
        const bounds = readBox2D(input.bounds, 3.5)
        const res = analyzeSurface3D(expr, bounds, { gridSize: 36 })
        const ptArr = Array.isArray(input.point) && input.point.length >= 2
          ? [asFiniteNumber(input.point[0]), asFiniteNumber(input.point[1])]
          : [asFiniteNumber(input.x0), asFiniteNumber(input.y0)]
        let tangentPlane: Record<string, unknown> | undefined
        if (ptArr[0] !== null && ptArr[1] !== null) {
          const tp = computeTangentPlane3D(compileScalarField2D(expr), ptArr[0]!, ptArr[1]!)
          if (tp) {
            const dirDeg = asFiniteNumber(input.dirAngleDeg)
            const gradNorm = Math.hypot(tp.fx, tp.fy)
            let directionalDerivative: number | undefined
            if (dirDeg !== null) {
              const rad = (dirDeg * Math.PI) / 180
              directionalDerivative = tp.fx * Math.cos(rad) + tp.fy * Math.sin(rad)
            }
            tangentPlane = {
              x0: tp.x, y0: tp.y, z0: tp.z,
              fx: tp.fx, fy: tp.fy,
              gradNorm,
              ...(dirDeg !== null ? { dirAngleDeg: dirDeg, directionalDerivative } : {}),
              normal: { x: -tp.fx, y: -tp.fy, z: 1 },
              equationText: tp.equation
            }
          }
        }
        return okMeasurement({
          metric: "surface_3d",
          normalizedExpression: res.expression,
          stationaryPoints: res.stationaryPoints,
          zMin: res.zMin,
          zMax: res.zMax,
          ...(tangentPlane ? { tangentPlane } : {})
        })
      } catch (err) {
        return failRepairable(name, "invalid_expression", err instanceof Error ? err.message : "invalid surface_3d expression")
      }
    }
    if (metric === "ode_solve") {
      const pExpr = asString(input.pExpr)
      const qExpr = asString(input.qExpr)
      if (pExpr && qExpr) {
        try {
          const bounds = readBox2D(input.bounds, 4.5)
          const phase = analyzePhasePlane2D(pExpr, qExpr, bounds)
          return okMeasurement({
            metric: "ode_solve",
            mode: "phase_plane_2d",
            pExpr,
            qExpr,
            equilibria: phase.equilibria
          })
        } catch (err) {
          return failRepairable(name, "invalid_expression", err instanceof Error ? err.message : "invalid phase plane expressions")
        }
      }
      const rhs = asString(input.rhs ?? input.expression)
      if (!rhs) return failRepairable(name, "missing_required_parameter", "ode_solve requires rhs (for y' = f(x,y)) or both pExpr and qExpr (for autonomous system)")
      try {
        const x0 = asFiniteNumber(input.x0) ?? 0
        const y0 = asFiniteNumber(input.y0) ?? 1
        const xTarget = asFiniteNumber(input.xTarget) ?? x0 + 1
        const field = compileScalarField2D(rhs)
        const slopeAtInitial = field.eval(x0, y0)
        const yAtTarget = solveOde1DIvp(field, x0, y0, xTarget)
        return okMeasurement({
          metric: "ode_solve",
          mode: "ivp_1d",
          rhs,
          x0,
          y0,
          slopeAtInitial,
          xTarget,
          yAtTarget
        })
      } catch (err) {
        return failRepairable(name, "invalid_expression", err instanceof Error ? err.message : "invalid ode_solve rhs")
      }
    }
    if (metric === "double_integral") {
      const integrand = asString(input.integrand ?? input.expression)
      if (!integrand) return failRepairable(name, "missing_required_parameter", "double_integral requires integrand")
      try {
        const order = (asString(input.integralOrder) as DoubleIntegralOrder | null) ?? "xy"
        const outerMinExpr = asString(input.outerMin) ?? "0"
        const outerMaxExpr = asString(input.outerMax) ?? (order === "polar" ? "2*pi" : "1")
        const innerMinExpr = asString(input.innerMin) ?? "0"
        const innerMaxExpr = asString(input.innerMax) ?? (order === "polar" ? "1" : "1")
        const di = analyzeDoubleIntegral({
          integrandExpr: integrand,
          order,
          outerMinExpr,
          outerMaxExpr,
          innerMinExpr,
          innerMaxExpr
        })
        return okMeasurement({
          metric: "double_integral",
          integrand,
          order,
          outerBounds: [outerMinExpr, outerMaxExpr],
          innerBounds: [innerMinExpr, innerMaxExpr],
          domainArea: di.domainArea,
          value: di.exactValue
        })
      } catch (err) {
        return failRepairable(name, "invalid_expression", err instanceof Error ? err.message : "invalid double_integral specification")
      }
    }
    if (metric === "div_curl") {
      const pExpr = asString(input.pExpr)
      const qExpr = asString(input.qExpr)
      if (!pExpr || !qExpr) return failRepairable(name, "missing_required_parameter", "div_curl requires pExpr and qExpr")
      try {
        const x0 = asFiniteNumber(input.x0) ?? 1
        const y0 = asFiniteNumber(input.y0) ?? 1
        const probe = evaluateDivCurlProbe(compileScalarField2D(pExpr), compileScalarField2D(qExpr), x0, y0)
        return okMeasurement({
          metric: "div_curl",
          point: { x: x0, y: y0 },
          vector: { vx: probe.vx, vy: probe.vy },
          divergence: probe.divergence,
          curlZ: probe.curlZ,
          divKind: probe.divKind,
          curlKind: probe.curlKind
        })
      } catch (err) {
        return failRepairable(name, "invalid_expression", err instanceof Error ? err.message : "invalid div_curl vector field")
      }
    }
    if (metric === "matrix_2x2") {
      const rawM = input.matrix
      if (
        !Array.isArray(rawM) || rawM.length !== 2 ||
        !Array.isArray(rawM[0]) || rawM[0].length !== 2 ||
        !Array.isArray(rawM[1]) || rawM[1].length !== 2
      ) {
        return failRepairable(name, "missing_required_parameter", "matrix_2x2 requires matrix: [[a11, a12], [a21, a22]]")
      }
      const a11 = asFiniteNumber(rawM[0][0])
      const a12 = asFiniteNumber(rawM[0][1])
      const a21 = asFiniteNumber(rawM[1][0])
      const a22 = asFiniteNumber(rawM[1][1])
      if (a11 === null || a12 === null || a21 === null || a22 === null) {
        return failRepairable(name, "missing_required_parameter", "matrix_2x2 entries must be finite numbers")
      }
      const la = analyzeLinearTransform2D([[a11, a12], [a21, a22]], 1)
      return okMeasurement({
        metric: "matrix_2x2",
        matrix: [[a11, a12], [a21, a22]],
        determinant: la.determinant,
        trace: la.trace,
        rank: la.rank,
        eigenvalues: la.eigenvalues,
        realEigenvectors: la.realEigenvectors,
        svd: la.svd
      })
    }
    if (metric === "probability") {
      const distKind = (asString(input.distKind) as DistributionKind | null) ?? "normal"
      const param1 = asFiniteNumber(input.param1) ?? (distKind === "normal" ? 0 : distKind === "binomial" ? 10 : 4)
      const param2 = asFiniteNumber(input.param2) ?? (distKind === "normal" ? 1 : 0.5)
      const interval = Array.isArray(input.interval) && input.interval.length >= 2
        ? [asFiniteNumber(input.interval[0]) ?? -1.96, asFiniteNumber(input.interval[1]) ?? 1.96]
        : [-1.96, 1.96]
      const dist = analyzeProbabilityDistribution({
        kind: distKind,
        param1,
        param2,
        intervalA: interval[0]!,
        intervalB: interval[1]!
      })
      return okMeasurement({
        metric: "probability",
        distKind,
        param1,
        param2,
        mean: dist.mean,
        variance: dist.variance,
        stdDev: dist.stdDev,
        interval: dist.interval,
        intervalProb: dist.intervalProb
      })
    }
    return failBlocked(name, "unsupported_observation", `measurement metric "${metric}" is not supported`)
  }

  return null
}
