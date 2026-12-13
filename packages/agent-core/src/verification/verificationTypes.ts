import {
  distanceVector3,
  type EvidenceGrade,
  type PlanarConic,
  type Vector3
} from "@draw/geometry-kernel"
import { type DiagramObligation, type DiagramObligationKind } from "../diagramObligations"
import { type ObligationIR } from "../obligationIR"

export type DiagramCheckStatus = "passed" | "failed" | "unverified"
export interface DiagramCheck {
  kind: DiagramObligationKind | "unparsed" | "fold"
  code?: string
  sourceText: string
  status: DiagramCheckStatus
  reason: string
  expected?: number
  actual?: number
  /**
   * **这条读数是怎么来的**（Task 15）：函数族的判据必须把证据等级写出来，
   * 因为"采样折线上的比较"（`plot-only`）与"独立数值求导 + 回代"（`verified-numeric`）
   * 是两种完全不同的可信度，混成一个 `passed` 就等于把它们拉平了。
   */
  evidence?: EvidenceGrade
}
export interface DiagramVerificationReport {
  status: DiagramCheckStatus
  checks: DiagramCheck[]
  sampleValues: string[]
  /**
   * **这一轮核验的证据范围**（Task 15）。
   *
   * `figure-instance`：核的是一个图形实例；`parameter-instance`：图上还带了参数取值。
   * 两者都**不是**全称结论 —— 这个字段存在的意义就是让下游没法把"图上成立"
   * 悄悄读成"对所有参数成立"。
   */
  proofScope: "figure-instance" | "parameter-instance"
  /**
   * 全称主张的证据状态。今天**只有** `"not-proven"` 这一个取值：
   * 几何作图是数值/图形证据，本仓没有把它升级成形式证明的证据链。
   */
  universalClaims: "not-proven"
  /** 上面那条范围的人话解释（含"只核验了哪些参数取值"）。 */
  proofScopeNote: string
  /**
   * **统一 IR 的同一次解析结果**（Phase N1；设计 §3"任何 UI、Agent trace 都只读这份状态"）。
   *
   * 为什么挂在**这份报告**上，而不是另开一个返回值：现有三处消费点
   *（`planCompiler` 的诊断、`draftStore` 的预览、`ConfirmationPanel` 的展示）
   * 都已经在读这份报告，而报告本身就是"这一批题设核验到了什么"的载体。
   * 另开一条并行通道的代价是"有人读了新通道、有人还在读旧的"，两者一旦分叉就再也说不清
   * 哪一份是真相 —— 这个项目在"同一个判断写了两遍"上已经踩过好几次。
   *
   * 可选：`flags.obligationIR=false` 时**不生成**它（旧路径行为不变，
   * 见 `apps/web/src/agent/featureFlags.ts` 的验收条件）。
   */
  obligationIR?: ObligationIR
}

/**
 * 核验的可选项。
 *
 * **`obligationIR` 必须显式为 `true` 才产出 IR**（控制器裁决 R6）：缺省 / `undefined` / `false`
 * 一律返回**旧形状**的报告 —— 没有那个字段，而不是"值是 undefined"。
 *
 * R6 之前这里是"缺省 `true`"。那样写的代价不是形式问题：生产调用方根本没传过这个参数，
 * 于是开关**事实上从不生效**，"默认关闭的新能力"这条约束在这条路上是空的。
 * 保守方向才是对的：旧路径是缺省，IR 由显式决定产生。
 */
export interface DiagramVerificationOptions {
  obligationIR?: boolean
  prompt?: string
  entityBindings?: Record<string, string>
  entityScopes?: Record<string, { scopeId?: string; stateId?: string }>
  activeScopeId?: string
  activeStateId?: string
}

export const UNITLESS_TOLERANCE = 1e-6
export const ANGLE_TOLERANCE_DEGREES = 1e-3
export const distanceTolerance = (value: number): number => Math.max(1e-6, 1e-6 * Math.max(1, value))
export const length = (first: Vector3, second: Vector3): number => distanceVector3(first, second)
export const canonicalCandidatePointName = (label: string): string => label.replace(/['’]/g, "′")

export type CandidatePointMap =
  | { readonly ok: true; readonly points: Map<string, Vector3> }
  | { readonly ok: false; readonly reason: string }

export type ConicDescription =
  | { kind: "ellipse"; radiusX: number; radiusY: number }
  | { kind: "hyperbola"; radiusX: number; radiusY: number; axis: "x" | "y" }
  | { kind: "parabola"; focalParameter: number; axis: "x" | "y" }
  /** 圆带着**圆心** —— 那三档标准曲线都以原点为中心，所以圆不能并进椭圆。 */
  | { kind: "circle"; centerX: number; centerY: number; radius: number }

/** 候选图里那条圆锥曲线。**不含"是否满足题设"的结论** —— 那是 `calculate` 的事。 */
export type FigureConic = ConicDescription & { primitive: PlanarConic }

/**
 * **候选图里那条新画的圆锥 / 圆柱 / 正 N 棱锥**（2026-10-20，实体标量尺寸）。
 *
 * 只留判据真正要用的那几个数。圆锥 / 圆柱给 `radius` 与 `height`（图元里就有）；正 N 棱锥
 * 图元里**没有**这两个数（物化成一整组点 + 棱 + 面），所以它的度量是**从坐标量出来的**：
 * 底边长 / 底面周长 / 底面积 / 侧棱长 / 高。
 */
export type FigureSolid =
  | { shape: "cone" | "cylinder"; radius: number; height: number }
  | { shape: "sphere"; radius: number; center: Vector3 }
  /**
   * **棱柱**（2026-11-01）：底面边长与**两底面之间的垂直高度**分开量。
   *
   * `height` 只取拉伸向量在底面法向上的分量，**不是** `|vector|`（侧棱长）；
   * 斜棱柱上两者不相等，把侧棱长当高会放过一张高度错了的图。
   * 底面不是正多边形时 `baseEdge` 为 `null`，此时“底面边长”落未核验，但高度仍可量。
   */
  | {
    shape: "prism"
    sides: number
    baseEdge: number | null
    basePerimeter: number
    height: number
    lateralEdge: number
    /** 底面各边相等**且**顶点共圆（正多边形的必要条件；菱形会被排除）。 */
    regular: boolean
    /** 侧棱是否平行底面法向（直棱柱）。 */
    upright: boolean
  }
  /** 长方体的**三条棱**（外接球 / 内切球半径是它们的函数）。 */
  | { shape: "cuboid"; sizeX: number; sizeY: number; sizeZ: number }
  /**
   * **一般多面体**（2026-10-20）：判据从**网格**算 —— `volume` / `surfaceArea` 由散度定理与
   * 面面积求和得到，`circumsphere` 是"到所有顶点等距"的最小二乘解（附带**残差**：
   * 顶点是不是真的共球）。
   */
  | {
    shape: "polyhedron"
    vertices: Vector3[]
    volume: number
    surfaceArea: number
    circumsphere: { radius: number; residual: number } | null
    /** 内切球：解出来的球心与半径，外加"各面到球心的偏差"（0 ⇔ 真的与每个面相切）。 */
    insphere: { radius: number; residual: number } | null
  }
  | {
    shape: "pyramid"
    /** 底面边数（从底环上数出来，不读动作参数）。 */
    sides: number
    baseEdge: number
    basePerimeter: number
    baseArea: number
    lateralEdge: number
    height: number
  }

export interface FigureTangent {
  /** 切点的横坐标（函数来源时就是它）。 */
  x: number
  /** 图元里存着的斜率。**判据不直接信它** —— 见 `derivativeAt` 与 `verifyTangentLine`。 */
  slope: number
  /** 图元里存着的切点。**也不直接信** —— 它可能根本不在曲线上（Task 15 的错切点反例）。 */
  pointY: number
  /** 来源函数那条曲线；没有就是"切线的来源不是函数"，算不出导数 ⇒ 未核验。 */
  source: { expression: string; domain: [number, number] } | null
}

/**
 * **候选图里那条唯一的、新画出来的切线**（V0d）。
 *
 * 与多面体、圆锥曲线同一条纪律：恰好一条才谈得上"题面说的就是它"。
 * 同时把它的**来源函数**（表达式 + 定义域）一并取出来：没有来源就求不了导，
 * 那条路必须如实走到"未核验"。
 */
export interface FigureTangentWithSource extends FigureTangent {
  id: string
  sourceId: string
  source: { id: string; expression: string; domain: [number, number]; label?: string } | null
}

export interface FigureFunction {
  id: string
  expression: string
  domain: [number, number]
  label?: string
}

/** **候选图里那条唯一的、新画出来的函数曲线**（V0d）。与其它几类同一条"恰好一条"纪律。 */
export interface FigureCommonTangent extends FigureTangent {
  branch: number | null
  source: { id: string; expression: string; domain: [number, number]; label?: string } | null
  otherSource: { id: string; expression: string; domain: [number, number]; label?: string } | null
}

/** 没有点名、由"恰好一条"确定的那几类图形。它们各自独立，缺谁就只有谁判不了。 */
export interface FigureContext {
  conic: FigureConic | null
  primaryEllipse?: FigureConic | null
  tangent: FigureTangent | null
  commonTangents: readonly FigureCommonTangent[]
  curve: FigureFunction | null
  /**
   * **候选图里带点名的平面点**（`point` 图元的 `label` 就是点名）。
   *
   * 为什么不用 `candidatePoints` 那张表：它只从**多面体 / 面片**的 `vertexNames` 建出来，
   * 而圆锥曲线文档里没有那些动作 ⇒ 表是空的。"图上有没有这个交点"必须问**候选图自己**，
   * 不能问一张按别的图形建的映射表（2026-10-12 实测：拿那张表会把"两条都画对了"判成"丢了两个交点"）。
   */
  planarPoints: readonly { name: string; x: number; y: number }[]
  /**
   * **候选图里那条新画的圆锥 / 圆柱**（2026-10-20，实体标量尺寸）。
   *
   * 与 `conic` 同一条纪律：问**候选图自己**，不在计划里猜。`solidDimension` 的判据要量的是
   * "这条实体的这个度量"，而度量全都能从实体自己的 `radius` / `height` 算出来。
   */
  solid: FigureSolid | null
  solids?: readonly FigureSolid[]
  prism?: FigureSolid | null
  /**
   * **候选图里那条新画的圆**（2026-10-20，弦心距 / 弧长）。
   *
   * 弦心距与弧长问的都是"**这个圆**"：圆心到弦的距离、半径与圆心角。圆心与半径都在圆图元里
   *（`planar.create_circle` 物化成 `circle`），所以判据不必要求题面把 `⊙O` 的 `O` 建成点名。
   */
  circle: FigureCircle | null
  /** 候选图中的二维直线/线段，供独立直线方程 `lineEquation` 核验。 */
  lines?: readonly { a: { x: number; y: number }; b: { x: number; y: number } }[]
}

/** 候选图里那条新画的圆（**恰好一条**才谈得上"题面说的是它"）。 */
export interface FigureCircle {
  centerX: number
  centerY: number
  radius: number
}

/** 度量的中文名（失败文案要指着它说，用户才知道是哪一条不对）。 */
export const SOLID_DIMENSION_LABEL: Record<NonNullable<DiagramObligation["solid"]>["metric"], string> = {
  radius: "底面半径",
  height: "高",
  slantHeight: "母线长",
  baseArea: "底面积",
  lateralArea: "侧面积",
  baseEdge: "底面边长",
  lateralEdge: "侧棱长",
  basePerimeter: "底面周长",
  surfaceArea: "表面积",
  volume: "体积",
  circumradius: "外接球半径",
  inradius: "内切球半径"
}

export type ObligationCalcResult = {
  actual: number
  expected: number
  tolerance: number
  detail?: string
  evidence?: EvidenceGrade
}
