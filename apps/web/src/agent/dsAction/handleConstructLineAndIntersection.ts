/**
 * 二维直线、线段、平行/垂线与几何交点构造动作处理器（含弦比直解与多交点筛选）。
 */
import { type Coordinate, type Vector3 } from "@draw/dsl"
import { intersectPlanarLineAndConicExact } from "@draw/geometry-kernel"
import { type DraftAction } from "@draw/scene-graph"
import {
  CONSTRUCT_INTERSECTION_PARAMETERS,
  CONSTRUCT_SEGMENT_PARAMETERS,
  type DsActionRawResult
} from "./dsActionSchemas"
import { type DsActionDispatchArgs, type DsActionSessionContext } from "./dsSessionContext"
import { asString, asFiniteNumber, asPositiveNumber, parseLinearEquation } from "./dsEquationParsers"

export function handleConstructLineAndIntersection(
  ctx: DsActionSessionContext,
  args: DsActionDispatchArgs
): DsActionRawResult | null {
  const {
    pointLabelByKey,
    intersectionRecords,
    canonicalizePointLabel,
    resolvePointLabel,
    getTargetCanvas,
    readP2,
    writeP2,
    readP3,
    readL2,
    writeL2,
    readC2,
    failRepairable,
    failBlocked,
    stageDraftAction
  } = ctx
  const { name, input, stepSeq } = args

  if (name === "construct_segment" || name === "construct_line") {
    const id = asString(input.id ?? input.output) ?? `L${stepSeq}`
    const label = asString(input.label) ?? id
    const scopeId = asString(input.scopeId) ?? "shared"
    const explicitStateId = asString(input.stateId) ?? undefined
    const branchId = asString(input.branchId) ?? undefined
    const sliceTarget = explicitStateId || branchId ? { scopeId, ...(explicitStateId ? { stateId: explicitStateId } : {}), ...(branchId ? { branchId } : {}) } : undefined
    const fromRaw = asString(input.from)
    const toRaw = asString(input.to)
    const fromId = fromRaw ? resolvePointLabel(fromRaw) : null
    const toId = toRaw ? resolvePointLabel(toRaw) : null
    if (name === "construct_segment") {
      if (Object.keys(input).some(key => !Object.hasOwn(CONSTRUCT_SEGMENT_PARAMETERS.properties, key))) {
        return failRepairable(name, "invalid_schema", "construct_segment accepts only named from/to points and optional display identifiers")
      }
      if (!fromId || !toId) {
        return failRepairable(name, "missing_required_parameter", "construct_segment requires both from and to materialized point names")
      }
    }
    const eqString = name === "construct_line" ? asString(input.equation) : null
    const slopeVal = name === "construct_line" ? asFiniteNumber(input.slope ?? input.k) : null
    const chordConicId = name === "construct_line" ? asString(input.conicId) : null
    const chordRatioVal = name === "construct_line" ? asPositiveNumber(input.chordRatio) : null
    const hasAbcEquation = name === "construct_line" && ["a", "b", "c"].some((key) => Object.hasOwn(input, key))
    const rawThroughPtId = name === "construct_line" ? asString(input.throughPointId ?? input.pointId) : null
    // Allow `{ from: "A", slope: 1 }` (without `to`) as a natural alias for `throughPointId: "A"`
    const throughPtId =
      rawThroughPtId ??
      (name === "construct_line" && !Object.hasOwn(input, "to") && fromId !== null && (slopeVal !== null || chordRatioVal !== null || Object.hasOwn(input, "dx") || Object.hasOwn(input, "dy"))
        ? fromId
        : null)
    const interceptVal = name === "construct_line" ? asFiniteNumber(input.intercept) : null
    if (eqString !== null || hasAbcEquation || slopeVal !== null || throughPtId !== null || chordRatioVal !== null) {
      const hasExplicitEndpointConflict =
        Object.hasOwn(input, "to") ||
        (Object.hasOwn(input, "from") && (throughPtId === null || fromId !== throughPtId))
      if (hasExplicitEndpointConflict) {
        return failRepairable(
          name,
          "ambiguous_geometry_input",
          `construct_line "${asString(input.id) ?? ""}" received both endpoint (from/to) and equation/slope fields; use EITHER {from, to} OR {throughPointId, slope/dx,dy} OR {throughPointId, conicId, chordRatio} OR {equation}, never mix them`
        )
      }
      let endpoints: [Coordinate, Coordinate]
      let chordReceipt: Record<string, unknown> | undefined
      if (eqString !== null) {
        const parsed = parseLinearEquation(eqString)
        if (!parsed) return failRepairable(name, "invalid_equation", "cannot parse linear equation string")
        const { a, b, c } = parsed
        endpoints = Math.abs(b) >= Math.abs(a)
          ? [{ x: 0, y: -c / b }, { x: 1, y: -(a + c) / b }]
          : [{ x: -c / a, y: 0 }, { x: -(b + c) / a, y: 1 }]
      } else if (throughPtId !== null && chordConicId !== null && chordRatioVal !== null) {
        const basePt = readP2(throughPtId, branchId)
        if (!basePt) return failRepairable(name, "undeclared_entity_ref", `construct point "${throughPtId}" before referencing it`)
        const targetConic = readC2(chordConicId, branchId)
        if (!targetConic) return failRepairable(name, "undeclared_entity_ref", `construct conic/circle "${chordConicId}" before referencing it`)
        const lam = chordRatioVal
        let auxA: number, auxB: number, auxD: number, ox: number, oy: number
        if (targetConic.type === "ellipse" || targetConic.type === "circle" || targetConic.type === "hyperbola") {
          ox = targetConic.center.x
          oy = targetConic.center.y
          const a = targetConic.type === "circle" ? targetConic.radius : targetConic.radiusX
          const b = targetConic.type === "circle" ? targetConic.radius : targetConic.radiusY
          const sx = targetConic.type === "hyperbola" && targetConic.axis === "y" ? -1 : 1
          const sy = targetConic.type === "hyperbola" && targetConic.axis === "x" ? -1 : 1
          const uc = basePt.x - ox
          const vc = basePt.y - oy
          auxA = (-2 * lam * (1 + lam) * sx * uc) / (a * a)
          auxB = (-2 * lam * (1 + lam) * sy * vc) / (b * b)
          auxD = (1 + lam) * (1 + lam) * ((sx * uc * uc) / (a * a) + (sy * vc * vc) / (b * b)) - (1 - lam * lam)
        } else {
          ox = targetConic.vertex.x
          oy = targetConic.vertex.y
          const p = targetConic.focalParameter
          const uc = basePt.x - ox
          const vc = basePt.y - oy
          if (targetConic.axis === "x") {
            auxA = 2 * p * lam
            auxB = -2 * lam * vc
            auxD = (1 + lam) * vc * vc - 2 * p * uc
          } else {
            auxA = -2 * lam * uc
            auxB = 2 * p * lam
            auxD = (1 + lam) * uc * uc - 2 * p * vc
          }
        }
        if (Math.hypot(auxA, auxB) <= 1e-12) {
          if (Math.abs(lam - 1) <= 1e-9) {
            endpoints = [basePt, { x: basePt.x + 1, y: basePt.y + 0.5 }]
          } else {
            return failBlocked(name, "infeasible", `no chord through "${throughPtId}" on "${chordConicId}" can satisfy ratio ${lam}`)
          }
        } else {
          const auxPts: [Coordinate, Coordinate] = Math.abs(auxB) >= Math.abs(auxA)
            ? [{ x: ox, y: oy - auxD / auxB }, { x: ox + 1, y: oy - (auxA + auxD) / auxB }]
            : [{ x: ox - auxD / auxA, y: oy }, { x: ox - (auxB + auxD) / auxA, y: oy + 1 }]
          const hits = intersectPlanarLineAndConicExact({ type: "line", a: auxPts[0], b: auxPts[1] }, targetConic).points
          const candidates = hits
            .filter((ptF) => Math.hypot(ptF.x - basePt.x, ptF.y - basePt.y) > 1e-6)
            .map((ptF) => {
              const ptE = { x: (1 + lam) * basePt.x - lam * ptF.x, y: (1 + lam) * basePt.y - lam * ptF.y }
              const dx = ptE.x - ptF.x
              const dy = ptE.y - ptF.y
              const slope = Math.abs(dx) > 1e-9 ? dy / dx : Number.POSITIVE_INFINITY
              return { ptE, ptF, slope }
            })
            .sort((c1, c2) => c2.slope - c1.slope)
          if (candidates.length === 0) {
            return failBlocked(name, "infeasible", `no real chord through "${throughPtId}" on "${chordConicId}" satisfies vector ratio ${lam}`)
          }
          const branchIdx = asFiniteNumber(input.branch)
          const chosen = candidates[branchIdx !== null && branchIdx >= 0 && branchIdx < candidates.length ? Math.trunc(branchIdx) : 0]!
          endpoints = [basePt, chosen.ptE]
          chordReceipt = {
            chordRatio: lam,
            slope: Number.isFinite(chosen.slope) ? Number(chosen.slope.toFixed(6)) : "vertical",
            chordEndpoints: {
              E: { x: Number(chosen.ptE.x.toFixed(6)), y: Number(chosen.ptE.y.toFixed(6)) },
              F: { x: Number(chosen.ptF.x.toFixed(6)), y: Number(chosen.ptF.y.toFixed(6)) }
            }
          }
        }
      } else if (throughPtId !== null) {
        const basePt = readP2(throughPtId, branchId)
        if (!basePt) return failRepairable(name, "undeclared_entity_ref", `construct point "${throughPtId}" before referencing it`)
        const dx = asFiniteNumber(input.dx)
        const dy = asFiniteNumber(input.dy)
        if (slopeVal !== null) {
          endpoints = [basePt, { x: basePt.x + 1, y: basePt.y + slopeVal }]
        } else if (interceptVal !== null && Math.abs(basePt.x) > 1e-9) {
          endpoints = [{ x: 0, y: interceptVal }, basePt]
        } else if (dx !== null && dy !== null && Math.hypot(dx, dy) > 1e-9) {
          endpoints = [basePt, { x: basePt.x + dx, y: basePt.y + dy }]
        } else {
          return failRepairable(name, "missing_required_parameter", "throughPointId requires finite slope/k, non-zero dx/dy (use dx: 0, dy: 1 for vertical), conicId+chordRatio, or equation")
        }
      } else if (slopeVal !== null) {
        const b = asFiniteNumber(input.intercept) ?? 0
        endpoints = [{ x: 0, y: b }, { x: 1, y: slopeVal + b }]
      } else {
        const a = asFiniteNumber(input.a)
        const b = asFiniteNumber(input.b)
        const c = asFiniteNumber(input.c)
        if (a === null || b === null || c === null) {
          return failRepairable(name, "missing_required_parameter", "line equation requires finite numeric a,b,c")
        }
        if (a === 0 && b === 0) return failRepairable(name, "degenerate_line", "a and b cannot both be zero")
        endpoints = Math.abs(b) >= Math.abs(a)
          ? [{ x: 0, y: -c / b }, { x: 1, y: -(a + c) / b }]
          : [{ x: -c / a, y: 0 }, { x: -(b + c) / a, y: 1 }]
      }
      if (!endpoints || endpoints.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y)) ||
          Math.hypot(endpoints[0].x - endpoints[1].x, endpoints[0].y - endpoints[1].y) < 1e-9) {
        return failRepairable(name, "degenerate_line", "equation cannot produce two distinct finite points")
      }
      writeL2(id, { a: endpoints[0], b: endpoints[1] }, branchId)
      writeL2(label, { a: endpoints[0], b: endpoints[1] }, branchId)
      const stagedLine = stageDraftAction(
        name,
        { actionId: "planar.create_line", actionKey: `ds-act-${stepSeq}`, factIds: [],
          inputs: { alias: id, label, points: endpoints } },
        id, undefined, sliceTarget
      )
      return stagedLine.ok && chordReceipt ? { ...stagedLine, measurement: chordReceipt } : stagedLine
    }
    if (name === "construct_line" && (!fromId || !toId)) {
      return failRepairable(name, "missing_required_parameter", "construct_line requires both from/to or finite a,b,c")
    }
    const p3A = fromId ? readP3(fromId, branchId) : undefined
    const p3B = toId ? readP3(toId, branchId) : undefined
    if (p3A && p3B && fromId && toId) {
      const ensurePoint3Materialized = (ptName: string, pos: Vector3): void => {
        const curDoc = getTargetCanvas(branchId).currentDocument()
        const hasPoint3 = curDoc.primitives.some((p) => p.type === "point3" && p.label === ptName)
        if (!hasPoint3) {
          stageDraftAction(
            name,
            { actionId: "solid.create_point", actionKey: `ds-act-${stepSeq}-pt-${ptName}`, factIds: [], inputs: { alias: `pt_${ptName}_${stepSeq}`, label: ptName, position: pos } } as DraftAction,
            undefined,
            undefined,
            sliceTarget
          )
        }
      }
      ensurePoint3Materialized(fromId, p3A)
      ensurePoint3Materialized(toId, p3B)
      return stageDraftAction(
        name,
        { actionId: "solid.create_segment", actionKey: `ds-act-${stepSeq}`, factIds: [], inputs: { alias: id, label, vertexNames: [fromId, toId] } } as DraftAction,
        id,
        undefined,
        sliceTarget
      )
    }
    const p1 = fromId ? readP2(fromId, branchId) : undefined
    const p2 = toId ? readP2(toId, branchId) : undefined
    if (!p1 || !p2) {
      return failRepairable(name, "undeclared_entity_ref", `construct points before referencing "${fromId ?? "?"}" and "${toId ?? "?"}"`)
    }
    writeL2(id, { a: p1, b: p2 }, branchId)
    writeL2(label, { a: p1, b: p2 }, branchId)
    if (fromId && toId) {
      if (!readL2(`${fromId}${toId}`, branchId)) writeL2(`${fromId}${toId}`, { a: p1, b: p2 }, branchId)
      if (!readL2(`${toId}${fromId}`, branchId)) writeL2(`${toId}${fromId}`, { a: p1, b: p2 }, branchId)
    }
    return stageDraftAction(
      name,
      {
        actionId: name === "construct_segment" ? "planar.create_segment" : "planar.create_line",
        actionKey: `ds-act-${stepSeq}`,
        factIds: [],
        inputs: { alias: id, label, points: [p1, p2] }
      },
      id,
      undefined,
      sliceTarget
    )
  }

  if (name === "construct_intersection") {
    if (Object.keys(input).some(key => !Object.hasOwn(CONSTRUCT_INTERSECTION_PARAMETERS.properties, key))) {
      return failRepairable(name, "invalid_schema", "construct_intersection accepts only its published fields")
    }
    if (input.selection !== undefined && !["min_x", "max_x", "min_y", "max_y"].includes(String(input.selection))) {
      return failRepairable(name, "invalid_selection", "selection must be min_x, max_x, min_y or max_y")
    }
    const rawConicInput = input.conicId ?? input.circleId ?? input.curveId
    if (input.lineB !== undefined && rawConicInput !== undefined) {
      return failRepairable(name, "ambiguous_geometry_input", "choose exactly one of lineB or conicId")
    }
    if (!asString(input.lineA) || (!asString(input.lineB) && !asString(rawConicInput))) {
      return failRepairable(name, "missing_required_parameter", "lineA and exactly one of lineB or conicId are required")
    }
    const outId = asString(input.output ?? input.id) ?? `X${stepSeq}`
    const outLabel = canonicalizePointLabel(asString(input.label) ?? outId)
    pointLabelByKey.set(outId, outLabel)
    pointLabelByKey.set(outLabel, outLabel)
    const scopeId = asString(input.scopeId) ?? "shared"
    const explicitStateId = asString(input.stateId) ?? undefined
    const branchId = asString(input.branchId) ?? undefined
    const sliceTarget = explicitStateId || branchId ? { scopeId, ...(explicitStateId ? { stateId: explicitStateId } : {}), ...(branchId ? { branchId } : {}) } : undefined
    const lineAKey = asString(input.lineA) ?? ""
    const lineBKey = asString(input.lineB) ?? ""
    const lA = lineAKey ? readL2(lineAKey, branchId) : undefined
    const lB = lineBKey ? readL2(lineBKey, branchId) : undefined
    const conicId = asString(rawConicInput)
    const cA = !lA && lineAKey ? readC2(lineAKey, branchId) : undefined
    const resolvedConicBId = conicId ?? (!lB && lineBKey ? lineBKey : null)
    const conic = (conicId ? readC2(conicId, branchId) : undefined) ?? (!lB && lineBKey ? readC2(lineBKey, branchId) : undefined)
    if (input.selection !== undefined && !cA && !conic) {
      return failRepairable(name, "invalid_selection", "selection applies only to line-conic or circle intersections")
    }
    const pairKey = [lineAKey, conicId ?? lineBKey].sort().join("|")
    const selectAndCommitIntersection = (points: Array<{ x: number; y: number }>) => {
      const selection = input.selection as "min_x" | "max_x" | "min_y" | "max_y" | undefined
      const excludePtId = asString(input.excludePointId)
      const excludePt = excludePtId ? readP2(excludePtId, branchId) : undefined
      if (excludePtId && !excludePt) {
        return failRepairable(name, "undeclared_entity_ref", `construct point "${excludePtId}" before using excludePointId`)
      }
      const candidatePoints = excludePt
        ? points.filter((p) => Math.hypot(p.x - excludePt.x, p.y - excludePt.y) > 1e-6)
        : points
      if (candidatePoints.length === 0) {
        return failRepairable(
          name,
          "no_distinct_intersection",
          `all intersection(s) coincide with excludePointId "${excludePtId}" (the line may be tangent to the conic or parallel to a hyperbola asymptote, leaving only 1 intersection); adjust the line slope so there are 2 distinct intersections`
        )
      }
      let pt = candidatePoints[0]!
      if (candidatePoints.length > 1) {
        if (selection) {
          const axis = selection.endsWith("x") ? "x" : "y"
          const otherAxis = axis === "x" ? "y" : "x"
          const ascending = [...candidatePoints].sort((a, b) =>
            Math.abs(a[axis] - b[axis]) > 1e-9
              ? a[axis] - b[axis]
              : a[otherAxis] - b[otherAxis]
          )
          const isMin = selection.startsWith("min")
          const chosen = isMin ? ascending[0]! : ascending[ascending.length - 1]!
          const runnerUp = isMin ? ascending[1]! : ascending[ascending.length - 2]!
          if (Math.abs(chosen[axis] - runnerUp[axis]) <= 1e-9) {
            return failRepairable(name, "ambiguous_intersection", `two intersections share the same extreme ${axis} coordinate under selection=${selection}`)
          }
          pt = chosen
        } else if (excludePt) {
          pt = [...candidatePoints].sort(
            (a, b) => Math.hypot(b.x - excludePt.x, b.y - excludePt.y) - Math.hypot(a.x - excludePt.x, a.y - excludePt.y)
          )[0]!
        } else {
          return failRepairable(name, "ambiguous_intersection", "entities intersect at multiple points; specify selection (min_x/max_x/min_y/max_y) or excludePointId")
        }
      }
      const bKey = branchId ?? ""
      const liveCoincident = intersectionRecords.find((rec) => {
        if (rec.branch !== bKey || rec.pairKey !== pairKey) return false
        if (rec.id === outId || rec.label === outLabel) return false
        const currentPos = readP2(rec.id, branchId) ?? readP2(rec.label, branchId)
        return currentPos !== undefined && Math.hypot(currentPos.x - pt.x, currentPos.y - pt.y) <= 1e-6
      })
      if (liveCoincident) {
        const otherPt = points.find((p) => Math.hypot(p.x - pt.x, p.y - pt.y) > 1e-6)
        const hint = otherPt
          ? `selected intersection coincides with existing point "${liveCoincident.label}" at (${Number(pt.x.toFixed(4))}, ${Number(pt.y.toFixed(4))}); pass excludePointId: "${liveCoincident.label}" or opposite selection to pick the other intersection at (${Number(otherPt.x.toFixed(4))}, ${Number(otherPt.y.toFixed(4))})`
          : `line is tangent to conic (only 1 intersection at (${Number(pt.x.toFixed(4))}, ${Number(pt.y.toFixed(4))}), already occupied by "${liveCoincident.label}"); adjust the line slope so there are 2 distinct intersections`
        return failRepairable(name, "duplicate_intersection_point", hint)
      }
      writeP2(outId, pt, branchId)
      writeP2(outLabel, pt, branchId)
      const staged = stageDraftAction(
        name,
        { actionId: "planar.create_point", actionKey: `ds-act-${stepSeq}`, factIds: [], inputs: { alias: outId, label: outLabel, points: [pt] } },
        outId,
        pt,
        sliceTarget
      )
      if (staged.ok) {
        intersectionRecords.push({ branch: bKey, pairKey, id: outId, label: outLabel, pt })
      }
      return staged
    }
    const activeLine = lA ?? (cA ? lB : undefined)
    const activeConic = conic ?? (lB ? cA : undefined)
    const activeConicId = (conic ? resolvedConicBId : cA ? lineAKey : null) ?? "conic"
    if (activeLine && activeConic) {
      const res = intersectPlanarLineAndConicExact({ type: "line", a: activeLine.a, b: activeLine.b }, activeConic)
      if (res.points.length === 0) {
        const conicSummary = activeConic.type === "ellipse" || activeConic.type === "hyperbola"
          ? `${activeConic.type} "${activeConicId}" (center=(${activeConic.center.x}, ${activeConic.center.y}), rx=${activeConic.radiusX}, ry=${activeConic.radiusY})`
          : activeConic.type === "circle"
            ? `circle "${activeConicId}" (center=(${activeConic.center.x}, ${activeConic.center.y}), radius=${activeConic.radius})`
            : `parabola "${activeConicId}" (vertex=(${activeConic.vertex.x}, ${activeConic.vertex.y}), axis=${activeConic.axis}, p=${activeConic.focalParameter})`
        return failRepairable(
          name,
          "no_intersection",
          `line does not intersect ${conicSummary}. Stop guessing random slopes: construct an interior point Q strictly inside the conic (e.g. near center/axis) and draw construct_line({ from: P, to: "Q" }) to guarantee 2 intersections, or use a valid intersecting slope.`
        )
      }
      return selectAndCommitIntersection(res.points)
    }
    if (cA && conic) {
      if (cA.type === "circle" && conic.type === "circle") {
        const dx = conic.center.x - cA.center.x
        const dy = conic.center.y - cA.center.y
        const d = Math.hypot(dx, dy)
        if (d <= 1e-9) {
          if (Math.abs(cA.radius - conic.radius) <= 1e-9) {
            return failRepairable(name, "ambiguous_intersection", `circles "${lineAKey}" and "${resolvedConicBId ?? ""}" are coincident`)
          }
          return failRepairable(name, "no_intersection", `concentric circles "${lineAKey}" (r=${cA.radius}) and "${resolvedConicBId ?? ""}" (r=${conic.radius}) have no intersection`)
        }
        if (d > cA.radius + conic.radius + 1e-9 || d < Math.abs(cA.radius - conic.radius) - 1e-9) {
          return failRepairable(
            name,
            "no_intersection",
            `circles "${lineAKey}" (r=${cA.radius}) and "${resolvedConicBId ?? ""}" (r=${conic.radius}) at center distance ${Number(d.toFixed(6))} do not intersect`
          )
        }
        const aDist = (cA.radius * cA.radius - conic.radius * conic.radius + d * d) / (2 * d)
        const mx = cA.center.x + (aDist * dx) / d
        const my = cA.center.y + (aDist * dy) / d
        const ux = -dy / d
        const uy = dx / d
        const res = intersectPlanarLineAndConicExact(
          { type: "line", a: { x: mx - ux, y: my - uy }, b: { x: mx + ux, y: my + uy } },
          cA
        )
        if (res.points.length === 0) {
          return failRepairable(name, "no_intersection", `circles "${lineAKey}" and "${resolvedConicBId ?? ""}" do not intersect`)
        }
        return selectAndCommitIntersection(res.points)
      }
      const circle = cA.type === "circle" ? cA : conic.type === "circle" ? conic : null
      const ellipse = cA.type === "ellipse" ? cA : conic.type === "ellipse" ? conic : null
      if (circle && ellipse && Math.hypot(circle.center.x - ellipse.center.x, circle.center.y - ellipse.center.y) <= 1e-9) {
        const a = ellipse.radiusX
        const b = ellipse.radiusY
        const r = circle.radius
        const minAxis = Math.min(a, b)
        const maxAxis = Math.max(a, b)
        if (Math.abs(a - b) <= 1e-9) {
          return Math.abs(r - a) <= 1e-9
            ? failRepairable(name, "ambiguous_intersection", `circle "${lineAKey}" and degenerate circle-ellipse are coincident`)
            : failRepairable(name, "no_intersection", `circle (r=${r}) and concentric ellipse (rx=ry=${a}) have no intersection`)
        }
        if (r < minAxis - 1e-9 || r > maxAxis + 1e-9) {
          if (r < minAxis - 1e-9) ctx.flags.sawInfeasibleConicPerp = true
          return failRepairable(
            name,
            "no_intersection",
            `circle (center=(${circle.center.x}, ${circle.center.y}), r=${r}) lies ${r < minAxis ? "strictly inside" : "strictly outside"} concentric ellipse (rx=${a}, ry=${b}): ZERO intersections exist (for Thales circle r=c < b, PF1⊥PF2 is geometrically infeasible; keep subquestion 1 entities, omit P, and finish with scopeId: "subquestion:1" + answer)`
          )
        }
        const u2 = Math.max(0, (a * a * (r * r - b * b)) / (a * a - b * b))
        const v2 = Math.max(0, (b * b * (a * a - r * r)) / (a * a - b * b))
        const sx = u2 <= 1e-12 ? [0] : [-Math.sqrt(u2), Math.sqrt(u2)]
        const sy = v2 <= 1e-12 ? [0] : [-Math.sqrt(v2), Math.sqrt(v2)]
        const pts: Array<{ x: number; y: number }> = []
        for (const dx of sx) {
          for (const dy of sy) {
            pts.push({ x: ellipse.center.x + dx, y: ellipse.center.y + dy })
          }
        }
        return selectAndCommitIntersection(pts)
      }
      return failRepairable(
        name,
        "unsupported_intersection",
        `conic-conic intersection for "${lineAKey}" (${cA.type}) and "${resolvedConicBId ?? ""}" (${conic.type}) only supports circle-circle or concentric circle-ellipse; intersect a constructed line with the conic instead`
      )
    }
    if (!lA || !lB) {
      const missingParts = [
        !lA && !cA ? `lineA="${lineAKey}"` : null,
        conicId && !conic ? `conicId="${conicId}"` : null,
        !conicId && !lB && !conic ? `lineB="${lineBKey}"` : null
      ].filter(Boolean).join(", ")
      return failRepairable(name, "undeclared_entity_ref", `declare/construct lines or conic before construct_intersection (missing: ${missingParts || `${lineAKey}, ${conicId ?? lineBKey}`}; see referenceDirectory for materialized aliases)`)
    }
    const dx1 = lA.b.x - lA.a.x, dy1 = lA.b.y - lA.a.y
    const dx2 = lB.b.x - lB.a.x, dy2 = lB.b.y - lB.a.y
    const det = dx1 * dy2 - dy1 * dx2
    if (Math.abs(det) <= 1e-9) {
      return failRepairable(name, "parallel_lines", "lines are parallel or collinear; choose another line slope or point parameter so they intersect")
    }
    const t = ((lB.a.x - lA.a.x) * dy2 - (lB.a.y - lA.a.y) * dx2) / det
    const pt = { x: lA.a.x + t * dx1, y: lA.a.y + t * dy1 }
    writeP2(outId, pt, branchId)
    writeP2(outLabel, pt, branchId)
    return stageDraftAction(
      name,
      { actionId: "planar.create_point", actionKey: `ds-act-${stepSeq}`, factIds: [], inputs: { alias: outId, label: outLabel, points: [pt] } },
      outId,
      pt,
      sliceTarget
    )
  }

  if (name === "construct_perpendicular" || name === "construct_parallel") {
    const id = asString(input.id ?? input.output) ?? `L${stepSeq}`
    const label = asString(input.label) ?? id
    const scopeId = asString(input.scopeId) ?? "shared"
    const explicitStateId = asString(input.stateId) ?? undefined
    const branchId = asString(input.branchId) ?? undefined
    const sliceTarget = explicitStateId || branchId ? { scopeId, ...(explicitStateId ? { stateId: explicitStateId } : {}), ...(branchId ? { branchId } : {}) } : undefined
    const lineId = asString(input.lineId)
    const ptId = asString(input.throughPointId)
    const ref = lineId ? readL2(lineId, branchId) : undefined
    if (!ref) return failRepairable(name, "undeclared_entity_ref", `${name} requires existing lineId`)
    const dx = ref.b.x - ref.a.x
    const dy = ref.b.y - ref.a.y
    const len = Math.hypot(dx, dy)
    if (!(len > 1e-12)) return failRepairable(name, "degenerate_line", "reference line is degenerate")
    const ux = dx / len, uy = dy / len
    const dirX = name === "construct_perpendicular" ? -uy : ux
    const dirY = name === "construct_perpendicular" ? ux : uy
    let anchor: Coordinate | undefined = ptId ? readP2(ptId, branchId) : undefined
    if (ptId && !anchor) return failRepairable(name, "undeclared_entity_ref", `construct point "${ptId}" before referencing throughPointId`)
    if (!anchor) {
      if (name === "construct_perpendicular") {
        return failRepairable(name, "undeclared_entity_ref", "construct_perpendicular requires throughPointId")
      }
      const offsetX = asFiniteNumber(input.offsetX) ?? 0
      const offsetY = asFiniteNumber(input.offsetY) ?? 0
      const distance = asFiniteNumber(input.distance) ?? 0
      if (input.offsetX === undefined && input.offsetY === undefined && input.distance === undefined) {
        return failRepairable(name, "missing_required_parameter", "construct_parallel requires throughPointId or offsetX/offsetY/distance")
      }
      const mid = { x: (ref.a.x + ref.b.x) * 0.5, y: (ref.a.y + ref.b.y) * 0.5 }
      anchor = {
        x: mid.x + offsetX + (-uy) * distance,
        y: mid.y + offsetY + ux * distance
      }
    }
    const endpoints: [Coordinate, Coordinate] = [
      { x: anchor.x - dirX * 5, y: anchor.y - dirY * 5 },
      { x: anchor.x + dirX * 5, y: anchor.y + dirY * 5 }
    ]
    writeL2(id, { a: endpoints[0], b: endpoints[1] }, branchId)
    writeL2(label, { a: endpoints[0], b: endpoints[1] }, branchId)
    return stageDraftAction(
      name,
      { actionId: "planar.create_line", actionKey: `ds-act-${stepSeq}`, factIds: [], inputs: { alias: id, label, points: endpoints } },
      id,
      undefined,
      sliceTarget
    )
  }

  return null
}
