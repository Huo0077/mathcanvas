/**
 * 几何见证构造器共享类型契约：定义底面多边形、顶点求解约束与构造候选结果结构。
 */
import { type Vector3 } from "../geometry3d"
import { type ResolvedDerivedPoint } from "./derivedBasePoints"
import { type DerivedBasePoint } from "./solidShapeSpec"
import { type WitnessResidualDiagnostic } from "./residuals"

export interface WitnessStatedValue {
  value: number
  raw?: string
}

/** 角度关系中的平面：三个**点名的**顶点（`[P, A, B]` 读作平面 PAB）。 */
export type WitnessPlaneTarget = readonly string[]

/**
 * 题面陈述的关系。
 *
 * `perpendicular` / `parallel` / `segment-length` 一律用 `segments`：每一段是**一对点名顶点**。
 * `dihedral` 用两个三点平面（它们必须共享一条棱）。
 */
export type WitnessRelation =
  | { kind: "perpendicular"; segments: readonly (readonly string[])[] }
  | { kind: "parallel"; segments: readonly (readonly string[])[] }
  /**
   * **两段等长**（S3）：由题面的 `AB=BC` / 「底面 ABCD 是菱形」拆出来的三条链式关系进来。
   *
   * 语义与 `segment-length` 的分工：`segment-length` 说"这一段有多长"（**值**），
   * 本档说"这两段一样长"（**关系**，没有值）—— 菱形的四条边只有"相等"这一个约束，
   * 边长本身仍是自由的（由 `freeBaseEdges` 给一个示例值）。
   */
  | { kind: "equal-length"; segments: readonly (readonly string[])[] }
  | { kind: "segment-length"; segments: readonly (readonly string[])[]; value?: number | WitnessStatedValue }
  /** 点名的数值角：`∠ABC=60°`：`targets` 恰好三个点名，中间那个是顶点（`["A","B","C"]` 读作 `∠ABC`）。 */
  | { kind: "planarAngle"; targets: readonly string[]; value?: number | WitnessStatedValue; unit?: string }
  /** 面积：`△ABC的面积为6` ⇒ `targets` 三个点名、`value` 是面积。 */
  | { kind: "area"; targets: readonly string[]; value?: number | WitnessStatedValue }
  | { kind: "dihedral"; segments: readonly WitnessPlaneTarget[]; value?: number | WitnessStatedValue; unit?: string }
  /**
   * 点名的中点：`E 为 PB 的中点` ⇒ `targets: ["E", "P", "B"]`（被定义的点在先，线段两端在后 —— 与
   * `pointOnSegment` 同一条约定）。
   */
  | { kind: "midpoint"; targets: readonly string[] }
  /**
   * **点名的棱上点**（T5）：`E 在 BB₁ 上，且 BE = 1` ⇒ `targets: ["E", "B", "B₁"]`。
   *
   * 参数由**题面给的那条定长**算出来（`t = |BE| / |BB₁|`），不是系统挑的；
   * 题面只说"在棱上"、没给长度/比例时**不落点**（位置不唯一，留给核验器如实显示未核验）。
   */
  | { kind: "point-on-segment"; targets: readonly string[] }

/** 高（棱锥）的来源。 */
export type WitnessHeightSpec =
  /** 题面没有给尺寸：按通用比例取一个示例值（写进 `freeValues`）。 */
  | { kind: "free"; value?: number }
  | { kind: "fixed"; value: number }
  /** 由点名的侧棱长度解析求出：`h = √(L² − d²)`，`d` 是垂足到该侧棱另一个端点的距离。 */
  | { kind: "lateral-edge"; edge: readonly [string, string]; length: number | WitnessStatedValue }
  /**
   * 由点名的二面角在**有界范围**内求出：对内核自己的二面角度量求根（不是写死的 `d·tanθ`，
   * 见 `solveDihedralHeight` 的说明）。`angleRelation` 是题面给那个角的写法（`"P-C-D"`）。
   */
  | { kind: "dihedral"; angleRelation: string; value?: number | WitnessStatedValue; unit?: string }

/** 顶点的位置。首批只做"点名的垂足正上方"。 */
export interface WitnessApexSpec {
  at: string
  foot?: string
  height?: WitnessHeightSpec
}

/** 拉伸向量（棱柱）的来源。 */
export type WitnessExtrusionSpec =
  | { kind: "vector"; vector: Vector3 }
  /**
   * 由一对点名顶点给出（`to − from`）。
   *
   * **首批边界（2b 必读）**：两个端点都必须是**底面环上的**点名顶点，而 `deriveBasePolygon`
   * 把底面顶点一律建在 z = 0 平面上 —— 所以这条分支产出的向量**永远落在底面内**，
   * 必然被零体积判据拒成 `degenerate-extrusion`。要用它真正拉出实体，得先有"环外点名顶点"
   * 的概念（那是后续批次的事）。当前保留这条分支只为如实拒绝，不是为了能用。
   */
  | { kind: "points"; from: string; to: string }
  /** 题面未给：由编排层（2b 的有限网格）决定，本层不猜。 */
  | { kind: "unknown" }

export interface PyramidConstructRequest {
  shape: "pyramid"
  /** 底面环，按题面顺序（`["A","B","C","D"]`）。 */
  base: readonly string[]
  apex: WitnessApexSpec | null
  relations: readonly WitnessRelation[]
  /** 底面上的派生点（T4）：垂足可以落在它们身上，但**它们不是环顶点**。 */
  derivedBasePoints?: readonly DerivedBasePoint[]
}

export interface PrismConstructRequest {
  shape: "prism"
  base: readonly string[]
  relations: readonly WitnessRelation[]
  extrusion: WitnessExtrusionSpec
  /** 题面已经给出的顶面点名：联考卷常写 `ABC-A₁B₁C₁`（下标），而内核的默认顶面命名是"底面名 + `′`"。*/
  topNames?: readonly string[]
}

/**
 * **台体**（S4）：底面环 + 与底面**平行**的顶面环，顶面是底面的相似缩小。
 *
 * 台的几何定义就是"用平行于底面的平面截棱锥，取截面与底面之间那一段"，
 * 所以它只比棱柱多**一个**自由标量：相似比 `scale`（`0 < scale < 1`）。
 * `scale → 1` 就退化回棱柱，`scale → 0` 退化成棱锥顶点 —— 两个端点都**不是**台体，必须拒绝。
 *
 * 顶面环的点名不在这里给：与棱柱一样由 `withPrimes` 从底面名派生，
 * 于是"顶面叫 `A′` 还是别的"只有一处规则（题面用的也是同一套字形）。
 */
export interface FrustumConstructRequest {
  shape: "frustum"
  base: readonly string[]
  relations: readonly WitnessRelation[]
  extrusion: WitnessExtrusionSpec
  /** 顶面相对底面的相似比，`0 < scale < 1`。 */
  scale: number
}

/**
 * 平面图形：一只环 + 钉住它的度量条件：与上面那三族的分工：这里没有顶点、没有拉伸向量、没有高 —— 坐标一律落在 `z = 0` 平面上，
 * 由题面的定长与点名的角逐点定出来。
 */
export interface PlanarFigureConstructRequest {
  shape: "planar-figure"
  /** 环，按题面点名顺序（`["A","B","C","D"]`）。 */
  base: readonly string[]
  relations: readonly WitnessRelation[]
}

export type WitnessConstructRequest = PyramidConstructRequest | PrismConstructRequest | FrustumConstructRequest | PlanarFigureConstructRequest

/** 构造出的候选形状。**不含"是否满足题设"的结论**（R15）。 */
export interface WitnessShapeCandidate {
  /** 顶点坐标，与 `names` 同序。 */
  points: Vector3[]
  names: string[]
  /**
   * 建模顺序。当前恒为**恒等映射**（`[0, 1, … n-1]`）：`points` 的顺序就是
   * 「底面环 `n` 个（按题面点名顺序）+ 顶点 1 个（棱锥）/ 顶面环 `n` 个（棱柱）」，
   * 与 `faces` 用的是同一套下标空间。字段保留是为了让 2b 显式看到"坐标从哪来"，
   * 而不是隐含假设它等于下标顺序。
   */
  buildOrder: number[]
  /** 面环（`names` 下标）。按**规则**生成（底面 + 顶面 / 侧面），绕向按"朝外"归一化。 */
  faces: number[][]
  /** 系统**自选**的值（题面没给的），必须原样进 `assumptions` 给用户看。 */
  freeValues: string[]
  assumptions: string[]
  /**
   * **辅助点**（T4）：不在多面体拓扑里、但题面点名了的点（当前只有对角线交点 `O`）。
   *
   * 它们**不在** `names` / `points` 里 —— 那两列与 `faces` 共用下标空间，塞进去会让
   * `buildFromPoints` 报 `unused-vertex`。物化时由编排层按 `hostEdge` + `parameter`
   * 落成 `dynamic.create_bound_point`（绑定点，不是自由点）。
   */
  auxiliaryPoints?: readonly ResolvedDerivedPoint[]
}

/** 拒绝码：机器可读，供 2b 分类与排序。 */
export type WitnessConstructRejectionCode =
  | "missing-apex"
  | "duplicate-name"
  | "base-ring-too-small"
  | "unsupported-base-shape"
  | "degenerate-base"
  | "degenerate-height"
  | "missing-height-reference"
  /**
   * **平面数值角那一族**（§3-F 阶段 B）：角里出现了**顶点**（环外点）。
   *
   * - `contradictory-angle`：**算出来的**矛盾 —— 那个角与顶点的高**无关**（实测在两个不同的高上读数相同），
   *   而那个恒定值不等于题面要的值。它与"没找到"是两回事，所以单独一个码。
   * - `unsupported-angle-shape`：这一层不做或找不到 —— 角的**点名形状**出了本层的范围
   *   （顶点本身是角的顶点、两个角条件同时在场），或者**允许范围内没有满足它的高**。
   *   文案里说清是哪一种，**绝不**给近似值。
   */
  | "contradictory-angle"
  | "unsupported-angle-shape"
  /** 平面图形那一族的三分。三种成因各自一个码，因为它们的处置完全不同 —— 混成一个码就等于把"下一步怎么办"也一起丢掉。 */
  | "underdetermined-planar"
  | "contradictory-planar"
  | "unsupported-planar-condition"
  | "missing-extrusion"
  | "degenerate-extrusion"
  | "non-finite-value"
  | "extreme-scale"
  | "invalid-input"

export interface WitnessConstructRejection {
  status: "rejected"
  code: WitnessConstructRejectionCode
  message: string
  /** 相关点名顶点（便于 trace / 面向用户定位）。 */
  detail?: { points?: string[]; diagnostics?: WitnessResidualDiagnostic[] }
}

export type WitnessConstructResult =
  | { status: "candidate"; witness: WitnessShapeCandidate }
  | WitnessConstructRejection

/** 底部默认比例：题面没有给尺寸时给"小整数、两条边**不相等**"的示例值。 */
export const DEFAULT_FREE_BASE_WIDTH = 2
export const DEFAULT_FREE_BASE_DEPTH = 3

/** 由侧棱求高时的下限：`L` 必须明显大于水平距离，否则高为零 / 无解。 */
export const DEGENERATE_TOLERANCE = 1e-9
