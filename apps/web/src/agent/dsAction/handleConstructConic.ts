/**
 * 二维圆、圆锥曲线与切线构造动作处理器（construct_circle / construct_conic / construct_tangent），含 3D 场景防误用守卫。
 */
import { type Coordinate } from "@draw/dsl"
import {
  evaluateFunctionWithDomain,
  evaluateSymbolicDerivative,
  fitOriginConicThroughPoints,
  intersectPlanarLineAndConicExact,
  normalizeHigherMathInput,
  tangentLineToConicAt,
  type PlanarConic
} from "@draw/geometry-kernel"
import { type DraftAction } from "@draw/scene-graph"
import { type DsActionRawResult } from "./dsActionSchemas"
import { type DsActionDispatchArgs, type DsActionSessionContext } from "./dsSessionContext"
import {
  asString,
  asFiniteNumber,
  asPositiveNumber,
  asStringList,
  parseConicEquation
} from "./dsEquationParsers"

export function handleConstructConic(
  ctx: DsActionSessionContext,
  args: DsActionDispatchArgs
): DsActionRawResult | null {
  const {
    options,
    speculative,
    getTargetCanvas,
    readP2,
    writeP2,
    readL2,
    writeL2,
    readC2,
    writeC2,
    failRepairable,
    stageDraftAction
  } = ctx
  const { name, input, stepSeq } = args

  if (name === "construct_circle") {
    const has3dStaged = speculative.snapshot().actions.some((action) =>
      action.actionId.startsWith("solid.") || action.actionId.startsWith("derived.")
    )
    if (options.workspace === "geometry3d" || has3dStaged) {
      return failRepairable(
        name,
        "workspace_mismatch",
        "This is a 3D solid scene; do NOT use 2D construct_circle. Use construct_circumsphere(solidId=...) for a circumsphere or construct_solid(kind='sphere', radius=..., origin=...) for a 3D sphere."
      )
    }
    const id = asString(input.id ?? input.output) ?? `C${stepSeq}`
    const label = asString(input.label) ?? id
    const scopeId = asString(input.scopeId) ?? "shared"
    const explicitStateId = asString(input.stateId) ?? undefined
    const branchId = asString(input.branchId) ?? undefined
    const sliceTarget = explicitStateId || branchId ? { scopeId, ...(explicitStateId ? { stateId: explicitStateId } : {}), ...(branchId ? { branchId } : {}) } : undefined
    const eqStr = asString(input.equation)
    const parsedCircle = eqStr ? parseConicEquation(eqStr) : null
    if (eqStr && (!parsedCircle || parsedCircle.conicType !== "circle")) {
      return failRepairable(name, "invalid_equation", "cannot parse circle equation string")
    }
    const centerId = asString(input.centerId)
    const centerPt = centerId ? readP2(centerId, branchId) : undefined
    if (centerId && !centerPt) {
      return failRepairable(name, "undeclared_entity_ref", `construct center point "${centerId}" first`)
    }
    const centerObj = input.center && typeof input.center === "object" && !Array.isArray(input.center)
      ? (input.center as Record<string, unknown>)
      : null
    const cx = parsedCircle?.conicType === "circle"
      ? parsedCircle.cx
      : (centerPt?.x ?? asFiniteNumber(input.cx ?? centerObj?.x) ?? 0)
    const cy = parsedCircle?.conicType === "circle"
      ? parsedCircle.cy
      : (centerPt?.y ?? asFiniteNumber(input.cy ?? centerObj?.y) ?? 0)
    const r = parsedCircle?.conicType === "circle"
      ? parsedCircle.radius
      : asFiniteNumber(input.radius ?? input.r)
    if (r === null || !(r > 0)) {
      return failRepairable(name, "missing_required_parameter", "construct_circle requires positive radius or circle equation")
    }
    const circ: PlanarConic = { id, type: "circle", center: { x: cx, y: cy }, radius: r }
    writeC2(id, circ, branchId)
    writeC2(label, circ, branchId)
    return stageDraftAction(
      name,
      { actionId: "planar.create_circle", actionKey: `ds-act-${stepSeq}`, factIds: [], inputs: { alias: id, label, center: { x: cx, y: cy }, radius: r } },
      id,
      undefined,
      sliceTarget
    )
  }

  if (name === "construct_conic") {
    const id = asString(input.id ?? input.output) ?? `C${stepSeq}`
    const label = asString(input.label) ?? id
    const scopeId = asString(input.scopeId) ?? "shared"
    const explicitStateId = asString(input.stateId) ?? undefined
    const branchId = asString(input.branchId) ?? undefined
    const sliceTarget = explicitStateId || branchId ? { scopeId, ...(explicitStateId ? { stateId: explicitStateId } : {}), ...(branchId ? { branchId } : {}) } : undefined
    const eqStr = asString(input.equation)
    const parsedEq = eqStr ? parseConicEquation(eqStr) : null
    if (eqStr && !parsedEq) {
      return failRepairable(name, "invalid_equation", "cannot parse conic equation string")
    }
    if (parsedEq?.conicType === "circle") {
      const circ: PlanarConic = { id, type: "circle", center: { x: parsedEq.cx, y: parsedEq.cy }, radius: parsedEq.radius }
      writeC2(id, circ, branchId)
      writeC2(label, circ, branchId)
      return stageDraftAction(
        name,
        { actionId: "planar.create_circle", actionKey: `ds-act-${stepSeq}`, factIds: [], inputs: { alias: id, label, center: { x: parsedEq.cx, y: parsedEq.cy }, radius: parsedEq.radius } },
        id,
        undefined,
        sliceTarget
      )
    }
    const rawType = asString(input.conicType)?.toLowerCase() ?? parsedEq?.conicType
    if (!rawType) return failRepairable(name, "missing_required_parameter", "construct_conic requires conicType (ellipse | hyperbola | parabola) or equation")
    if (rawType !== "ellipse" && rawType !== "hyperbola" && rawType !== "parabola") {
      return failRepairable(name, "unsupported_conic_kind", "construct_conic supports only ellipse, hyperbola, or parabola; use construct_circle for circles")
    }
    if (input.axis !== undefined && input.axis !== "x" && input.axis !== "y") {
      return failRepairable(name, "invalid_axis", "axis must be x or y")
    }
    for (const field of ["cx", "cy", "vx", "vy"] as const) {
      if (input[field] !== undefined && asFiniteNumber(input[field]) === null) {
        return failRepairable(name, "invalid_center", `${field} must be a finite number`)
      }
    }
    const hasFocusOrEcc = input.c !== undefined || input.e !== undefined || input.eccentricity !== undefined
    const rxInput = asFiniteNumber(input.radiusX)
    const ryInput = asFiniteNumber(input.radiusY)
    const axisConflictEllipse =
      rawType === "ellipse" &&
      (input.axis === "x" || input.axis === "y") &&
      parsedEq === null &&
      input.throughPointIds === undefined &&
      input.a === undefined &&
      input.b === undefined &&
      !hasFocusOrEcc &&
      (rxInput === null || ryInput === null || (input.axis === "y" ? rxInput > ryInput : ryInput > rxInput))
    const incompatible = rawType === "parabola"
      ? ["radiusX", "radiusY", "throughPointIds"].some((field) => input[field] !== undefined)
      : ["vx", "vy", "focalParameter"].some((field) => input[field] !== undefined) || axisConflictEllipse
    if (incompatible) {
      return failRepairable(
        name,
        "incompatible_conic_fields",
        axisConflictEllipse
          ? `ellipse with axis="${String(input.axis)}" conflicts with radiusX=${rxInput}, radiusY=${ryInput} (major axis must match axis; ensure radiusX/radiusY are semi-axes NOT a²/b², or omit them and pass equation or throughPointIds)`
          : "the selected conic kind cannot use these geometry fields"
      )
    }
    if (rawType === "parabola") {
      const focalParameter = parsedEq?.conicType === "parabola"
        ? parsedEq.focalParameter
        : asFiniteNumber(input.focalParameter ?? input.p)
      const axis = input.axis === "x" || input.axis === "y"
        ? input.axis
        : parsedEq?.conicType === "parabola"
          ? parsedEq.axis
          : "y"
      const vx = asFiniteNumber(input.vx ?? input.cx) ?? (parsedEq?.conicType === "parabola" ? parsedEq.vx : 0)
      const vy = asFiniteNumber(input.vy ?? input.cy) ?? (parsedEq?.conicType === "parabola" ? parsedEq.vy : 0)
      if (focalParameter === null || Math.abs(focalParameter) <= 1e-9) {
        return failRepairable(name, "missing_required_parameter", "parabola requires non-zero focalParameter")
      }
      const conic: PlanarConic = { id, type: "parabola", vertex: { x: vx, y: vy }, axis, focalParameter }
      writeC2(id, conic, branchId)
      writeC2(label, conic, branchId)
      return stageDraftAction(
        name,
        { actionId: "planar.create_conic", actionKey: `ds-act-${stepSeq}`, factIds: [], inputs: { alias: id, label, kind: "parabola", vertex: { x: vx, y: vy }, axis, focalParameter } },
        id,
        undefined,
        sliceTarget
      )
    }
    const center = {
      x: asFiniteNumber(input.cx) ?? (parsedEq && parsedEq.conicType !== "parabola" ? parsedEq.cx : 0),
      y: asFiniteNumber(input.cy) ?? (parsedEq && parsedEq.conicType !== "parabola" ? parsedEq.cy : 0)
    }
    const kind = rawType === "hyperbola" ? "hyperbola" : "ellipse"
    let rx = asFiniteNumber(input.radiusX) ?? (parsedEq && (parsedEq.conicType === "ellipse" || parsedEq.conicType === "hyperbola") ? parsedEq.radiusX : null)
    let ry = asFiniteNumber(input.radiusY) ?? (parsedEq && (parsedEq.conicType === "ellipse" || parsedEq.conicType === "hyperbola") ? parsedEq.radiusY : null)
    let axis: "x" | "y" = input.axis === "y" || input.axis === "x"
      ? input.axis
      : parsedEq && (parsedEq.conicType === "ellipse" || parsedEq.conicType === "hyperbola")
        ? parsedEq.axis
        : "x"
    if ((rx === null || ry === null) && input.throughPointIds === undefined) {
      let aVal = asPositiveNumber(input.a)
      let bVal = asPositiveNumber(input.b)
      let cVal = asPositiveNumber(input.c)
      const eVal = asPositiveNumber(input.e ?? input.eccentricity)
      if (kind === "ellipse") {
        if (aVal !== null && eVal !== null && eVal < 1 && cVal === null) cVal = aVal * eVal
        if (cVal !== null && eVal !== null && eVal > 0 && eVal < 1 && aVal === null) aVal = cVal / eVal
        if (bVal !== null && eVal !== null && eVal > 0 && eVal < 1 && aVal === null) aVal = bVal / Math.sqrt(1 - eVal * eVal)
        if (aVal !== null && cVal !== null && aVal > cVal && bVal === null) bVal = Math.sqrt(aVal * aVal - cVal * cVal)
        if (bVal !== null && cVal !== null && aVal === null) aVal = Math.sqrt(bVal * bVal + cVal * cVal)
      } else {
        if (aVal !== null && eVal !== null && eVal > 1 && cVal === null) cVal = aVal * eVal
        if (cVal !== null && eVal !== null && eVal > 1 && aVal === null) aVal = cVal / eVal
        if (bVal !== null && eVal !== null && eVal > 1 && aVal === null) aVal = bVal / Math.sqrt(eVal * eVal - 1)
        if (aVal !== null && cVal !== null && cVal > aVal && bVal === null) bVal = Math.sqrt(cVal * cVal - aVal * aVal)
        if (bVal !== null && cVal !== null && cVal > bVal && aVal === null) aVal = Math.sqrt(cVal * cVal - bVal * bVal)
      }
      if (aVal !== null && bVal !== null) {
        rx = axis === "y" ? bVal : aVal
        ry = axis === "y" ? aVal : bVal
      }
    }
    if (input.throughPointIds !== undefined) {
      if (input.radiusX !== undefined || input.radiusY !== undefined) {
        return failRepairable(name, "ambiguous_geometry_input", "use throughPointIds or semi-axes, never both")
      }
      const ids = asStringList(input.throughPointIds)
      const cVal = asPositiveNumber(input.c)
      const eVal = asPositiveNumber(input.e ?? input.eccentricity)
      if (ids && ids.length === 1 && (cVal !== null || eVal !== null)) {
        const single = readP2(ids[0]!, branchId)
        if (!single) {
          return failRepairable(name, "undeclared_entity_ref", `construct point "${ids[0]}" before fitting the conic`)
        }
        const px = single.x - center.x
        const py = single.y - center.y
        const major = axis === "y" ? py : px
        const minor = axis === "y" ? px : py
        let aVal: number | null = null
        let bVal: number | null = null
        if (eVal !== null) {
          if (kind === "ellipse" && eVal > 0 && eVal < 1) {
            const a2 = major * major + (minor * minor) / (1 - eVal * eVal)
            if (a2 > 1e-12) {
              aVal = Math.sqrt(a2)
              bVal = aVal * Math.sqrt(1 - eVal * eVal)
            }
          } else if (kind === "hyperbola" && eVal > 1) {
            const a2 = major * major - (minor * minor) / (eVal * eVal - 1)
            if (a2 > 1e-12) {
              aVal = Math.sqrt(a2)
              bVal = aVal * Math.sqrt(eVal * eVal - 1)
            }
          }
        } else if (cVal !== null) {
          const c2 = cVal * cVal
          const s = c2 + major * major + minor * minor
          const disc = s * s - 4 * c2 * major * major
          if (disc >= 0) {
            const root = Math.sqrt(disc)
            if (kind === "ellipse") {
              const u = 0.5 * (s + root)
              if (u > c2 + 1e-12) {
                aVal = Math.sqrt(u)
                bVal = Math.sqrt(u - c2)
              }
            } else {
              const u = 0.5 * (s - root)
              if (u > 1e-12 && u < c2 - 1e-12) {
                aVal = Math.sqrt(u)
                bVal = Math.sqrt(c2 - u)
              }
            }
          }
        }
        if (aVal === null || bVal === null || !(aVal > 0 && bVal > 0)) {
          return failRepairable(name, "conic_fit_unsatisfied", "focal parameter and throughPoint do not uniquely determine a valid conic")
        }
        rx = axis === "y" ? bVal : aVal
        ry = axis === "y" ? aVal : bVal
      } else {
        if (!ids || ids.length !== 2 || ids[0] === ids[1]) {
          return failRepairable(name, "conic_fit_unsatisfied", "throughPointIds requires two distinct existing points")
        }
        const first = readP2(ids[0]!, branchId)
        const second = readP2(ids[1]!, branchId)
        if (!first || !second) {
          return failRepairable(name, "undeclared_entity_ref", "construct both throughPointIds before fitting the conic")
        }
        const fit = fitOriginConicThroughPoints(
          [{ x: first.x - center.x, y: first.y - center.y }, { x: second.x - center.x, y: second.y - center.y }],
          kind === "hyperbola" && input.axis !== undefined ? axis : undefined, kind
        )
        if (!fit) return failRepairable(name, "conic_fit_unsatisfied", "points do not uniquely determine the requested centered conic")
        rx = fit.radiusX
        ry = fit.radiusY
        if (fit.kind === "hyperbola") axis = fit.axis
      }
    }
    if (rx === null || ry === null || !(rx > 0 && ry > 0)) {
      return failRepairable(name, "missing_required_parameter", "construct_conic requires positive radiusX/radiusY or two materialized throughPointIds")
    }
    const conic: PlanarConic =
      kind === "ellipse"
        ? { id, type: "ellipse", center, radiusX: rx, radiusY: ry }
        : { id, type: "hyperbola", center, axis, radiusX: rx, radiusY: ry }
    writeC2(id, conic, branchId)
    writeC2(label, conic, branchId)
    return stageDraftAction(
      name,
      { actionId: "planar.create_conic", actionKey: `ds-act-${stepSeq}`, factIds: [], inputs: { alias: id, label, kind, center, radiusX: rx, radiusY: ry,
        ...(kind === "hyperbola" ? { axis } : {}) } },
      id,
      undefined,
      sliceTarget
    )
  }

  if (name === "construct_tangent") {
    const id = asString(input.id ?? input.output) ?? `T${stepSeq}`
    const label = asString(input.label) ?? id
    const scopeId = asString(input.scopeId) ?? "shared"
    const explicitStateId = asString(input.stateId) ?? undefined
    const branchId = asString(input.branchId) ?? undefined
    const sliceTarget = explicitStateId || branchId ? { scopeId, ...(explicitStateId ? { stateId: explicitStateId } : {}), ...(branchId ? { branchId } : {}) } : undefined
    const rawFnExpr = asString(input.expression)
    const fnExpr = rawFnExpr
      ? (() => {
          try {
            return normalizeHigherMathInput(rawFnExpr, "expression")
          } catch {
            return rawFnExpr
          }
        })()
      : null
    const rawLabel = asString(input.label)
    const rawFnLabel = asString(input.functionLabel) ?? (rawLabel && /^[fgh](?:\(x\)(?:=.*)?)?$/i.test(rawLabel) ? rawLabel.replace(/\(x\).*$/i, "") : null)
    const fnId = asString(input.functionId) ?? rawFnLabel ?? (fnExpr ? id : null)
    const x0 = asFiniteNumber(input.x0 ?? input.x)
    const tanMode = asString(input.mode)?.toLowerCase()
    const includeDerivative = input.includeDerivative === true
    const currentActions = getTargetCanvas(branchId).snapshot().actions
    const hasStagedFunction = (key: string | null) =>
      key !== null && currentActions.some((a) => a.actionId === "function.create_graph" && (a.inputs as { alias?: unknown }).alias === key)
    const isBoundMovingPoint = (key: string) =>
      currentActions.some((a) => a.actionId === "dynamic.create_bound_point" && (a.inputs as { alias?: unknown }).alias === key)
    const normExpr = (expr: string) => expr.replace(/\s+/g, "").toLowerCase()
    const matchedExistingFn = fnExpr
      ? currentActions.find(
          (a) =>
            a.actionId === "function.create_graph" &&
            typeof (a.inputs as { expression?: unknown }).expression === "string" &&
            normExpr((a.inputs as { expression: string }).expression) === normExpr(fnExpr)
        )
      : undefined
    const matchedExistingFnAlias = matchedExistingFn ? asString((matchedExistingFn.inputs as { alias?: unknown }).alias) : null
    const isFunctionCall = fnId !== null && (fnExpr !== null || hasStagedFunction(fnId))
    if (isFunctionCall && fnId !== null) {
      const isScalarAnalysisOrTan = x0 !== null || tanMode === "derivative" || tanMode === "integral"
      const effectiveFnId = matchedExistingFnAlias
        ?? (fnExpr !== null && isScalarAnalysisOrTan && fnId === id && !/^[fgh]$/i.test(id)
          ? `${id}_fn`
          : fnId)
      const tangentAlias = effectiveFnId === id && x0 !== null ? `${id}_tan` : id
      const effectiveFnLabel = rawFnLabel ?? effectiveFnId
      const fnAlreadyExists = hasStagedFunction(effectiveFnId)
      if (!fnAlreadyExists) {
        if (!fnExpr) {
          return failRepairable(name, "undeclared_entity_ref", `function "${effectiveFnId}" is not staged yet; supply expression`)
        }
        const yCheck = x0 !== null ? evaluateFunctionWithDomain(fnExpr, x0) : evaluateFunctionWithDomain(fnExpr, 0)
        if (!yCheck.ok && !(x0 === null && evaluateFunctionWithDomain(fnExpr, 1).ok)) {
          return failRepairable(name, "invalid_expression", "cannot evaluate function expression")
        }
        const rawDomain = Array.isArray(input.domain) && input.domain.length === 2
          ? [asFiniteNumber(input.domain[0]), asFiniteNumber(input.domain[1])]
          : [null, null]
        const domain: [number, number] =
          rawDomain[0] !== null && rawDomain[1] !== null && rawDomain[0]! < rawDomain[1]!
            ? [rawDomain[0]!, rawDomain[1]!]
            : x0 !== null
              ? [Math.min(-4, x0 - 2), Math.max(4, x0 + 2)]
              : [-4, 4]
        const graphStep = stageDraftAction(
          name,
          {
            actionId: "function.create_graph",
            actionKey: `ds-act-${stepSeq}-fn`,
            factIds: [],
            inputs: { alias: effectiveFnId, label: effectiveFnLabel, expression: fnExpr, domain }
          } as DraftAction,
          effectiveFnId,
          undefined,
          sliceTarget
        )
        if (!graphStep.ok) return graphStep
      }
      if (tanMode === "derivative" || tanMode === "integral") {
        return stageDraftAction(
          name,
          {
            actionId: "function.analyze",
            actionKey: `ds-act-${stepSeq}-${tanMode}`,
            factIds: [],
            inputs: { alias: id, sourceId: `draft:${effectiveFnId}`, analysis: tanMode }
          } as DraftAction,
          id,
          undefined,
          sliceTarget
        )
      }
      let latestStep: DsActionRawResult | null = null
      if (includeDerivative) {
        const derivAlias = `${id}_deriv`
        latestStep = stageDraftAction(
          name,
          {
            actionId: "function.analyze",
            actionKey: `ds-act-${stepSeq}-deriv`,
            factIds: [],
            inputs: { alias: derivAlias, sourceId: `draft:${effectiveFnId}`, analysis: "derivative" }
          } as DraftAction,
          derivAlias,
          undefined,
          sliceTarget
        )
        if (!latestStep.ok) return latestStep
      }
      if (x0 !== null) {
        const stagedGraph = getTargetCanvas(branchId).snapshot().actions.find(
          (a) => a.actionId === "function.create_graph" && (a.inputs as { alias?: unknown }).alias === effectiveFnId
        )
        const exprForEval = fnExpr ?? asString((stagedGraph?.inputs as { expression?: unknown } | undefined)?.expression)
        if (exprForEval) {
          const y0Res = evaluateFunctionWithDomain(exprForEval, x0)
          const dRes = evaluateSymbolicDerivative(exprForEval, x0)
          if (!y0Res.ok || !dRes.ok) {
            return failRepairable(name, "invalid_expression", `cannot evaluate function expression "${exprForEval}" (or derivative) at x0=${x0}; pass a numeric formula of x with no symbolic parameters (like a/k)`)
          }
          const slope = dRes.value
          const intercept = y0Res.value - slope * x0
          const pA: Coordinate = { x: x0 - 1, y: slope * (x0 - 1) + intercept }
          const pB: Coordinate = { x: x0 + 1, y: slope * (x0 + 1) + intercept }
          writeL2(tangentAlias, { a: pA, b: pB }, branchId)
          writeL2(label, { a: pA, b: pB }, branchId)
        }
        return stageDraftAction(
          name,
          {
            actionId: "function.create_tangent",
            actionKey: `ds-act-${stepSeq}`,
            factIds: [],
            inputs: { alias: tangentAlias, sourceId: `draft:${effectiveFnId}`, x: x0 }
          } as DraftAction,
          tangentAlias,
          undefined,
          sliceTarget
        )
      }
      if (latestStep) return latestStep
      const staged = getTargetCanvas(branchId).snapshot()
      return {
        ok: true,
        status: "accepted",
        action: name,
        entity: effectiveFnId,
        stateChanged: true,
        candidateHash: staged.candidateHash,
        stepIndex: staged.stepIndex,
        primitiveCount: staged.primitiveCount
      }
    }
    const conicId = asString(input.conicId)
    const ptId = asString(input.pointId ?? input.throughPointId)
    const conic = conicId ? readC2(conicId, branchId) : undefined
    const pt = ptId ? readP2(ptId, branchId) : undefined
    if (!conic || !pt || !ptId || !conicId) return failRepairable(name, "undeclared_entity_ref", "construct_tangent requires valid conicId and pointId, or expression and x0")
    const tan = tangentLineToConicAt(conic, pt, 5)
    if (tan) {
      writeL2(id, { a: tan.line.a, b: tan.line.b }, branchId)
      if (!branchId && isBoundMovingPoint(ptId)) {
        return stageDraftAction(
          name,
          {
            actionId: "function.create_tangent",
            actionKey: `ds-act-${stepSeq}`,
            factIds: [],
            inputs: { alias: id, sourceId: `draft:${ptId}`, anchor: { kind: "point", pointId: `draft:${ptId}` } }
          } as DraftAction,
          id,
          undefined,
          sliceTarget
        )
      }
      return stageDraftAction(
        name,
        { actionId: "planar.create_line", actionKey: `ds-act-${stepSeq}`, factIds: [], inputs: { alias: id, label, points: [tan.line.a, tan.line.b] } },
        id,
        undefined,
        sliceTarget
      )
    }
    // Compute exact polar line Ax + By + C = 0 of exterior point pt w.r.t. conic
    let polarA = 0, polarB = 0, polarC = 0
    if (conic.type === "circle") {
      const dx = pt.x - conic.center.x, dy = pt.y - conic.center.y
      if (Math.hypot(dx, dy) > conic.radius + 1e-6) {
        polarA = dx; polarB = dy; polarC = -(dx * conic.center.x + dy * conic.center.y + conic.radius * conic.radius)
      }
    } else if (conic.type === "ellipse") {
      const dx = pt.x - conic.center.x, dy = pt.y - conic.center.y
      const invX = 1 / (conic.radiusX * conic.radiusX), invY = 1 / (conic.radiusY * conic.radiusY)
      if (dx * dx * invX + dy * dy * invY > 1 + 1e-6) {
        polarA = dx * invX; polarB = dy * invY; polarC = -(polarA * conic.center.x + polarB * conic.center.y + 1)
      }
    } else if (conic.type === "hyperbola") {
      const dx = pt.x - conic.center.x, dy = pt.y - conic.center.y
      const invX = (conic.axis === "x" ? 1 : -1) / (conic.radiusX * conic.radiusX)
      const invY = (conic.axis === "y" ? 1 : -1) / (conic.radiusY * conic.radiusY)
      if (dx * dx * invX + dy * dy * invY < 1 - 1e-6) {
        polarA = dx * invX; polarB = dy * invY; polarC = -(polarA * conic.center.x + polarB * conic.center.y + 1)
      }
    } else if (conic.type === "parabola") {
      const dx = pt.x - conic.vertex.x, dy = pt.y - conic.vertex.y, p = conic.focalParameter
      if (conic.axis === "y" && dx * dx > 2 * p * dy + 1e-6) {
        polarA = dx; polarB = -p; polarC = -dx * conic.vertex.x + p * conic.vertex.y - p * dy
      } else if (conic.axis === "x" && dy * dy > 2 * p * dx + 1e-6) {
        polarA = -p; polarB = dy; polarC = p * conic.vertex.x - dy * conic.vertex.y - p * dx
      }
    }
    const polarNorm2 = polarA * polarA + polarB * polarB
    if (polarNorm2 > 1e-18) {
      const anchor = { x: -(polarA * polarC) / polarNorm2, y: -(polarB * polarC) / polarNorm2 }
      const scale = 1 / Math.sqrt(polarNorm2)
      const polarLine: { type: "line"; a: Coordinate; b: Coordinate } = {
        type: "line",
        a: anchor,
        b: { x: anchor.x - polarB * scale, y: anchor.y + polarA * scale }
      }
      const res = intersectPlanarLineAndConicExact(polarLine, conic)
      if (res.points.length > 0) {
        const sortedPts = [...res.points].sort((p1, p2) => Math.abs(p1.x - p2.x) > 1e-9 ? p1.x - p2.x : p1.y - p2.y)
        const sel = asString(input.selection)
        const rawBranch = asFiniteNumber(input.branch)
        let touchPt: Coordinate
        if (sel && sortedPts.length > 1) {
          const axis = sel.endsWith("x") ? "x" : "y"
          const byAxis = [...sortedPts].sort((p1, p2) => p1[axis] - p2[axis])
          touchPt = sel.startsWith("min") ? byAxis[0]! : byAxis[byAxis.length - 1]!
        } else if (rawBranch !== null && sortedPts.length > 1) {
          const idx = Math.max(0, Math.min(sortedPts.length - 1, Math.round(rawBranch)))
          touchPt = sortedPts[idx]!
        } else if (sortedPts.length > 1) {
          const unused = sortedPts.find((cand) => !currentActions.some((act) => {
            if (act.actionId === "planar.create_line") {
              const pts = (act.inputs as { points?: Coordinate[] }).points
              if (!Array.isArray(pts) || pts.length !== 2) return false
              const nearPt = Math.hypot(pts[0]!.x - pt.x, pts[0]!.y - pt.y) < 1e-4 && Math.hypot(pts[1]!.x - cand.x, pts[1]!.y - cand.y) < 1e-4
              const nearRev = Math.hypot(pts[1]!.x - pt.x, pts[1]!.y - pt.y) < 1e-4 && Math.hypot(pts[0]!.x - cand.x, pts[0]!.y - cand.y) < 1e-4
              return nearPt || nearRev
            }
            if (act.actionId === "function.create_tangent") {
              const alias = asString((act.inputs as { alias?: unknown }).alias)
              const line = alias ? readL2(alias, branchId) : undefined
              if (!line) return false
              const nearPt = Math.hypot(line.a.x - pt.x, line.a.y - pt.y) < 1e-4 && Math.hypot(line.b.x - cand.x, line.b.y - cand.y) < 1e-4
              const nearRev = Math.hypot(line.b.x - pt.x, line.b.y - pt.y) < 1e-4 && Math.hypot(line.a.x - cand.x, line.a.y - cand.y) < 1e-4
              return nearPt || nearRev
            }
            return false
          }))
          touchPt = unused ?? sortedPts[0]!
        } else {
          touchPt = sortedPts[0]!
        }
        const tpId = asString(input.tangentPointId)
        if (tpId) {
          writeP2(tpId, touchPt, branchId)
          const tpStep = stageDraftAction(
            name,
            { actionId: "planar.create_point", actionKey: `ds-act-${stepSeq}-tp`, factIds: [], inputs: { alias: tpId, label: tpId, points: [touchPt] } },
            tpId,
            touchPt,
            sliceTarget
          )
          if (!tpStep.ok) return tpStep
        }
        writeL2(id, { a: pt, b: touchPt }, branchId)
        writeL2(label, { a: pt, b: touchPt }, branchId)
        const stagedLine = stageDraftAction(
          name,
          { actionId: "planar.create_line", actionKey: `ds-act-${stepSeq}`, factIds: [], inputs: { alias: id, label, points: [pt, touchPt] } },
          id,
          undefined,
          sliceTarget
        )
        return stagedLine.ok ? { ...stagedLine, measurement: { tangentPoint: touchPt, tangentPoints: sortedPts } } : stagedLine
      }
    }
    const notOnDetail =
      conic.type === "circle"
        ? `point "${ptId}" (${pt.x}, ${pt.y}) lies strictly inside circle "${conicId}" (center=(${conic.center.x}, ${conic.center.y}), radius=${conic.radius}, dist=${Math.hypot(pt.x - conic.center.x, pt.y - conic.center.y).toFixed(4)}). Pick or construct a point on/outside "${conicId}", or check circle center/radius and point coordinates.`
        : `point "${ptId}" (${pt.x}, ${pt.y}) must lie ON or outside ${conic.type} "${conicId}" to construct a tangent.`
    return failRepairable(name, "not_on_conic", notOnDetail)
  }

  return null
}
