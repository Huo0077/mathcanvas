/**
 * DS 动作级构图工具协议与 JSON Schema 定义：声明闭集工具清单、参数约束、工作区映射与工具调用解析入口。
 */
import { createEmptyDocument, type Coordinate, type GeometryDocument } from "@draw/dsl"
import {
  DS_ACTION_CLOSED_SET,
  PLAN_SCHEMA_VERSION,
  canonicalContentHash,
  compilePlan,
  isDsActionName,
  type DeterministicProblemRoute,
  type DsActionName,
  type PlanEnvelope
} from "@draw/agent-core"
import { type DraftAction } from "@draw/scene-graph"
import { createSpeculativeCanvas } from "../speculativeCanvas"

export const DS_ACTION_TOOL_NAMES = DS_ACTION_CLOSED_SET

export type DsActionStatus = "accepted" | "repairable" | "blocked"

export interface DsActionToolCallParsed {
  readonly ok: true
  readonly name: DsActionName
  readonly input: Record<string, unknown>
}

export interface DsActionToolCallInvalid {
  readonly ok: false
  readonly status: Exclude<DsActionStatus, "accepted">
  readonly code: string
  readonly detail: string
}

export interface DsActionExecutionResult {
  readonly ok: boolean
  readonly status: DsActionStatus
  readonly action: DsActionName
  readonly toolName: DsActionName
  readonly progressSignature: string
  readonly stateChanged: boolean
  readonly entity?: string
  readonly position?: Coordinate
  readonly candidateHash: string
  readonly stepIndex: number
  readonly primitiveCount: number
  readonly measurement?: Record<string, unknown>
  readonly constraintStatus?: string
  readonly revertedAliases?: readonly string[]
  readonly repairHint?: string
  readonly blockerCode?: string
  readonly terminated?: {
    readonly plan: PlanEnvelope
    readonly slices?: readonly DsActionStateSlice[]
    readonly selectedScopeId?: string
  }
}

export type DsActionRawResult = Omit<DsActionExecutionResult, "toolName" | "progressSignature">

/** Closed subset of DS actions backed by real kernel execution / state transitions or real observations. */
export const IMPLEMENTED_DS_ACTION_TOOLS: readonly DsActionName[] = [
  "declare_entity",
  "add_relation",
  "choose_strategy",
  "construct_base",
  "construct_point",
  "construct_line",
  "construct_segment",
  "construct_intersection",
  "construct_circle",
  "construct_conic",
  "construct_tangent",
  "construct_perpendicular",
  "construct_parallel",
  "construct_solid",
  "construct_equal_edge_triangular_prism",
  "construct_circumsphere",
  "construct_face",
  "construct_fold_state",
  "query_measurement",
  "query_constraint_status",
  "repair_entity",
  "repair_constraint",
  "finish_candidate",
  "request_clarification"
]

export const NON_CONSTRUCTIVE_DS_ACTIONS: ReadonlySet<DsActionName> = new Set<DsActionName>([
  "declare_entity",
  "add_relation",
  "choose_strategy",
  "query_measurement",
  "query_constraint_status",
  "request_clarification"
])

export interface DsActionStateSlice {
  readonly scopeId: string
  readonly stateId?: string
  readonly branchId?: string
  readonly candidateHash: string
  readonly actions: readonly DraftAction[]
  readonly answerText?: string
  readonly assumptions?: readonly string[]
}

export function buildRouteSlicesAndPlan(
  route: DeterministicProblemRoute,
  workspace: GeometryDocument["workspace"],
  goalOverride?: string
): { plan: PlanEnvelope; slices: DsActionStateSlice[] } {
  const effectiveWorkspace: GeometryDocument["workspace"] =
    route.family === "spatial-modeling" ? "geometry3d" : workspace === "geometry3d" ? "conics" : workspace
  const hashActions = (actions: readonly DraftAction[], idx: number): string => {
    const compiled = compilePlan(
      {
        schemaVersion: PLAN_SCHEMA_VERSION,
        kind: "plan",
        goal: route.plan.goal || "route slice",
        factIds: [],
        actions: [...actions]
      },
      {
        document: createEmptyDocument(effectiveWorkspace),
        conversationId: `ds-route-slice-${idx}`,
        documentGeneration: 0,
        workspace: effectiveWorkspace
      }
    )
    if (compiled.ok && compiled.draftDocument) {
      return canonicalContentHash(compiled.draftDocument)
    }
    return canonicalContentHash({ actions })
  }

  const slices: DsActionStateSlice[] = []
  let seq = 0
  const rootAnswer = route.plan.kind === "plan" ? route.plan.answer : undefined
  const rootAssumptions = route.plan.kind === "plan" ? route.plan.assumptions : undefined

  if (route.scopedStatePlans) {
    for (const [scopeId, perState] of Object.entries(route.scopedStatePlans)) {
      for (const [stateId, sub] of Object.entries(perState)) {
        if (sub.plan.kind !== "plan") continue
        slices.push({
          scopeId,
          stateId,
          candidateHash: hashActions(sub.plan.actions, ++seq),
          actions: [...sub.plan.actions],
          ...(sub.plan.answer ?? rootAnswer ? { answerText: sub.plan.answer ?? rootAnswer } : {}),
          ...(sub.plan.assumptions ?? rootAssumptions ? { assumptions: sub.plan.assumptions ?? rootAssumptions } : {})
        })
      }
    }
  } else if (route.statePlans) {
    for (const [stateId, sub] of Object.entries(route.statePlans)) {
      if (sub.plan.kind !== "plan") continue
      slices.push({
        scopeId: sub.selectedScopeId ?? route.selectedScopeId ?? "shared",
        stateId,
        candidateHash: hashActions(sub.plan.actions, ++seq),
        actions: [...sub.plan.actions],
        ...(sub.plan.answer ?? rootAnswer ? { answerText: sub.plan.answer ?? rootAnswer } : {}),
        ...(sub.plan.assumptions ?? rootAssumptions ? { assumptions: sub.plan.assumptions ?? rootAssumptions } : {})
      })
    }
  } else if (route.scopePlans) {
    for (const [scopeId, sub] of Object.entries(route.scopePlans)) {
      if (sub.plan.kind !== "plan") continue
      slices.push({
        scopeId,
        candidateHash: hashActions(sub.plan.actions, ++seq),
        actions: [...sub.plan.actions],
        ...(sub.plan.answer ?? rootAnswer ? { answerText: sub.plan.answer ?? rootAnswer } : {}),
        ...(sub.plan.assumptions ?? rootAssumptions ? { assumptions: sub.plan.assumptions ?? rootAssumptions } : {})
      })
    }
  } else if (route.branchPlans) {
    const branchScopeId = route.selectedScopeId ?? "shared"
    for (const [branchId, bPlan] of Object.entries(route.branchPlans)) {
      if (bPlan.kind !== "plan") continue
      slices.push({
        scopeId: branchScopeId,
        branchId,
        candidateHash: hashActions(bPlan.actions, ++seq),
        actions: [...bPlan.actions],
        ...(bPlan.answer ?? rootAnswer ? { answerText: bPlan.answer ?? rootAnswer } : {}),
        ...(bPlan.assumptions ?? rootAssumptions ? { assumptions: bPlan.assumptions ?? rootAssumptions } : {})
      })
    }
  } else if (route.plan.kind === "plan") {
    slices.push({
      scopeId: "shared",
      candidateHash: hashActions(route.plan.actions, seq + 1),
      actions: [...route.plan.actions],
      ...(rootAnswer ? { answerText: rootAnswer } : {}),
      ...(rootAssumptions ? { assumptions: rootAssumptions } : {})
    })
  }

  const finalPlan: PlanEnvelope =
    route.plan.kind === "plan" && goalOverride
      ? { ...route.plan, goal: goalOverride }
      : route.plan
  return { plan: finalPlan, slices }
}

export interface DsActionReferenceDirectory {
  readonly materializedPoints: readonly string[]
  readonly materializedLines: readonly string[]
  readonly materializedConics: readonly string[]
  readonly declaredOnly: readonly string[]
  readonly truncated: boolean
}

export interface DsActionSession {
  referenceDirectory(branchId?: string): DsActionReferenceDirectory
  execute(toolName: string, rawInput: unknown): DsActionExecutionResult
  currentSnapshot(): ReturnType<ReturnType<typeof createSpeculativeCanvas>["snapshot"]>
  stateSlices(): readonly DsActionStateSlice[]
}

const DS_ACTION_DESCRIPTIONS: Record<DsActionName, string> = {
  declare_entity: "Declare an entity name/kind in scope/state; this does not draw geometry. Use construct_point or another construction action to materialize it.",
  add_relation: "Attach a named geometric relation (length/perpendicular/parallel/angle/ratio/tangent).",
  choose_strategy: "Select a geometric construction strategy for an entity.",
  construct_base: "Construct a base polygon or reference frame in 2D/3D.",
  construct_point: "Construct a named point: id with x,y or x,y,z for free vertices, or bind a moving point onto a host entity via hostId (+ parameter / u / v / x,y,z), planePoints (point in plane/face), or from,to,ratio (point on segment/edge).",
  construct_line: "Construct a named 2D line with id: use existing point names from and to, equation (also supports sqrt(...) like 'y=sqrt(6)/2*x-2'), throughPointId+slope/dx,dy, exact conic chord-ratio solver throughPointId+conicId+chordRatio (for vector EC = λ·CF on a conic!), or finite equation coefficients a,b,c for a*x+b*y+c=0.",
  construct_segment: "Construct a segment between two existing named points; provide both from and to references.",
  construct_intersection: "Intersect lineA with either lineB or conicId. Pass optional excludePointId to avoid re-picking an existing anchor point on conic, or selection min_x/max_x/min_y/max_y.",
  construct_circle: "Construct a 2D circle ONLY (never for 3D spheres: use construct_circumsphere or construct_solid(kind='sphere') in 3D). Supports center/radius, centerId, or equation.",
  construct_conic: "Construct ellipse/hyperbola/parabola. STRONGLY PREFER passing equation (e.g. 'x^2/3+y^2/4=1') OR throughPointIds for two existing points (or 1 point with c/e) whenever passing points or irrational semi-axes are involved — NEVER pass a² or b² as radiusX/radiusY (radiusX/radiusY MUST be semi-axes a, b, NOT denominators!). Also supports axis x|y, cx/cy center, and algebraic a/b/c/e/p.",
  construct_tangent: "Construct a live tangent line linked to a conic/moving point (conicId + pointId — works both ON and OUTSIDE a parabola, ellipse, hyperbola, or circle, with optional tangentPointId and branch 0|1) or to a function (functionId like 'f'/'g', expression, optional x0 for tangent, and mode='derivative' or includeDerivative=true).",
  construct_perpendicular: "Construct a line through a point perpendicular to a line.",
  construct_parallel: "Construct a line parallel to lineId: either through throughPointId or shifted by offsetX, offsetY, or perpendicular distance.",
  construct_solid: "Construct a named parametric solid via kernel solver (never raw hand vertices). Supports regular_pyramid, prism, cube, tetrahedron (accepts 6 edges pa,pb,pc,ab,ac,bc for P-ABC OR ab,ac,ad,bc,bd,cd for A-BCD, or 4 materialized vertexNames), perpendicular_pyramid, square_frustum, triangular_frustum, regular_frustum, cylinder, cone, round_frustum (height or slantHeight), sphere (pass inscribedIn=<solidId> to auto-compute exact inscribed sphere / max-volume ball).",
  construct_equal_edge_triangular_prism: "For a right triangular prism whose every edge has symbolic length a: give a named solid id and a positive displayScale; the kernel builds all geometry, not a numeric value for a.",
  construct_circumsphere: "Derive a real 3D circumsphere (default mode='circumsphere') or insphere/max-ball (mode='insphere') from an existing named solid; never provide raw center/radius or 2D construct_circle.",
  construct_face: "Construct a named polygonal face from existing points.",
  construct_fold_state: "Record a pre_fold/post_fold state transition along a hinge.",
  query_measurement: "Geometry & exact higher-math kernel solver: (A) Geometry: metric=distance (targets:[A,B]), area (targets:[A,B,C]), position/coordinates (target:P), line_plane_angle (targets:[L1,L2,P1,P2,P3]), line_angle (targets:[A,B,C,D]), dihedral_angle (targets:[P,A,B,Q]). (B) University Higher-Math exact solvers (NEVER hand-compute): metric=calculus_1d (expression, optional domain:[a,b], x0 for tangent/normal/curvature, limitAt:'0'|'+inf'|'-inf' for limits & discontinuity, compareExpression for dual-curve intersections & area between curves; also returns definiteIntegral, arcLength, revolutionVolumeX, roots, symbolicDerivative), parametric_polar (curveMode:'parametric' with xExpr, yExpr, optional tRange:[t1,t2], t0 OR curveMode:'polar' with rExpr, optional tRange:[th1,th2], t0 for polar area/arcLength), taylor_series (expression, optional center, order, evalAt), fourier_series (optional waveform, halfPeriod, harmonics), lagrange_2d (objective, constraint, optional bounds:[xMin,xMax,yMin,yMax]), surface_3d (expression, optional point:[x0,y0], dirAngleDeg for directional derivative, bounds), ode_solve (rhs+x0+y0+xTarget OR autonomous pExpr+qExpr), double_integral (integrand, integralOrder:'xy'|'yx'|'polar', outerMin, outerMax, innerMin, innerMax), div_curl (pExpr, qExpr, x0, y0), matrix_2x2 (matrix:[[a,b],[c,d]]), probability (distKind, param1, optional param2, interval:[a,b]).",
  query_constraint_status: "Use targets of existing named points and kind=coplanar, fixed_distance (with positive expected), collinear, perpendicular (3 targets [A,B,C] for AB⊥BC or 4 targets [A,B,C,D] for AB⊥CD), or parallel (4 targets [A,B,C,D]) to inspect constraint status.",
  repair_entity: "Rollback or replace a previously staged entity step.",
  repair_constraint: "Update/re-check a constraint status after repair.",
  finish_candidate: "Finalize all speculative actions into a plan envelope for independent verification. Optionally pass normalisations: [{ original, normalized }] to rewrite non-standard phrasing in the prompt into canonical geometry notation.",
  request_clarification: "ONLY use when an image-based prompt omits a required figure or a critical dimension is genuinely missing/contradictory. NEVER use on self-contained pure-text geometry problems with convex polygons (e.g. planar quad), moving points, or folded triangles: use standard convex orientation and a representative fold position satisfying the given perpendicular/parallel conditions."
}

/** The public geometry vocabulary is shared with the kernel dispatch below. */
export const SOLID_KIND_FAMILIES = {
  regular_pyramid: ["regular_pyramid", "square_pyramid", "regular_square_pyramid", "regular_quadrilateral_pyramid", "regular_triangular_pyramid"],
  tetrahedron: ["tetrahedron", "regular_tetrahedron", "triangular_pyramid"],
  prism: ["prism", "triangular_prism", "right_triangular_prism", "rectangular_prism", "square_prism", "right_prism", "regular_prism", "hexagonal_prism", "cube", "cuboid", "box"],
  perpendicular_pyramid: ["perpendicular_pyramid", "quadrilateral_pyramid", "pyramid"],
  pyramidal_frustum: ["square_frustum", "triangular_frustum", "regular_frustum", "frustum_pyramid"],
  cylinder: ["cylinder", "right_circular_cylinder"],
  cone: ["cone", "right_circular_cone"],
  round_frustum: ["round_frustum", "frustum"],
  sphere: ["sphere", "hemisphere"]
} as const

const SOLID_KINDS = Object.values(SOLID_KIND_FAMILIES).flat()

export const CONSTRUCT_EQUAL_EDGE_TRIANGULAR_PRISM_PARAMETERS = {
  type: "object", additionalProperties: false, required: ["id", "displayScale"],
  properties: {
    id: { type: "string" }, displayScale: { type: "number", exclusiveMinimum: 0 },
    vertexNames: { type: "array", items: { type: "string" } },
    label: { type: "string" }, scopeId: { type: "string" }, stateId: { type: "string" }, branchId: { type: "string" }
  }
} as const

export const CONSTRUCT_CIRCUMSPHERE_PARAMETERS = {
  type: "object", additionalProperties: false, required: ["solidId"],
  properties: { solidId: { type: "string" }, mode: { type: "string", enum: ["circumsphere", "insphere"] },
    id: { type: "string" }, output: { type: "string" }, label: { type: "string" },
    scopeId: { type: "string" }, stateId: { type: "string" }, branchId: { type: "string" } }
} as const

export const CONSTRUCT_SOLID_PARAMETERS = {
  type: "object",
  additionalProperties: false,
  required: ["kind"],
  properties: {
    kind: { type: "string", enum: SOLID_KINDS },
    shape: { type: "string", enum: SOLID_KINDS },
    symbol: { type: "string", enum: ["a"] },
    displayScale: { type: "number", exclusiveMinimum: 0 },
    id: { type: "string" }, output: { type: "string" }, label: { type: "string" },
    sideLength: { type: "number", exclusiveMinimum: 0 },
    baseSide: { type: "number", exclusiveMinimum: 0 },
    edgeLength: { type: "number", exclusiveMinimum: 0 },
    height: { type: "number", exclusiveMinimum: 0 },
    slantHeight: { type: "number", exclusiveMinimum: 0 },
    lateralEdge: { type: "number", exclusiveMinimum: 0 },
    radius: { type: "number", exclusiveMinimum: 0 },
    r: { type: "number", exclusiveMinimum: 0 },
    inscribedIn: { type: "string" }, solidId: { type: "string" },
    radiusBottom: { type: "number", exclusiveMinimum: 0 },
    radiusTop: { type: "number", exclusiveMinimum: 0 },
    bottomSide: { type: "number", exclusiveMinimum: 0 },
    topSide: { type: "number", exclusiveMinimum: 0 },
    lowerSide: { type: "number", exclusiveMinimum: 0 },
    upperSide: { type: "number", exclusiveMinimum: 0 },
    a1b1: { type: "number", exclusiveMinimum: 0 },
    aa1: { type: "number", exclusiveMinimum: 0 },
    sides: { type: "number" },
    ab: { type: "number", exclusiveMinimum: 0 }, ac: { type: "number", exclusiveMinimum: 0 },
    ad: { type: "number", exclusiveMinimum: 0 }, bc: { type: "number", exclusiveMinimum: 0 },
    bd: { type: "number", exclusiveMinimum: 0 }, cd: { type: "number", exclusiveMinimum: 0 },
    pa: { type: "number", exclusiveMinimum: 0 }, pb: { type: "number", exclusiveMinimum: 0 },
    pc: { type: "number", exclusiveMinimum: 0 },
    width: { type: "number", exclusiveMinimum: 0 }, depth: { type: "number", exclusiveMinimum: 0 },
    upperBase: { type: "number", exclusiveMinimum: 0 }, lowerBase: { type: "number", exclusiveMinimum: 0 },
    topBase: { type: "number", exclusiveMinimum: 0 }, bottomBase: { type: "number", exclusiveMinimum: 0 },
    baseHeight: { type: "number", exclusiveMinimum: 0 },
    isRightTrapezoid: { type: "boolean" },
    origin: {
      type: "object",
      properties: { x: { type: "number" }, y: { type: "number" }, z: { type: "number" } }
    },
    vertexNames: { type: "array", items: { type: "string" } },
    baseVertexNames: { type: "array", items: { type: "string" } },
    baseLabels: { type: "array", items: { type: "string" } },
    topLabels: { type: "array", items: { type: "string" } },
    apexName: { type: "string" }, footName: { type: "string" },
    scopeId: { type: "string" }, stateId: { type: "string" }, branchId: { type: "string" }
  }
} as const

const PLANAR_ENTITY_FIELDS = {
  id: { type: "string" }, output: { type: "string" }, label: { type: "string" },
  scopeId: { type: "string" }, stateId: { type: "string" }, branchId: { type: "string" }
} as const

export const DECLARE_ENTITY_PARAMETERS = {
  type: "object", additionalProperties: false, required: ["id"],
  properties: { id: { type: "string" }, kind: { type: "string" }, scopeId: { type: "string" },
    stateId: { type: "string" }, branchId: { type: "string" } }
} as const

const CONSTRUCT_CONIC_PARAMETERS = {
  type: "object", additionalProperties: false, required: ["id", "conicType"],
  properties: { ...PLANAR_ENTITY_FIELDS,
    conicType: { type: "string", enum: ["ellipse", "hyperbola", "parabola"] },
    equation: { type: "string" },
    radiusX: { type: "number", exclusiveMinimum: 0 }, radiusY: { type: "number", exclusiveMinimum: 0 },
    radius: { type: "number", exclusiveMinimum: 0 }, r: { type: "number", exclusiveMinimum: 0 },
    a: { type: "number", exclusiveMinimum: 0 }, b: { type: "number", exclusiveMinimum: 0 },
    c: { type: "number", exclusiveMinimum: 0 }, e: { type: "number", exclusiveMinimum: 0 },
    eccentricity: { type: "number", exclusiveMinimum: 0 }, p: { type: "number" },
    focalParameter: { type: "number" }, axis: { type: "string", enum: ["x", "y"] },
    throughPointIds: { type: "array", items: { type: "string" } },
    vx: { type: "number" }, vy: { type: "number" }, cx: { type: "number" }, cy: { type: "number" }
  }
} as const
const CONSTRUCT_POINT_PARAMETERS = {
  type: "object", additionalProperties: false, required: ["id"],
  properties: { ...PLANAR_ENTITY_FIELDS, x: { type: "number" }, y: { type: "number" }, z: { type: "number" },
    position: { type: "object", properties: { x: { type: "number" }, y: { type: "number" }, z: { type: "number" } } },
    from: { type: "string" }, to: { type: "string" }, ratio: { type: "number" },
    hostId: { type: "string" }, parameter: { type: "number" }, u: { type: "number" }, v: { type: "number" },
    planePoints: { type: "array", items: { type: "string" } } }
} as const
export const CONSTRUCT_SEGMENT_PARAMETERS = {
  type: "object", additionalProperties: false, required: ["from", "to"],
  properties: { ...PLANAR_ENTITY_FIELDS, from: { type: "string" }, to: { type: "string" } }
} as const
const CONSTRUCT_LINE_PARAMETERS = {
  type: "object", additionalProperties: false, required: ["id"],
  properties: { ...PLANAR_ENTITY_FIELDS, from: { type: "string" }, to: { type: "string" },
    equation: { type: "string" }, slope: { type: "number" }, k: { type: "number" }, intercept: { type: "number" },
    throughPointId: { type: "string" }, pointId: { type: "string" }, dx: { type: "number" }, dy: { type: "number" },
    conicId: { type: "string" }, chordRatio: { type: "number", exclusiveMinimum: 0 },
    branch: { type: "number" },
    a: { type: "number" }, b: { type: "number" }, c: { type: "number" } }
} as const
export const CONSTRUCT_INTERSECTION_PARAMETERS = {
  type: "object", additionalProperties: false, required: ["lineA"],
  properties: { ...PLANAR_ENTITY_FIELDS, lineA: { type: "string" }, lineB: { type: "string" },
    conicId: { type: "string" }, circleId: { type: "string" }, curveId: { type: "string" }, excludePointId: { type: "string" },
    selection: { type: "string", enum: ["min_x", "max_x", "min_y", "max_y"] } }
} as const
const CONSTRUCT_CIRCLE_PARAMETERS = {
  type: "object", additionalProperties: false,
  properties: { ...PLANAR_ENTITY_FIELDS, equation: { type: "string" }, centerId: { type: "string" },
    center: { type: "object", properties: { x: { type: "number" }, y: { type: "number" } } },
    cx: { type: "number" }, cy: { type: "number" },
    radius: { type: "number", exclusiveMinimum: 0 }, r: { type: "number", exclusiveMinimum: 0 } }
} as const
const CONSTRUCT_TANGENT_PARAMETERS = {
  type: "object", additionalProperties: false,
  properties: { ...PLANAR_ENTITY_FIELDS, conicId: { type: "string" }, pointId: { type: "string" }, throughPointId: { type: "string" },
    tangentPointId: { type: "string" }, branch: { type: "number" },
    selection: { type: "string", enum: ["min_x", "max_x", "min_y", "max_y"] },
    functionId: { type: "string" }, functionLabel: { type: "string" }, expression: { type: "string" }, x0: { type: "number" }, x: { type: "number" },
    domain: { type: "array", items: { type: "number" } },
    mode: { type: "string", enum: ["tangent", "derivative", "integral", "graph"] },
    includeDerivative: { type: "boolean" } }
} as const
const CONSTRUCT_PERP_PARALLEL_PARAMETERS = {
  type: "object", additionalProperties: false, required: ["lineId", "throughPointId"],
  properties: { ...PLANAR_ENTITY_FIELDS, lineId: { type: "string" }, throughPointId: { type: "string" } }
} as const
const CONSTRUCT_PARALLEL_PARAMETERS = {
  type: "object", additionalProperties: false, required: ["lineId"],
  properties: { ...PLANAR_ENTITY_FIELDS, lineId: { type: "string" }, throughPointId: { type: "string" },
    offsetX: { type: "number" }, offsetY: { type: "number" }, distance: { type: "number" } }
} as const
const CONSTRUCT_BASE_PARAMETERS = {
  type: "object", additionalProperties: false,
  properties: { ...PLANAR_ENTITY_FIELDS, shape: { type: "string" }, kind: { type: "string" },
    sideLength: { type: "number", exclusiveMinimum: 0 }, baseSide: { type: "number", exclusiveMinimum: 0 },
    edgeLength: { type: "number", exclusiveMinimum: 0 }, sides: { type: "number", exclusiveMinimum: 0 },
    radius: { type: "number", exclusiveMinimum: 0 }, upperBase: { type: "number", exclusiveMinimum: 0 },
    lowerBase: { type: "number", exclusiveMinimum: 0 }, baseHeight: { type: "number", exclusiveMinimum: 0 },
    width: { type: "number", exclusiveMinimum: 0 }, depth: { type: "number", exclusiveMinimum: 0 },
    ab: { type: "number", exclusiveMinimum: 0 }, bc: { type: "number", exclusiveMinimum: 0 },
    ac: { type: "number", exclusiveMinimum: 0 },
    vertexNames: { type: "array", items: { type: "string" } } }
} as const
const CONSTRUCT_FACE_PARAMETERS = {
  type: "object", additionalProperties: false,
  properties: { ...PLANAR_ENTITY_FIELDS, vertexNames: { type: "array", items: { type: "string" } },
    pointIds: { type: "array", items: { type: "string" } } }
} as const
const CONSTRUCT_FOLD_STATE_PARAMETERS = {
  type: "object", additionalProperties: false, required: ["vertexNames", "hinge", "apex", "apexAs", "angle"],
  properties: { ...PLANAR_ENTITY_FIELDS, preStateId: { type: "string" },
    vertexNames: { type: "array", items: { type: "string" } },
    hinge: { type: "object", required: ["from", "to"], properties: { from: { type: "string" }, to: { type: "string" } } },
    apex: { type: "string" }, apexAs: { type: "string" }, angle: { type: "number" } }
} as const
const ADD_RELATION_PARAMETERS = {
  type: "object", additionalProperties: false, required: ["kind", "targets"],
  properties: { kind: { type: "string" }, targets: { type: "array", items: { type: "string" } },
    value: { type: "number" }, expression: { type: "string" }, domain: { type: "array", items: { type: "number" } },
    scopeId: { type: "string" }, stateId: { type: "string" }, branchId: { type: "string" } }
} as const
const CHOOSE_STRATEGY_PARAMETERS = {
  type: "object", additionalProperties: false,
  properties: { strategy: { type: "string" }, target: { type: "string" }, entityId: { type: "string" },
    scopeId: { type: "string" }, stateId: { type: "string" }, branchId: { type: "string" } }
} as const
const REPAIR_ACTION_PARAMETERS = {
  type: "object", additionalProperties: false,
  properties: { target: { type: "string" }, reason: { type: "string" },
    branchId: { type: "string" }, scopeId: { type: "string" }, stateId: { type: "string" } }
} as const
const FINISH_CANDIDATE_PARAMETERS = {
  type: "object", additionalProperties: false,
  properties: {
    goal: { type: "string" },
    scopeId: { type: "string" },
    answer: { type: "string" },
    normalisations: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["original", "normalized"],
        properties: {
          original: { type: "string" },
          normalized: { type: "string" }
        }
      }
    }
  }
} as const
const REQUEST_CLARIFICATION_PARAMETERS = {
  type: "object", additionalProperties: false,
  properties: { goal: { type: "string" }, reason: { type: "string" },
    questions: { type: "array", items: { type: "string" } } }
} as const
const QUERY_MEASUREMENT_PARAMETERS = {
  type: "object", additionalProperties: false, required: ["metric"],
  properties: {
    metric: {
      type: "string",
      enum: [
        "distance", "position", "coordinates", "area",
        "line_plane_angle", "line_angle", "dihedral_angle",
        "calculus_1d", "parametric_polar", "taylor_series", "fourier_series",
        "lagrange_2d", "surface_3d", "ode_solve",
        "double_integral", "div_curl", "matrix_2x2", "probability"
      ]
    },
    targets: { type: "array", items: { type: "string" } },
    target: { type: "string" },
    expression: { type: "string" },
    compareExpression: { type: "string" },
    limitAt: { type: "string" },
    curveMode: { type: "string", enum: ["parametric", "polar"] },
    xExpr: { type: "string" },
    yExpr: { type: "string" },
    rExpr: { type: "string" },
    tRange: { type: "array", items: { type: "number" } },
    t0: { type: "number" },
    dirAngleDeg: { type: "number" },
    objective: { type: "string" },
    constraint: { type: "string" },
    rhs: { type: "string" },
    pExpr: { type: "string" },
    qExpr: { type: "string" },
    integrand: { type: "string" },
    domain: { type: "array", items: { type: "number" } },
    bounds: { type: "array", items: { type: "number" } },
    interval: { type: "array", items: { type: "number" } },
    point: { type: "array", items: { type: "number" } },
    x0: { type: "number" },
    y0: { type: "number" },
    xTarget: { type: "number" },
    center: { type: "number" },
    order: { type: "number" },
    evalAt: { type: "number" },
    halfPeriod: { type: "number" },
    harmonics: { type: "number" },
    waveform: { type: "string", enum: ["square", "sawtooth", "triangle", "full_rectified"] },
    integralOrder: { type: "string", enum: ["xy", "yx", "polar"] },
    outerMin: { type: "string" },
    outerMax: { type: "string" },
    innerMin: { type: "string" },
    innerMax: { type: "string" },
    matrix: { type: "array", items: { type: "array", items: { type: "number" } } },
    distKind: { type: "string", enum: ["normal", "student_t", "chi_square", "exponential", "binomial", "poisson"] },
    param1: { type: "number" },
    param2: { type: "number" }
  }
} as const
const QUERY_CONSTRAINT_STATUS_PARAMETERS = {
  type: "object", additionalProperties: false, required: ["targets"],
  properties: { kind: { type: "string", enum: ["coplanar", "fixed_distance", "collinear", "perpendicular", "parallel"] },
    targets: { type: "array", items: { type: "string" } }, expected: { type: "number", exclusiveMinimum: 0 },
    value: { type: "number", exclusiveMinimum: 0 } }
} as const

export function buildDsActionToolSchemas(options: { includeUnimplemented?: boolean } = {}) {
  const names = options.includeUnimplemented ? DS_ACTION_TOOL_NAMES : IMPLEMENTED_DS_ACTION_TOOLS
  return names.map((name) => ({
    type: "function",
    function: {
      name,
      description: DS_ACTION_DESCRIPTIONS[name],
      parameters: name === "declare_entity" ? DECLARE_ENTITY_PARAMETERS
        : name === "add_relation" ? ADD_RELATION_PARAMETERS
        : name === "choose_strategy" ? CHOOSE_STRATEGY_PARAMETERS
        : name === "construct_solid" ? CONSTRUCT_SOLID_PARAMETERS
        : name === "construct_equal_edge_triangular_prism" ? CONSTRUCT_EQUAL_EDGE_TRIANGULAR_PRISM_PARAMETERS
        : name === "construct_circumsphere" ? CONSTRUCT_CIRCUMSPHERE_PARAMETERS
        : name === "construct_base" ? CONSTRUCT_BASE_PARAMETERS
        : name === "construct_face" ? CONSTRUCT_FACE_PARAMETERS
        : name === "construct_fold_state" ? CONSTRUCT_FOLD_STATE_PARAMETERS
        : name === "construct_circle" ? CONSTRUCT_CIRCLE_PARAMETERS
        : name === "construct_conic" ? CONSTRUCT_CONIC_PARAMETERS
        : name === "construct_tangent" ? CONSTRUCT_TANGENT_PARAMETERS
        : name === "construct_perpendicular" ? CONSTRUCT_PERP_PARALLEL_PARAMETERS
        : name === "construct_parallel" ? CONSTRUCT_PARALLEL_PARAMETERS
        : name === "construct_point" ? CONSTRUCT_POINT_PARAMETERS
        : name === "construct_line" ? CONSTRUCT_LINE_PARAMETERS
        : name === "construct_segment" ? CONSTRUCT_SEGMENT_PARAMETERS
        : name === "construct_intersection" ? CONSTRUCT_INTERSECTION_PARAMETERS
        : name === "query_measurement" ? QUERY_MEASUREMENT_PARAMETERS
        : name === "query_constraint_status" ? QUERY_CONSTRAINT_STATUS_PARAMETERS
        : name === "repair_entity" || name === "repair_constraint" ? REPAIR_ACTION_PARAMETERS
        : name === "finish_candidate" ? FINISH_CANDIDATE_PARAMETERS
        : name === "request_clarification" ? REQUEST_CLARIFICATION_PARAMETERS : {
        type: "object",
        additionalProperties: true
      }
    }
  }))
}

export function parseDsActionToolCall(
  toolName: string,
  rawInput: unknown
): DsActionToolCallParsed | DsActionToolCallInvalid {
  if (!isDsActionName(toolName)) {
    return {
      ok: false,
      status: "blocked",
      code: "unexpected_tool_call",
      detail: `tool ${toolName} is outside the closed DS action set`
    }
  }
  let inputObj: unknown = rawInput
  if (typeof rawInput === "string") {
    try {
      inputObj = JSON.parse(rawInput)
    } catch {
      return {
        ok: false,
        status: "repairable",
        code: "invalid_json",
        detail: `action ${toolName} argument must be a JSON object`
      }
    }
  }
  if (typeof inputObj !== "object" || inputObj === null || Array.isArray(inputObj)) {
    return {
      ok: false,
      status: "repairable",
      code: "invalid_schema",
      detail: `action ${toolName} argument must be a plain object`
    }
  }
  return { ok: true, name: toolName, input: inputObj as Record<string, unknown> }
}
