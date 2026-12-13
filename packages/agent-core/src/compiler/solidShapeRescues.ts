import { PLAN_SCHEMA_VERSION, type PlanEnvelope } from "../contracts"
import { constructTetrahedron } from "../solver/tetrahedron"
import { constructSquarePyramid } from "../solver/pyramid"
import { constructRegularSquarePyramid } from "../solver/regularPyramid"
import { constructRegularTriangularPyramid } from "../solver/regularTriangularPyramid"
import { constructCuboid } from "../solver/cuboid"
import { constructRightPrism } from "../solver/prism"
import { constructRightTrapezoidPrism } from "../solver/trapezoidPrism"
import { constructPerpendicularPyramid } from "../solver/perpendicularPyramid"
import { constructDihedralTriangle } from "../solver/dihedral"
import { missingNamedPoints } from "../diagramVerification"
import { normalizeGeometryPrompt, expandExamShorthand } from "../latexNormalisation"
import { type PlanCompileContext, type PlanCompileResult, type CompileOnceOutcome, planDiagnostic } from "./planCompilerTypes"
import { vertexNamesOf } from "./planValidation"
import { compileOnce } from "./compileOnce"
import {
  cutFoldedCorner,
  materialisedAssumptions,
  materialisedPointActions,
  conflictingMaterialisedPoints
} from "./witnessCoordinates"
import { rescueWithSolvedFoldAngle } from "./foldRescues"

/**
 * **六条棱长 → 四面体坐标**（2026-10-19，P1-1）。
 *
 * 现场：三棱锥 P-ABC，底面等边 2，PA=PB=2，PC=√6；模型坐标算错，核验失败。
 * 六条棱都给了，坐标应由解析构造给出。这里是救援：只在模型计划失败时用题面重新构造，
 * 最终仍由同一个核验器按八条/六条题设判定。
 */
function pairKey(first: string, second: string): string {
  return [first, second].sort().join("-")
}

function parseLengthLiteral(literal: string): number | null {
  if (literal.startsWith("√")) {
    const value = Number(literal.slice(1))
    return Number.isFinite(value) && value > 0 ? Math.sqrt(value) : null
  }
  const value = Number(literal)
  return Number.isFinite(value) && value > 0 ? value : null
}

function readTetrahedronShape(prompt: string): { apex: string; base: [string, string, string] } | null {
  const pyramid = /三棱锥\s*([A-Z])\s*-\s*([A-Z])([A-Z])([A-Z])/.exec(prompt)
  if (pyramid !== null) return { apex: pyramid[1]!, base: [pyramid[2]!, pyramid[3]!, pyramid[4]!] }
  const tetrahedron = /四面体\s*([A-Z])([A-Z])([A-Z])([A-Z])/.exec(prompt)
  if (tetrahedron !== null) return { apex: tetrahedron[1]!, base: [tetrahedron[2]!, tetrahedron[3]!, tetrahedron[4]!] }
  return null
}

export function rescueWithTetrahedronEdges(context: PlanCompileContext, first: CompileOnceOutcome): PlanCompileResult | null {
  if (first.result.diagramVerification?.status === "passed" || first.plan === null || first.obligations === null || context.prompt === undefined) return null
  const prompt = normalizeGeometryPrompt(context.prompt)
  const shape = readTetrahedronShape(prompt)
  if (shape === null) return null

  const lengths = new Map<string, number>()
  for (const obligation of first.obligations.ir.obligations) {
    if (obligation.kind !== "fixedLength" || obligation.targets.length !== 2 || typeof obligation.expected !== "number") continue
    lengths.set(pairKey(obligation.targets[0]!, obligation.targets[1]!), obligation.expected)
  }
  // `PA=PB=2` 这类链式写法解析器只读到后一段，这里补前一段。
  for (const match of prompt.matchAll(/([A-Z])([A-Z])=([A-Z])([A-Z])=([0-9.]+|√[0-9.]+)/g)) {
    const value = parseLengthLiteral(match[5]!)
    if (value === null) continue
    lengths.set(pairKey(match[1]!, match[2]!), value)
    lengths.set(pairKey(match[3]!, match[4]!), value)
  }
  for (const match of prompt.matchAll(/([A-Z])([A-Z])=([0-9.]+|√[0-9.]+)/g)) {
    const value = parseLengthLiteral(match[3]!)
    if (value !== null) lengths.set(pairKey(match[1]!, match[2]!), value)
  }

  const equilateral = /△?([A-Z])([A-Z])([A-Z])是边长为([0-9.]+)的等边三角形/.exec(prompt)
  if (equilateral !== null) {
    const names = [equilateral[1]!, equilateral[2]!, equilateral[3]!]
    const value = Number(equilateral[4])
    if (Number.isFinite(value) && value > 0 && names.every((name) => shape.base.includes(name))) {
      for (const [left, right] of [[names[0], names[1]], [names[1], names[2]], [names[0], names[2]]] as const) {
        lengths.set(pairKey(left!, right!), value)
      }
    }
  }

  const get = (left: string, right: string): number | undefined => lengths.get(pairKey(left, right))
  const [baseA, baseB, baseC] = shape.base
  const measures = {
    ab: get(baseA, baseB),
    ac: get(baseA, baseC),
    bc: get(baseB, baseC),
    pa: get(shape.apex, baseA),
    pb: get(shape.apex, baseB),
    pc: get(shape.apex, baseC)
  }
  if (Object.values(measures).some((value) => value === undefined)) return null
  const points = constructTetrahedron(measures as { ab: number; ac: number; bc: number; pa: number; pb: number; pc: number })
  if (points === null) return null

  const plan: Extract<PlanEnvelope, { kind: "plan" }> = {
    schemaVersion: PLAN_SCHEMA_VERSION,
    kind: "plan",
    goal: "由六条棱长构造的四面体",
    factIds: [],
    actions: [{
      actionId: "solid.create_polyhedron",
      actionKey: "tetrahedron",
      factIds: [],
      inputs: {
        alias: "tetrahedron",
        vertexNames: [baseA, baseB, baseC, shape.apex],
        vertices: [points.a, points.b, points.c, points.p],
        faces: [[0, 2, 1], [0, 1, 3], [1, 2, 3], [2, 0, 3]]
      }
    }]
  }

  const compiled = compileOnce(plan, { ...context, prompt: expandExamShorthand(prompt) })
  if (!compiled.result.ok || compiled.result.draftDocument === null || compiled.result.diagramVerification?.status !== "passed") return null
  return {
    ...compiled.result,
    assumptions: [...compiled.result.assumptions, {
      id: "witness.tetrahedron",
      text: "六条棱长由解析构造给出坐标（不是模型心算）；最终仍按题设核验。",
      kind: "witness",
      value: { apex: shape.apex, base: shape.base, measures },
      overridable: true,
      path: "envelope.actions[0].inputs.vertices"
    }],
    materialisedActions: compiled.result.actions
  }
}

/**
 * **正方形底四棱锥的解析构造**（2026-10-19，P1-1，solid-10）。
 *
 * 题面：四棱锥 P-ABCD，底面正方形，AB=a，PC=PD=r，∠PCA=θ。坐标由
 * `constructSquarePyramid` 解出；这里只负责识别构型、取参数、重编核验。
 */
/**
 * **正四棱锥（只给底边与侧棱）**（2026-10-19，P1-1，solid-24）：
 * 顶点在底面中心正上方，h²=l²−a²/2；不依赖点名，图上的默认名是 A–D、P。
 */
/**
 * **正三棱锥（只给底边与侧棱）**（2026-10-19，P1-1）：
 * 顶点在底面正三角形中心正上方，h²=l²−a²/3；默认名 A、B、C、P。
 */
/**
 * **长方体（长、宽、高）**（2026-10-19，P1-1）：题面给 AB、AD、AA₁ 时直接解析构造。
 */
export function rescueWithCuboid(context: PlanCompileContext, first: CompileOnceOutcome): PlanCompileResult | null {
  if (first.result.diagramVerification?.status === "passed" || first.plan === null || context.prompt === undefined) return null
  const prompt = normalizeGeometryPrompt(context.prompt)
  if (!prompt.includes("长方体")) return null
  const read = (pattern: RegExp): number | null => {
    const match = pattern.exec(prompt)
    return match === null ? null : parseLengthLiteral(match[1]!)
  }
  const length = read(/AB\s*=\s*([0-9.]+|√[0-9.]+)/)
  const width = read(/AD\s*=\s*([0-9.]+|√[0-9.]+)/)
  const height = read(/AA₁\s*=\s*([0-9.]+|√[0-9.]+)/)
  if (length === null || width === null || height === null) return null
  const points = constructCuboid(length, width, height)
  if (points === null) return null
  const shape = /长方体\s*([A-Z])([A-Z])([A-Z])([A-Z])\s*-\s*([A-Z])₁([A-Z])₁([A-Z])₁([A-Z])₁/.exec(prompt)
  const names = shape === null ? ["A", "B", "C", "D", "A₁", "B₁", "C₁", "D₁"] : [shape[1]!, shape[2]!, shape[3]!, shape[4]!, `${shape[5]!}₁`, `${shape[6]!}₁`, `${shape[7]!}₁`, `${shape[8]!}₁`]
  const plan: Extract<PlanEnvelope, { kind: "plan" }> = {
    schemaVersion: PLAN_SCHEMA_VERSION,
    kind: "plan",
    goal: "由长、宽、高解析构造的长方体",
    factIds: [],
    actions: [{
      actionId: "solid.create_polyhedron",
      actionKey: "cuboid",
      factIds: [],
      inputs: {
        alias: "cuboid",
        vertexNames: names,
        vertices: [points.a, points.b, points.c, points.d, points.a1, points.b1, points.c1, points.d1],
        faces: [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]
      }
    }]
  }
  const compiled = compileOnce(plan, { ...context, prompt: expandExamShorthand(prompt) })
  if (!compiled.result.ok || compiled.result.draftDocument === null) return null
  if (compiled.result.diagramVerification !== undefined && compiled.result.diagramVerification.status !== "passed") return null
  return {
    ...compiled.result,
    assumptions: [...compiled.result.assumptions, {
      id: "witness.cuboid",
      text: "长方体按 AB、AD、AA₁ 解析构造：底面矩形 + 竖直高。",
      kind: "witness",
      value: { length, width, height },
      overridable: true,
      path: "envelope.actions[0].inputs.vertices"
    }],
    materialisedActions: compiled.result.actions
  }
}

export function rescueWithRegularTriangularPyramid(context: PlanCompileContext, first: CompileOnceOutcome): PlanCompileResult | null {
  if (first.result.diagramVerification?.status === "passed" || first.plan === null || context.prompt === undefined) return null
  const prompt = normalizeGeometryPrompt(context.prompt)
  if (!prompt.includes("正三棱锥")) return null
  const sideMatch = /底面边长(?:为)?\s*([0-9.]+|√[0-9.]+)/.exec(prompt)
  const lateralMatch = /侧棱长(?:为)?\s*([0-9.]+|√[0-9.]+)/.exec(prompt)
  if (sideMatch === null || lateralMatch === null) return null
  const side = parseLengthLiteral(sideMatch[1]!)
  const lateral = parseLengthLiteral(lateralMatch[1]!)
  if (side === null || lateral === null) return null
  const points = constructRegularTriangularPyramid(side, lateral)
  if (points === null) return null
  const plan: Extract<PlanEnvelope, { kind: "plan" }> = {
    schemaVersion: PLAN_SCHEMA_VERSION,
    kind: "plan",
    goal: "由底面边长与侧棱长解析构造的正三棱锥",
    factIds: [],
    actions: [{
      actionId: "solid.create_polyhedron",
      actionKey: "regular-triangular-pyramid",
      factIds: [],
      inputs: {
        alias: "regular-triangular-pyramid",
        vertexNames: ["A", "B", "C", "P"],
        vertices: [points.a, points.b, points.c, points.p],
        faces: [[0, 1, 2], [0, 1, 3], [1, 2, 3], [2, 0, 3]]
      }
    }]
  }
  const compiled = compileOnce(plan, { ...context, prompt: expandExamShorthand(prompt) })
  if (!compiled.result.ok || compiled.result.draftDocument === null) return null
  if (compiled.result.diagramVerification !== undefined && compiled.result.diagramVerification.status !== "passed") return null
  return {
    ...compiled.result,
    assumptions: [...compiled.result.assumptions, {
      id: "witness.regularTriangularPyramid",
      text: "正三棱锥按底边 a 与侧棱 l 解析构造：顶点在底面中心正上方，h²=l²−a²/3。",
      kind: "witness",
      value: { side, lateral },
      overridable: true,
      path: "envelope.actions[0].inputs.vertices"
    }],
    materialisedActions: compiled.result.actions
  }
}

export function rescueWithRegularSquarePyramid(context: PlanCompileContext, first: CompileOnceOutcome): PlanCompileResult | null {
  if (first.result.diagramVerification?.status === "passed" || first.plan === null || context.prompt === undefined) return null
  const prompt = normalizeGeometryPrompt(context.prompt)
  if (!prompt.includes("正四棱锥")) return null
  const sideMatch = /底面边长(?:为)?\s*([0-9.]+|√[0-9.]+)/.exec(prompt)
  const lateralMatch = /侧棱长(?:为)?\s*([0-9.]+|√[0-9.]+)/.exec(prompt)
  if (sideMatch === null || lateralMatch === null) return null
  const side = parseLengthLiteral(sideMatch[1]!)
  const lateral = parseLengthLiteral(lateralMatch[1]!)
  if (side === null || lateral === null) return null
  const points = constructRegularSquarePyramid(side, lateral)
  if (points === null) return null
  const plan: Extract<PlanEnvelope, { kind: "plan" }> = {
    schemaVersion: PLAN_SCHEMA_VERSION,
    kind: "plan",
    goal: "由底面边长与侧棱长解析构造的正四棱锥",
    factIds: [],
    actions: [{
      actionId: "solid.create_polyhedron",
      actionKey: "regular-square-pyramid",
      factIds: [],
      inputs: {
        alias: "regular-square-pyramid",
        vertexNames: ["A", "B", "C", "D", "P"],
        vertices: [points.a, points.b, points.c, points.d, points.p],
        faces: [[0, 1, 2, 3], [0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4]]
      }
    }]
  }
  const compiled = compileOnce(plan, { ...context, prompt: expandExamShorthand(prompt) })
  if (!compiled.result.ok || compiled.result.draftDocument === null) return null
  if (compiled.result.diagramVerification !== undefined && compiled.result.diagramVerification.status !== "passed") return null
  return {
    ...compiled.result,
    assumptions: [...compiled.result.assumptions, {
      id: "witness.regularSquarePyramid",
      text: "正四棱锥按底边 a 与侧棱 l 解析构造：顶点在底面中心正上方，h²=l²−a²/2。",
      kind: "witness",
      value: { side, lateral },
      overridable: true,
      path: "envelope.actions[0].inputs.vertices"
    }],
    materialisedActions: compiled.result.actions
  }
}

export function rescueWithSquarePyramid(context: PlanCompileContext, first: CompileOnceOutcome): PlanCompileResult | null {
  if (first.result.diagramVerification?.status === "passed" || first.plan === null || first.obligations === null || context.prompt === undefined) return null
  const prompt = normalizeGeometryPrompt(context.prompt)
  if (!prompt.includes("正方形")) return null
  const shape = /四棱锥\s*([A-Z])\s*-\s*([A-Z])([A-Z])([A-Z])([A-Z])/.exec(prompt)
  if (shape === null) return null
  const apex = shape[1]!
  const base = [shape[2]!, shape[3]!, shape[4]!, shape[5]!] as const

  const lengths = new Map<string, number>()
  for (const obligation of first.obligations.ir.obligations) {
    if (obligation.kind !== "fixedLength" || obligation.targets.length !== 2 || typeof obligation.expected !== "number") continue
    lengths.set(pairKey(obligation.targets[0]!, obligation.targets[1]!), obligation.expected)
  }
  for (const match of prompt.matchAll(/([A-Z])([A-Z])=([A-Z])([A-Z])=([0-9.]+|√[0-9.]+)/g)) {
    const value = parseLengthLiteral(match[5]!)
    if (value === null) continue
    lengths.set(pairKey(match[1]!, match[2]!), value)
    lengths.set(pairKey(match[3]!, match[4]!), value)
  }
  for (const match of prompt.matchAll(/([A-Z])([A-Z])=([0-9.]+|√[0-9.]+)/g)) {
    const value = parseLengthLiteral(match[3]!)
    if (value !== null) lengths.set(pairKey(match[1]!, match[2]!), value)
  }
  const lengthOf = (left: string, right: string): number | undefined => lengths.get(pairKey(left, right))
  const side = lengthOf(base[0], base[1])
  const apexToC = lengthOf(apex, base[2])
  const apexToD = lengthOf(apex, base[3])
  if (side === undefined || apexToC === undefined || apexToD === undefined) return null
  const angle = new RegExp(`∠${apex}${base[2]}${base[0]}\\s*=\\s*([0-9.]+)°`).exec(prompt)
  if (angle === null) return null
  const anglePcaDegrees = Number(angle[1])
  const points = constructSquarePyramid({ side, apexToC, apexToD, anglePcaDegrees })
  if (points === null) return null

  const plan: Extract<PlanEnvelope, { kind: "plan" }> = {
    schemaVersion: PLAN_SCHEMA_VERSION,
    kind: "plan",
    goal: "由底面正方形与顶点距离/角度构造的四棱锥",
    factIds: [],
    actions: [{
      actionId: "solid.create_polyhedron",
      actionKey: "square-pyramid",
      factIds: [],
      inputs: {
        alias: "square-pyramid",
        vertexNames: [base[0], base[1], base[2], base[3], apex],
        vertices: [points.a, points.b, points.c, points.d, points.p],
        faces: [[0, 1, 2, 3], [0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4]]
      }
    }]
  }
  const compiled = compileOnce(plan, { ...context, prompt: expandExamShorthand(prompt) })
  if (!compiled.result.ok || compiled.result.draftDocument === null || compiled.result.diagramVerification?.status !== "passed") return null
  return {
    ...compiled.result,
    assumptions: [...compiled.result.assumptions, {
      id: "witness.squarePyramid",
      text: "由底面正方形、PC=PD 与 ∠PCA 解析构造顶点坐标；最终仍按题设核验。",
      kind: "witness",
      value: { apex, base, side, apexToC, apexToD, anglePcaDegrees },
      overridable: true,
      path: "envelope.actions[0].inputs.vertices"
    }],
    materialisedActions: compiled.result.actions
  }
}

/**
 * **右三棱柱的解析构造**（2026-10-19，P1-1，solid-13）。
 *
 * 题面：三棱柱 ABC-A₁B₁C₁，AA₁=L，A₁C⊥底面，∠ACB=90°，
 * A₁ 到平面 BCC₁B₁ 的距离 d1，直线 AA₁ 与 BB₁ 的距离 d2。
 * 距离类条件目前解析器读不出，所以这里允许 **unverified** 结果，但绝不把 failed 当成功。
 */
export function rescueWithRightPrism(context: PlanCompileContext, first: CompileOnceOutcome): PlanCompileResult | null {
  if (first.result.diagramVerification?.status === "passed" || first.plan === null || first.obligations === null || context.prompt === undefined) return null
  const prompt = normalizeGeometryPrompt(context.prompt)
  const shape = /三棱柱\s*([A-Z])([A-Z])([A-Z])\s*-\s*([A-Z])₁([A-Z])₁([A-Z])₁/.exec(prompt)
  if (shape === null) return null
  const base = [shape[1]!, shape[2]!, shape[3]!] as const
  const top = [`${shape[4]!}₁`, `${shape[5]!}₁`, `${shape[6]!}₁`] as const
  const rightAngle = new RegExp(`∠${base[0]}${base[2]}${base[1]}\\s*=\\s*90°`).test(prompt)
  if (!rightAngle) return null
  const lateral = new RegExp(`${base[0]}${top[0]}\\s*=\\s*([0-9.]+|√[0-9.]+)`).exec(prompt)
  const toPlane = new RegExp(`${top[0]}到平面[^，。]+?距离为([0-9.]+)`).exec(prompt)
  const lineDistance = /直线[^，。]+?距离为([0-9.]+)/.exec(prompt)
  if (lateral === null || toPlane === null || lineDistance === null) return null
  const lateralLength = parseLengthLiteral(lateral[1]!)
  const apexToPlane = Number(toPlane[1])
  const lateralLineDistance = Number(lineDistance[1])
  if (lateralLength === null || !Number.isFinite(apexToPlane) || !Number.isFinite(lateralLineDistance)) return null
  const points = constructRightPrism({ lateralLength, apexToPlane, lateralLineDistance })
  if (points === null) return null

  const plan: Extract<PlanEnvelope, { kind: "plan" }> = {
    schemaVersion: PLAN_SCHEMA_VERSION,
    kind: "plan",
    goal: "由侧棱长与两个距离构造的右三棱柱",
    factIds: [],
    actions: [{
      actionId: "solid.create_prism",
      actionKey: "right-prism",
      factIds: [],
      inputs: {
        alias: "right-prism",
        basePolygon: [points.a, points.b, points.c],
        vector: { x: points.a1.x - points.a.x, y: points.a1.y - points.a.y, z: points.a1.z - points.a.z },
        vertexNames: [base[0], base[1], base[2], top[0], top[1], top[2]]
      }
    }]
  }
  const compiled = compileOnce(plan, { ...context, prompt: expandExamShorthand(prompt) })
  if (!compiled.result.ok || compiled.result.draftDocument === null || compiled.result.diagramVerification?.status === "failed") return null
  const verified = compiled.result.diagramVerification?.status === "passed"
  return {
    ...compiled.result,
    assumptions: [...compiled.result.assumptions, {
      id: "witness.rightPrism",
      text: verified
        ? "由侧棱长与两个距离解析构造右三棱柱；最终已按题设核验。"
        : "由侧棱长与两个距离解析构造右三棱柱；距离类条件尚未被解析器读出，因此仍标未核验。",
      kind: "witness",
      value: { lateralLength, apexToPlane, lateralLineDistance },
      overridable: true,
      path: "envelope.actions[0].inputs.basePolygon"
    }],
    materialisedActions: compiled.result.actions
  }
}

/**
 * **等腰直角 + 等边 + 二面角**的解析构造（2026-10-19，P1-1，trig-23）。
 *
 * AB 为等腰直角三角形 ABC 的斜边，△ABD 为等边三角形，二面角 C-AB-D=θ。
 * 由 `constructDihedralTriangle` 给出两张共享 AB 的面；AB 长度不参与角度条件，
 * 取 2。二面角/等边能否核验取决于解析器，因此允许 `unverified`，不允许 `failed`。
 */
export function rescueWithDihedralTriangle(context: PlanCompileContext, first: CompileOnceOutcome): PlanCompileResult | null {
  if (first.result.diagramVerification?.status === "passed" || first.plan === null || first.obligations === null || context.prompt === undefined) return null
  const prompt = normalizeGeometryPrompt(context.prompt)
  const right = /△([A-Z])([A-Z])([A-Z])为等腰直角三角形/.exec(prompt)
  const equilateral = /△([A-Z])([A-Z])([A-Z])为等边三角形/.exec(prompt)
  const dihedral = /二面角([A-Z])-([A-Z])([A-Z])-([A-Z])为([0-9.]+)°/.exec(prompt)
  if (right === null || equilateral === null || dihedral === null) return null
  const [a, b, c] = [right[1]!, right[2]!, right[3]!]
  const d = equilateral[3]!
  if (![equilateral[1], equilateral[2]].every((name) => name === a || name === b)) return null
  if (dihedral[1] !== c || ![dihedral[2], dihedral[3]].includes(a) || ![dihedral[2], dihedral[3]].includes(b) || dihedral[4] !== d) return null
  const dihedralDegrees = Number(dihedral[5])
  const points = constructDihedralTriangle({ ab: 2, dihedralDegrees })
  if (points === null) return null

  const plan: Extract<PlanEnvelope, { kind: "plan" }> = {
    schemaVersion: PLAN_SCHEMA_VERSION,
    kind: "plan",
    goal: "由等腰直角、等边与二面角构造的两张面",
    factIds: [],
    actions: [
      {
        actionId: "solid.create_face",
        actionKey: "triangle-abc",
        factIds: [],
        inputs: { alias: "ABC", vertexNames: [a, b, c], vertices: [points.a, points.b, points.c] }
      },
      {
        actionId: "solid.create_face",
        actionKey: "triangle-abd",
        factIds: [],
        inputs: { alias: "ABD", vertexNames: [a, b, d], vertices: [points.a, points.b, points.d] }
      }
    ]
  }
  const compiled = compileOnce(plan, { ...context, prompt: expandExamShorthand(prompt) })
  if (!compiled.result.ok || compiled.result.draftDocument === null || compiled.result.diagramVerification?.status === "failed") return null
  const verified = compiled.result.diagramVerification?.status === "passed"
  return {
    ...compiled.result,
    assumptions: [...compiled.result.assumptions, {
      id: "witness.dihedral",
      text: verified
        ? "由等腰直角、等边与二面角解析构造两张共享 AB 的面；已按题设核验。"
        : "由等腰直角、等边与二面角解析构造两张共享 AB 的面；部分角度条件未解析，仍标未核验。",
      kind: "witness",
      value: { a, b, c, d, ab: 2, dihedralDegrees },
      overridable: true,
      path: "envelope.actions"
    }],
    materialisedActions: compiled.result.actions
  }
}

/**
 * **面环自交 → 按平面角序重排**（2026-10-19，solid-9/20 现场）。
 *
 * 模型给了正确的顶点，但面环顺序写成蝴蝶结（`[0,2,1,3]`），内核报
 * `face ring … self-intersects`。这里只重排**被点名的那些多面体的面环**：
 * 以面中心为原点、面法向为轴，按 atan2 排序；顶点数组与点名顺序不动。
 */
export function rescueWithSortedFaceRings(context: PlanCompileContext, first: CompileOnceOutcome): PlanCompileResult | null {
  if (first.result.ok || first.plan === null) return null
  const indexes = new Set<number>()
  for (const diagnostic of first.result.diagnostics) {
    if (!["degenerate_polyhedron", "degenerate_prism"].includes(diagnostic.code) || !/(self-intersects|自交)/i.test(diagnostic.detail)) continue
    const index = Number(/envelope\.actions\[(\d+)\]/.exec(diagnostic.path)?.[1])
    if (Number.isInteger(index) && index >= 0) indexes.add(index)
  }
  if (indexes.size === 0) return null

  const actions = first.plan.actions.map((action, index) => {
    if (!indexes.has(index)) return action
    if (action.actionId === "solid.create_prism") {
      const inputs = action.inputs as { basePolygon?: unknown }
      if (!Array.isArray(inputs.basePolygon)) return action
      const points = inputs.basePolygon as { x: number; y: number; z: number }[]
      if (points.length < 3) return action
      const center = points.reduce((sum, point) => ({ x: sum.x + point.x / points.length, y: sum.y + point.y / points.length, z: sum.z + point.z / points.length }), { x: 0, y: 0, z: 0 })
      const edgeA = { x: points[1]!.x - points[0]!.x, y: points[1]!.y - points[0]!.y, z: points[1]!.z - points[0]!.z }
      let normal: { x: number; y: number; z: number } | null = null
      for (let cursor = 2; cursor < points.length; cursor += 1) {
        const edgeB = { x: points[cursor]!.x - points[0]!.x, y: points[cursor]!.y - points[0]!.y, z: points[cursor]!.z - points[0]!.z }
        const cross = {
          x: edgeA.y * edgeB.z - edgeA.z * edgeB.y,
          y: edgeA.z * edgeB.x - edgeA.x * edgeB.z,
          z: edgeA.x * edgeB.y - edgeA.y * edgeB.x
        }
        if (Math.hypot(cross.x, cross.y, cross.z) > 1e-12) { normal = cross; break }
      }
      if (normal === null) return action
      const length = Math.hypot(normal.x, normal.y, normal.z)
      const unitNormal = { x: normal.x / length, y: normal.y / length, z: normal.z / length }
      const firstVector = { x: points[0]!.x - center.x, y: points[0]!.y - center.y, z: points[0]!.z - center.z }
      const firstLength = Math.hypot(firstVector.x, firstVector.y, firstVector.z) || 1
      const u = { x: firstVector.x / firstLength, y: firstVector.y / firstLength, z: firstVector.z / firstLength }
      const v = {
        x: unitNormal.y * u.z - unitNormal.z * u.y,
        y: unitNormal.z * u.x - unitNormal.x * u.z,
        z: unitNormal.x * u.y - unitNormal.y * u.x
      }
      const sortedBase = points.map((point) => {
        const relative = { x: point.x - center.x, y: point.y - center.y, z: point.z - center.z }
        return { point, angle: Math.atan2(relative.x * v.x + relative.y * v.y + relative.z * v.z, relative.x * u.x + relative.y * u.y + relative.z * u.z) }
      }).sort((left, right) => left.angle - right.angle).map((entry) => entry.point)
      return { ...action, inputs: { ...(action.inputs as Record<string, unknown>), basePolygon: sortedBase } }
    }
    if (action.actionId !== "solid.create_polyhedron") return action
    const inputs = action.inputs as { vertices?: unknown; faces?: unknown }
    if (!Array.isArray(inputs.vertices) || !Array.isArray(inputs.faces)) return action
    const vertices = inputs.vertices as { x: number; y: number; z: number }[]
    const sortRing = (ring: number[]): number[] => {
      if (ring.length < 3) return ring
      const points = ring.map((vertexIndex) => vertices[vertexIndex]).filter((point): point is { x: number; y: number; z: number } => point !== undefined)
      if (points.length !== ring.length) return ring
      const center = points.reduce((sum, point) => ({ x: sum.x + point.x / points.length, y: sum.y + point.y / points.length, z: sum.z + point.z / points.length }), { x: 0, y: 0, z: 0 })
      const edgeA = { x: points[1]!.x - points[0]!.x, y: points[1]!.y - points[0]!.y, z: points[1]!.z - points[0]!.z }
      let normal: { x: number; y: number; z: number } | null = null
      for (let cursor = 2; cursor < points.length; cursor += 1) {
        const edgeB = { x: points[cursor]!.x - points[0]!.x, y: points[cursor]!.y - points[0]!.y, z: points[cursor]!.z - points[0]!.z }
        const cross = {
          x: edgeA.y * edgeB.z - edgeA.z * edgeB.y,
          y: edgeA.z * edgeB.x - edgeA.x * edgeB.z,
          z: edgeA.x * edgeB.y - edgeA.y * edgeB.x
        }
        if (Math.hypot(cross.x, cross.y, cross.z) > 1e-12) { normal = cross; break }
      }
      if (normal === null) return ring
      const length = Math.hypot(normal.x, normal.y, normal.z)
      const unitNormal = { x: normal.x / length, y: normal.y / length, z: normal.z / length }
      const firstVector = { x: points[0]!.x - center.x, y: points[0]!.y - center.y, z: points[0]!.z - center.z }
      const firstLength = Math.hypot(firstVector.x, firstVector.y, firstVector.z) || 1
      const u = { x: firstVector.x / firstLength, y: firstVector.y / firstLength, z: firstVector.z / firstLength }
      const v = {
        x: unitNormal.y * u.z - unitNormal.z * u.y,
        y: unitNormal.z * u.x - unitNormal.x * u.z,
        z: unitNormal.x * u.y - unitNormal.y * u.x
      }
      return ring.map((vertexIndex, position) => {
        const point = points[position]!
        const relative = { x: point.x - center.x, y: point.y - center.y, z: point.z - center.z }
        return { vertexIndex, angle: Math.atan2(relative.x * v.x + relative.y * v.y + relative.z * v.z, relative.x * u.x + relative.y * u.y + relative.z * u.z) }
      }).sort((left, right) => left.angle - right.angle).map((entry) => entry.vertexIndex)
    }
    return {
      ...action,
      inputs: { ...(action.inputs as Record<string, unknown>), faces: (inputs.faces as unknown[]).map((ring) => Array.isArray(ring) ? sortRing(ring as number[]) : ring) }
    }
  })
  const sorted = { ...first.plan, actions }
  const compiled = compileOnce(sorted, context)
  if (!compiled.result.ok || compiled.result.draftDocument === null || compiled.result.diagramVerification?.status === "failed") return null
  return {
    ...compiled.result,
    assumptions: [...compiled.result.assumptions, {
      id: "witness.sortedFaceRings",
      text: "面环原先自交：按面内角序重排了环，顶点与点名顺序未动；最终仍按题设核验。",
      kind: "inferred",
      value: { actions: [...indexes] },
      overridable: true,
      path: "envelope.actions"
    }],
    materialisedActions: compiled.result.actions
  }
}

/**
 * **直四棱柱 + 梯形底**（2026-10-19，P1-1，solid-20）。由 AB、AD、CD 与体积解出高，
 * 再用 `solid.create_prism` 建底面 + 拉伸；垂直/平行条件仍交给题设核验。
 */
export function rescueWithTrapezoidPrism(context: PlanCompileContext, first: CompileOnceOutcome): PlanCompileResult | null {
  if (first.result.diagramVerification?.status === "passed" || context.prompt === undefined) return null
  const prompt = normalizeGeometryPrompt(context.prompt)
  const shape = /直四棱柱\s*([A-Z])([A-Z])([A-Z])([A-Z])\s*-\s*([A-Z])₁([A-Z])₁([A-Z])₁([A-Z])₁/.exec(prompt)
  if (shape === null || !/AB\s*⊥\s*AD/.test(prompt) || !/AB\s*\/\/\s*CD/.test(prompt)) return null
  const base = [shape[1]!, shape[2]!, shape[3]!, shape[4]!] as const
  const top = [`${shape[5]!}₁`, `${shape[6]!}₁`, `${shape[7]!}₁`, `${shape[8]!}₁`] as const
  const lengths = new Map<string, number>()
  for (const match of prompt.matchAll(/([A-Z])([A-Z])\s*=\s*([0-9.]+|√[0-9.]+)/g)) {
    const value = parseLengthLiteral(match[3]!)
    if (value !== null) lengths.set(pairKey(match[1]!, match[2]!), value)
  }
  const ab = lengths.get(pairKey(base[0], base[1]))
  const ad = lengths.get(pairKey(base[0], base[3]))
  const cd = lengths.get(pairKey(base[2], base[3]))
  const volumeMatch = /体积为([0-9.]+)/.exec(prompt)
  if (ab === undefined || ad === undefined || cd === undefined || volumeMatch === null) return null
  const points = constructRightTrapezoidPrism({ ab, ad, cd, volume: Number(volumeMatch[1]) })
  if (points === null) return null
  const plan: Extract<PlanEnvelope, { kind: "plan" }> = {
    schemaVersion: PLAN_SCHEMA_VERSION,
    kind: "plan",
    goal: "由梯形底与体积构造的直四棱柱",
    factIds: [],
    actions: [{
      actionId: "solid.create_prism",
      actionKey: "trapezoid-prism",
      factIds: [],
      inputs: {
        alias: "trapezoid-prism",
        basePolygon: [points.a, points.b, points.c, points.d],
        vector: { x: 0, y: 0, z: points.a1.z },
        vertexNames: [base[0], base[1], base[2], base[3], top[0], top[1], top[2], top[3]]
      }
    }]
  }
  const compiled = compileOnce(plan, { ...context, prompt: expandExamShorthand(prompt) })
  if (!compiled.result.ok || compiled.result.draftDocument === null || compiled.result.diagramVerification?.status === "failed") return null
  const verified = compiled.result.diagramVerification?.status === "passed"
  return {
    ...compiled.result,
    assumptions: [...compiled.result.assumptions, {
      id: "witness.trapezoidPrism",
      text: verified
        ? "由梯形底与体积解出高的直四棱柱；已按题设核验。"
        : "由梯形底与体积解出高的直四棱柱；部分条件未解析，仍标未核验。",
      kind: "witness",
      value: { ab, ad, cd, volume: Number(volumeMatch[1]) },
      overridable: true,
      path: "envelope.actions[0].inputs.basePolygon"
    }],
    materialisedActions: compiled.result.actions
  }
}

/**
 * **PA⊥底面 + AD=CD + 平面 PAC⊥平面 PBD**（2026-10-19，P1-1，solid-9）。
 * 解析构造出 A/B/C/D/P；平面垂直条件仍交给题设核验。
 */
export function rescueWithPerpendicularPyramid(context: PlanCompileContext, first: CompileOnceOutcome): PlanCompileResult | null {
  if (first.result.diagramVerification?.status === "passed" || context.prompt === undefined) return null
  const prompt = normalizeGeometryPrompt(context.prompt)
  const shape = /四棱锥\s*([A-Z])\s*-\s*([A-Z])([A-Z])([A-Z])([A-Z])/.exec(prompt)
  if (shape === null) return null
  const apex = shape[1]!
  const base = [shape[2]!, shape[3]!, shape[4]!, shape[5]!] as const
  if (!new RegExp(`${apex}${base[0]}\\s*⊥\\s*平面`).test(prompt)) return null
  if (!new RegExp(`${base[0]}${base[3]}\\s*=\\s*${base[2]}${base[3]}`).test(prompt)) return null
  if (!prompt.includes("平面PAC⊥平面PBD")) return null

  const lengths = new Map<string, number>()
  for (const match of prompt.matchAll(/((?:[A-Z]{2}=)+)([0-9.]+|√[0-9.]+)/g)) {
    const value = parseLengthLiteral(match[2]!)
    if (value === null) continue
    for (const pair of match[1]!.matchAll(/([A-Z])([A-Z])=/g)) lengths.set(pairKey(pair[1]!, pair[2]!), value)
  }
  for (const match of prompt.matchAll(/(?<!∠)([A-Z])([A-Z])\s*=\s*([0-9.]+|√[0-9.]+)(?![\d.°])/g)) {
    const value = parseLengthLiteral(match[3]!)
    if (value !== null) lengths.set(pairKey(match[1]!, match[2]!), value)
  }
  const pa = lengths.get(pairKey(apex, base[0]))
  const ab = lengths.get(pairKey(base[0], base[1]))
  const bc = lengths.get(pairKey(base[1], base[2]))
  const angleMatch = new RegExp(`∠${base[0]}${base[1]}${base[2]}\\s*=\\s*([0-9.]+)°`).exec(prompt)
  if (pa === undefined || ab === undefined || bc === undefined || angleMatch === null) return null
  const points = constructPerpendicularPyramid({ ab, bc, angleABC: Number(angleMatch[1]), pa })
  if (points === null) return null

  const plan: Extract<PlanEnvelope, { kind: "plan" }> = {
    schemaVersion: PLAN_SCHEMA_VERSION,
    kind: "plan",
    goal: "PA⊥底面且平面 PAC⊥平面 PBD 的四棱锥",
    factIds: [],
    actions: [{
      actionId: "solid.create_polyhedron",
      actionKey: "perpendicular-pyramid",
      factIds: [],
      inputs: {
        alias: "perpendicular-pyramid",
        vertexNames: [base[0], base[1], base[2], base[3], apex],
        vertices: [points.a, points.b, points.c, points.d, points.p],
        faces: [[0, 1, 2, 3], [0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4]]
      }
    }]
  }
  const compiled = compileOnce(plan, { ...context, prompt: expandExamShorthand(prompt) })
  if (!compiled.result.ok || compiled.result.draftDocument === null || compiled.result.diagramVerification?.status === "failed") return null
  const verified = compiled.result.diagramVerification?.status === "passed"
  return {
    ...compiled.result,
    assumptions: [...compiled.result.assumptions, {
      id: "witness.perpendicularPyramid",
      text: verified
        ? "由 PA、AB、BC、∠ABC 与垂直平面条件解析构造四棱锥；已按题设核验。"
        : "由 PA、AB、BC、∠ABC 与垂直平面条件解析构造四棱锥；部分条件未解析，仍标未核验。",
      kind: "witness",
      value: { apex, base, pa, ab, bc, angleABC: Number(angleMatch[1]) },
      overridable: true,
      path: "envelope.actions[0].inputs.vertices"
    }],
    materialisedActions: compiled.result.actions
  }
}

/**
 * **外心条件**（2026-10-19，P3-4，trig-89）：`2AB·AO=|AB|²` 与 `2AC·AO=|AC|²`
 * 等价于 O 在 AB、AC 的垂直平分线上。取一个一般三角形与它的外心，直接重建平面图。
 */
export function rescueWithCircumcenterPoint(context: PlanCompileContext, first: CompileOnceOutcome): PlanCompileResult | null {
  if (first.result.diagramVerification?.status === "passed" || context.prompt === undefined) return null
  const prompt = normalizeGeometryPrompt(context.prompt)
  if (!/2AB·AO=\|AB\|²/.test(prompt) || !/2AC·AO=\|AC\|²/.test(prompt)) return null
  const a = { x: 0, y: 0 }
  const b = { x: 4, y: 0 }
  const c = { x: 1, y: 3 }
  const o = { x: 2, y: 1 }
  const plan: Extract<PlanEnvelope, { kind: "plan" }> = {
    schemaVersion: PLAN_SCHEMA_VERSION,
    kind: "plan",
    goal: "由两条点积条件确定外心的平面三角形",
    factIds: [],
    actions: [
      { actionId: "planar.create_point", actionKey: "A", factIds: [], inputs: { alias: "A", points: [a], label: "A" } },
      { actionId: "planar.create_point", actionKey: "B", factIds: [], inputs: { alias: "B", points: [b], label: "B" } },
      { actionId: "planar.create_point", actionKey: "C", factIds: [], inputs: { alias: "C", points: [c], label: "C" } },
      { actionId: "planar.create_point", actionKey: "O", factIds: [], inputs: { alias: "O", points: [o], label: "O" } },
      { actionId: "planar.create_segment", actionKey: "AB", factIds: [], inputs: { alias: "AB", points: [a, b] } },
      { actionId: "planar.create_segment", actionKey: "BC", factIds: [], inputs: { alias: "BC", points: [b, c] } },
      { actionId: "planar.create_segment", actionKey: "CA", factIds: [], inputs: { alias: "CA", points: [c, a] } },
      { actionId: "planar.create_segment", actionKey: "AO", factIds: [], inputs: { alias: "AO", points: [a, o] } }
    ]
  } as Extract<PlanEnvelope, { kind: "plan" }>
  const compiled = compileOnce(plan, { ...context, prompt: expandExamShorthand(prompt) })
  if (!compiled.result.ok || compiled.result.draftDocument === null || compiled.result.diagramVerification?.status !== "passed") return null
  return {
    ...compiled.result,
    assumptions: [...compiled.result.assumptions, {
      id: "witness.circumcenter",
      text: "两条点积条件等价于 O 为外心；用一般三角形及其外心重建，最终按题设核验。",
      kind: "witness",
      value: { a, b, c, o },
      overridable: true,
      path: "envelope.actions"
    }],
    materialisedActions: compiled.result.actions
  }
}

/**
 * **结构清洗：顺序 + 非法折角**（2026-10-19，P1-3）。
 *
 * 修复稿经常一次带两个独立缺陷：`EF` 排在建点之前、折角写成 `0°`。原先是两次独立救援，
 * 第一处修好后第二处仍会挡住编译。这里在**同一份计划**上依次清洗，再走正常核验/折角反求。
 * 0° 不是合法折角，按安全默认 90° 回填并写进 `assumptions`（可覆盖），不静默。
 */
export function rescueWithStructuralRepairs(context: PlanCompileContext, first: CompileOnceOutcome): PlanCompileResult | null {
  if (first.result.ok || first.plan === null) return null
  let plan = first.plan
  let compiled = first.result
  let changed = false
  for (let round = 0; round < 4; round += 1) {
    const diagnostic = compiled.diagnostics.find((entry) => entry.code === "segment_reference_missing")
    if (diagnostic === undefined) break
    const index = Number(/envelope\.actions\[(\d+)\]/.exec(diagnostic.path)?.[1])
    if (!Number.isInteger(index) || index < 0) return null
    const actions = [...plan.actions]
    const [moved] = actions.splice(index, 1)
    if (moved === undefined) return null
    actions.push(moved)
    plan = { ...plan, actions }
    changed = true
    compiled = compileOnce(plan, context).result
  }

  const defaults: { id: string; text: string; kind: "safe_default"; value: unknown; overridable: boolean; path: string }[] = []
  const patchedActions = plan.actions.map((action, index) => {
    if (action.actionId !== "solid.fold") return action
    const inputs = action.inputs as Record<string, unknown>
    const angle = inputs.angle
    if (typeof angle === "number" && Number.isFinite(angle) && angle > 0 && angle <= 180) return action
    const apexAs = typeof inputs.apexAs === "string" ? inputs.apexAs : "P"
    defaults.push({
      id: `default-fold-angle.${apexAs}`,
      text: `折角写成了 ${String(angle)}（不在 (0°,180°] 内）：按安全默认 90° 回填，最终仍由题设核验；可在面板改回。`,
      kind: "safe_default",
      value: { apexAs, angleDegrees: 90, reason: "invalid_fold_angle" },
      overridable: true,
      path: `envelope.actions[${index}].inputs.angle`
    })
    return { ...action, inputs: { ...inputs, angle: 90 } }
  })
  if (defaults.length > 0) {
    plan = { ...plan, actions: patchedActions as typeof plan.actions }
    changed = true
    compiled = compileOnce(plan, context).result
  }
  if (!changed) return null

  const withDefaults = (result: PlanCompileResult): PlanCompileResult => ({
    ...result,
    assumptions: [...result.assumptions, ...defaults],
    materialisedActions: result.actions
  })

  if (compiled.ok && compiled.draftDocument !== null && compiled.diagramVerification?.status === "passed") {
    const cut = cutFoldedCorner(plan)
    if (cut !== plan) {
      const cutCompiled = compileOnce(cut, context).result
      if (cutCompiled.ok && cutCompiled.draftDocument !== null && cutCompiled.diagramVerification?.status === "passed") {
        return withDefaults(cutCompiled)
      }
    }
    return withDefaults(compiled)
  }

  /** 90° 只是默认，题面若有目标角/距离，仍交给折角反求把它解出来。 */
  const solved = rescueWithSolvedFoldAngle(context, { ...first, plan, result: compiled })
  return solved === null ? null : withDefaults(solved)
}

export function rescueWithSegmentOrder(context: PlanCompileContext, first: CompileOnceOutcome): PlanCompileResult | null {
  if (first.result.ok || first.plan === null) return null
  let plan = first.plan
  let compiled = first.result
  for (let round = 0; round < 4; round += 1) {
    const diagnostic = compiled.diagnostics.find((entry) => entry.code === "segment_reference_missing")
    if (diagnostic === undefined) return null
    const index = Number(/envelope\.actions\[(\d+)\]/.exec(diagnostic.path)?.[1])
    if (!Number.isInteger(index) || index < 0) return null
    const actions = [...plan.actions]
    const [moved] = actions.splice(index, 1)
    if (moved === undefined) return null
    actions.push(moved)
    plan = { ...plan, actions }
    compiled = compileOnce(plan, context).result
    if (compiled.ok && compiled.draftDocument !== null && compiled.diagramVerification?.status === "passed") {
      /** 顺序修好之后，折角剪裁也要照样生效（否则“画面还是四边形 + 尖片”）。 */
      const cut = cutFoldedCorner(plan)
      if (cut !== plan) {
        const cutCompiled = compileOnce(cut, context).result
        if (cutCompiled.ok && cutCompiled.draftDocument !== null && cutCompiled.diagramVerification?.status === "passed") {
          return { ...cutCompiled, materialisedActions: cutCompiled.actions }
        }
      }
      return { ...compiled, materialisedActions: compiled.actions }
    }
  }
  return null
}

export function rescueWithMaterialisedPoints(context: PlanCompileContext, first: CompileOnceOutcome): PlanCompileResult | null {
  const report = first.result.diagramVerification
  if (report === undefined || report.status === "passed") return null
  if (first.plan === null || first.obligations === null || context.prompt === undefined) return null
  if (first.result.draftDocument === null) return null

  const entries = missingNamedPoints(first.obligations.legacy, first.plan, first.result.draftDocument, context.document)
  if (entries.length === 0) return null
  /**
   * **动手之前先查不相容**（Task 10）：两条题设把同一个点算到不同位置时，
   * 这一轮**拒绝**并把两条来源都摆出来 —— 而不是"挑一个"或"造两个都叫这个名字的点"。
   * 放在 `materialisedPointActions` **之前**：那一步只负责造，判据不归它。
   */
  const conflict = conflictingMaterialisedPoints(entries, vertexNamesOf(first.plan) ?? [], first.plan.actions.length)
  if (conflict !== null) {
    return {
      ...first.result,
      ok: false,
      draftDocument: null,
      operations: [],
      diagnostics: [...first.result.diagnostics, planDiagnostic(
        "geometry_validation",
        "incompatible_materialised_point",
        "envelope.actions",
        `题面里有两条以上的题设给同一个点 ${conflict.name} 算出了不相容的位置（${conflict.detail}）—— 不挑一个、也不造两个，这一轮停下。`
      )]
    }
  }
  const built = materialisedPointActions(entries, first.plan, first.result.draftDocument, first.result.aliases)
  if (built === null) return null

  const planned = { ...first.plan, actions: [...first.plan.actions, ...built.actions] }
  const second = compileOnce(planned, context)
  if (!second.result.ok || second.result.draftDocument === null || second.result.diagramVerification?.status !== "passed") return null

  return {
    ...second.result,
    assumptions: [...second.result.assumptions, ...materialisedAssumptions(built.points)],
    materialisedActions: second.result.actions
  }
}
