/**
 * 几何约束状态查询（共面/定长/共线/垂直/平行）与按目标回滚修复（repair_entity / repair_constraint）处理器。
 */
import { type Vector3 } from "@draw/dsl"
import { solveConstraint2d, solveConstraint3d } from "@draw/agent-core"
import { distanceVector3, planeFromPoints } from "@draw/geometry-kernel"
import { type DsActionRawResult } from "./dsActionSchemas"
import { type DsActionDispatchArgs, type DsActionSessionContext } from "./dsSessionContext"
import { asString, asPositiveNumber, asStringList } from "./dsEquationParsers"

export function handleQueryAndRepair(
  ctx: DsActionSessionContext,
  args: DsActionDispatchArgs
): DsActionRawResult | null {
  const {
    speculative,
    points2,
    points3,
    sharedBranchlessActions,
    branchActionBuckets,
    branchCanvases,
    recordedSlices,
    sliceHistory,
    branchHistory,
    pointHistory,
    getTargetCanvas,
    restoreRefs,
    restoreBranchRefs,
    readP2,
    readP3,
    failRepairable,
    failBlocked
  } = ctx
  const { name, input, snap, branchHint } = args

  if (name === "query_constraint_status") {
    const kind = asString(input.kind) ?? "coplanar"
    const targets = asStringList(input.targets)
    if (!targets || targets.length === 0) {
      return failRepairable(name, "missing_required_parameter", "query_constraint_status requires targets")
    }
    if (kind === "coplanar") {
      if (targets.length < 3) {
        return failRepairable(name, "missing_required_parameter", "coplanar check requires at least 3 targets")
      }
      const pts: Vector3[] = []
      for (const t of targets) {
        const pt = readP3(t, branchHint)
        if (!pt) return failRepairable(name, "undeclared_entity_ref", `3D point "${t}" has no coordinates yet; call construct_point first`)
        pts.push(pt)
      }
      if (pts.length === 3) {
        const plane = planeFromPoints(pts[0]!, pts[1]!, pts[2]!)
        const status = plane ? "satisfied" : "violated"
        return {
          ok: true,
          status: "accepted",
          action: name,
          stateChanged: false,
          constraintStatus: status,
          candidateHash: snap.candidateHash,
          stepIndex: snap.stepIndex,
          primitiveCount: snap.primitiveCount,
          measurement: { kind, residual: plane ? 0 : Number.POSITIVE_INFINITY, sourceEntityIds: targets }
        }
      }
      const solved = solveConstraint3d({ kind: "coplanar", points: pts })
      return {
        ok: true,
        status: "accepted",
        action: name,
        stateChanged: false,
        constraintStatus: solved.constraintStatus,
        candidateHash: snap.candidateHash,
        stepIndex: snap.stepIndex,
        primitiveCount: snap.primitiveCount,
        measurement: { kind, residual: solved.residuals.coplanar ?? Number.POSITIVE_INFINITY, sourceEntityIds: targets }
      }
    }
    if (kind === "fixed_distance") {
      const expected = asPositiveNumber(input.expected ?? input.value)
      if (targets.length !== 2 || expected === null) {
        return failRepairable(name, "missing_required_parameter", "fixed_distance check requires 2 targets and positive expected length")
      }
      const pA = readP3(targets[0]!, branchHint)
      const pB = readP3(targets[1]!, branchHint)
      if (pA && pB) {
        const actual = distanceVector3(pA, pB)
        const residual = Math.abs(actual - expected)
        return {
          ok: true,
          status: "accepted",
          action: name,
          stateChanged: false,
          constraintStatus: residual <= 1e-6 ? "satisfied" : "violated",
          candidateHash: snap.candidateHash,
          stepIndex: snap.stepIndex,
          primitiveCount: snap.primitiveCount,
          measurement: { kind, expected, actual, residual, sourceEntityIds: targets }
        }
      }
      const d2A = readP2(targets[0]!, branchHint)
      const d2B = readP2(targets[1]!, branchHint)
      if (d2A && d2B) {
        const actual = Math.hypot(d2B.x - d2A.x, d2B.y - d2A.y)
        const residual = Math.abs(actual - expected)
        return {
          ok: true,
          status: "accepted",
          action: name,
          stateChanged: false,
          constraintStatus: residual <= 1e-6 ? "satisfied" : "violated",
          candidateHash: snap.candidateHash,
          stepIndex: snap.stepIndex,
          primitiveCount: snap.primitiveCount,
          measurement: { kind, expected, actual, residual, sourceEntityIds: targets }
        }
      }
      return failRepairable(name, "undeclared_entity_ref", `point(s) not materialized: ${targets.join(", ")}`)
    }
    if (kind === "collinear" && targets.length === 3) {
      const pts3 = targets.map((t) => readP3(t, branchHint))
      if (pts3.every((p): p is Vector3 => p !== undefined)) {
        const [pA, pB, pC] = pts3
        const ux = pB.x - pA.x, uy = pB.y - pA.y, uz = pB.z - pA.z
        const vx = pC.x - pA.x, vy = pC.y - pA.y, vz = pC.z - pA.z
        const cx = uy * vz - uz * vy
        const cy = uz * vx - ux * vz
        const cz = ux * vy - uy * vx
        const crossLen = Math.hypot(cx, cy, cz)
        const baseLen = Math.max(
          Math.hypot(ux, uy, uz),
          Math.hypot(vx, vy, vz),
          Math.hypot(pC.x - pB.x, pC.y - pB.y, pC.z - pB.z),
          1e-9
        )
        const residual = crossLen / baseLen
        return {
          ok: true,
          status: "accepted",
          action: name,
          stateChanged: false,
          constraintStatus: residual <= 1e-5 ? "satisfied" : "violated",
          candidateHash: snap.candidateHash,
          stepIndex: snap.stepIndex,
          primitiveCount: snap.primitiveCount,
          measurement: { kind, residual, sourceEntityIds: targets }
        }
      }
      const pts = targets.map((t) => readP2(t, branchHint))
      if (pts.some((p) => !p)) return failRepairable(name, "undeclared_entity_ref", "collinear check requires materialized points")
      const res = solveConstraint2d({ kind: "collinear", points: [pts[0]!, pts[1]!, pts[2]!] })
      return {
        ok: true,
        status: "accepted",
        action: name,
        stateChanged: false,
        constraintStatus: res.constraintStatus,
        candidateHash: snap.candidateHash,
        stepIndex: snap.stepIndex,
        primitiveCount: snap.primitiveCount,
        measurement: { kind, residual: res.residual, sourceEntityIds: targets }
      }
    }
    if (kind === "perpendicular" || kind === "parallel") {
      if (targets.length !== 3 && targets.length !== 4) {
        return failRepairable(name, "missing_required_parameter", `${kind} check requires 3 targets [A,B,C] (AB vs BC) or 4 targets [A,B,C,D] (AB vs CD)`)
      }
      if (kind === "parallel" && targets.length !== 4) {
        return failRepairable(name, "missing_required_parameter", "parallel check requires 4 targets [A,B,C,D] (AB vs CD)")
      }
      const resolvedPairs: [string, string, string, string] = targets.length === 3
        ? [targets[0]!, targets[1]!, targets[1]!, targets[2]!]
        : [targets[0]!, targets[1]!, targets[2]!, targets[3]!]
      const readAnyPt = (k: string): Vector3 | undefined => {
        const p3 = readP3(k, branchHint)
        if (p3) return p3
        const p2 = readP2(k, branchHint)
        return p2 ? { x: p2.x, y: p2.y, z: 0 } : undefined
      }
      const pts = resolvedPairs.map(readAnyPt)
      if (pts.some((p) => p === undefined)) {
        return failRepairable(name, "undeclared_entity_ref", `point(s) not materialized: ${targets.join(", ")}`)
      }
      const [pA, pB, pC, pD] = pts as [Vector3, Vector3, Vector3, Vector3]
      const u = { x: pB.x - pA.x, y: pB.y - pA.y, z: pB.z - pA.z }
      const v = { x: pD.x - pC.x, y: pD.y - pC.y, z: pD.z - pC.z }
      const uLen = Math.hypot(u.x, u.y, u.z)
      const vLen = Math.hypot(v.x, v.y, v.z)
      if (!(uLen > 1e-9 && vLen > 1e-9)) {
        return failRepairable(name, "degenerate_segment", "segments must have non-zero length")
      }
      const dot = u.x * v.x + u.y * v.y + u.z * v.z
      const residual = kind === "perpendicular"
        ? Math.abs(dot) / (uLen * vLen)
        : Math.hypot(u.y * v.z - u.z * v.y, u.z * v.x - u.x * v.z, u.x * v.y - u.y * v.x) / (uLen * vLen)
      const satisfied = residual <= 1e-6
      let sharedInfo: Record<string, unknown> = {}
      if (kind === "perpendicular" && !satisfied) {
        const [s0, s1, s2, s3] = resolvedPairs
        const shared = s0 === s2 || s0 === s3 ? s0 : s1 === s2 || s1 === s3 ? s1 : undefined
        const oA = shared === s0 ? s1 : shared === s1 ? s0 : undefined
        const oB = shared === s2 ? s3 : shared === s3 ? s2 : undefined
        const pSh = shared ? readAnyPt(shared) : undefined
        const pOA = oA ? readAnyPt(oA) : undefined
        const pOB = oB ? readAnyPt(oB) : undefined
        if (shared && oA && oB && pSh && pOA && pOB) {
          const expectedHypotenuse = Math.hypot(distanceVector3(pOA, pSh), distanceVector3(pOB, pSh))
          const actualThirdEdge = distanceVector3(pOA, pOB)
          sharedInfo = {
            thirdEdge: `${oA}${oB}`,
            expectedHypotenuse,
            actualThirdEdge,
            points: { [s0]: pA, [s1]: pB, [s2]: pC, [s3]: pD }
          }
        } else {
          sharedInfo = { points: { [s0]: pA, [s1]: pB, [s2]: pC, [s3]: pD } }
        }
      }
      return {
        ok: true,
        status: "accepted",
        action: name,
        stateChanged: false,
        constraintStatus: satisfied ? "satisfied" : "violated",
        candidateHash: snap.candidateHash,
        stepIndex: snap.stepIndex,
        primitiveCount: snap.primitiveCount,
        measurement: { kind, residual, dot, ...sharedInfo, sourceEntityIds: targets }
      }
    }
    return failBlocked(name, "unsupported_observation", `constraint query kind "${kind}" is not supported`)
  }

  if (name === "repair_entity" || name === "repair_constraint") {
    const branchId = asString(input.branchId)
    if (branchId) {
      const history = branchHistory.get(branchId)
      const previous = history?.pop()
      if (!previous) return failRepairable(name, "no_branch_step", "no materialized step exists in this branch")
      const rolled = getTargetCanvas(branchId).revertToStep(previous.stepIndex)
      restoreBranchRefs(previous.refs, branchId)
      for (let i = recordedSlices.length - 1; i >= 0; i -= 1) {
        if (recordedSlices[i]?.branchId === branchId) recordedSlices.splice(i, 1)
      }
      recordedSlices.push(...previous.slices)
      for (const key of branchActionBuckets.keys()) {
        if (key.endsWith(`::${branchId}`)) branchActionBuckets.delete(key)
      }
      for (const [key, bucket] of previous.buckets) branchActionBuckets.set(key, bucket)
      if (history?.length === 0) branchCanvases.delete(branchId)
      return { ok: true, status: "accepted", action: name, stateChanged: true,
        candidateHash: rolled.candidateHash, stepIndex: rolled.stepIndex, primitiveCount: rolled.primitiveCount }
    }
    if ([...branchHistory.values()].some((history) => history.length > 0)) {
      return failBlocked(name, "active_branch_dependency", "repair a branch first; shared rollback with active branches is unsafe")
    }
    const targetRef = asString(input.target)
    let rollbackCount = 1
    if (targetRef) {
      for (let i = snap.actions.length - 1; i >= 0; i -= 1) {
        const inp = snap.actions[i]?.inputs as Record<string, unknown> | undefined
        if (inp?.alias === targetRef || inp?.label === targetRef) {
          rollbackCount = Math.max(1, snap.actions.length - i)
          break
        }
      }
    }
    const revertedAliases = snap.actions
      .slice(Math.max(0, snap.actions.length - rollbackCount))
      .map((action) => {
        const inp = action.inputs as Record<string, unknown> | undefined
        return String(inp?.alias ?? inp?.label ?? action.actionId)
      })
    const rolled = speculative.rollback(rollbackCount)
    const idx = Math.min(rolled.stepIndex, pointHistory.length - 1)
    const snapshotPts = pointHistory[idx] ?? pointHistory[0]!
    pointHistory.length = Math.max(1, rolled.stepIndex + 1)
    restoreRefs(snapshotPts)
    const snapSliceState = sliceHistory[Math.min(rolled.stepIndex, sliceHistory.length - 1)]
    sliceHistory.length = Math.max(1, rolled.stepIndex + 1)
    recordedSlices.splice(0, recordedSlices.length, ...(snapSliceState?.slices ?? []))
    sharedBranchlessActions.splice(0, sharedBranchlessActions.length, ...(snapSliceState?.sharedActions ?? []))
    branchActionBuckets.clear()
    branchCanvases.clear()
    for (const [bk, bv] of snapSliceState?.branchBuckets ?? []) {
      branchActionBuckets.set(bk, { ...bv, actions: [...bv.actions] })
    }
    const remainingPts = [...new Set([...points2.keys(), ...points3.keys()])].slice(0, 12)
    return {
      ok: true,
      status: "accepted",
      action: name,
      stateChanged: rolled.stepIndex < snap.stepIndex,
      revertedAliases,
      ...(revertedAliases.length > 1
        ? {
            repairHint: `Rolled back "${targetRef ?? "last"}" and ${revertedAliases.length - 1} later actions (${revertedAliases.join(", ")}); remaining materialized points: [${remainingPts.join(", ")}]. Reconstruct any needed entities before querying or finish_candidate.`
          }
        : {}),
      candidateHash: rolled.candidateHash,
      stepIndex: rolled.stepIndex,
      primitiveCount: rolled.primitiveCount
    }
  }

  return null
}
